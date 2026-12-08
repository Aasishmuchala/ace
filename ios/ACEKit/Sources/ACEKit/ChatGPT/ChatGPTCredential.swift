import Foundation

// The record kept in the Keychain after sign-in, and the token endpoint's answer. Refresh tokens rotate, so one
// refresh produces one whole new credential: the access token, expiry, scopes and the new refresh token travel
// together (docs/CHATGPT.md "Tokens").

public enum ChatGPTTokenError: Error, Sendable, Hashable {
    /// The answer was not JSON or lacked a field the step needs.
    case missingField(String)
}

/// The token endpoint's answer to an exchange or a refresh.
public struct ChatGPTTokenResponse: Sendable, Hashable {
    public var accessToken: String
    public var refreshToken: String?
    public var idToken: String?
    public var scopes: [String]?
    public var expiresIn: TimeInterval
    public var earliestRefreshAt: Date?

    public static func decode(_ data: Data) throws -> ChatGPTTokenResponse {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw ChatGPTTokenError.missingField("body")
        }
        guard let access = object["access_token"] as? String, !access.isEmpty else {
            throw ChatGPTTokenError.missingField("access_token")
        }
        let expires = (object["expires_in"] as? NSNumber)?.doubleValue ?? 3600
        return ChatGPTTokenResponse(
            accessToken: access,
            refreshToken: (object["refresh_token"] as? String).flatMap { $0.isEmpty ? nil : $0 },
            idToken: (object["id_token"] as? String).flatMap { $0.isEmpty ? nil : $0 },
            scopes: (object["scope"] as? String).map { $0.split(whereSeparator: { $0 == " " || $0 == "+" }).map(String.init) },
            expiresIn: expires,
            earliestRefreshAt: parseDate(object["earliest_refresh_at"]))
    }

    /// A number is Unix seconds, a string is ISO 8601; anything else is ignored.
    static func parseDate(_ value: Any?) -> Date? {
        if let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() {
            return Date(timeIntervalSince1970: n.doubleValue)
        }
        guard let s = value as? String else { return nil }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return plain.date(from: s) ?? fractional.date(from: s)
    }
}

public struct ChatGPTCredential: Sendable, Hashable, Codable {
    public var clientID: String
    public var hostID: String
    public var idToken: String
    public var accessToken: String
    public var refreshToken: String
    public var scopes: [String]
    public var expiresAt: Date
    public var earliestRefreshAt: Date?
    public var email: String?
    public var savedAt: Date

    public init(clientID: String, hostID: String, idToken: String, accessToken: String, refreshToken: String,
                scopes: [String], expiresAt: Date, earliestRefreshAt: Date? = nil, email: String? = nil,
                savedAt: Date) {
        self.clientID = clientID
        self.hostID = hostID
        self.idToken = idToken
        self.accessToken = accessToken
        self.refreshToken = refreshToken
        self.scopes = scopes
        self.expiresAt = expiresAt
        self.earliestRefreshAt = earliestRefreshAt
        self.email = email
        self.savedAt = savedAt
    }

    /// A first credential from the code exchange. The answer must carry a refresh token and an ID token; `scopes`
    /// are the answer's, else the callback's.
    public init(exchange response: ChatGPTTokenResponse, clientID: String, hostID: String, email: String?,
                fallbackScopes: [String] = [], now: Date) throws {
        guard let refresh = response.refreshToken else { throw ChatGPTTokenError.missingField("refresh_token") }
        guard let id = response.idToken else { throw ChatGPTTokenError.missingField("id_token") }
        self.init(clientID: clientID, hostID: hostID, idToken: id, accessToken: response.accessToken,
                  refreshToken: refresh, scopes: response.scopes ?? fallbackScopes,
                  expiresAt: now.addingTimeInterval(response.expiresIn), earliestRefreshAt: response.earliestRefreshAt,
                  email: email, savedAt: now)
    }

    /// The credential after a refresh: access token, expiry, earliest refresh, scopes and the replacement refresh
    /// token all replaced as one value. The old ID token and old values stay where the answer has none.
    public func refreshed(with response: ChatGPTTokenResponse, now: Date) -> ChatGPTCredential {
        var next = self
        next.accessToken = response.accessToken
        next.refreshToken = response.refreshToken ?? refreshToken
        next.idToken = response.idToken ?? idToken
        next.scopes = response.scopes ?? scopes
        next.expiresAt = now.addingTimeInterval(response.expiresIn)
        next.earliestRefreshAt = response.earliestRefreshAt
        next.savedAt = now
        return next
    }

    /// True when the grant holds `chatgpt.tokens.use.direct`.
    public var planUseEnabled: Bool { ChatGPTCallback.hasPlanScope(scopes) }

    /// True from 300 seconds before `expiresAt`, but not before `earliestRefreshAt` when that is set.
    public func needsRefresh(now: Date) -> Bool {
        if let earliest = earliestRefreshAt, now < earliest { return false }
        return now >= expiresAt.addingTimeInterval(-300)
    }

    /// The six refresh failures after which the tokens are unusable and sign-in starts over with the saved client id.
    public static func isTerminalRefreshError(_ code: String) -> Bool {
        ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired",
         "refresh_token_invalidated", "refresh_token_reused"].contains(code)
    }
}

/// Reading error bodies; OpenAI's may have no `error` object (`{"detail":"..."}`).
public enum ChatGPTErrors {
    /// `error.code` of an API body when it matches `^[a-z0-9_]{1,80}$`; nil for anything else, `detail` bodies
    /// included.
    public static func code(in body: String) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any],
              let error = object["error"] as? [String: Any], let code = error["code"] as? String else { return nil }
        return valid(code)
    }

    /// The same for the token endpoint, whose OAuth errors are `{"error":"invalid_grant"}` (a string); an `error`
    /// object's `code` is read too.
    public static func oauthCode(in body: String) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any] else { return nil }
        if let text = object["error"] as? String { return valid(text) }
        return code(in: body)
    }

    static func valid(_ code: String) -> String? {
        let bytes = Array(code.utf8)
        guard (1...80).contains(bytes.count),
              bytes.allSatisfy({ ($0 >= 0x61 && $0 <= 0x7A) || ($0 >= 0x30 && $0 <= 0x39) || $0 == 0x5F }) else {
            return nil
        }
        return code
    }
}

/// One entry of `GET /v1/models`.
public struct ChatGPTModel: Sendable, Hashable {
    public var slug: String
    public var displayName: String
    public var visibility: String?

    public init(slug: String, displayName: String, visibility: String?) {
        self.slug = slug
        self.displayName = displayName
        self.visibility = visibility
    }

    /// `visibility == "list"`: the entries the picker may show.
    public var isListed: Bool { visibility == "list" }

    /// The server only takes `^[a-z0-9][a-z0-9._-]{0,63}$` as the model.
    public var hasValidSlug: Bool {
        let bytes = Array(slug.utf8)
        guard (1...64).contains(bytes.count), let first = bytes.first,
              (first >= 0x61 && first <= 0x7A) || (first >= 0x30 && first <= 0x39) else { return false }
        return bytes.allSatisfy { ($0 >= 0x61 && $0 <= 0x7A) || ($0 >= 0x30 && $0 <= 0x39) || $0 == 0x2E || $0 == 0x5F || $0 == 0x2D }
    }
}

public enum ChatGPTModels {
    /// `{"models":[{"slug","display_name","visibility"}]}`; an entry without a slug is skipped, a missing
    /// `display_name` falls back to the slug. All entries come back; use `pickable` for the picker.
    public static func decode(_ data: Data) throws -> [ChatGPTModel] {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = object["models"] as? [Any] else {
            throw ChatGPTTokenError.missingField("models")
        }
        return list.compactMap { item in
            guard let entry = item as? [String: Any], let slug = entry["slug"] as? String, !slug.isEmpty else { return nil }
            let name = (entry["display_name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? slug
            return ChatGPTModel(slug: slug, displayName: name, visibility: entry["visibility"] as? String)
        }
    }

    /// Listed entries whose slug the server accepts: what the picker shows (`displayName`) and sends (`slug`).
    public static func pickable(_ models: [ChatGPTModel]) -> [ChatGPTModel] {
        models.filter { $0.isListed && $0.hasValidSlug }
    }
}
