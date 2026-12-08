import Foundation
import Testing
@testable import ACEKit

@Suite("Device actions")
struct DeviceActionTests {
    func decode(_ json: String) throws -> DeviceAction {
        try ACEJSON.decoder().decode(DeviceAction.self, from: Data(json.utf8))
    }

    func encoded(_ action: DeviceAction) throws -> String {
        String(decoding: try ACEJSON.encoder().encode(action), as: UTF8.self)
    }

    @Test("a reminder decodes with and without its optional fields")
    func reminder() throws {
        #expect(try decode(#"{"kind":"reminder","title":"Call the bank","notes":null,"date":"2026-12-09","time":"16:00"}"#)
            == .reminder(title: "Call the bank", notes: nil, date: "2026-12-09", time: "16:00"))
        #expect(try decode(#"{"kind":"reminder","title":"X","notes":"n","date":null,"time":null}"#)
            == .reminder(title: "X", notes: "n", date: nil, time: nil))
    }

    @Test("a calendar block decodes its date, time and minutes")
    func calendarBlock() throws {
        #expect(try decode(#"{"kind":"calendar_block","title":"Deck review","date":"2026-12-08","time":"10:30","minutes":45}"#)
            == .calendarBlock(title: "Deck review", date: "2026-12-08", time: "10:30", minutes: 45))
        #expect(throws: (any Error).self) {
            try decode(#"{"kind":"calendar_block","title":"Deck review","date":"2026-12-08","time":"10:30"}"#)
        }
    }

    @Test("mail, message, call, map and shortcut decode")
    func otherKinds() throws {
        #expect(try decode(#"{"kind":"mail","subject":"Quote","body":""}"#) == .mail(subject: "Quote", body: ""))
        #expect(try decode(#"{"kind":"message","phone":null,"body":"Hi"}"#) == .message(phone: nil, body: "Hi"))
        #expect(try decode(#"{"kind":"message","phone":"919812345678","body":"Hi"}"#)
            == .message(phone: "919812345678", body: "Hi"))
        #expect(try decode(#"{"kind":"call","phone":"919812345678"}"#) == .call(phone: "919812345678"))
        #expect(try decode(#"{"kind":"map","query":"Whitefield"}"#) == .map(query: "Whitefield"))
        #expect(try decode(#"{"kind":"shortcut","name":"Focus","input":"90 min"}"#)
            == .shortcut(name: "Focus", input: "90 min"))
    }

    @Test("an unknown kind, a missing kind or WhatsApp fails decoding")
    func unknownKind() {
        for json in [#"{"kind":"pay","amount":1}"#, #"{"title":"x"}"#, #"{"kind":"whatsapp","body":"Hi"}"#] {
            #expect(throws: (any Error).self, "\(json)") { try decode(json) }
        }
    }

    @Test("each case reports the contract's kind")
    func kinds() {
        let all: [DeviceAction] = [
            .reminder(title: "a", notes: nil, date: nil, time: nil),
            .calendarBlock(title: "a", date: "2026-12-08", time: "10:00", minutes: 30),
            .mail(subject: "a", body: ""), .message(phone: nil, body: "a"), .call(phone: "1"),
            .map(query: "a"), .shortcut(name: "a", input: nil),
        ]
        #expect(all.map(\.kind) == ["reminder", "calendar_block", "mail", "message", "call", "map", "shortcut"])
    }

    @Test("encoding writes the server's shape with explicit nulls")
    func encodeShape() throws {
        #expect(try encoded(.reminder(title: "X", notes: nil, date: nil, time: nil))
            == #"{"date":null,"kind":"reminder","notes":null,"time":null,"title":"X"}"#)
        #expect(try encoded(.message(phone: nil, body: "Hi")) == #"{"body":"Hi","kind":"message","phone":null}"#)
        #expect(try encoded(.shortcut(name: "F", input: nil)) == #"{"input":null,"kind":"shortcut","name":"F"}"#)
    }

    @Test("every kind round-trips through encode and decode")
    func roundTrip() throws {
        let all: [DeviceAction] = [
            .reminder(title: "Call the bank", notes: "n", date: "2026-12-09", time: "16:00"),
            .calendarBlock(title: "Deck review", date: "2026-12-08", time: "10:30", minutes: 45),
            .mail(subject: "Quote", body: "Hi Arun"), .message(phone: "919812345678", body: "Hi"),
            .call(phone: "919812345678"), .map(query: "Banyan Residences, Whitefield"),
            .shortcut(name: "Focus: Deep Work", input: "90 min"),
        ]
        for action in all {
            let again = try ACEJSON.decoder().decode(DeviceAction.self, from: ACEJSON.encoder().encode(action))
            #expect(again == action)
        }
    }

    @Test("the device action member decodes and encodes as type device")
    func actionMember() throws {
        let json = #"{"type":"device","device":{"kind":"call","phone":"919812345678"},"then":{"op":"log_chase","args":{"item_id":"i"}}}"#
        let action = try ACEJSON.decoder().decode(ACEAction.self, from: Data(json.utf8))
        #expect(action == .device(.call(phone: "919812345678"), then: OpCall(op: "log_chase", args: ["item_id": "i"])))
        let out = String(decoding: try ACEJSON.encoder().encode(action), as: UTF8.self)
        #expect(out == #"{"device":{"kind":"call","phone":"919812345678"},"then":{"args":{"item_id":"i"},"op":"log_chase"},"type":"device"}"#)
        let noThen = try ACEJSON.decoder().decode(ACEAction.self,
            from: Data(#"{"type":"device","device":{"kind":"map","query":"x"},"then":null}"#.utf8))
        #expect(noThen == .device(.map(query: "x"), then: nil))
    }

    @Test("a device action with an unknown kind fails the whole button")
    func unknownKindFailsButton() {
        let json = #"{"id":"b","label":"Pay","style":"primary","icon":null,"action":{"type":"device","device":{"kind":"pay"},"then":null}}"#
        #expect(throws: (any Error).self) { try ACEJSON.decoder().decode(ACEButton.self, from: Data(json.utf8)) }
    }

    @Test("voice may trigger ops, replies, navigation, reminders and calendar blocks only")
    func allowsVoice() {
        #expect(ACEAction.op(OpCall(op: "drop")).allowsVoice)
        #expect(ACEAction.reply(text: "x").allowsVoice)
        #expect(ACEAction.navigate(.today).allowsVoice)
        #expect(ACEAction.device(.reminder(title: "a", notes: nil, date: nil, time: nil), then: nil).allowsVoice)
        #expect(ACEAction.device(.calendarBlock(title: "a", date: "2026-12-08", time: "10:00", minutes: 30),
                                 then: nil).allowsVoice)
        #expect(!ACEAction.openURL(url: "https://wa.me/1", then: nil).allowsVoice)
        for action: DeviceAction in [.mail(subject: "a", body: ""), .message(phone: nil, body: "a"),
                                     .call(phone: "1"), .map(query: "a"), .shortcut(name: "a", input: nil)] {
            #expect(!ACEAction.device(action, then: nil).allowsVoice, "\(action.kind)")
        }
    }

    @Test("the unavailable outcome is not done and says Not available yet.")
    func unavailable() async {
        #expect(DeviceOutcome.unavailable == DeviceOutcome(done: false, note: "Not available yet."))
        let outcome = await ActionRunner.unavailablePerform(.map(query: "x"))
        #expect(outcome == .unavailable)
    }
}
