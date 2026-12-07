import XCTest
@testable import ACEKit

final class VoiceCommandTests: XCTestCase {
    private let buttons: [VoiceTurn.Button] = [
        .init(id: "a", label: "Send it", voice: true),
        .init(id: "b", label: "Not now", voice: false),
        .init(id: "c", label: "Send it", voice: true),
        .init(id: "d", label: "", voice: true),
        .init(id: "e", label: "Mark done", voice: true),
    ]

    func testExactMatch() { XCTAssertEqual(VoiceCommand.match("Send it", buttons), "a") }
    func testCaseInsensitive() { XCTAssertEqual(VoiceCommand.match("SEND IT", buttons), "a") }
    func testPunctuationIgnored() { XCTAssertEqual(VoiceCommand.match("Send it.", buttons), "a") }
    func testSpacesCollapsedAndTrimmed() { XCTAssertEqual(VoiceCommand.match("  mark   done  ", buttons), "e") }
    func testFirstMatchWins() { XCTAssertEqual(VoiceCommand.match("send it", buttons), "a") }
    func testNonVoiceButtonNeverMatches() { XCTAssertNil(VoiceCommand.match("not now", buttons)) }
    func testEmptyUtteranceNil() { XCTAssertNil(VoiceCommand.match("", buttons)) }
    func testPunctuationOnlyUtteranceNil() { XCTAssertNil(VoiceCommand.match("...", buttons)) }
    func testEmptyLabelNeverMatches() { XCTAssertNil(VoiceCommand.match("  ", buttons)) }
    func testPartialDoesNotMatch() { XCTAssertNil(VoiceCommand.match("send", buttons)) }
    func testLabelNormalisedToo() {
        let b = [VoiceTurn.Button(id: "x", label: "Add  Reminder!", voice: true)]
        XCTAssertEqual(VoiceCommand.match("add reminder", b), "x")
    }
    func testNoButtons() { XCTAssertNil(VoiceCommand.match("send it", [])) }
    func testDigitsKept() {
        let b = [VoiceTurn.Button(id: "x", label: "Call 2", voice: true)]
        XCTAssertEqual(VoiceCommand.match("call 2", b), "x")
        XCTAssertNil(VoiceCommand.match("call", b))
    }
}
