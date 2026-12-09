import Foundation
import Testing
@testable import ACEKit

@Suite("Device card notes")
struct DeviceCardNotesTests {
    private let reminder = DeviceAction.reminder(title: "Call the bank", notes: nil, date: nil, time: nil)
    private let block = DeviceAction.calendarBlock(title: "Deck review", date: "2026-12-08", time: "10:30", minutes: 45)
    private let added = DeviceOutcome(done: true, note: "Added to Reminders.")

    @Test("a sentence stays with the card that was pressed: the same button id in a later reply has none")
    func oneCardOnly() {
        var notes = DeviceCardNotes()
        notes.record(added, of: reminder, message: "m1", button: "device:reminder:0")
        #expect(notes.note(message: "m1", button: "device:reminder:0") == "Added to Reminders.")
        #expect(notes.note(message: "m2", button: "device:reminder:0") == nil)
        #expect(notes.note(message: "m1", button: "device:reminder:1") == nil)
        #expect(notes.note(message: "", button: "device:reminder:0") == nil)
    }

    @Test("a reminder or a calendar block that was added marks its card written, and no other card")
    func writtenAfterSuccess() {
        var notes = DeviceCardNotes()
        #expect(!notes.isWritten(message: "m1", button: "device:reminder:0"))
        notes.record(added, of: reminder, message: "m1", button: "device:reminder:0")
        notes.record(DeviceOutcome(done: true, note: "Added to your calendar."), of: block,
                     message: "m1", button: "device:calendar_block:1")
        #expect(notes.isWritten(message: "m1", button: "device:reminder:0"))
        #expect(notes.isWritten(message: "m1", button: "device:calendar_block:1"))
        #expect(!notes.isWritten(message: "m2", button: "device:reminder:0"))
        #expect(!notes.isWritten(message: "m2", button: "device:calendar_block:1"))
    }

    @Test("a refused or failed write keeps its sentence and leaves the card live")
    func notWrittenWhenNotDone() {
        var notes = DeviceCardNotes()
        let refused = DeviceOutcome(done: false, note: "Reminders is off for ACE. Turn it on in Settings.")
        notes.record(refused, of: reminder, message: "m1", button: "device:reminder:0")
        #expect(notes.note(message: "m1", button: "device:reminder:0") == refused.note)
        #expect(!notes.isWritten(message: "m1", button: "device:reminder:0"))
        // He turns access on and taps again: the new sentence replaces the old one and the card is written.
        notes.record(added, of: reminder, message: "m1", button: "device:reminder:0")
        #expect(notes.note(message: "m1", button: "device:reminder:0") == "Added to Reminders.")
        #expect(notes.isWritten(message: "m1", button: "device:reminder:0"))
    }

    @Test("the kinds that open another app never mark a card written", arguments: [
        DeviceAction.mail(subject: "Quote", body: "Hi"),
        .message(phone: "919812345678", body: "Hi"),
        .call(phone: "919812345678"),
        .map(query: "Whitefield"),
        .shortcut(name: "Focus", input: nil),
    ])
    func openersStayLive(action: DeviceAction) {
        var notes = DeviceCardNotes()
        notes.record(DeviceOutcome(done: true), of: action, message: "m1", button: "device:\(action.kind):0")
        #expect(!notes.isWritten(message: "m1", button: "device:\(action.kind):0"))
        #expect(notes.note(message: "m1", button: "device:\(action.kind):0") == nil)
    }

    @Test("an outcome with no sentence clears the one before it")
    func cleared() {
        var notes = DeviceCardNotes()
        let call = DeviceAction.call(phone: "919812345678")
        notes.record(DeviceOutcome(done: false, note: "This device cannot place calls."), of: call,
                     message: "m1", button: "device:call:0")
        notes.record(DeviceOutcome(done: true), of: call, message: "m1", button: "device:call:0")
        #expect(notes.note(message: "m1", button: "device:call:0") == nil)
    }

    @Test("a Shortcut coming back notes under the card that started it only")
    func shortcutBack() {
        var notes = DeviceCardNotes()
        notes.setNote("Shortcut finished: Done", message: "m2", button: "device:shortcut:0")
        #expect(notes.note(message: "m2", button: "device:shortcut:0") == "Shortcut finished: Done")
        #expect(notes.note(message: "m1", button: "device:shortcut:0") == nil)
        #expect(!notes.isWritten(message: "m2", button: "device:shortcut:0"))
    }

    // MARK: Kept across runs

    @Test("a done reminder and a done calendar block are kept, in order, with their sentences")
    func keptInOrder() {
        var notes = DeviceCardNotes()
        notes.record(added, of: reminder, message: "m1", button: "device:reminder:0")
        notes.record(DeviceOutcome(done: true, note: "Added to Calendar."), of: block, message: "m2",
                     button: "device:calendar:0")
        #expect(notes.kept == [
            .init(message: "m1", button: "device:reminder:0", note: "Added to Reminders."),
            .init(message: "m2", button: "device:calendar:0", note: "Added to Calendar."),
        ])
    }

    @Test("a failed write is not kept")
    func failedNotKept() {
        var notes = DeviceCardNotes()
        notes.record(DeviceOutcome(done: false, note: "Reminders is off."), of: reminder, message: "m1",
                     button: "device:reminder:0")
        #expect(notes.kept.isEmpty)
    }

    @Test("a mail, message, call, map and Shortcut are never kept",
          arguments: [
            DeviceAction.mail(subject: "Hi", body: "x"),
            .message(phone: "919812345678", body: "x"),
            .call(phone: "919812345678"),
            .map(query: "Whitefield"),
            .shortcut(name: "Focus", input: nil),
          ])
    func openersNotKept(action: DeviceAction) {
        var notes = DeviceCardNotes()
        notes.record(DeviceOutcome(done: true, note: "Opened."), of: action, message: "m1", button: "device:x:0")
        #expect(notes.kept.isEmpty)
    }

    @Test("a Shortcut's answer is never kept")
    func setNoteNotKept() {
        var notes = DeviceCardNotes()
        notes.setNote("Shortcut finished: Done", message: "m2", button: "device:shortcut:0")
        #expect(notes.kept.isEmpty)
    }

    @Test("the same card recorded twice is kept once")
    func keptOnce() {
        var notes = DeviceCardNotes()
        notes.record(added, of: reminder, message: "m1", button: "device:reminder:0")
        notes.record(added, of: reminder, message: "m1", button: "device:reminder:0")
        #expect(notes.kept.count == 1)
    }

    @Test("kept cards read at launch are written and show their sentence; another message is not")
    func initKept() {
        let notes = DeviceCardNotes(kept: [.init(message: "m1", button: "device:reminder:0", note: "Added to Reminders.")])
        #expect(notes.isWritten(message: "m1", button: "device:reminder:0"))
        #expect(notes.note(message: "m1", button: "device:reminder:0") == "Added to Reminders.")
        #expect(!notes.isWritten(message: "m2", button: "device:reminder:0"))
        #expect(notes.note(message: "m2", button: "device:reminder:0") == nil)
    }

    @Test("duplicates in the input count once")
    func initDuplicates() {
        let card = DeviceCardNotes.WrittenCard(message: "m1", button: "device:reminder:0", note: "Added to Reminders.")
        #expect(DeviceCardNotes(kept: [card, card]).kept == [card])
    }

    @Test("201 written cards keep the last 200, and the first is no longer written")
    func limit() {
        var notes = DeviceCardNotes()
        for index in 0...DeviceCardNotes.keptLimit {
            notes.record(added, of: reminder, message: "m\(index)", button: "device:reminder:0")
        }
        #expect(notes.kept.count == 200)
        #expect(notes.kept.first?.message == "m1")
        #expect(!notes.isWritten(message: "m0", button: "device:reminder:0"))
        #expect(notes.isWritten(message: "m1", button: "device:reminder:0"))
        #expect(notes.isWritten(message: "m200", button: "device:reminder:0"))
    }

    @Test("more than 200 in the input keeps the last 200")
    func initLimit() {
        let cards = (0..<250).map { DeviceCardNotes.WrittenCard(message: "m\($0)", button: "b", note: nil) }
        let notes = DeviceCardNotes(kept: cards)
        #expect(notes.kept == Array(cards.suffix(200)))
        #expect(!notes.isWritten(message: "m49", button: "b"))
        #expect(notes.isWritten(message: "m50", button: "b"))
    }

    @Test("kept survives a round trip through JSON")
    func roundTrip() throws {
        var notes = DeviceCardNotes()
        notes.record(added, of: reminder, message: "m1", button: "device:reminder:0")
        notes.record(DeviceOutcome(done: true), of: block, message: "m2", button: "device:calendar:0")
        let data = try JSONEncoder().encode(notes.kept)
        let back = try JSONDecoder().decode([DeviceCardNotes.WrittenCard].self, from: data)
        #expect(back == notes.kept)
        #expect(DeviceCardNotes(kept: back).isWritten(message: "m2", button: "device:calendar:0"))
    }
}
