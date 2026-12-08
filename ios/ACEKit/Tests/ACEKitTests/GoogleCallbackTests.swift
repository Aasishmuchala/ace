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

    // T61b: the fragment is read too.
    let r = "com.googleusercontent.apps.123456789012-abcdefghijklmnopqrstuvwxyz012345:/oauth2redirect"
    @Test func vector1() {
        #expect(parse(r + "?state=S1&code=4%2Fabc", state: "S1") == .code("4/abc"))
    }
    @Test func vector2() {
        #expect(parse(r + "#state=S1&code=4%2Fabc", state: "S1") == .code("4/abc"))
    }
    @Test func vector3() {
        #expect(parse(r + "?code=4%2Fabc#state=S1", state: "S1") == .code("4/abc"))
    }
    @Test func vector4() {
        #expect(parse(r + "?state=S1#code=4%2Fabc&scope=x", state: "S1") == .code("4/abc"))
    }
    @Test func vector5() {
        #expect(parse(r + "?state=S1&code=q#code=f", state: "S1") == .code("q"))
    }
    @Test func vector6() {
        #expect(parse(r + "?state=S1&error=access_denied", state: "S1") == .cancelled)
    }
    @Test func vector7() {
        #expect(parse(r + "#state=S1&error=access_denied", state: "S1") == .cancelled)
    }
    @Test func vector8() {
        #expect(parse(r + "#error=access_denied&state=S1&code=x", state: "S1") == .cancelled)
    }
    @Test func vector9() {
        #expect(parse(r + "?state=S1#error=server_error", state: "S1") == .failed)
    }
    @Test func vector10() {
        #expect(parse(r + "?state=S2#state=S1&code=x", state: "S1") == .failed)
    }
    @Test func vector11() {
        #expect(parse(r + "#state=S2&code=x", state: "S1") == .failed)
    }
    @Test func vector12() {
        #expect(parse(r + "#code=x", state: "S1") == .failed)
    }
    @Test func vector13() {
        #expect(parse(r + "?state=#state=S1&code=x", state: "S1") == .failed)
    }
    @Test func vector14() {
        #expect(parse(r + "#state=S1", state: "S1") == .failed)
    }
    @Test func vector15() {
        #expect(parse(r + "#state=S1&code=", state: "S1") == .failed)
    }
    @Test func vectorOtherScheme() {
        #expect(parse("com.example.app:/oauth2redirect#state=S1&code=x", state: "S1") == .failed)
    }
    @Test func vectorOtherPath() {
        #expect(parse("com.googleusercontent.apps.123456789012-abcdefghijklmnopqrstuvwxyz012345:/other#state=S1&code=x", state: "S1") == .failed)
    }
    @Test func fragmentPlusStaysAndFirstWins() {
        #expect(parse(r + "#state=S1&code=a+b&code=z", state: "S1") == .code("a+b"))
    }
}
