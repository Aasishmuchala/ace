import Foundation
import Testing
@testable import ACEKit

@Suite("Google credential")
struct GoogleCredentialTests {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let both = [GoogleLinks.readScope, GoogleLinks.composeScope]

    func jwt(_ payload: [String: Any]) -> String {
        func b64(_ d: Data) -> String {
            d.base64EncodedString().replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        let head = b64(Data(#"{"alg":"RS256"}"#.utf8))
        let body = b64((try? JSONSerialization.data(withJSONObject: payload)) ?? Data())
        return "\(head).\(body).sig"
    }

    func answer(_ json: String) throws -> GoogleTokenAnswer { try GoogleTokenAnswer.decode(Data(json.utf8)) }

    func credential(expiresIn: TimeInterval = 3600, scopes: [String]? = nil) -> GoogleCredential {
        GoogleCredential(refreshToken: "rt", accessToken: "at", expiresAt: now.addingTimeInterval(expiresIn),
                         email: "owner@example.com", scopes: scopes ?? both)
    }

    @Test func decodesAnAnswer() throws {
        let a = try answer(#"{"access_token":"at","expires_in":3599,"refresh_token":"rt","scope":"openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose","token_type":"Bearer","id_token":"x.y.z"}"#)
        #expect(a.accessToken == "at")
        #expect(a.refreshToken == "rt")
        #expect(a.expiresIn == 3599)
        #expect(a.scopes.count == 4)
        #expect(a.hasBothMailScopes)
    }

    @Test func answerLackingCompose() throws {
        let a = try answer(#"{"access_token":"at","expires_in":3599,"refresh_token":"rt","scope":"openid email https://www.googleapis.com/auth/gmail.readonly"}"#)
        #expect(!a.hasBothMailScopes)
    }

    @Test func answerLackingReadonly() throws {
        let a = try answer(#"{"access_token":"at","scope":"https://www.googleapis.com/auth/gmail.compose"}"#)
        #expect(!a.hasBothMailScopes)
    }

    @Test func answerWithNoScopeHasNoMailScopes() throws {
        let a = try answer(#"{"access_token":"at"}"#)
        #expect(a.scopes.isEmpty)
        #expect(!a.hasBothMailScopes)
        #expect(a.expiresIn == 3600)
    }

    @Test func answerWithoutAccessTokenThrows() {
        #expect(throws: GoogleTokenError.missingField("access_token")) { try answer(#"{"refresh_token":"rt"}"#) }
        #expect(throws: GoogleTokenError.missingField("body")) { try answer("nope") }
    }

    @Test func exchangeNeedsARefreshToken() throws {
        let a = try answer(#"{"access_token":"at","scope":"openid"}"#)
        #expect(throws: GoogleTokenError.missingField("refresh_token")) { try GoogleCredential(exchange: a, now: now) }
    }

    @Test func exchangeBuildsACredentialWithTheEmail() throws {
        let token = jwt(["email": "owner@example.com", "sub": "1"])
        let a = GoogleTokenAnswer(accessToken: "at", refreshToken: "rt", idToken: token, scopes: both, expiresIn: 3599)
        let c = try GoogleCredential(exchange: a, now: now)
        #expect(c.email == "owner@example.com")
        #expect(c.refreshToken == "rt")
        #expect(c.expiresAt == now.addingTimeInterval(3599))
        #expect(c.hasBothMailScopes)
    }

    @Test func bothMailScopes() {
        #expect(credential().hasBothMailScopes)
        #expect(!credential(scopes: ["openid", "email"]).hasBothMailScopes)
        #expect(!credential(scopes: [GoogleLinks.readScope]).hasBothMailScopes)
    }

    @Test func needsRefreshUnder300Seconds() {
        #expect(!credential(expiresIn: 3600).needsRefresh(now: now))
        #expect(!credential(expiresIn: 301).needsRefresh(now: now))
        #expect(credential(expiresIn: 299).needsRefresh(now: now))
        #expect(credential(expiresIn: 300).needsRefresh(now: now) == false)
        #expect(credential(expiresIn: -10).needsRefresh(now: now))
    }

    @Test func refreshKeepsTheOldRefreshToken() {
        let a = GoogleTokenAnswer(accessToken: "at2", scopes: both, expiresIn: 3599)
        let next = credential(expiresIn: 10).refreshed(with: a, now: now)
        #expect(next.accessToken == "at2")
        #expect(next.refreshToken == "rt")
        #expect(next.expiresAt == now.addingTimeInterval(3599))
        #expect(next.email == "owner@example.com")
    }

    @Test func refreshTakesANewRefreshTokenWhenGiven() {
        let a = GoogleTokenAnswer(accessToken: "at2", refreshToken: "rt2", scopes: [], expiresIn: 100)
        let next = credential().refreshed(with: a, now: now)
        #expect(next.refreshToken == "rt2")
        #expect(next.scopes == both)
    }

    @Test func emailFromIDToken() {
        #expect(GoogleCredential.email(fromIDToken: jwt(["email": "owner@example.com"])) == "owner@example.com")
        #expect(GoogleCredential.email(fromIDToken: jwt(["sub": "1"])) == nil)
        #expect(GoogleCredential.email(fromIDToken: jwt(["email": ""])) == nil)
        #expect(GoogleCredential.email(fromIDToken: "not-a-token") == nil)
    }

    @Test func onlyInvalidGrantIsTerminal() {
        #expect(GoogleRefreshError.isTerminal(code: "invalid_grant"))
        for other in ["invalid_request", "invalid_client", "temporarily_unavailable", "", "INVALID_GRANT"] {
            #expect(!GoogleRefreshError.isTerminal(code: other))
        }
    }

    @Test func codableRoundTrip() throws {
        let c = credential()
        let back = try JSONDecoder().decode(GoogleCredential.self, from: JSONEncoder().encode(c))
        #expect(back == c)
    }
}
