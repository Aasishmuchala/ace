import Foundation
import Testing
@testable import ACEKit

@Suite struct DeviceLinksTests {
    @Test func encodeExample() {
        #expect(DeviceLinks.encode("café ₹500 + tax!") == "caf%C3%A9%20%E2%82%B9500%20%2B%20tax%21")
    }
    @Test func encodeKeepsUnreserved() {
        #expect(DeviceLinks.encode("AZaz09-._~") == "AZaz09-._~")
    }
    @Test func encodeSpecials() {
        #expect(DeviceLinks.encode(" +&=/?#%") == "%20%2B%26%3D%2F%3F%23%25")
    }
    @Test func encodeUpperCaseHex() {
        #expect(DeviceLinks.encode("\u{7F}\n") == "%7F%0A")
    }
    @Test func encodeEmpty() { #expect(DeviceLinks.encode("") == "") }

    @Test func telGood() {
        #expect(DeviceLinks.tel("919812345678")?.absoluteString == "tel:+919812345678")
    }
    @Test func telBounds() {
        #expect(DeviceLinks.tel("1234567") == nil)
        #expect(DeviceLinks.tel("12345678")?.absoluteString == "tel:+12345678")
        #expect(DeviceLinks.tel("123456789012345")?.absoluteString == "tel:+123456789012345")
        #expect(DeviceLinks.tel("1234567890123456") == nil)
    }
    @Test func telRejectsNonDigits() {
        #expect(DeviceLinks.tel("+919812345678") == nil)
        #expect(DeviceLinks.tel("98123 45678") == nil)
        #expect(DeviceLinks.tel("9812345678a") == nil)
        #expect(DeviceLinks.tel("") == nil)
    }
    @Test func telRejectsNonAsciiDigits() {
        #expect(DeviceLinks.tel("٩٨١٢٣٤٥٦٧٨") == nil)
    }

    @Test func mailto() {
        let url = DeviceLinks.mailto(subject: "Render farm quote", body: "Hi Arun, can you send the quote?")
        #expect(url?.absoluteString == "mailto:?subject=Render%20farm%20quote&body=Hi%20Arun%2C%20can%20you%20send%20the%20quote%3F")
    }
    @Test func mailtoEncodesAmpersandInBody() {
        #expect(DeviceLinks.mailto(subject: "a&b", body: "x=1")?.absoluteString == "mailto:?subject=a%26b&body=x%3D1")
    }

    @Test func gmailCompose() {
        let url = DeviceLinks.gmailCompose(subject: "Render farm quote", body: "Hi Arun, can you send the quote?")
        #expect(url?.absoluteString == "googlegmail://co?subject=Render%20farm%20quote&body=Hi%20Arun%2C%20can%20you%20send%20the%20quote%3F")
    }
    @Test func gmailComposeSharesItsQueryWithMailto() {
        for (s, b) in [("Render farm quote", "Hi Arun"), ("a&b", "x=1\nline 2 caf\u{E9}")] {
            let gmail = DeviceLinks.gmailCompose(subject: s, body: b)?.absoluteString
            let mail = DeviceLinks.mailto(subject: s, body: b)?.absoluteString
            #expect(gmail?.hasPrefix("googlegmail://co?") == true)
            #expect(gmail?.dropFirst("googlegmail://co?".count) == mail?.dropFirst("mailto:?".count))
        }
    }

    @Test func maps() {
        #expect(DeviceLinks.maps(query: "Banyan Residences, Whitefield")?.absoluteString
                == "https://maps.apple.com/?q=Banyan%20Residences%2C%20Whitefield")
    }
    @Test func mapsEmpty() {
        #expect(DeviceLinks.maps(query: "") == nil)
        #expect(DeviceLinks.maps(query: "  ") == nil)
    }

    @Test func shortcutNoInput() {
        let expected = "shortcuts://x-callback-url/run-shortcut?name=Focus%3A%20Deep%20Work"
            + "&x-success=ace%3A%2F%2Fx%2Fshortcut%2Fok&x-cancel=ace%3A%2F%2Fx%2Fshortcut%2Fcancel"
            + "&x-error=ace%3A%2F%2Fx%2Fshortcut%2Ferror"
        #expect(DeviceLinks.shortcut(name: "Focus: Deep Work", input: nil)?.absoluteString == expected)
    }
    @Test func shortcutWithInput() {
        let expected = "shortcuts://x-callback-url/run-shortcut?name=Focus&input=text&text=90%20min"
            + "&x-success=ace%3A%2F%2Fx%2Fshortcut%2Fok&x-cancel=ace%3A%2F%2Fx%2Fshortcut%2Fcancel"
            + "&x-error=ace%3A%2F%2Fx%2Fshortcut%2Ferror"
        #expect(DeviceLinks.shortcut(name: "Focus", input: "90 min")?.absoluteString == expected)
    }
    @Test func shortcutEmptyName() {
        #expect(DeviceLinks.shortcut(name: "", input: nil) == nil)
        #expect(DeviceLinks.shortcut(name: " \n", input: "x") == nil)
    }
    @Test func shortcutCallbacksComeBackAsDeepLinks() throws {
        let url = try #require(DeviceLinks.shortcut(name: "A", input: nil))
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let ok = try #require(items.first { $0.name == "x-success" }?.value)
        #expect(ok == "ace://x/shortcut/ok")
        #expect(DeepLink.parse(try #require(URL(string: ok))) == .shortcut(status: .ok, text: nil))
    }
}
