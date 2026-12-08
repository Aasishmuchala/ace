import Foundation
import Testing
@testable import ACEKit

@Suite("Google links")
struct GoogleLinksTests {
    static let id = "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com"
    let client = GoogleClient(id: GoogleLinksTests.id)!

    func query(_ url: URL) -> [(String, String)] {
        let q = url.absoluteString.split(separator: "?", maxSplits: 1)[1]
        return q.split(separator: "&").map { part in
            let kv = part.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            return (String(kv[0]), String(kv[1]))
        }
    }

    func body(_ request: URLRequest) -> String { String(decoding: request.httpBody ?? Data(), as: UTF8.self) }

    @Test func clientIDVector() {
        #expect(client.callbackScheme == "com.googleusercontent.apps.123456789012-abcdefghijklmnopqrstuvwxyz012345")
        #expect(client.redirectURI == "com.googleusercontent.apps.123456789012-abcdefghijklmnopqrstuvwxyz012345:/oauth2redirect")
    }

    @Test func clientIDRejectsOtherShapes() {
        for bad in ["", "abc", "123-abc.apps.googleusercontent.com.evil.com", "abc-def.apps.googleusercontent.com",
                    "123-ABC.apps.googleusercontent.com", "123-.apps.googleusercontent.com",
                    "123-abc.apps.googleusercontent.com\n", " 123-abc.apps.googleusercontent.com",
                    "123-abc.apps.example.com", "-abc.apps.googleusercontent.com"] {
            #expect(GoogleClient(id: bad) == nil, "\(bad)")
        }
        #expect(GoogleClient(id: "1-a.apps.googleusercontent.com") != nil)
    }

    @Test func pkceVectorOfRFC7636() {
        #expect(PKCE.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
                == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    @Test func scopeOrder() {
        #expect(GoogleLinks.scope == "openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose")
    }

    @Test func authorizeAddressAndParameters() {
        let url = GoogleLinks.authorizeURL(client: client, state: "st", challenge: "ch")
        #expect(url.absoluteString.hasPrefix("https://accounts.google.com/o/oauth2/v2/auth?client_id=123456789012-"))
        let pairs = query(url)
        #expect(pairs.map(\.0) == ["client_id", "redirect_uri", "response_type", "scope", "state", "code_challenge",
                                   "code_challenge_method", "access_type", "prompt"])
        let dict = Dictionary(uniqueKeysWithValues: pairs)
        #expect(dict["response_type"] == "code")
        #expect(dict["code_challenge_method"] == "S256")
        #expect(dict["code_challenge"] == "ch")
        #expect(dict["state"] == "st")
        #expect(dict["client_id"] == GoogleLinksTests.id)
    }

    @Test func authorizeEncodesRedirectAndScopeInOrder() {
        let url = GoogleLinks.authorizeURL(client: client, state: "st", challenge: "ch")
        let dict = Dictionary(uniqueKeysWithValues: query(url))
        #expect(dict["redirect_uri"] == "com.googleusercontent.apps.123456789012-abcdefghijklmnopqrstuvwxyz012345%3A%2Foauth2redirect")
        #expect(dict["scope"] == "openid%20email%20https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fgmail.readonly%20https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fgmail.compose")
    }

    @Test func authorizeUsesAGivenBase() {
        let url = GoogleLinks.authorizeURL(client: client, state: "s", challenge: "c",
                                           base: URL(string: "http://127.0.0.1:4392/")!)
        #expect(url.absoluteString.hasPrefix("http://127.0.0.1:4392/o/oauth2/v2/auth?"))
    }

    @Test func exchangeRequestShape() {
        let r = GoogleLinks.exchangeRequest(client: client, code: "4/0abc d", verifier: "ver")
        #expect(r.httpMethod == "POST")
        #expect(r.url?.absoluteString == "https://oauth2.googleapis.com/token")
        #expect(r.value(forHTTPHeaderField: "Content-Type") == "application/x-www-form-urlencoded")
        let b = body(r)
        #expect(b.hasPrefix("grant_type=authorization_code&client_id=123456789012-"))
        #expect(b.contains("&code=4%2F0abc%20d&code_verifier=ver&redirect_uri=com.googleusercontent.apps."))
        #expect(b.hasSuffix("%3A%2Foauth2redirect"))
    }

    @Test func refreshRequestShape() {
        let r = GoogleLinks.refreshRequest(client: client, refreshToken: "rt-1")
        #expect(r.httpMethod == "POST")
        #expect(r.url?.absoluteString == "https://oauth2.googleapis.com/token")
        #expect(body(r) == "grant_type=refresh_token&client_id=\(GoogleLinksTests.id)&refresh_token=rt-1")
    }

    @Test func revokeRequestShape() {
        let r = GoogleLinks.revokeRequest(token: "a/b")
        #expect(r.httpMethod == "POST")
        #expect(r.url?.absoluteString == "https://oauth2.googleapis.com/revoke")
        #expect(r.value(forHTTPHeaderField: "Content-Type") == "application/x-www-form-urlencoded")
        #expect(body(r) == "token=a%2Fb")
    }

    @Test func requestsUseAGivenBaseAndNeverASecret() {
        let base = URL(string: "http://127.0.0.1:4392")!
        let all = [GoogleLinks.exchangeRequest(client: client, code: "c", verifier: "v", base: base),
                   GoogleLinks.refreshRequest(client: client, refreshToken: "r", base: base),
                   GoogleLinks.revokeRequest(token: "t", base: base)]
        #expect(all.map { $0.url?.absoluteString } == ["http://127.0.0.1:4392/token", "http://127.0.0.1:4392/token",
                                                      "http://127.0.0.1:4392/revoke"])
        for r in all { #expect(!body(r).contains("secret")) }
        #expect(!GoogleLinks.authorizeURL(client: client, state: "s", challenge: "c").absoluteString.contains("secret"))
    }
}
