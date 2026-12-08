import Foundation
import Testing
@testable import ACEKit

@Suite("Decoding the contract fixtures")
struct DecodingTests {
    @Test("every fixture decodes into its model")
    func everyFixtureDecodes() throws {
        let names = try Fixtures.allJSONNames()
        #expect(names.count >= 4)
        let decoder = ACEJSON.decoder()
        for name in names {
            let data = try Fixtures.data(name)
            if name.hasPrefix("state.") {
                _ = try decoder.decode(ACEState.self, from: data)
            } else if name.hasPrefix("messages.") {
                _ = try decoder.decode([Message].self, from: data)
            } else if name.hasPrefix("error.") {
                let error = ACEAPIError.from(status: 409, data: data)
                #expect(error.code != "server_error", "\(name) should decode as an error body")
            } else {
                Issue.record("Unknown fixture kind: \(name)")
            }
        }
    }

    @Test("design state carries the design's numbers")
    func designState() throws {
        let s = try Fixtures.designState()
        #expect(s.header.dateLabel == "Mon · 7 Dec")
        #expect(s.brief.count == 3)
        #expect(s.brief.countCaption == "need you\ntoday")
        #expect(s.brief.summary == "Two wait on your yes. One to chase.")
        #expect(s.brief.day.freeLabel == "1 h 40 m")
        #expect(s.brief.day.segments.map(\.minutes) == [60, 40, 200, 30, 210, 30, 150])
        #expect(s.brief.day.buttons.map(\.label) == ["Move it", "Keep"])
        #expect(s.brief.rows.map(\.title) == ["Hire a second editor", "Approve the January budget",
                                              "Ravi · client invoice"])
        #expect(s.brief.close == nil)
        #expect(s.brief.desk == nil)
        #expect(s.todayScreen.items.map(\.numberLabel) == ["01", "02", "03"])
        #expect(s.todayScreen.tiles.decisions.note == "Oldest waits 3 days")
        #expect(s.peopleScreen.people.map(\.name) == ["Ravi", "Priya", "Arun", "Meera"])
        #expect(s.peopleScreen.people.last?.chaseButton == nil)
    }

    @Test("actions decode into the four kinds")
    func actions() throws {
        let s = try Fixtures.designState()
        guard case .op(let move) = s.brief.day.buttons[0].action else { Issue.record("not op"); return }
        #expect(move.op == "schedule")
        #expect(move.args["day"] == "tomorrow")
        #expect(move.itemID == "item-bank-call")

        let chase = s.brief.rows[2].buttons[0]
        #expect(chase.icon == .send)
        guard case .openURL(let url, let then) = chase.action else { Issue.record("not open_url"); return }
        #expect(url.hasPrefix("https://wa.me/919812345678?text="))
        #expect(then?.op == "log_chase")

        let messages = try Fixtures.designMessages()
        guard case .buttons(let buttons) = messages[3].blocks[2] else { Issue.record("not buttons"); return }
        #expect(buttons.map(\.label) == ["Bank call", "Site visit", "You pick"])
        #expect(buttons[2].action == .reply(text: "You pick"))

        let navigate = try ACEJSON.decoder().decode(ACEAction.self,
            from: Data(#"{"type":"navigate","screen":"people"}"#.utf8))
        #expect(navigate == .navigate(.people))
    }

    @Test("messages decode with every block type in order")
    func messages() throws {
        let m = try Fixtures.designMessages()
        #expect(m.count == 6)
        #expect(m.map(\.role) == [.user, .assistant, .user, .assistant, .user, .assistant])
        #expect(m[0].text == "Arun sends the render farm quote by Thursday.")
        #expect(m[3].blocks.first == .headline("That makes five.\nYou finish three."))
        #expect(m[5].blocks.last == .source("Your messages · 3 and 5 Dec"))
        let rows = try ACEJSON.decoder().decode(Block.self, from: Data(
            #"{"type":"rows","rows":[{"label":"Ravi","value":null,"accent":true}]}"#.utf8))
        #expect(rows == .rows([Block.Row(label: "Ravi", value: nil, accent: true)]))
    }

    @Test("state round-trips through encode and decode, keeping op args as sent")
    func roundTrip() throws {
        let original = try Fixtures.designState()
        let data = try ACEJSON.encoder().encode(original)
        let again = try ACEJSON.decoder().decode(ACEState.self, from: data)
        #expect(again == original)
        let text = String(decoding: data, as: UTF8.self)
        #expect(text.contains(#""item_id":"item-bank-call""#))
        #expect(!text.contains("\"desk\""))
    }

    @Test("an optional desk card decodes when present")
    func deskCard() throws {
        var json = try JSONSerialization.jsonObject(with: Fixtures.data("state.empty.json")) as! [String: Any]
        var brief = json["brief"] as! [String: Any]
        brief["desk"] = [
            "connected": true, "status": "ok", "label": "Your desk",
            "line_accent": "One project late.", "line_rest": "Two wait on a client.",
            "stats": [["value": "4", "label": "Projects", "accent": false]],
            "rows": [["label": "The Banyan Residences", "value": "Still renders · In 4 days", "accent": false]],
            "more_label": NSNull(),
            "suggestions": [[
                "ref": "reply:d1:2026-12-09", "label": "Chase", "label_detail": "Today", "detail_accent": true,
                "title": "Banyan Developers · reply on still renders", "sub": "The Banyan Residences",
                "buttons": [["id": "a", "label": "Add", "style": "primary", "icon": NSNull(),
                             "action": ["type": "op", "op": "desk_accept", "args": ["ref": "reply:d1:2026-12-09"]]]],
            ]],
            "source": "Sthyra Desk · just now", "connect_label": NSNull(), "buttons": [],
        ] as [String: Any]
        json["brief"] = brief
        let data = try JSONSerialization.data(withJSONObject: json)
        let state = try ACEJSON.decoder().decode(ACEState.self, from: data)
        let desk = try #require(state.brief.desk)
        #expect(desk.status == .ok)
        #expect(desk.moreLabel == nil)
        #expect(desk.suggestions.first?.ref == "reply:d1:2026-12-09")
        #expect(desk.suggestions.first?.buttons.first?.action == .op(OpCall(op: "desk_accept",
                                                                             args: ["ref": "reply:d1:2026-12-09"])))
    }

    @Test("error body decodes code, message and day items")
    func errorBody() throws {
        let error = ACEAPIError.from(status: 409, data: try Fixtures.data("error.day_full.json"))
        #expect(error.code == "day_full")
        #expect(error.message == "Today already has three.")
        #expect(error.dayItems.map(\.shortTitle) == ["Final cut", "Client contract", "Bank call"])
        let junk = ACEAPIError.from(status: 401, data: Data("nope".utf8))
        #expect(junk.isUnauthorized)
    }

    @Test("JSONValue keeps numbers and booleans apart")
    func jsonValue() throws {
        let v = try ACEJSON.decoder().decode(JSONValue.self, from: Data(#"{"a":1,"b":true,"c":"x","d":null}"#.utf8))
        #expect(v["a"] == .number(1))
        #expect(v["b"] == .bool(true))
        #expect(v["c"] == "x")
        #expect(v["d"] == .null)
        let out = String(decoding: try ACEJSON.encoder().encode(v), as: UTF8.self)
        #expect(out == #"{"a":1,"b":true,"c":"x","d":null}"#)
    }

    @Test("accent markers split into runs")
    func accentText() {
        #expect(AccentText.runs("Two things. Client invoice, ==today==. Site photos, Thursday.") == [
            .init(text: "Two things. Client invoice, ", accent: false),
            .init(text: "today", accent: true),
            .init(text: ". Site photos, Thursday.", accent: false),
        ])
        #expect(AccentText.runs("plain") == [.init(text: "plain", accent: false)])
        #expect(AccentText.runs("a ==b") == [.init(text: "a ==b", accent: false)])
    }

    @Test("the device thread decodes into eight cards, one per kind")
    func deviceThread() throws {
        let m = try ACEJSON.decoder().decode([Message].self, from: Fixtures.data("messages.device.json"))
        #expect(m.count == 16)
        let buttons = m.filter { $0.role == .assistant }.compactMap { message -> ACEButton? in
            guard case .buttons(let b) = message.blocks.last else { return nil }
            return b.first
        }
        #expect(buttons.map(\.id) == ["device:reminder:0", "device:calendar_block:0", "device:mail:0",
                                      "device:message:0", "device:whatsapp:0", "device:call:0", "device:map:0",
                                      "device:shortcut:0"])
        #expect(buttons[0].action == .device(.reminder(title: "Call the bank", notes: nil, date: "2026-12-09",
                                                       time: "16:00"), then: nil))
        #expect(buttons[1].action == .device(.calendarBlock(title: "Deck review", date: "2026-12-08", time: "10:30",
                                                            minutes: 45), then: nil))
        #expect(buttons[3].action == .device(.message(phone: "919812345678",
                                                      body: "Hi Ravi, the invoice is due today. Can you send it?"),
                                             then: nil))
        guard case .openURL(let url, nil) = buttons[4].action else { Issue.record("WhatsApp is open_url"); return }
        #expect(url.hasPrefix("https://wa.me/919812345678?text="))
        #expect(buttons[7].action == .device(.shortcut(name: "Focus: Deep Work", input: "90 min"), then: nil))
        #expect(buttons.map { $0.action.allowsVoice } == [true, true, false, false, false, false, false, false])
    }

    @Test("the device thread round-trips through encode and decode")
    func deviceRoundTrip() throws {
        let m = try ACEJSON.decoder().decode([Message].self, from: Fixtures.data("messages.device.json"))
        let again = try ACEJSON.decoder().decode([Message].self, from: ACEJSON.encoder().encode(m))
        #expect(again == m)
    }

    @Test("the mail thread decodes, and its last card is a mail reply with thread t1's values")
    func mailThread() throws {
        let m = try ACEJSON.decoder().decode([Message].self, from: Fixtures.data("messages.mail.json"))
        #expect(m.count == 6)
        guard case .buttons(let buttons) = m[5].blocks[2] else { Issue.record("expected buttons"); return }
        #expect(buttons.count == 1)
        #expect(buttons[0].id == "mail:reply:19b0c1d2e3f40001:c1a3d819")
        #expect(buttons[0].label == "Review reply")
        #expect(buttons[0].action == .mailReply(MailReplyAction(
            threadID: "19b0c1d2e3f40001", toName: "Arun Mehta", subject: "Re: Render farm quote",
            body: "Thanks Arun. Confirmed for 40 nodes.\nWill sign today.", others: 0, send: true)))
        #expect(buttons[0].action.allowsVoice == false)
    }

    @Test("the mail thread round-trips through encode and decode")
    func mailRoundTrip() throws {
        let m = try ACEJSON.decoder().decode([Message].self, from: Fixtures.data("messages.mail.json"))
        let again = try ACEJSON.decoder().decode([Message].self, from: ACEJSON.encoder().encode(m))
        #expect(again == m)
    }

    @Test("a mail reply action encodes as the contract's shape, with no extra key")
    func mailReplyEncodes() throws {
        let action = ACEAction.mailReply(MailReplyAction(threadID: "19b0c1d2e3f40002", toName: "No name",
                                                         subject: "Re: Invoice", body: "Ok.", others: 2,
                                                         send: false))
        let text = String(decoding: try ACEJSON.encoder().encode(action), as: UTF8.self)
        #expect(text == #"{"body":"Ok.","others":2,"send":false,"subject":"Re: Invoice","thread_id":"19b0c1d2e3f40002","to_name":"No name","type":"mail_reply"}"#)
    }

    @Test("a mail reply action with a field missing or of the wrong type fails decoding")
    func mailReplyStrict() {
        let bad = [
            #"{"type":"mail_reply","to_name":"A","subject":"S","body":"B","others":0,"send":true}"#,
            #"{"type":"mail_reply","thread_id":"19b0c1d2e3f40001","subject":"S","body":"B","others":0,"send":true}"#,
            #"{"type":"mail_reply","thread_id":"19b0c1d2e3f40001","to_name":"A","subject":"S","body":"B","send":true}"#,
            #"{"type":"mail_reply","thread_id":"19b0c1d2e3f40001","to_name":"A","subject":"S","body":"B","others":0}"#,
            #"{"type":"mail_reply","thread_id":"19b0c1d2e3f40001","to_name":"A","subject":"S","body":"B","others":"0","send":true}"#,
        ]
        for json in bad {
            #expect(throws: (any Error).self, "\(json)") {
                try ACEJSON.decoder().decode(ACEAction.self, from: Data(json.utf8))
            }
        }
    }

    @Test("an assistant answer carries mail_error when it is there, and nil when it is null or absent")
    func mailErrorField() throws {
        let messages = try JSONSerialization.jsonObject(with: Fixtures.data("messages.design.json")) as! [Any]
        let state = try JSONSerialization.jsonObject(with: Fixtures.data("state.design.json"))
        func decode(_ extra: [String: Any]) throws -> AssistantResponse {
            var body: [String: Any] = ["user_message": messages[0], "assistant_message": messages[1], "state": state]
            body.merge(extra) { $1 }
            return try ACEJSON.decoder().decode(AssistantResponse.self,
                                                from: JSONSerialization.data(withJSONObject: body))
        }
        #expect(try decode(["mail_error": "auth"]).mailError == "auth")
        #expect(try decode(["mail_error": "auth"]).mailTokenRefused)
        #expect(try decode(["mail_error": NSNull()]).mailError == nil)
        #expect(try decode([:]).mailError == nil)
        #expect(try decode([:]).mailTokenRefused == false)
    }
}
