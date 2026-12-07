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
}
