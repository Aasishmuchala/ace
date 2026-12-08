import Foundation
import Testing
@testable import ACEKit

@Suite struct ShareTextTests {
    private func url(_ s: String) -> URL { URL(string: s)! }

    @Test func neither() {
        #expect(ShareText.title(text: nil, url: nil) == nil)
        #expect(ShareText.title(text: "  \n \n", url: nil) == nil)
    }
    @Test func textOnlyFirstLine() {
        #expect(ShareText.title(text: "\n\n  Call the bank  \nsecond", url: nil) == "Call the bank")
    }
    @Test func linkOnly() {
        #expect(ShareText.title(text: nil, url: url("https://www.example.com/a/b/?x=1#frag")) == "Read example.com/a/b")
    }
    @Test func linkOnlyNoPath() {
        #expect(ShareText.title(text: "", url: url("https://example.com/")) == "Read example.com")
        #expect(ShareText.title(text: nil, url: url("https://example.com")) == "Read example.com")
    }
    @Test func textAndLink() {
        #expect(ShareText.title(text: "Great read\nmore", url: url("https://www.example.com/a/b")) == "Great read · example.com")
    }
    @Test func separatorIsMiddleDot() throws {
        let t = try #require(ShareText.title(text: "x", url: url("https://a.com")))
        #expect(t.unicodeScalars.contains("\u{00B7}"))
        #expect(t == "x \u{00B7} a.com")
    }
    @Test func wwwOnlyLeading() {
        #expect(ShareText.title(text: nil, url: url("https://news.www.example.com")) == "Read news.www.example.com")
    }
    @Test func linkWithoutHostIsIgnored() {
        #expect(ShareText.title(text: "Hi", url: url("mailto:a@b.com")) == "Hi")
        #expect(ShareText.title(text: nil, url: url("mailto:a@b.com")) == nil)
    }
    @Test func clipLongText() throws {
        let long = String(repeating: "a", count: 300)
        let t = try #require(ShareText.title(text: long, url: nil))
        #expect(t.count == 140)
        #expect(t.hasSuffix("…"))
        #expect(t.dropLast() == Substring(String(repeating: "a", count: 139)))
    }
    @Test func exactly140NotClipped() {
        let s = String(repeating: "b", count: 140)
        #expect(ShareText.title(text: s, url: nil) == s)
    }
    @Test func clipLongLink() throws {
        let t = try #require(ShareText.title(text: nil, url: url("https://example.com/" + String(repeating: "p", count: 200))))
        #expect(t.count == 140)
        #expect(t.hasPrefix("Read example.com/ppp"))
    }
}
