import Foundation
import Testing
@testable import ACEKit

/// The connect-code rules of 4.12, with the same accept and refuse lists as the server's `connect.test.ts`.
@Suite("DeskConnectCode")
struct DeskConnectCodeTests {
    static let K = "desk_0123456789abcdefghijABCDEFGHIJ-_01234567"
    static let host = "sthyra-desk.vercel.app"
    static let address = "https://\(host)/api/v1"

    /// The connect text with fields replaced, added or dropped. Values are JSON literals.
    static func code(_ over: [String: String] = [:], drop: [String] = []) -> String {
        var fields: [(String, String)] = [
            ("app", #""sthyra-desk""#), ("v", "1"), ("address", "\"\(address)\""), ("key", "\"\(K)\""),
        ]
        for (k, v) in over {
            if let i = fields.firstIndex(where: { $0.0 == k }) { fields[i].1 = v } else { fields.append((k, v)) }
        }
        fields.removeAll { drop.contains($0.0) }
        return "{" + fields.map { "\"\($0.0)\":\($0.1)" }.joined(separator: ",") + "}"
    }

    static func string(_ s: String) -> String {
        String(data: try! JSONEncoder().encode(s), encoding: .utf8)!
    }

    static let C = code()

    /// The error's code, or "accepted".
    static func outcome(_ text: String, _ hosts: [String] = [host]) -> String {
        do {
            _ = try DeskConnectCode.parse(text, allowedHosts: hosts)
            return "accepted"
        } catch let error as DeskConnectCodeError {
            return error.code
        } catch {
            return "other"
        }
    }

    // MARK: Accepted

    static let accepted: [(String, String, [String])] = [
        ("the code the desk shows", C, [host]),
        ("one trailing slash on the address", code(["address": string(address + "/")]), [host]),
        ("a pasted key", K, [host]),
        ("a pasted key with spaces and a newline around it", "  \(K)\n", [host]),
        ("the code with spaces around it", "\n \(C) \t", [host]),
        ("unknown extra fields", code(["extra": #""x""#, "note": #"{"a":1}"#]), [host]),
        ("fields in another order", "{\"key\":\"\(K)\",\"address\":\"\(address)\",\"v\":1,\"app\":\"sthyra-desk\"}", [host]),
        ("the second allowed host", code(["address": #""https://desk.example.com/api/v1""#]), [host, "desk.example.com"]),
        ("v written as 1.0", code(["v": "1.0"]), [host]),
    ]

    @Test("accepted", arguments: accepted.indices)
    func accept(_ i: Int) throws {
        let (what, text, hosts) = Self.accepted[i]
        let r = try DeskConnectCode.parse(text, allowedHosts: hosts)
        #expect(r.key == Self.K, "\(what)")
        #expect(r.address.hasPrefix("https://") && r.address.hasSuffix("/api/v1"), "\(what)")
    }

    @Test("gives the address in its exact form")
    func exactAddress() throws {
        #expect(try DeskConnectCode.parse(Self.code(["address": Self.string(Self.address + "/")]))
            == DeskConnectCode(address: Self.address, key: Self.K))
        #expect(try DeskConnectCode.parse(Self.K) == DeskConnectCode(address: Self.address, key: Self.K))
        #expect(try DeskConnectCode.parse(Self.K, allowedHosts: ["desk.example.com", Self.host]).address
            == "https://desk.example.com/api/v1")
        #expect(DeskConnectCode.defaultHosts == ["sthyra-desk.vercel.app"])
    }

    // MARK: bad_code

    static let badCode: [(String, String)] = [
        ("empty text", ""),
        ("only spaces", "   "),
        ("plain words", "hello"),
        ("over 600 characters", C + String(repeating: " ", count: 10) + String(repeating: "x", count: 600)),
        ("a code padded past 600 characters inside", code(["pad": string(String(repeating: "x", count: 600))])),
        ("broken JSON", #"{"app":"sthyra-desk""#),
        ("a JSON array", "[\(C)]"),
        ("JSON null", "null"),
        ("a JSON number", "1"),
        ("a JSON string", string(C)),
        ("app missing", code(drop: ["app"])),
        ("app spelled differently", code(["app": #""sthyra-desks""#])),
        ("app in another case", code(["app": #""Sthyra-Desk""#])),
        ("v as the string \"1\"", code(["v": #""1""#])),
        ("v as true", code(["v": "true"])),
        ("v 2", code(["v": "2"])),
        ("v missing", code(drop: ["v"])),
        ("key missing", code(drop: ["key"])),
        ("key too short", code(["key": string(String(K.dropLast()))])),
        ("key too long", code(["key": string(K + "x")])),
        ("key with a plus sign", code(["key": string(K.replacingOccurrences(of: "-", with: "+"))])),
        ("key without the prefix", code(["key": string(String(K.dropFirst(5)))])),
        ("key as a number", code(["key": "12345"])),
        ("address missing", code(drop: ["address"])),
        ("address as a number", code(["address": "1"])),
        ("a pasted key with a space inside", K.replacingOccurrences(of: "abc", with: "a bc")),
        ("a pasted key with a non-ASCII letter", K.replacingOccurrences(of: "a", with: "\u{00E4}")),
    ]

    @Test("bad_code", arguments: badCode.indices)
    func refuseCode(_ i: Int) {
        let (what, text) = Self.badCode[i]
        #expect(Self.outcome(text) == "bad_code", "\(what)")
    }

    // MARK: bad_address

    static let badAddress: [(String, String, [String])] = [
        ("http instead of https", "http://\(host)/api/v1", [host]),
        ("another host", "https://evil.example/api/v1", [host]),
        ("the desk host as a subdomain of another", "https://\(host).evil.example/api/v1", [host]),
        ("the desk host as user info", "https://\(host)@evil.example/api/v1", [host]),
        ("a port", "https://\(host):443/api/v1", [host]),
        ("another version", "https://\(host)/api/v2", [host]),
        ("a query string", "\(address)?x=1", [host]),
        ("a fragment", "\(address)#a", [host]),
        ("an upper-case host", "https://STHYRA-DESK.vercel.app/api/v1", [host]),
        ("an upper-case scheme", "HTTPS://\(host)/api/v1", [host]),
        ("localhost", "https://localhost/api/v1", [host]),
        ("127.0.0.1", "https://127.0.0.1/api/v1", [host]),
        ("http localhost", "http://localhost:3000/api/v1", [host]),
        ("two trailing slashes", "\(address)//", [host]),
        ("a longer path", "\(address)/projects", [host]),
        ("no path", "https://\(host)", [host]),
        ("a space at the end", "\(address) ", [host]),
        ("a backslash", "https://\(host)\\@evil.example/api/v1", [host]),
        ("an empty address", "", [host]),
        ("a host that is not on the list", address, ["other.example"]),
        ("an allowed-host entry that breaks the host rule", "https://EVIL/api/v1", ["EVIL"]),
    ]

    @Test("bad_address", arguments: badAddress.indices)
    func refuseAddress(_ i: Int) {
        let (what, address, hosts) = Self.badAddress[i]
        #expect(Self.outcome(Self.code(["address": Self.string(address)]), hosts) == "bad_address", "\(what)")
    }

    @Test("a pasted key with no usable host is bad_address")
    func pastedKeyWithoutHost() {
        #expect(Self.outcome(Self.K, []) == "bad_address")
        #expect(Self.outcome(Self.K, ["Bad Host"]) == "bad_address")
    }

    @Test("the fixed sentences, and nothing printed carries the key")
    func messagesAndRedaction() throws {
        #expect(DeskConnectCodeError.badCode.message == "That is not a desk code.")
        #expect(DeskConnectCodeError.badAddress.message == "That code points somewhere else. Not connected.")
        let parsed = try DeskConnectCode.parse(Self.C)
        #expect(parsed.keyPrefix == "desk_01234")
        #expect(!String(describing: parsed).contains("abcdefghij"))
        #expect(!String(reflecting: parsed).contains("abcdefghij"))
        var dumped = ""
        dump(parsed, to: &dumped)
        #expect(!dumped.contains("abcdefghij"))
    }

    @Test("there are at least 25 vectors")
    func vectorCount() {
        #expect(Self.accepted.count + Self.badCode.count + Self.badAddress.count >= 25)
    }
}

@Suite("Desk state and fixture API")
struct DeskStateTests {
    @Test("state.desk.json decodes with the connected card")
    func decodesDesk() throws {
        let s = try ACEJSON.decoder().decode(ACEState.self, from: Fixtures.data("state.desk.json"))
        let desk = try #require(s.brief.desk)
        #expect(desk.connected)
        #expect(desk.status == .ok)
        #expect(desk.label == "Your desk")
        #expect(desk.lineAccent == "One project late.")
        #expect(desk.lineRest == "Two wait on a client.")
        #expect(desk.stats.map(\.value) == ["4", "1", "3", "1"])
        #expect(desk.stats.map(\.label) == ["Projects", "Late", "Changes open", "Invoices to chase"])
        #expect(desk.stats.map(\.accent) == [false, true, false, true])
        #expect(desk.rows.count == 1)
        #expect(desk.rows.first?.label == "The Banyan Residences")
        #expect(desk.rows.first?.value == "Still renders · In 4 days")
        #expect(desk.rows.first?.accent == false)
        #expect(desk.moreLabel == nil)
        #expect(desk.suggestions.isEmpty)
        #expect(desk.source == "Sthyra Desk · just now")
        #expect(desk.connectLabel == nil)
        #expect(desk.buttons.isEmpty)
    }

    @Test("state.empty.json carries the not-connected card; state.design.json none")
    func emptyAndDesign() throws {
        let empty = try ACEJSON.decoder().decode(ACEState.self, from: Fixtures.data("state.empty.json"))
        let desk = try #require(empty.brief.desk)
        #expect(!desk.connected)
        #expect(desk.status == DeskCard.Status.none)
        #expect(desk.connectLabel == "Connect")
        #expect(desk.buttons.map(\.label) == ["Not now"])
        #expect(try Fixtures.designState().brief.desk == nil)
    }

    @Test("a suggestion decodes")
    func suggestionDecodes() throws {
        let json = """
        {"ref":"reply:d1:2026-12-09","label":"Chase","label_detail":"Today","detail_accent":true,
         "title":"Banyan Developers · reply on still renders","sub":"The Banyan Residences",
         "buttons":[{"id":"desk:add","label":"Add","style":"primary","icon":null,
                     "action":{"type":"op","op":"desk_accept","args":{"ref":"reply:d1:2026-12-09"}}}]}
        """
        let s = try ACEJSON.decoder().decode(DeskSuggestion.self, from: Data(json.utf8))
        #expect(s.id == "reply:d1:2026-12-09")
        #expect(s.buttons.first?.label == "Add")
    }

    @Test("FixtureAPI: connect checks the code, then draws the card; disconnect removes it")
    func fixtureConnect() async throws {
        let api = try FixtureAPI.load(name: "empty", from: Fixtures.directory)
        #expect(try await api.deskStatus() == .notConnected)
        for (text, code) in [("hello", "bad_code"),
                             (DeskConnectCodeTests.code(["address": #""https://evil.example/api/v1""#]), "bad_address")] {
            do {
                _ = try await api.deskConnect(code: text)
                Issue.record("expected \(code)")
            } catch let error as ACEAPIError {
                #expect(error.code == code)
                #expect(error.status == 400)
            }
        }
        #expect(try await api.state().brief.desk?.connected == false, "a refused code changes nothing")

        let s = try await api.deskConnect(code: DeskConnectCodeTests.K)
        #expect(s.brief.desk?.lineAccent == "One project late.")
        let info = try await api.deskStatus()
        #expect(info.connected)
        #expect(info.keyPrefix == "desk_01234")
        #expect(info.host == "sthyra-desk.vercel.app")
        #expect(try await api.deskRefresh().brief.desk != nil)

        let gone = try await api.deskDisconnect()
        #expect(gone.brief.desk == nil)
        #expect(try await api.deskStatus() == .notConnected)
    }

    @Test("FixtureAPI: dismiss_desk_prompt removes the card")
    func fixtureDismiss() async throws {
        let api = try FixtureAPI.load(name: "empty", from: Fixtures.directory)
        let s = try await api.action("dismiss_desk_prompt").state
        #expect(s.brief.desk == nil)
    }

    @Test("FixtureAPI: desk_skip removes that suggestion")
    func fixtureSkip() async throws {
        var state = try ACEJSON.decoder().decode(ACEState.self, from: Fixtures.data("state.desk.json"))
        let make = { (ref: String) in
            DeskSuggestion(ref: ref, label: "Decide", labelDetail: "3 d late", detailAccent: true, title: "T",
                           sub: "S", buttons: [])
        }
        state.brief.desk?.suggestions = [make("late:A:1"), make("late:B:2")]
        let api = FixtureAPI(state: state, messages: [])
        let s = try await api.action("desk_skip", ["ref": "late:A:1"]).state
        #expect(s.brief.desk?.suggestions.map(\.ref) == ["late:B:2"])
        await #expect(throws: ACEAPIError.self) { _ = try await api.action("desk_skip", ["ref": "late:A:1"]) }
    }
}

@Suite("LiveAPI desk routes")
struct LiveAPIDeskTests {
    func makeAPI(key: String) -> LiveAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        config.httpAdditionalHeaders = ["x-test-key": key]
        return LiveAPI(baseURL: URL(string: "http://localhost:4127")!, session: URLSession(configuration: config)) {
            "dev"
        }
    }

    func stateBody() throws -> Data {
        let state = try JSONSerialization.jsonObject(with: Fixtures.data("state.desk.json"))
        return try JSONSerialization.data(withJSONObject: ["ok": true, "state": state])
    }

    @Test("connect posts {code} to /api/desk/connect")
    func connect() async throws {
        StubProtocol.register("desk-connect", .init(status: 200, body: try stateBody()))
        let s = try await makeAPI(key: "desk-connect").deskConnect(code: DeskConnectCodeTests.K)
        #expect(s.brief.desk?.connected == true)
        let req = try #require(StubProtocol.requests("desk-connect").first)
        #expect(req.httpMethod == "POST")
        #expect(req.url?.absoluteString == "http://localhost:4127/api/desk/connect")
        let sent = try JSONSerialization.jsonObject(with: try #require(req.httpBody)) as? [String: String]
        #expect(sent == ["code": DeskConnectCodeTests.K])
    }

    @Test("status, refresh and disconnect use GET, POST and DELETE")
    func routes() async throws {
        let info = #"{"connected":true,"status":"ok","desk_name":"Sthyra","host":"sthyra-desk.vercel.app","key_prefix":"desk_01234","connected_at":"2026-12-07T02:30:00.000Z","last_ok_at":null}"#
        StubProtocol.register("desk-status", .init(status: 200, body: Data(info.utf8)))
        let status = try await makeAPI(key: "desk-status").deskStatus()
        #expect(status.keyPrefix == "desk_01234")
        #expect(status.lastOkAt == nil)
        #expect(StubProtocol.requests("desk-status").first?.httpMethod == "GET")
        #expect(StubProtocol.requests("desk-status").first?.url?.path == "/api/desk")

        StubProtocol.register("desk-refresh", .init(status: 200, body: try stateBody()))
        _ = try await makeAPI(key: "desk-refresh").deskRefresh()
        #expect(StubProtocol.requests("desk-refresh").first?.httpMethod == "POST")
        #expect(StubProtocol.requests("desk-refresh").first?.url?.path == "/api/desk/refresh")

        StubProtocol.register("desk-off", .init(status: 200, body: try stateBody()))
        _ = try await makeAPI(key: "desk-off").deskDisconnect()
        #expect(StubProtocol.requests("desk-off").first?.httpMethod == "DELETE")
        #expect(StubProtocol.requests("desk-off").first?.url?.path == "/api/desk")
    }

    @Test("a desk error keeps the server's sentence")
    func deskError() async throws {
        let body = #"{"error":{"code":"desk_key_off","message":"That key is switched off. Make a new one in the desk.","details":{}}}"#
        StubProtocol.register("desk-err", .init(status: 409, body: Data(body.utf8)))
        do {
            _ = try await makeAPI(key: "desk-err").deskConnect(code: DeskConnectCodeTests.K)
            Issue.record("expected an error")
        } catch let error as ACEAPIError {
            #expect(error.code == "desk_key_off")
            #expect(error.message == "That key is switched off. Make a new one in the desk.")
            #expect(!error.isUnauthorized)
        }
    }
}
