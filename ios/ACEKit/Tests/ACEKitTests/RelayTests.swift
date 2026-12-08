import Foundation
import Testing
@testable import ACEKit

@Suite("Relay")
struct RelayTests {
    func makeAPI(key: String) -> LiveAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        config.httpAdditionalHeaders = ["x-test-key": key]
        return LiveAPI(baseURL: URL(string: "http://localhost:4127")!, session: URLSession(configuration: config),
                       token: { "dev" })
    }

    /// A finished turn's body built from the design fixtures.
    func doneBody(relayError: Any) throws -> Data {
        let messages = try JSONSerialization.jsonObject(with: Fixtures.data("messages.design.json")) as! [Any]
        let state = try JSONSerialization.jsonObject(with: Fixtures.data("state.design.json"))
        return try JSONSerialization.data(withJSONObject: [
            "done": true, "user_message": messages[0], "assistant_message": messages[1], "state": state,
            "relay_error": relayError,
        ])
    }

    func sentJSON(_ key: String) throws -> [String: Any] {
        let req = try #require(StubProtocol.requests(key).first)
        let body = try #require(req.httpBody)
        let object = try JSONSerialization.jsonObject(with: body) as? [String: Any]
        return try #require(object)
    }

    /// A request body with characters a re-encode could change: escapes, slashes, unicode, key order, spacing.
    static let awkwardBody = #"{"model":"gpt-6.2-sol", "input":[{"text":"a\/b \"q\" é · ₹"}],"z":1,"a":2}"#

    @Test("a step that is not done carries the turn and the request body as text")
    func decodeRequest() throws {
        let json = try JSONSerialization.data(withJSONObject: ["done": false, "turn": "t.sig",
                                                               "request_body": Self.awkwardBody])
        let step = try ACEJSON.decoder().decode(RelayStep.self, from: json)
        #expect(step == .request(turn: "t.sig", body: Self.awkwardBody))
    }

    @Test("a finished step carries the messages, the state and the relay error")
    func decodeDone() throws {
        let step = try ACEJSON.decoder().decode(RelayStep.self, from: doneBody(relayError: "usage_limit"))
        guard case .done(let response, let relayError) = step else { Issue.record("expected done"); return }
        #expect(relayError == "usage_limit")
        #expect(response.userMessage.id == "msg-thread-01")
        #expect(response.assistantMessage.id == "msg-thread-02")
        #expect(response.state.brief.count == 3)
        let clean = try ACEJSON.decoder().decode(RelayStep.self, from: doneBody(relayError: NSNull()))
        guard case .done(_, nil) = clean else { Issue.record("expected done with no relay error"); return }
    }

    @Test("a step without the done flag, or a request step without its body, fails decoding")
    func decodeBad() {
        for json in [#"{"turn":"t","request_body":"{}"}"#, #"{"done":false,"turn":"t"}"#, #"{"done":true}"#] {
            #expect(throws: (any Error).self, "\(json)") {
                try ACEJSON.decoder().decode(RelayStep.self, from: Data(json.utf8))
            }
        }
    }

    @Test("results encode as the contract's two shapes, with explicit nulls")
    func encodeResult() throws {
        func text(_ r: RelayResult) throws -> String { String(decoding: try ACEJSON.encoder().encode(r), as: UTF8.self) }
        #expect(try text(.event(#"{"type":"response.completed"}"#))
            == #"{"event":"{\"type\":\"response.completed\"}","status":"event"}"#)
        #expect(try text(.transport(httpStatus: nil, code: "stream_cut"))
            == #"{"code":"stream_cut","http_status":null,"status":"transport"}"#)
        #expect(try text(.transport(httpStatus: 429, code: nil)) == #"{"code":null,"http_status":429,"status":"transport"}"#)
    }

    @Test("results round-trip and an unknown status fails")
    func resultRoundTrip() throws {
        for r: RelayResult in [.event("x"), .transport(httpStatus: 401, code: nil), .transport(httpStatus: nil, code: nil)] {
            #expect(try ACEJSON.decoder().decode(RelayResult.self, from: ACEJSON.encoder().encode(r)) == r)
        }
        #expect(throws: (any Error).self) {
            try ACEJSON.decoder().decode(RelayResult.self, from: Data(#"{"status":"other"}"#.utf8))
        }
    }

    @Test("relayStart posts text, shortcuts and model to /api/assistant/turn")
    func start() async throws {
        let body = try JSONSerialization.data(withJSONObject: ["done": false, "turn": "t", "request_body": "{}"])
        StubProtocol.register("relay-start", .init(status: 200, body: body))
        let step = try await makeAPI(key: "relay-start")
            .relayStart(text: "Remind me to call the bank", shortcuts: ["Focus"], model: "gpt-6.2-sol", shared: nil)
        #expect(step == .request(turn: "t", body: "{}"))
        let req = try #require(StubProtocol.requests("relay-start").first)
        #expect(req.httpMethod == "POST")
        #expect(req.url?.absoluteString == "http://localhost:4127/api/assistant/turn")
        #expect(req.value(forHTTPHeaderField: "Authorization") == "Bearer dev")
        let sent = try sentJSON("relay-start")
        #expect(sent["text"] as? String == "Remind me to call the bank")
        #expect(sent["shortcuts"] as? [String] == ["Focus"])
        #expect(sent["model"] as? String == "gpt-6.2-sol")
    }

    @Test("relayStart leaves out an empty shortcut list and a missing model")
    func startMinimal() async throws {
        let body = try JSONSerialization.data(withJSONObject: ["done": false, "turn": "t", "request_body": "{}"])
        StubProtocol.register("relay-min", .init(status: 200, body: body))
        _ = try await makeAPI(key: "relay-min").relayStart(text: "Hi", shortcuts: [], model: nil, shared: nil)
        #expect(try sentJSON("relay-min").keys.sorted() == ["text"])
    }

    @Test("relayNext sends the request body back exactly as it came")
    func next() async throws {
        StubProtocol.register("relay-next", .init(status: 200, body: try doneBody(relayError: NSNull())))
        let step = try await makeAPI(key: "relay-next").relayNext(
            turn: "t.sig", requestBody: Self.awkwardBody, result: .transport(httpStatus: nil, code: "stream_cut"))
        guard case .done = step else { Issue.record("expected done"); return }
        let req = try #require(StubProtocol.requests("relay-next").first)
        #expect(req.url?.path == "/api/assistant/turn/continue")
        let sent = try sentJSON("relay-next")
        #expect(sent["turn"] as? String == "t.sig")
        #expect(sent["request_body"] as? String == Self.awkwardBody)
        let result = try #require(sent["result"] as? [String: Any])
        #expect(result["status"] as? String == "transport")
        #expect(result["code"] as? String == "stream_cut")
        #expect(result["http_status"] is NSNull)
    }

    @Test("a not_ready answer becomes an ACEAPIError with its code")
    func notReady() async throws {
        let body = Data(#"{"error":{"code":"not_ready","message":"The assistant is not set up yet."}}"#.utf8)
        StubProtocol.register("relay-503", .init(status: 503, body: body))
        do {
            _ = try await makeAPI(key: "relay-503").relayStart(text: "Hi", shortcuts: [], model: nil, shared: nil)
            Issue.record("expected an error")
        } catch let error as ACEAPIError {
            #expect(error.status == 503)
            #expect(error.code == "not_ready")
            #expect(error.message == "The assistant is not set up yet.")
        }
    }

    @Test("relayStart sends shared text as {from, title, text} when there is some")
    func startShared() async throws {
        let body = try JSONSerialization.data(withJSONObject: ["done": false, "turn": "t", "request_body": "{}"])
        StubProtocol.register("relay-shared", .init(status: 200, body: body))
        _ = try await makeAPI(key: "relay-shared").relayStart(
            text: "Read this and file what needs me.", shortcuts: [], model: nil,
            shared: SharedText(from: .text, title: "Notes", text: "Line one\nLine two"))
        let sent = try sentJSON("relay-shared")
        #expect(sent.keys.sorted() == ["shared", "text"])
        let shared = try #require(sent["shared"] as? [String: String])
        #expect(shared == ["from": "text", "title": "Notes", "text": "Line one\nLine two"])
    }

    @Test("a finished step carries mail_error, and nil when it is null or absent")
    func doneMailError() throws {
        let messages = try JSONSerialization.jsonObject(with: Fixtures.data("messages.design.json")) as! [Any]
        let state = try JSONSerialization.jsonObject(with: Fixtures.data("state.design.json"))
        func decode(_ mailError: Any?) throws -> AssistantResponse? {
            var object: [String: Any] = ["done": true, "user_message": messages[0], "assistant_message": messages[1],
                                         "state": state, "relay_error": NSNull()]
            if let mailError { object["mail_error"] = mailError }
            let step = try ACEJSON.decoder().decode(RelayStep.self, from: JSONSerialization.data(withJSONObject: object))
            guard case .done(let response, _) = step else { return nil }
            return response
        }
        #expect(try decode("auth")?.mailError == "auth")
        #expect(try decode("auth")?.mailTokenRefused == true)
        #expect(try decode(NSNull())?.mailError == nil)
        #expect(try decode(nil)?.mailError == nil)
    }
}
