import Foundation

// The pure rules of "Connect Gmail" (STAGE8 4.26): the client id, the reversed-id callback, the authorize link and
// the form-encoded requests for Google's token and revoke addresses. No network, no storage, no logging. The iOS
// client type has no secret, so none is ever sent.

/// The one Google client of the build; made only from an id of the shape Google issues for iOS clients.
public struct GoogleClient: Sendable, Hashable {
    public let id: String

    public init?(id: String) {
        guard id.range(of: #"^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$"#, options: .regularExpression) != nil else {
            return nil
        }
        self.id = id
    }

    /// `com.googleusercontent.apps.` and the part of the id before `.apps`.
    public var callbackScheme: String {
        let head = id.components(separatedBy: ".apps").first ?? id
        return "com.googleusercontent.apps." + head
    }

    /// The callback scheme and `:/oauth2redirect`.
    public var redirectURI: String { callbackScheme + ":/oauth2redirect" }
}

/// The authorize link and the requests for the token and revoke addresses.
public enum GoogleLinks {
    public static let authorizeBase = URL(string: "https://accounts.google.com")!
    public static let tokenBase = URL(string: "https://oauth2.googleapis.com")!

    public static let readScope = "https://www.googleapis.com/auth/gmail.readonly"
    public static let composeScope = "https://www.googleapis.com/auth/gmail.compose"
    /// In this order.
    public static let scopes = ["openid", "email", readScope, composeScope]
    public static var scope: String { scopes.joined(separator: " ") }

    /// The system browser sheet's address: PKCE S256, `access_type=offline` and `prompt=consent` so a refresh token
    /// comes with every sign-in.
    public static func authorizeURL(client: GoogleClient, state: String, challenge: String,
                                    base: URL = authorizeBase) -> URL {
        let pairs: [(String, String)] = [
            ("client_id", client.id), ("redirect_uri", client.redirectURI), ("response_type", "code"),
            ("scope", scope), ("state", state), ("code_challenge", challenge), ("code_challenge_method", "S256"),
            ("access_type", "offline"), ("prompt", "consent")]
        let address = trimmed(base) + "/o/oauth2/v2/auth"
        return URL(string: address + "?" + form(pairs)) ?? base
    }

    /// `grant_type=authorization_code`, `client_id`, `code`, `code_verifier`, `redirect_uri`.
    public static func exchangeRequest(client: GoogleClient, code: String, verifier: String,
                                       base: URL = tokenBase) -> URLRequest {
        post(base, "/token", [("grant_type", "authorization_code"), ("client_id", client.id), ("code", code),
                              ("code_verifier", verifier), ("redirect_uri", client.redirectURI)])
    }

    /// `grant_type=refresh_token`, `client_id`, `refresh_token`.
    public static func refreshRequest(client: GoogleClient, refreshToken: String,
                                      base: URL = tokenBase) -> URLRequest {
        post(base, "/token", [("grant_type", "refresh_token"), ("client_id", client.id),
                              ("refresh_token", refreshToken)])
    }

    /// `token` (a refresh or an access token).
    public static func revokeRequest(token: String, base: URL = tokenBase) -> URLRequest {
        post(base, "/revoke", [("token", token)])
    }

    /// Everything except `A-Z a-z 0-9 - . _ ~` becomes `%XX` (upper-case hex, UTF-8); a space is `%20`.
    static func encode(_ value: String) -> String { ChatGPTLinks.encode(value) }

    static func form(_ pairs: [(String, String)]) -> String {
        pairs.map { "\(encode($0.0))=\(encode($0.1))" }.joined(separator: "&")
    }

    private static func trimmed(_ url: URL) -> String {
        var s = url.absoluteString
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }

    private static func post(_ base: URL, _ path: String, _ pairs: [(String, String)]) -> URLRequest {
        var request = URLRequest(url: URL(string: trimmed(base) + path) ?? base)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(form(pairs).utf8)
        return request
    }
}
