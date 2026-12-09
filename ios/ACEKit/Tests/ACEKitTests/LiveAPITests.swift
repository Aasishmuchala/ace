import Foundation
import Testing
@testable import ACEKit

/// Serves canned answers to URLSession and records the requests it saw. One handler per test, keyed by a
/// header, so suites running in parallel do not see each other's answers.
final class StubProtocol: URLProtocol, @unchecked Sendable {
    struct Canned: Sendable {
        var status: Int
        var body: Data
        /// When set, the answer is a redirect to this address, offered the way the system offers one: the same
        /// request, headers and body kept, with the new address. A request that already goes there gets `body`.
        var location: String? = nil
    }

    nonisolated(unsafe) private static var answers: [String: Canned] = [:]
    nonisolated(unsafe) private static var seen: [String: [URLRequest]] = [:]
    private static let lock = NSLock()

    static func register(_ key: String, _ canned: Canned) {
        lock.withLock { answers[key] = canned; seen[key] = [] }
    }

    static func requests(_ key: String) -> [URLRequest] {
        lock.withLock { seen[key] ?? [] }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let key = request.value(forHTTPHeaderField: "x-test-key") ?? ""
        var recorded = request
        if recorded.httpBody == nil, let stream = request.httpBodyStream {
            stream.open()
            var data = Data()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let n = stream.read(&buffer, maxLength: buffer.count)
                if n <= 0 { break }
                data.append(buffer, count: n)
            }
            stream.close()
            recorded.httpBody = data
        }
        let canned = Self.lock.withLock { () -> Canned? in
            Self.seen[key, default: []].append(recorded)
            return Self.answers[key]
        }
        guard let canned else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        if let location = canned.location, let target = URL(string: location), request.url != target {
            let response = HTTPURLResponse(url: request.url!, statusCode: canned.status, httpVersion: "HTTP/1.1",
                                           headerFields: ["Location": location])!
            var next = recorded
            next.url = target
            client?.urlProtocol(self, wasRedirectedTo: next, redirectResponse: response)
            // A refused redirect ends the load with the redirect answer itself, as the system's own loader does.
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
            return
        }
        let status = canned.location == nil ? canned.status : 200
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: canned.body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

@Suite("LiveAPI")
struct LiveAPITests {
    func makeAPI(key: String, now: String? = nil, token: @escaping LiveAPI.TokenProvider = { "dev" }) -> LiveAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        config.httpAdditionalHeaders = ["x-test-key": key]
        return LiveAPI(baseURL: URL(string: "http://localhost:4127")!, session: URLSession(configuration: config),
                       now: now, token: token)
    }

    @Test("state sends the bearer and x-ace-now and decodes the body")
    func state() async throws {
        StubProtocol.register("state", .init(status: 200, body: try Fixtures.data("state.design.json")))
        let api = makeAPI(key: "state", now: "2026-12-07T02:30:00Z")
        let s = try await api.state()
        #expect(s.brief.count == 3)
        let req = try #require(StubProtocol.requests("state").first)
        #expect(req.url?.absoluteString == "http://localhost:4127/api/state")
        #expect(req.value(forHTTPHeaderField: "Authorization") == "Bearer dev")
        #expect(req.value(forHTTPHeaderField: "x-ace-now") == "2026-12-07T02:30:00Z")
    }

    @Test("action posts {op, args} and decodes {ok, result, state}")
    func action() async throws {
        let state = try JSONSerialization.jsonObject(with: Fixtures.data("state.design.json"))
        let body = try JSONSerialization.data(withJSONObject: ["ok": true, "result": ["placed": false], "state": state])
        StubProtocol.register("action", .init(status: 200, body: body))
        let api = makeAPI(key: "action")
        let response = try await api.action("complete", ["item_id": "item-final-cut"])
        #expect(response.result.placed == false)
        let req = try #require(StubProtocol.requests("action").first)
        #expect(req.httpMethod == "POST")
        let sent = try JSONSerialization.jsonObject(with: try #require(req.httpBody)) as? [String: Any]
        #expect(sent?["op"] as? String == "complete")
        #expect((sent?["args"] as? [String: String])?["item_id"] == "item-final-cut")
    }

    @Test("an error body becomes ACEAPIError with the server's code")
    func errors() async throws {
        StubProtocol.register("err", .init(status: 409, body: try Fixtures.data("error.day_full.json")))
        let api = makeAPI(key: "err")
        do {
            _ = try await api.action("schedule", ["item_id": "x", "day": "today"])
            Issue.record("expected an error")
        } catch let error as ACEAPIError {
            #expect(error.status == 409)
            #expect(error.code == "day_full")
            #expect(error.dayItems.count == 3)
        }
        StubProtocol.register("401", .init(status: 401, body: Data(#"{"error":{"code":"unauthorized","message":"No."}}"#.utf8)))
        do {
            _ = try await makeAPI(key: "401").state()
            Issue.record("expected an error")
        } catch let error as ACEAPIError {
            #expect(error.isUnauthorized)
        }
    }

    @Test("messages sends limit and before as query items")
    func messages() async throws {
        let msgs = try JSONSerialization.jsonObject(with: Fixtures.data("messages.design.json"))
        let body = try JSONSerialization.data(withJSONObject: ["messages": msgs, "has_more": false])
        StubProtocol.register("msgs", .init(status: 200, body: body))
        let page = try await makeAPI(key: "msgs").messages(before: "2026-12-06T10:00:00.000Z", limit: 30)
        #expect(page.messages.count == 6)
        let url = try #require(StubProtocol.requests("msgs").first?.url)
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        #expect(items.contains(URLQueryItem(name: "limit", value: "30")))
        #expect(items.contains(URLQueryItem(name: "before", value: "2026-12-06T10:00:00.000Z")))
    }

    @Test("a failing token provider gives unauthorized without a request")
    func noToken() async throws {
        struct NoSession: Error {}
        let api = makeAPI(key: "notoken", token: { throw NoSession() })
        do {
            _ = try await api.state()
            Issue.record("expected an error")
        } catch let error as ACEAPIError {
            #expect(error.isUnauthorized)
        }
        #expect(StubProtocol.requests("notoken").isEmpty)
    }

    @Test("a redirect is not followed: the bearer, the lent Gmail token and the body go to ACE's server only")
    func redirectRefused() async throws {
        let lent = "ya29.test-only-0123456789abcdef"
        for (index, status) in [301, 302, 303, 307, 308].enumerated() {
            let key = "redirect-\(index)"
            StubProtocol.register(key, .init(status: status, body: Data(#"{"ok":true}"#.utf8),
                                             location: "http://elsewhere.example/api/mail/send"))
            let config = URLSessionConfiguration.ephemeral
            config.protocolClasses = [StubProtocol.self]
            config.httpAdditionalHeaders = ["x-test-key": key]
            let api = LiveAPI(baseURL: URL(string: "http://localhost:4127")!, session: URLSession(configuration: config),
                              mailToken: { lent }, token: { "dev" })
            do {
                try await api.mailSend(draftID: "r-1", ticket: "v1.1.x")
                Issue.record("\(status): a followed redirect read as sent")
            } catch let error as ACEAPIError {
                #expect(error.status == status)
                #expect(error.code == "server_error")
            }
            let hosts = StubProtocol.requests(key).map { $0.url?.host ?? "" }
            #expect(hosts == ["localhost"], "\(status): requests went to \(hosts)")
        }
    }

    func assistantBody() throws -> Data {
        let messages = try JSONSerialization.jsonObject(with: Fixtures.data("messages.design.json")) as! [Any]
        let state = try JSONSerialization.jsonObject(with: Fixtures.data("state.design.json"))
        return try JSONSerialization.data(withJSONObject: ["user_message": messages[0],
                                                           "assistant_message": messages[1], "state": state])
    }

    @Test("send posts text and the shortcut names when there are some")
    func sendShortcuts() async throws {
        StubProtocol.register("send-sc", .init(status: 200, body: try assistantBody()))
        let reply = try await makeAPI(key: "send-sc").send(text: "Run focus", shortcuts: ["Focus: Deep Work", "Log"],
                                                                   shared: nil)
        #expect(reply.assistantMessage.id == "msg-thread-02")
        let req = try #require(StubProtocol.requests("send-sc").first)
        #expect(req.url?.path == "/api/assistant")
        let sent = try JSONSerialization.jsonObject(with: try #require(req.httpBody)) as? [String: Any]
        #expect(sent?["text"] as? String == "Run focus")
        #expect(sent?["shortcuts"] as? [String] == ["Focus: Deep Work", "Log"])
    }

    @Test("send leaves shortcuts out when the list is empty")
    func sendNoShortcuts() async throws {
        StubProtocol.register("send-none", .init(status: 200, body: try assistantBody()))
        _ = try await makeAPI(key: "send-none").send(text: "Hi", shortcuts: [], shared: nil)
        let req = try #require(StubProtocol.requests("send-none").first)
        let sent = try JSONSerialization.jsonObject(with: try #require(req.httpBody)) as? [String: Any]
        #expect(sent?.keys.sorted() == ["text"])
    }

    @Test("send posts shared text as {from, title, text} beside his words")
    func sendShared() async throws {
        StubProtocol.register("send-shared", .init(status: 200, body: try assistantBody()))
        _ = try await makeAPI(key: "send-shared").send(
            text: "Read this chat and file what needs me.", shortcuts: [],
            shared: SharedText(from: .whatsapp, title: "Ravi Kumar", text: "8 Dec 09:15 Ravi Kumar: Hello"))
        let req = try #require(StubProtocol.requests("send-shared").first)
        let sent = try JSONSerialization.jsonObject(with: try #require(req.httpBody)) as? [String: Any]
        #expect(sent?.keys.sorted() == ["shared", "text"])
        #expect(sent?["shared"] as? [String: String]
            == ["from": "whatsapp", "title": "Ravi Kumar", "text": "8 Dec 09:15 Ravi Kumar: Hello"])
    }
}
