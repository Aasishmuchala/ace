import Foundation
import Testing
@testable import ACEKit

@Suite("Google callback")
struct GoogleCallbackTests {
    let client = GoogleClient(id: "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com")!
    var base: String { client.redirectURI }

    func parse(_ text: String, state: String = "st") -> GoogleCallback {
        GoogleCallback.parse(URL(string: text)!, client: client, state: state)
    }

    @Test func codeWithRightState() {
        #expect(parse("\(base)?state=st&code=4%2F0AbC&scope=openid") == .code("4/0AbC"))
    }
    @Test func cancelled() {
        #expect(parse("\(base)?error=access_denied&state=st") == .cancelled)
    }
    @Test func cancelledWithAnotherStateFails() {
        #expect(parse("\(base)?error=access_denied&state=other") == .failed)
    }
    @Test func anotherState() {
        #expect(parse("\(base)?state=other&code=abc") == .failed)
    }
    @Test func missingState() {
        #expect(parse("\(base)?code=abc") == .failed)
    }
    @Test func emptyState() {
        #expect(parse("\(base)?state=&code=abc", state: "") == .failed)
    }
    @Test func wrongScheme() {
        #expect(parse("com.example.app:/oauth2redirect?state=st&code=abc") == .failed)
        #expect(parse("https://example.com/oauth2redirect?state=st&code=abc") == .failed)
    }
    @Test func wrongPath() {
        #expect(parse("\(client.callbackScheme):/other?state=st&code=abc") == .failed)
    }
    @Test func noCode() {
        #expect(parse("\(base)?state=st") == .failed)
        #expect(parse("\(base)?state=st&code=") == .failed)
    }
    @Test func otherError() {
        #expect(parse("\(base)?error=invalid_scope&state=st") == .failed)
    }
    @Test func firstValueWins() {
        #expect(parse("\(base)?state=st&code=one&code=two") == .code("one"))
    }
}
