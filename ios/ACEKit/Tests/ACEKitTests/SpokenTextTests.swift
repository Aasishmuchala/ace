import XCTest
@testable import ACEKit

final class SpokenTextTests: XCTestCase {
    private func button(_ id: String, _ label: String) -> ACEButton {
        ACEButton(id: id, label: label, style: .outline, action: .reply(text: label))
    }
    private func say(_ blocks: [Block], voice: Bool = false) -> String {
        SpokenText.from(blocks, voice: { _ in voice })
    }
    private func say(_ blocks: [Block], voiceIDs: Set<String>) -> String {
        SpokenText.from(blocks, voice: { voiceIDs.contains($0.id) })
    }

    func testNoBlocks() { XCTAssertEqual(say([]), "") }
    func testTextAddsFullStop() { XCTAssertEqual(say([.text("Hello there")]), "Hello there.") }
    func testTextKeepsQuestion() { XCTAssertEqual(say([.text("Ready?")]), "Ready?") }
    func testTextKeepsBang() { XCTAssertEqual(say([.text("Done!")]), "Done!") }
    func testTextKeepsFullStop() { XCTAssertEqual(say([.text("Done.")]), "Done.") }
    func testTextRemovesAccentMarks() { XCTAssertEqual(say([.text("Call ==Arun== today")]), "Call Arun today.") }
    func testTextCollapsesWhitespace() { XCTAssertEqual(say([.text("  a \n\t b  ")]), "a b.") }
    func testEmptyTextSkipped() { XCTAssertEqual(say([.text("   "), .text("Hi")]), "Hi.") }
    func testOnlyMarksSkipped() { XCTAssertEqual(say([.text("====")]), "") }
    func testHeadlineNewlinesToSpaces() { XCTAssertEqual(say([.headline("Good\nmorning")]), "Good morning.") }
    func testHeadlineEndingRule() { XCTAssertEqual(say([.headline("Why?")]), "Why?") }
    func testBlocksJoinedBySingleSpace() {
        XCTAssertEqual(say([.headline("Morning"), .text("Two things.")]), "Morning. Two things.")
    }
    func testRowWithValue() {
        let r = Block.Row(label: "Arun", value: "quote by Thursday", accent: false)
        XCTAssertEqual(say([.rows([r])]), "Arun: quote by Thursday.")
    }
    func testRowNilValue() {
        XCTAssertEqual(say([.rows([.init(label: "Arun", value: nil, accent: true)])]), "Arun.")
    }
    func testRowEmptyValue() {
        XCTAssertEqual(say([.rows([.init(label: "Arun", value: "", accent: false)])]), "Arun.")
    }
    func testRowsOneSentenceEach() {
        let rows = [Block.Row(label: "A", value: "1", accent: false), .init(label: "B", value: "2!", accent: false)]
        XCTAssertEqual(say([.rows(rows)]), "A: 1. B: 2!")
    }
    func testMiddleDotBecomesComma() {
        XCTAssertEqual(say([.text("9 am · Studio")]), "9 am, Studio.")
        let r = Block.Row(label: "Call", value: "9 am · Studio", accent: false)
        XCTAssertEqual(say([.rows([r])]), "Call: 9 am, Studio.")
    }
    func testSourceSaysNothing() { XCTAssertEqual(say([.source("Calendar")]), "") }
    func testSourceBetweenOthers() { XCTAssertEqual(say([.text("A"), .source("x"), .text("B")]), "A. B.") }
    func testOneVoiceButton() {
        XCTAssertEqual(say([.buttons([button("a", "Send")])], voice: true), "Say Send.")
    }
    func testTwoVoiceButtons() {
        XCTAssertEqual(say([.buttons([button("a", "Send"), button("b", "Skip")])], voice: true), "Say Send or Skip.")
    }
    func testThreeVoiceButtons() {
        let b = [button("a", "Send"), button("b", "Skip"), button("c", "Later")]
        XCTAssertEqual(say([.buttons(b)], voice: true), "Say Send, Skip or Later.")
    }
    func testOneSilentButton() {
        XCTAssertEqual(say([.buttons([button("a", "Send")])]), "One button is on the screen.")
    }
    func testTwoSilentButtons() {
        XCTAssertEqual(say([.buttons([button("a", "S"), button("b", "T")])]), "Two buttons are on the screen.")
    }
    func testThreeSilentButtons() {
        let b = [button("a", "S"), button("b", "T"), button("c", "U")]
        XCTAssertEqual(say([.buttons(b)]), "Three buttons are on the screen.")
    }
    func testMixedButtons() {
        let b = [button("a", "Send"), button("b", "Open"), button("c", "Skip")]
        XCTAssertEqual(say([.buttons(b)], voiceIDs: ["a", "c"]), "Say Send or Skip. One button is on the screen.")
    }
    func testEmptyButtonsBlock() { XCTAssertEqual(say([.buttons([])]), "") }
    func testFullReply() {
        let blocks: [Block] = [.headline("Today"), .text("You have ==two== calls"),
                               .rows([.init(label: "9 am", value: "Arun", accent: false)]),
                               .buttons([button("a", "Send")]), .source("Calendar")]
        XCTAssertEqual(say(blocks, voice: true), "Today. You have two calls. 9 am: Arun. Say Send.")
    }
}
