import Foundation
import Testing
@testable import ACEKit

@Suite struct IntentSpeechTests {
    private func state(done: [Bool], titles: [String]? = nil) throws -> ACEState {
        var s = try Fixtures.designState()
        let template = s.todayScreen.items[0]
        s.todayScreen.items = done.enumerated().map { i, d in
            var item = template
            item.itemID = "i\(i)"
            item.title = titles?[i] ?? "Task \(i + 1)"
            item.done = d
            return item
        }
        return s
    }

    @Test func numberWords() {
        #expect(IntentSpeech.numberWord(1) == "One")
        #expect(IntentSpeech.numberWord(3) == "Three")
        #expect(IntentSpeech.numberWord(10) == "Ten")
        #expect(IntentSpeech.numberWord(11) == "11")
        #expect(IntentSpeech.numberWord(0) == "0")
    }
    @Test func designFixture() throws {
        let s = try Fixtures.designState()
        let said = IntentSpeech.today(s)
        #expect(said.hasPrefix("Three left today: Approve the final cut, Sign the client contract, Bank call about the loan."))
        #expect(said.hasSuffix(" " + s.brief.summary))
    }
    @Test func noItems() throws {
        var s = try state(done: [])
        s.brief.summary = "Quiet day."
        #expect(IntentSpeech.today(s) == "Nothing is set for today. Quiet day.")
    }
    @Test func allDone() throws {
        var s = try state(done: [true, true])
        s.brief.summary = "All clear."
        #expect(IntentSpeech.today(s) == "Everything for today is done. All clear.")
    }
    @Test func someOpen() throws {
        var s = try state(done: [true, false, false], titles: ["A", "B", "C"])
        s.brief.summary = "S."
        #expect(IntentSpeech.today(s) == "Two left today: B, C. S.")
    }
    @Test func oneOpen() throws {
        var s = try state(done: [false])
        s.brief.summary = "S."
        #expect(IntentSpeech.today(s) == "One left today: Task 1. S.")
    }
    @Test func emptySummaryAddsNoSpace() throws {
        var s = try state(done: [false])
        s.brief.summary = ""
        #expect(IntentSpeech.today(s) == "One left today: Task 1.")
    }
    @Test func fixedSentences() {
        #expect(IntentSpeech.filed == "Filed for later.")
        #expect(IntentSpeech.signedOut == "Open ACE and sign in first.")
        #expect(IntentSpeech.failed == "That did not go through. Try again in ACE.")
    }
}
