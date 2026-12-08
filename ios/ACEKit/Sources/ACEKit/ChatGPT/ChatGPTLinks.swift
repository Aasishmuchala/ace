import Foundation
import CryptoKit

// The pure rules of "Continue with ChatGPT" (docs/CHATGPT.md "Sign-in" and "Tokens"): the addresses, the PKCE pair,
// the links and form bodies, and the reading of the loopback callback. No network, no storage, no logging.

/// The two bases OpenAI's addresses hang from; tests and the stand-in use their own.
public struct ChatGPTConfig: Sendable, Hashable {
    public var authBase: URL
    public var apiBase: URL

    public init(authBase: URL, apiBase: URL) {
        self.authBase = authBase
        self.apiBase = apiBase
    }

    public static let production = ChatGPTConfig(authBase: URL(string: "https://auth.openai.com")!,
                                                 apiBase: URL(string: "https://api.openai.com")!)

    /// `authBase` without a trailing slash: the `iss` an ID token must carry.
    public var issuer: String { Self.trimmed(authBase) }
    public var authorizeURL: URL { endpoint(authBase, "/api/accounts/authorize") }
    public var tokenURL: URL { endpoint(authBase, "/api/accounts/oauth/token") }
    public var revokeURL: URL { endpoint(authBase, "/api/accounts/oauth/revoke") }
    public var jwksURL: URL { endpoint(authBase, "/.well-known/jwks.json") }
    public var responsesURL: URL { endpoint(apiBase, "/v1/responses") }
    public var modelsURL: URL { endpoint(apiBase, "/v1/models") }

    static func trimmed(_ url: URL) -> String {
        var s = url.absoluteString
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }

    private func endpoint(_ base: URL, _ path: String) -> URL {
        URL(string: Self.trimmed(base) + path) ?? base
    }
}

/// PKCE (S256): a verifier from random bytes and its challenge.
public enum PKCE {
    /// base64url, no padding, of `bytes` (32 random bytes give 43 characters).
    public static func verifier(from bytes: Data) -> String {
        base64URL(bytes)
    }

    /// base64url, no padding, of the SHA-256 of the verifier's UTF-8 text.
    public static func challenge(for verifier: String) -> String {
        base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }
}

/// base64url without padding.
func base64URL(_ data: Data) -> String {
    data.base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}

/// Reads base64url with or without padding.
func base64URLDecode(_ text: String) -> Data? {
    var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    switch s.count % 4 {
    case 0: break
    case 2: s += "=="
    case 3: s += "="
    default: return nil
    }
    return Data(base64Encoded: s)
}

/// The authorize link and the form bodies for the token and revoke addresses.
public enum ChatGPTLinks {
    public static let dynamicClientID = "dynamic_agent_client"
    public static let agentName = "ACE"
    public static let scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
    public static let resource = "https://api.openai.com/v1"
    /// The scope that turns ChatGPT plan use on.
    public static let planScope = "chatgpt.tokens.use.direct"

    /// Everything except `A-Z a-z 0-9 - . _ ~` becomes `%XX` (upper-case hex, UTF-8); a space is `%20`.
    public static func encode(_ value: String) -> String {
        let hex = Array("0123456789ABCDEF")
        var out = ""
        for byte in value.utf8 {
            switch byte {
            case 0x41...0x5A, 0x61...0x7A, 0x30...0x39, 0x2D, 0x2E, 0x5F, 0x7E:
                out.unicodeScalars.append(Unicode.Scalar(byte))
            default:
                out.append("%")
                out.append(hex[Int(byte >> 4)])
                out.append(hex[Int(byte & 0x0F)])
            }
        }
        return out
    }

    public static func redirectURI(port: Int) -> String { "http://127.0.0.1:\(port)/auth/callback" }

    /// The system browser's address. `clientID` nil is the first sign-in (dynamic registration, with the app's name);
    /// later sign-ins pass the issued id, and may pass the kept ID token and its email. `promptConsent` is the
    /// "plan use is off" repeat: the same link with `prompt=consent` after `login_hint`.
    public static func authorize(config: ChatGPTConfig, clientID: String?, hostID: String, port: Int, state: String,
                                 nonce: String, challenge: String, idTokenHint: String? = nil,
                                 loginHint: String? = nil, promptConsent: Bool = false) -> URL {
        var pairs: [(String, String)] = [("client_id", clientID ?? dynamicClientID)]
        if clientID == nil { pairs.append(("agent_name_hint", agentName)) }
        pairs.append(("ext_agent_host_id", hostID))
        if let idTokenHint { pairs.append(("id_token_hint", idTokenHint)) }
        if let loginHint { pairs.append(("login_hint", loginHint)) }
        if promptConsent { pairs.append(("prompt", "consent")) }
        pairs += [("response_type", "code"), ("redirect_uri", redirectURI(port: port)), ("scope", scope),
                  ("resource", resource), ("state", state), ("nonce", nonce),
                  ("code_challenge_method", "S256"), ("code_challenge", challenge)]
        return URL(string: config.authorizeURL.absoluteString + "?" + form(pairs)) ?? config.authorizeURL
    }

    /// `grant_type=authorization_code`, `client_id`, `code`, `code_verifier`, `redirect_uri`, `resource`.
    public static func exchangeBody(clientID: String, code: String, verifier: String, port: Int) -> String {
        form([("grant_type", "authorization_code"), ("client_id", clientID), ("code", code),
              ("code_verifier", verifier), ("redirect_uri", redirectURI(port: port)), ("resource", resource)])
    }

    /// `grant_type=refresh_token`, `client_id` (the issued one), `refresh_token`, `resource`; no `scope`.
    public static func refreshBody(clientID: String, refreshToken: String) -> String {
        form([("grant_type", "refresh_token"), ("client_id", clientID), ("refresh_token", refreshToken),
              ("resource", resource)])
    }

    /// `token`, `token_type_hint=refresh_token`, `client_id`.
    public static func revokeBody(clientID: String, refreshToken: String) -> String {
        form([("token", refreshToken), ("token_type_hint", "refresh_token"), ("client_id", clientID)])
    }

    static func form(_ pairs: [(String, String)]) -> String {
        pairs.map { "\(encode($0.0))=\(encode($0.1))" }.joined(separator: "&")
    }
}

/// What the loopback listener's request line means.
public enum ChatGPTCallback: Sendable, Hashable {
    /// A code for this attempt; `clientID` is the issued id (new registrations), `scopes` what the callback granted.
    case code(String, clientID: String?, scopes: [String])
    /// `error=access_denied` with the right state: he declined; do not exchange anything.
    case denied
    case stateMismatch
    case wrongPath
    case malformed

    /// `target` is the request target of the listener's `GET` line (`/auth/callback?code=...&state=...`); a full
    /// address is accepted too. The path must be exactly `/auth/callback`; `state` is compared before any other
    /// value is trusted.
    public static func parse(target: String, expectedState: String) -> ChatGPTCallback {
        var rest = Substring(target)
        if let r = rest.range(of: "://") {
            guard let slash = rest[r.upperBound...].firstIndex(of: "/") else { return .wrongPath }
            rest = rest[slash...]
        }
        if let hash = rest.firstIndex(of: "#") { rest = rest[..<hash] }
        let path: Substring
        let query: Substring
        if let q = rest.firstIndex(of: "?") {
            path = rest[..<q]
            query = rest[rest.index(after: q)...]
        } else {
            path = rest
            query = ""
        }
        guard path == "/auth/callback" else { return .wrongPath }

        var values: [String: String] = [:]
        for part in query.split(separator: "&", omittingEmptySubsequences: true) {
            let pieces = part.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard let name = decode(String(pieces[0])) else { return .malformed }
            let raw = pieces.count > 1 ? String(pieces[1]) : ""
            guard let value = decode(raw) else { return .malformed }
            if values[name] == nil { values[name] = value }
        }
        guard let state = values["state"], !state.isEmpty, state == expectedState else { return .stateMismatch }
        if let error = values["error"] { return error == "access_denied" ? .denied : .malformed }
        guard let code = values["code"], !code.isEmpty else { return .malformed }
        let scopes = (values["scope"] ?? "")
            .split(whereSeparator: { $0 == " " || $0 == "+" }).map(String.init)
        let issued = values["client_id"].flatMap { $0.isEmpty ? nil : $0 }
        return .code(code, clientID: issued, scopes: scopes)
    }

    /// True only when the list holds `chatgpt.tokens.use.direct`.
    public static func hasPlanScope(_ scopes: [String]) -> Bool {
        scopes.contains(ChatGPTLinks.planScope)
    }

    /// Percent-decoding of a query piece; `+` is a space. Nil when the bytes are not valid UTF-8 or a `%` is bad.
    private static func decode(_ raw: String) -> String? {
        var bytes: [UInt8] = []
        let input = Array(raw.utf8)
        var i = 0
        while i < input.count {
            let b = input[i]
            if b == 0x25 {
                guard i + 2 < input.count, let h = hexValue(input[i + 1]), let l = hexValue(input[i + 2]) else {
                    return nil
                }
                bytes.append(UInt8(h * 16 + l))
                i += 3
            } else if b == 0x2B {
                bytes.append(0x20)
                i += 1
            } else {
                bytes.append(b)
                i += 1
            }
        }
        return String(bytes: bytes, encoding: .utf8)
    }

    private static func hexValue(_ b: UInt8) -> Int? {
        switch b {
        case 0x30...0x39: return Int(b) - 0x30
        case 0x41...0x46: return Int(b) - 0x41 + 10
        case 0x61...0x66: return Int(b) - 0x61 + 10
        default: return nil
        }
    }
}
