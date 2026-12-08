import Foundation
import Testing
@testable import ACEKit

/// Counts how often the lent Gmail token was asked for, and hands out the one it holds.
actor MailTokenLog {
    var asks = 0
    var value: String?

    init(_ value: String?) { self.value = value }

    func ask() -> String? {
        asks += 1
        return value
    }

    func set(_ new: String?) { value = new }
}

/// Records what a relay server was asked to start with.
actor SharedLog {
    var seen: [SharedText?] = []
    func add(_ shared: SharedText?) { seen.append(shared) }
}

@Suite("Mail")
struct MailTests {
    static let token = "ya29.test-only-0123456789abcdef"

    func makeAPI(key: String, mailToken: LiveAPI.MailTokenProvider? = nil) -> LiveAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        config.httpAdditionalHeaders = ["x-test-key": key]
        return LiveAPI(baseURL: URL(string: "http://localhost:4127")!, session: URLSession(configuration: config),
                       mailToken: mailToken, token: { "dev" })
    }

    func sentJSON(_ request: URLRequest) throws -> [String: Any] {
        let object = try JSONSerialization.jsonObject(with: try #require(request.httpBody)) as? [String: Any]
        return try #require(object)
    }

    // MARK: Every path the app can call

    /// One entry per server call LiveAPI makes: its name, method, path (the part before any id), and whether it
    /// carries the lent token.
    struct Call: Sendable {
        var name: String
        var method: String
        var path: String
        var lends: Bool
        var run: @Sendable (LiveAPI) async throws -> Void
    }

    static let calls: [Call] = [
        Call(name: "state", method: "GET", path: "api/state", lends: false) { _ = try await $0.state() },
        Call(name: "action", method: "POST", path: "api/action", lends: false) { _ = try await $0.action("complete") },
        Call(name: "send", method: "POST", path: "api/assistant", lends: true) {
            _ = try await $0.send(text: "Hi", shortcuts: [], shared: nil)
        },
        Call(name: "messages", method: "GET", path: "api/messages", lends: false) {
            _ = try await $0.messages(before: nil, limit: 30)
        },
        Call(name: "putCalendar", method: "PUT", path: "api/calendar", lends: false) {
            _ = try await $0.putCalendar(days: [])
        },
        Call(name: "registerDevice", method: "POST", path: "api/devices", lends: false) {
            try await $0.registerDevice(apnsToken: "abcd", env: .development)
        },
        Call(name: "unregisterDevice", method: "DELETE", path: "api/devices", lends: false) {
            try await $0.unregisterDevice(apnsToken: "abcd", env: .development)
        },
        Call(name: "createConnectorToken", method: "POST", path: "api/connector/token", lends: false) {
            _ = try await $0.createConnectorToken(label: "Claude")
        },
        Call(name: "connectorTokens", method: "GET", path: "api/connector/tokens", lends: false) {
            _ = try await $0.connectorTokens()
        },
        Call(name: "revokeConnectorToken", method: "DELETE", path: "api/connector/token/", lends: false) {
            try await $0.revokeConnectorToken(id: "tok-1")
        },
        Call(name: "deskConnect", method: "POST", path: "api/desk/connect", lends: false) {
            _ = try await $0.deskConnect(code: "x")
        },
        Call(name: "deskStatus", method: "GET", path: "api/desk", lends: false) { _ = try await $0.deskStatus() },
        Call(name: "deskRefresh", method: "POST", path: "api/desk/refresh", lends: false) {
            _ = try await $0.deskRefresh()
        },
        Call(name: "deskDisconnect", method: "DELETE", path: "api/desk", lends: false) {
            _ = try await $0.deskDisconnect()
        },
        Call(name: "relayStart", method: "POST", path: "api/assistant/turn", lends: true) {
            _ = try await $0.relayStart(text: "Hi", shortcuts: [], model: nil, shared: nil)
        },
        Call(name: "relayNext", method: "POST", path: "api/assistant/turn/continue", lends: true) {
            _ = try await $0.relayNext(turn: "t", requestBody: "{}", result: .transport(httpStatus: nil, code: nil))
        },
        Call(name: "mailThread", method: "POST", path: "api/mail/thread", lends: true) {
            _ = try await $0.mailThread(threadID: "19b0c1d2e3f40001")
        },
        Call(name: "mailDraft", method: "POST", path: "api/mail/draft", lends: true) {
            _ = try await $0.mailDraft(threadID: "19b0c1d2e3f40001", basis: "19b0c1d2e3f40001", body: "Ok.",
                                       all: false)
        },
        Call(name: "mailSend", method: "POST", path: "api/mail/send", lends: true) {
            try await $0.mailSend(draftID: "r-1", ticket: "v1.1.x")
        },
    ]

    /// The `request("METHOD", "path"` calls written in ACEKit's sources, with an interpolated id cut off.
    static func pathsInSources() throws -> Set<String> {
        let sources = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/ACEKit")
        let files = FileManager.default.enumerator(at: sources, includingPropertiesForKeys: nil)?
            .compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" } ?? []
        var found: Set<String> = []
        for file in files {
            let text = try String(contentsOf: file, encoding: .utf8)
            for match in text.matches(of: /request\("([A-Z]+)",\s*"([^"]*)"/) {
                var path = String(match.output.2)
                if let cut = path.range(of: "\\(") { path = String(path[..<cut.lowerBound]) }
                found.insert("\(match.output.1) \(path)")
            }
        }
        return found
    }

    @Test("the list below holds every server call written in ACEKit, and nothing else")
    func listIsComplete() throws {
        let listed = Set(Self.calls.map { "\($0.method) \($0.path)" })
        let written = try Self.pathsInSources()
        #expect(written.count >= 19)
        #expect(written == listed)
    }

    @Test("the lent token is asked for, and sent as the header, on exactly the six paths and never on another")
    func headerOnlyOnSixPaths() async throws {
        let log = MailTokenLog(Self.token)
        var lentPaths: Set<String> = []
        for call in Self.calls {
            let key = "mail-paths-\(call.name)"
            StubProtocol.register(key, .init(status: 200, body: Data("{}".utf8)))
            let before = await log.asks
            try? await call.run(makeAPI(key: key) { await log.ask() })
            let request = try #require(StubProtocol.requests(key).first, "\(call.name) made no request")
            #expect(request.httpMethod == call.method, "\(call.name)")
            let path = String(request.url?.path.dropFirst() ?? "")
            #expect(path.hasPrefix(call.path), "\(call.name) went to \(path)")
            let header = request.value(forHTTPHeaderField: "x-ace-mail")
            let asked = await log.asks - before
            if call.lends {
                #expect(header == Self.token, "\(call.name) must carry the token")
                #expect(asked == 1, "\(call.name) asked \(asked) times")
                lentPaths.insert(path)
            } else {
                #expect(header == nil, "\(call.name) must not carry the token")
                #expect(asked == 0, "\(call.name) asked for the token")
            }
            // Nowhere but in that one header: not in the address, not in the body, not in another header.
            #expect(request.url?.absoluteString.contains(Self.token) == false)
            #expect(String(decoding: request.httpBody ?? Data(), as: UTF8.self).contains(Self.token) == false)
            let others = (request.allHTTPHeaderFields ?? [:]).filter { $0.key.lowercased() != "x-ace-mail" }
            #expect(others.values.allSatisfy { !$0.contains(Self.token) }, "\(call.name)")
        }
        #expect(lentPaths == LiveAPI.mailTokenPaths)
        #expect(LiveAPI.mailTokenPaths.count == 6)
    }

    @Test("with no provider, or a provider that has no token, no call carries the header")
    func noTokenNoHeader() async throws {
        let log = MailTokenLog(nil)
        let providers: [LiveAPI.MailTokenProvider?] = [nil, { await log.ask() }]
        for (index, provider) in providers.enumerated() {
            for call in Self.calls where call.lends {
                let key = "mail-none-\(index)-\(call.name)"
                StubProtocol.register(key, .init(status: 200, body: Data("{}".utf8)))
                try? await call.run(makeAPI(key: key, mailToken: provider))
                let request = try #require(StubProtocol.requests(key).first)
                #expect(request.value(forHTTPHeaderField: "x-ace-mail") == nil, "\(call.name)")
            }
        }
        #expect(await log.asks == 6)
    }

    @Test("a token outside the server's form (20 to 2048 printable ASCII, no space) is left out")
    func tokenForm() async throws {
        let good = [String(repeating: "a", count: 20), String(repeating: "~", count: 2048), Self.token]
        let bad = [String(repeating: "a", count: 19), String(repeating: "a", count: 2049), "ya29.has a space 012345",
                   "ya29.line\r\nx-evil: 1-0123456", "ya29.tab\there-0123456789", "ya29.é-0123456789abcdef", ""]
        for token in good { #expect(LiveAPI.isUsableMailToken(token), "\(token.prefix(30))") }
        for token in bad { #expect(!LiveAPI.isUsableMailToken(token), "\(token.prefix(30))") }
        for (index, token) in bad.enumerated() {
            let key = "mail-bad-\(index)"
            StubProtocol.register(key, .init(status: 200, body: Data("{}".utf8)))
            try? await makeAPI(key: key) { token }.mailSend(draftID: "r-1", ticket: "v1.1.x")
            let request = try #require(StubProtocol.requests(key).first)
            #expect(request.value(forHTTPHeaderField: "x-ace-mail") == nil)
        }
    }

    @Test("the provider is asked on every request, so a refreshed token goes out on the next one")
    func askedEachTime() async throws {
        let log = MailTokenLog("ya29.first-0123456789abcdef")
        let api = makeAPI(key: "mail-fresh") { await log.ask() }
        StubProtocol.register("mail-fresh", .init(status: 200, body: Data(#"{"ok":true}"#.utf8)))
        try await api.mailSend(draftID: "r-1", ticket: "v1.1.x")
        await log.set("ya29.second-0123456789abcdef")
        try await api.mailSend(draftID: "r-1", ticket: "v1.1.x")
        let headers = StubProtocol.requests("mail-fresh").map { $0.value(forHTTPHeaderField: "x-ace-mail") }
        #expect(headers == ["ya29.first-0123456789abcdef", "ya29.second-0123456789abcdef"])
    }

    // MARK: The three mail routes

    @Test("mailThread posts {thread_id} and decodes basis, to, others and subject")
    func mailThread() async throws {
        let body = #"{"ok":true,"basis":"19b0c1d2e3f40001","to":"Arun Mehta <arun@renderfarm.example>","others":["a@b.example"],"subject":"Re: Render farm quote"}"#
        StubProtocol.register("mail-thread", .init(status: 200, body: Data(body.utf8)))
        let thread = try await makeAPI(key: "mail-thread").mailThread(threadID: "19b0c1d2e3f40001")
        #expect(thread == MailThread(basis: "19b0c1d2e3f40001", to: "Arun Mehta <arun@renderfarm.example>",
                                     others: ["a@b.example"], subject: "Re: Render farm quote"))
        let request = try #require(StubProtocol.requests("mail-thread").first)
        #expect(request.url?.absoluteString == "http://localhost:4127/api/mail/thread")
        #expect(request.httpMethod == "POST")
        #expect(try sentJSON(request) as? [String: String] == ["thread_id": "19b0c1d2e3f40001"])
    }

    @Test("mailDraft posts {thread_id, basis, body, all} and decodes the draft id and ticket")
    func mailDraft() async throws {
        let ticket = "v1.1765168200000." + String(repeating: "b", count: 43)
        let body = #"{"ok":true,"draft_id":"r-123","ticket":"\#(ticket)"}"#
        StubProtocol.register("mail-draft", .init(status: 200, body: Data(body.utf8)))
        let draft = try await makeAPI(key: "mail-draft").mailDraft(
            threadID: "19b0c1d2e3f40002", basis: "19b0c1d2e3f40012", body: "Thanks.\nDev", all: true)
        #expect(draft == MailDraft(draftID: "r-123", ticket: ticket))
        let request = try #require(StubProtocol.requests("mail-draft").first)
        #expect(request.url?.path == "/api/mail/draft")
        let sent = try sentJSON(request)
        #expect(sent.keys.sorted() == ["all", "basis", "body", "thread_id"])
        #expect(sent["thread_id"] as? String == "19b0c1d2e3f40002")
        #expect(sent["basis"] as? String == "19b0c1d2e3f40012")
        #expect(sent["body"] as? String == "Thanks.\nDev")
        #expect(sent["all"] as? Bool == true)
    }

    @Test("mailSend posts {draft_id, ticket} and takes {ok:true}")
    func mailSend() async throws {
        StubProtocol.register("mail-send", .init(status: 200, body: Data(#"{"ok":true}"#.utf8)))
        try await makeAPI(key: "mail-send").mailSend(draftID: "r-123", ticket: "v1.1.abc")
        let request = try #require(StubProtocol.requests("mail-send").first)
        #expect(request.url?.path == "/api/mail/send")
        #expect(try sentJSON(request) as? [String: String] == ["draft_id": "r-123", "ticket": "v1.1.abc"])
    }

    @Test("a mail error keeps the server's code and sentence; only mail_auth reads as a refused token")
    func mailErrors() async throws {
        let cases: [(Int, String, String)] = [
            (409, "mail_auth", "Gmail is disconnected. Connect it again in Settings."),
            (409, "mail_blocked", "Your Google Workspace admin has turned off Gmail for apps. Ask them to allow ACE."),
            (409, "mail_scope", "Gmail did not allow this. Connect it again and allow both boxes."),
            (409, "mail_api_off", "The Gmail API is off in your Google project. Turn it on, then try again."),
            (409, "mail_cannot_reply", "That mail cannot be answered from ACE. Open it in Gmail."),
            (429, "mail_busy", "Gmail is busy. Try again in a minute."),
            (409, "mail_something_new", "A sentence the app has never seen."),
        ]
        for (index, (status, code, sentence)) in cases.enumerated() {
            let key = "mail-err-\(index)"
            let body = #"{"error":{"code":"\#(code)","message":"\#(sentence)"}}"#
            StubProtocol.register(key, .init(status: status, body: Data(body.utf8)))
            do {
                _ = try await makeAPI(key: key).mailThread(threadID: "19b0c1d2e3f40001")
                Issue.record("expected an error for \(code)")
            } catch let error as ACEAPIError {
                #expect(error.status == status)
                #expect(error.code == code)
                #expect(error.message == sentence)
                #expect(error.isMailAuth == (code == "mail_auth"), "\(code)")
                #expect(error.isUnauthorized == false, "a mail problem is never a signed-out session")
            }
        }
    }

    @Test("the mail wire types decode the contract's answers and ignore ok")
    func wireDecoding() throws {
        let thread = try ACEJSON.decoder().decode(MailThread.self, from: Data(
            #"{"ok":true,"basis":"19b0c1d2e3f40012","to":"accounts@banyan.example","others":["Priya Menon <priya@banyan.example>","finance@banyan.example"],"subject":"Re: Invoice 0042 overdue"}"#.utf8))
        #expect(thread.others.count == 2)
        #expect(thread.to == "accounts@banyan.example")
        #expect(throws: (any Error).self) {
            try ACEJSON.decoder().decode(MailDraft.self, from: Data(#"{"ok":true,"draft_id":"r-1"}"#.utf8))
        }
    }

    // MARK: Shared text

    @Test("shared text encodes as {from, text, title} and decodes back")
    func sharedEncodes() throws {
        let shared = SharedText(from: .whatsapp, title: "Ravi Kumar", text: "Hello")
        let text = String(decoding: try ACEJSON.encoder().encode(shared), as: UTF8.self)
        #expect(text == #"{"from":"whatsapp","text":"Hello","title":"Ravi Kumar"}"#)
        #expect(try ACEJSON.decoder().decode(SharedText.self, from: Data(text.utf8)) == shared)
        #expect(throws: (any Error).self) {
            try ACEJSON.decoder().decode(SharedText.self, from: Data(#"{"from":"mail","text":"a","title":"b"}"#.utf8))
        }
    }

    @Test("shared text is valid with a title of 1 to 80 and a text of 1 to 12000, counted as the server counts")
    func sharedLimits() {
        #expect(SharedText(from: .text, title: String(repeating: "t", count: 80),
                           text: String(repeating: "x", count: 12_000)).isValid)
        #expect(!SharedText(from: .text, title: String(repeating: "t", count: 81), text: "x").isValid)
        #expect(!SharedText(from: .text, title: "t", text: String(repeating: "x", count: 12_001)).isValid)
        #expect(!SharedText(from: .text, title: "", text: "x").isValid)
        #expect(!SharedText(from: .text, title: "t", text: "").isValid)
        // 41 emoji are 41 characters but 82 UTF-16 units: the server's limit of 80 refuses them.
        #expect(!SharedText(from: .text, title: String(repeating: "😀", count: 41), text: "x").isValid)
        #expect(SharedText.From(rawValue: "whatsapp") == .whatsapp)
        #expect(SharedText.From.text.rawValue == ShareInbox.Entry.Kind.text.rawValue)
        #expect(SharedText.From.whatsapp.rawValue == ShareInbox.Entry.Kind.whatsapp.rawValue)
    }

    @Test("the relay client hands shared text to the server's start, and nil when there is none")
    func relayClientPassesShared() async throws {
        struct Server: RelayServer {
            let log: SharedLog
            let done: RelayStep
            func start(text: String, shortcuts: [String], model: String?, shared: SharedText?) async throws
                -> RelayStep {
                await log.add(shared)
                return done
            }
            func next(turn: String, requestBody: String, result: RelayResult) async throws -> RelayStep { done }
        }
        struct Tokens: PlanTokens {
            func token() async throws -> String { "plan" }
            func refreshed() async throws -> String { "plan" }
        }
        struct Transport: ModelTransport {
            func run(body: String, token: String) async -> ModelRun { .cut }
        }
        let messages = try Fixtures.designMessages()
        let response = AssistantResponse(userMessage: messages[0], assistantMessage: messages[1],
                                         state: try Fixtures.designState())
        let log = SharedLog()
        let client = RelayClient(server: Server(log: log, done: .done(response, relayError: nil)),
                                 transport: Transport(), tokens: Tokens())
        let shared = SharedText(from: .whatsapp, title: "Ravi", text: "Hi")
        _ = try await client.send(text: "Read this chat and file what needs me.", shared: shared)
        _ = try await client.send(text: "Hi")
        #expect(await log.seen == [shared, nil])
    }
}
