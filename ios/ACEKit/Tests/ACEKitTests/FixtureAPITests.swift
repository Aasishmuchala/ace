import Foundation
import Testing
@testable import ACEKit

@Suite("FixtureAPI")
struct FixtureAPITests {
    func makeAPI(failing: Set<String> = []) throws -> FixtureAPI {
        try FixtureAPI.load(name: "design", from: Fixtures.directory, failing: failing)
    }

    @Test("loads any named state fixture")
    func loadsByName() async throws {
        let empty = try FixtureAPI.load(name: "empty", from: Fixtures.directory)
        #expect(try await empty.state().brief.count == 0)
        #expect(throws: (any Error).self) { try FixtureAPI.load(name: "nope", from: Fixtures.directory) }
    }

    @Test("complete and reopen update done, progress, all_done and can_day_change")
    func tick() async throws {
        let api = try makeAPI()
        var s = try await api.action("complete", ["item_id": "item-final-cut"]).state
        #expect(s.todayScreen.items[0].done)
        #expect(s.todayScreen.progressLabel == "1 of 3 done")
        #expect(s.todayScreen.canDayChange)
        s = try await api.action("complete", ["item_id": "item-client-contract"]).state
        #expect(!s.todayScreen.canDayChange)
        s = try await api.action("complete", ["item_id": "item-bank-call"]).state
        #expect(s.todayScreen.progressLabel == "3 of 3 done")
        #expect(s.todayScreen.allDone)
        s = try await api.action("reopen", ["item_id": "item-bank-call"]).state
        #expect(!s.todayScreen.allDone)
        #expect(s.todayScreen.progressLabel == "2 of 3 done")
        #expect(try await api.state() == s)
    }

    @Test("decide removes the row and lowers the brief count")
    func decide() async throws {
        let api = try makeAPI()
        let s = try await api.action("decide", ["item_id": "item-hire-editor", "decision": "yes"]).state
        #expect(s.brief.count == 2)
        #expect(!s.brief.rows.contains { $0.itemID == "item-hire-editor" })
        await #expect(throws: ACEAPIError.self) {
            try await api.action("decide", ["item_id": "item-hire-editor", "decision": "yes"])
        }
    }

    @Test("other ops return the state unchanged; failing ops throw server_error")
    func otherOps() async throws {
        let before = try Fixtures.designState()
        let api = try makeAPI(failing: ["complete"])
        let s = try await api.action("schedule", ["item_id": "item-bank-call", "day": "tomorrow"]).state
        #expect(s == before)
        do {
            _ = try await api.action("complete", ["item_id": "item-final-cut"])
            Issue.record("expected a failure")
        } catch let error as ACEAPIError {
            #expect(error.code == "server_error")
        }
        #expect(try await api.state() == before)
    }

    @Test("send appends the user message and Filed.")
    func send() async throws {
        let api = try makeAPI()
        let reply = try await api.send(text: "Call the bank", shortcuts: [], shared: nil)
        #expect(reply.userMessage.text == "Call the bank")
        #expect(reply.userMessage.role == .user)
        #expect(reply.assistantMessage.blocks == [.text("Filed.")])
        let page = try await api.messages(before: nil, limit: 30)
        #expect(page.messages.count == 8)
        #expect(page.messages.suffix(2).map(\.id) == [reply.userMessage.id, reply.assistantMessage.id])
        #expect(!page.hasMore)
    }

    @Test("messages pages backwards with before and limit")
    func paging() async throws {
        let api = try makeAPI()
        let last = try await api.messages(before: nil, limit: 2)
        #expect(last.messages.map(\.id) == ["msg-thread-05", "msg-thread-06"])
        #expect(last.hasMore)
        let older = try await api.messages(before: last.messages[0].createdAt, limit: 30)
        #expect(older.messages.map(\.id) == ["msg-thread-01", "msg-thread-02", "msg-thread-03", "msg-thread-04"])
        #expect(!older.hasMore)
    }

    @Test("connector tokens are made, listed and revoked")
    func tokens() async throws {
        let api = try makeAPI()
        let made = try await api.createConnectorToken(label: "Laptop")
        #expect(made.token.hasPrefix("ace_"))
        #expect(made.token.count == 47)
        try await api.revokeConnectorToken(id: made.id)
        #expect(try await api.connectorTokens().first?.revokedAt != nil)
    }

    @Test("a fixture with its own messages file serves that thread")
    func namedMessages() async throws {
        let api = try FixtureAPI.load(name: "device", from: Fixtures.directory)
        let page = try await api.messages(before: nil, limit: 30)
        #expect(page.messages.count == 16)
        #expect(page.messages.first?.id == "dev-u1")
        #expect(page.messages.last?.id == "dev-a8")
        #expect(try await api.state() == Fixtures.designState())
    }

    @Test("a fixture without its own messages file falls back to the design thread")
    func fallbackMessages() async throws {
        let api = try FixtureAPI.load(name: "empty", from: Fixtures.directory)
        let page = try await api.messages(before: nil, limit: 30)
        #expect(page.messages.map(\.id).first == "msg-thread-01")
        #expect(page.messages.count == 6)
    }

    @Test("send accepts a list of shortcut names and still answers Filed.")
    func sendWithShortcuts() async throws {
        let api = try makeAPI()
        let reply = try await api.send(text: "Run focus", shortcuts: ["Focus: Deep Work"], shared: nil)
        #expect(reply.assistantMessage.blocks == [.text("Filed.")])
    }

    // MARK: Mail and shared text

    @Test("the mail fixture loads its thread with the reply card")
    func mailFixture() async throws {
        let api = try FixtureAPI.load(name: "mail", from: Fixtures.directory)
        let page = try await api.messages(before: nil, limit: 30)
        #expect(page.messages.map(\.id) == ["mail-u1", "mail-a1", "mail-u2", "mail-a2", "mail-u3", "mail-a3"])
    }

    @Test("mailThread answers thread t1's recipient, others and subject")
    func mailThread() async throws {
        let thread = try await makeAPI().mailThread(threadID: "19b0c1d2e3f40001")
        #expect(thread == MailThread(basis: "19b0c1d2e3f40001", to: "Arun Mehta <arun@renderfarm.example>",
                                     others: [], subject: "Re: Render farm quote"))
    }

    @Test("mailDraft answers r-fixture-1 with a ticket of the contract's form, and mailSend succeeds")
    func mailDraftAndSend() async throws {
        let api = try makeAPI()
        let draft = try await api.mailDraft(threadID: "19b0c1d2e3f40001", basis: "19b0c1d2e3f40001", body: "Ok.",
                                            all: false)
        #expect(draft.draftID == "r-fixture-1")
        #expect(draft.ticket.wholeMatch(of: /v1\.\d{1,16}\.[A-Za-z0-9_-]{43}/) != nil)
        try await api.mailSend(draftID: draft.draftID, ticket: draft.ticket)
    }

    @Test("mail_thread, mail_draft and mail_send in failing make each call fail")
    func mailFailing() async throws {
        let api = try makeAPI(failing: ["mail_thread", "mail_draft", "mail_send"])
        await #expect(throws: ACEAPIError.self) { _ = try await api.mailThread(threadID: "19b0c1d2e3f40001") }
        await #expect(throws: ACEAPIError.self) {
            _ = try await api.mailDraft(threadID: "19b0c1d2e3f40001", basis: "19b0c1d2e3f40001", body: "x", all: true)
        }
        await #expect(throws: ACEAPIError.self) { try await api.mailSend(draftID: "r-fixture-1", ticket: "t") }
    }

    @Test("send with shared text stores his words and one line naming it, never the shared text")
    func sendShared() async throws {
        let api = try makeAPI()
        let shared = SharedText(from: .whatsapp, title: "Ravi Kumar",
                                text: "8 Dec 09:15 Ravi Kumar: Approve the slab?\n8 Dec 09:22 Ravi Kumar: Invoice open")
        let reply = try await api.send(text: "Read this chat and file what needs me.", shortcuts: [], shared: shared)
        #expect(reply.userMessage.text == "Read this chat and file what needs me.\n[Shared: Ravi Kumar, 2 lines]")
        #expect(reply.userMessage.text?.contains("slab") == false)
        #expect(reply.assistantMessage.blocks == [.text("Filed.")])
    }
}
