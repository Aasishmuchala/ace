import Foundation

// The token endpoint's answer and the record kept after sign-in. Google's refresh answer carries no new refresh
// token, so the old one stays (STAGE8 4.26).

public enum GoogleTokenError: Error, Sendable, Hashable {
    /// The answer was not JSON or lacked a field the step needs.
    case missingField(String)
}

/// The token endpoint's answer to an exchange or a refresh.
public struct GoogleTokenAnswer: Sendable, Hashable {
    public var accessToken: String
    public var refreshToken: String?
    public var idToken: String?
    public var scopes: [String]
    public var expiresIn: TimeInterval

    public init(accessToken: String, refreshToken: String? = nil, idToken: String? = nil, scopes: [String],
                expiresIn: TimeInterval = 3600) {
        self.accessToken = accessToken
        self.refreshToken = refreshToken
        self.idToken = idToken
        self.scopes = scopes
        self.expiresIn = expiresIn
    }

    public static func decode(_ data: Data) throws -> GoogleTokenAnswer {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw GoogleTokenError.missingField("body")
        }
        guard let access = object["access_token"] as? String, !access.isEmpty else {
            throw GoogleTokenError.missingField("access_token")
        }
        func text(_ key: String) -> String? { (object[key] as? String).flatMap { $0.isEmpty ? nil : $0 } }
        return GoogleTokenAnswer(
            accessToken: access, refreshToken: text("refresh_token"), idToken: text("id_token"),
            scopes: (object["scope"] as? String)?.split(separator: " ").map(String.init) ?? [],
            expiresIn: (object["expires_in"] as? NSNumber)?.doubleValue ?? 3600)
    }

    /// True when the granted `scope` holds both Gmail scopes; if not, the token is revoked at once.
    public var hasBothMailScopes: Bool { GoogleCredential.hasBothMailScopes(scopes) }
}

public struct GoogleCredential: Sendable, Hashable, Codable {
    public var refreshToken: String
    public var accessToken: String
    public var expiresAt: Date
    public var email: String?
    public var scopes: [String]

    public init(refreshToken: String, accessToken: String, expiresAt: Date, email: String?, scopes: [String]) {
        self.refreshToken = refreshToken
        self.accessToken = accessToken
        self.expiresAt = expiresAt
        self.email = email
        self.scopes = scopes
    }

    /// A first credential from the code exchange; the answer must carry a refresh token. The email is read from
    /// the answer's ID token.
    public init(exchange answer: GoogleTokenAnswer, now: Date) throws {
        guard let refresh = answer.refreshToken else { throw GoogleTokenError.missingField("refresh_token") }
        self.init(refreshToken: refresh, accessToken: answer.accessToken,
                  expiresAt: now.addingTimeInterval(answer.expiresIn),
                  email: answer.idToken.flatMap { Self.email(fromIDToken: $0) }, scopes: answer.scopes)
    }

    static func hasBothMailScopes(_ scopes: [String]) -> Bool {
        scopes.contains(GoogleLinks.readScope) && scopes.contains(GoogleLinks.composeScope)
    }

    public var hasBothMailScopes: Bool { Self.hasBothMailScopes(scopes) }

    /// True with under 300 seconds left.
    public func needsRefresh(now: Date) -> Bool {
        expiresAt.timeIntervalSince(now) < 300
    }

    /// After a refresh: the new access token and expiry; the old refresh token stays when the answer has none; the
    /// scopes are the answer's when it lists any.
    public func refreshed(with answer: GoogleTokenAnswer, now: Date) -> GoogleCredential {
        var next = self
        next.accessToken = answer.accessToken
        next.refreshToken = answer.refreshToken ?? refreshToken
        next.expiresAt = now.addingTimeInterval(answer.expiresIn)
        if !answer.scopes.isEmpty { next.scopes = answer.scopes }
        if let id = answer.idToken, let mail = Self.email(fromIDToken: id) { next.email = mail }
        return next
    }

    /// The `email` claim of the token's payload. Decodes only; the token came from Google over TLS in the exchange.
    public static func email(fromIDToken jwt: String) -> String? {
        guard let claims = try? IDToken.claims(jwt), let mail = claims.email, !mail.isEmpty else { return nil }
        return mail
    }
}

public enum GoogleRefreshError {
    /// True for `invalid_grant` only: the credential is deleted. Any other code is a try-again.
    public static func isTerminal(code: String) -> Bool { code == "invalid_grant" }
}
