import Foundation
import Testing
@testable import ACEKit

@Suite("Deep links")
struct DeepLinkTests {
    func parse(_ s: String) -> DeepLink? {
        DeepLink.parse(URL(string: s)!)
    }

    @Test("ace://voice opens voice mode; a query is ignored")
    func voice() {
        #expect(parse("ace://voice") == .voice)
        #expect(parse("ace://voice?from=siri&x=1") == .voice)
    }

    @Test("ace://voice with any path is refused")
    func voicePath() {
        #expect(parse("ace://voice/") == nil)
        #expect(parse("ace://voice/now") == nil)
    }

    @Test("scheme and host are compared without case")
    func caseInsensitive() {
        #expect(parse("ACE://VOICE") == .voice)
        #expect(parse("Ace://Open/today") == .open(.today))
        #expect(parse("ace://X/shortcut/cancel") == .shortcut(status: .cancel, text: nil))
    }

    @Test("ace://open/<screen> names each of the four screens")
    func open() {
        for screen in ScreenName.allCases {
            #expect(parse("ace://open/\(screen.rawValue)") == .open(screen))
        }
    }

    @Test("ace://open with no screen, an unknown screen or extra parts is refused")
    func openRefused() {
        for s in ["ace://open", "ace://open/", "ace://open/settings", "ace://open/today/x", "ace://open/today/"] {
            #expect(parse(s) == nil, "\(s)")
        }
    }

    @Test("a finished Shortcut carries its result, percent-decoded")
    func shortcutOK() {
        #expect(parse("ace://x/shortcut/ok?result=Focus%20on%2C%2090%20min")
            == .shortcut(status: .ok, text: "Focus on, 90 min"))
        #expect(parse("ace://x/shortcut/ok") == .shortcut(status: .ok, text: nil))
        #expect(parse("ace://x/shortcut/ok?errorMessage=ignored") == .shortcut(status: .ok, text: nil))
    }

    @Test("a failed Shortcut carries its errorMessage; a cancelled one carries nothing")
    func shortcutErrorAndCancel() {
        #expect(parse("ace://x/shortcut/error?errorMessage=Not%20found")
            == .shortcut(status: .error, text: "Not found"))
        #expect(parse("ace://x/shortcut/error?result=ignored") == .shortcut(status: .error, text: nil))
        #expect(parse("ace://x/shortcut/cancel?result=x") == .shortcut(status: .cancel, text: nil))
    }

    @Test("a Shortcut's text is cut to 500 characters")
    func shortcutCut() {
        let long = String(repeating: "a", count: 700)
        guard case .shortcut(_, let text) = parse("ace://x/shortcut/ok?result=\(long)") else {
            Issue.record("expected a shortcut link"); return
        }
        #expect(text?.count == 500)
    }

    @Test("other schemes, hosts and shortcut paths are refused")
    func refused() {
        for s in ["https://voice", "acex://voice", "ace://", "ace://brief", "ace://x/shortcut/done",
                  "ace://x/shortcut", "ace://x/other/ok", "ace://x/shortcut/ok/more", "ace://y/shortcut/ok",
                  "ace://user@voice", "ace://voice:80"] {
            #expect(parse(s) == nil, "\(s)")
        }
    }

    @Test("the outcome sentences of a Shortcut coming back")
    func sentences() {
        #expect(ShortcutStatus.ok.sentence(text: nil) == "Shortcut finished.")
        #expect(ShortcutStatus.ok.sentence(text: "  ") == "Shortcut finished.")
        #expect(ShortcutStatus.ok.sentence(text: "Done 3") == "Shortcut finished: Done 3")
        let long = ShortcutStatus.ok.sentence(text: String(repeating: "b", count: 300))
        #expect(long == "Shortcut finished: " + String(repeating: "b", count: 120))
        #expect(ShortcutStatus.cancel.sentence(text: "x") == "Shortcut cancelled.")
        #expect(ShortcutStatus.error.sentence(text: "x") == "The shortcut failed. Check its name in Shortcuts.")
    }
}
