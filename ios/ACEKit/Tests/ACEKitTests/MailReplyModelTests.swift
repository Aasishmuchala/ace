import ACEKit
import Foundation
import Testing

// The reply sheet's state machine (`ios/ACE/Mail/MailReplyModel.swift`) lives in the app target, which has no unit
// tests of its own. `AppSources/` holds two links to the app's files (`MailReplyModel.swift`, `MailSentStore.swift`),
// so the very same source is compiled into this test target and run here on the Mac, against a server whose mail
// calls can be held open. `AppModel` below stands in for the app's model: the reply model only reads its `api` and
// reports mail errors to it. If the reply model comes to need more of the app, this file is where that shows.

/// Stands in for the app's model.
@MainActor
final class AppModel {
    let api: any ACEAPI
    var routeFailures: [String] = []

    init(api: any ACEAPI) { self.api = api }

    func mailRouteFailed(_ error: any Error) async {
        routeFailures.append((error as? ACEAPIError)?.code ?? "?")
    }
}

/// A server whose three mail calls are scripted, counted, and can be held open. Every other call fails.
final class HeldMailAPI: ACEAPI, @unchecked Sendable {
    struct NotMail: Error {}

    private let lock = NSLock()
    private var threads = 0
    private var drafts: [(basis: String, body: String, all: Bool)] = []
    private var sends: [MailDraft] = []
    private var threadAnswers: [Result<MailThread, ACEAPIError>] = []
    private var draftAnswers: [Result<MailDraft, ACEAPIError>] = []
    private var sendAnswers: [ACEAPIError?] = []
    private var holdingDraft = false
    private var holdingSend = false
    private var heldDrafts: [CheckedContinuation<Void, Never>] = []
    private var heldSends: [CheckedContinuation<Void, Never>] = []

    var threadCalls: Int { lock.withLock { threads } }
    var draftCalls: [(basis: String, body: String, all: Bool)] { lock.withLock { drafts } }
    /// The draft id and ticket of every `mailSend`, in order.
    var sendCalls: [MailDraft] { lock.withLock { sends } }
    var isDraftHeld: Bool { lock.withLock { !heldDrafts.isEmpty } }
    var isSendHeld: Bool { lock.withLock { !heldSends.isEmpty } }

    /// The next answers, in order; with none left a call succeeds.
    func onThread(_ answer: Result<MailThread, ACEAPIError>) { lock.withLock { threadAnswers.append(answer) } }
    func onDraft(_ answer: Result<MailDraft, ACEAPIError>) { lock.withLock { draftAnswers.append(answer) } }
    func onSend(failing error: ACEAPIError) { lock.withLock { sendAnswers.append(error) } }

    /// From now on a draft (or send) call does not answer until it is let go.
    func holdDraft() { lock.withLock { holdingDraft = true } }
    func holdSend() { lock.withLock { holdingSend = true } }

    /// Every held call answers (there is one, unless the model under test made a call it must not make).
    func letDraftGo() {
        let held = lock.withLock { () -> [CheckedContinuation<Void, Never>] in
            holdingDraft = false
            defer { heldDrafts = [] }
            return heldDrafts
        }
        held.forEach { $0.resume() }
    }

    func letSendGo() {
        let held = lock.withLock { () -> [CheckedContinuation<Void, Never>] in
            holdingSend = false
            defer { heldSends = [] }
            return heldSends
        }
        held.forEach { $0.resume() }
    }

    func mailThread(threadID: String) async throws -> MailThread {
        let answer = lock.withLock { () -> Result<MailThread, ACEAPIError> in
            threads += 1
            if !threadAnswers.isEmpty { return threadAnswers.removeFirst() }
            return .success(MailThread(basis: "19b0c1d2e3f40001", to: "Meera Rao <meera@studio.example>",
                                       others: ["Arun <arun@studio.example>"], subject: "Re: Thursday"))
        }
        return try answer.get()
    }

    func mailDraft(threadID: String, basis: String, body: String, all: Bool) async throws -> MailDraft {
        let hold = lock.withLock { () -> Bool in
            drafts.append((basis, body, all))
            return holdingDraft
        }
        if hold { await withCheckedContinuation { held in lock.withLock { heldDrafts.append(held) } } }
        let answer = lock.withLock { () -> Result<MailDraft, ACEAPIError> in
            if !draftAnswers.isEmpty { return draftAnswers.removeFirst() }
            return .success(MailDraft(draftID: "r-\(drafts.count)", ticket: "v1.1.ticket\(drafts.count)"))
        }
        return try answer.get()
    }

    func mailSend(draftID: String, ticket: String) async throws {
        let hold = lock.withLock { () -> Bool in
            sends.append(MailDraft(draftID: draftID, ticket: ticket))
            return holdingSend
        }
        if hold { await withCheckedContinuation { held in lock.withLock { heldSends.append(held) } } }
        if let error = lock.withLock({ sendAnswers.isEmpty ? nil : sendAnswers.removeFirst() }) { throw error }
    }

    func state() async throws -> ACEState { throw NotMail() }
    func action(_ call: OpCall) async throws -> ActionResponse { throw NotMail() }
    func send(text: String, shortcuts: [String], shared: SharedText?) async throws -> AssistantResponse {
        throw NotMail()
    }
    func messages(before: String?, limit: Int) async throws -> MessagesPage { throw NotMail() }
    func putCalendar(days: [CalendarDay]) async throws -> ACEState { throw NotMail() }
    func registerDevice(apnsToken: String, env: DeviceEnvironment) async throws { throw NotMail() }
    func unregisterDevice(apnsToken: String, env: DeviceEnvironment) async throws { throw NotMail() }
    func createConnectorToken(label: String) async throws -> ConnectorTokenCreated { throw NotMail() }
    func connectorTokens() async throws -> [ConnectorTokenInfo] { throw NotMail() }
    func revokeConnectorToken(id: String) async throws { throw NotMail() }
    func deskConnect(code: String) async throws -> ACEState { throw NotMail() }
    func deskStatus() async throws -> DeskInfo { throw NotMail() }
    func deskRefresh() async throws -> ACEState { throw NotMail() }
    func deskDisconnect() async throws -> ACEState { throw NotMail() }
}

@MainActor
@Suite("MailReplyModel", .serialized, .timeLimit(.minutes(1)))
struct MailReplyModelTests {
    static let action = MailReplyAction(threadID: "19b0c1d2e3f40001", toName: "Meera Rao", subject: "Re: Thursday",
                                        body: "Thursday works.", others: 1, send: true)
    static let firstDraft = MailDraft(draftID: "r-1", ticket: "v1.1.ticket1")

    /// Every test starts with no card recorded as sent, whatever an earlier run left behind.
    init() {
        UserDefaults.standard.removeObject(forKey: MailSentStore.key)
        MailSentStore.Box.shared.ids = []
    }

    /// The sheet as it opens on a card: the model for the button, with the thread read.
    func open(_ buttonID: String, send: Bool = true) async -> (MailReplyModel, HeldMailAPI, AppModel) {
        let server = HeldMailAPI()
        let app = AppModel(api: server)
        var action = Self.action
        action.send = send
        let model = MailReplyModel.forCard(action: action, buttonID: buttonID, app: app)
        await model.load()
        #expect(model.phase == .ready)
        return (model, server, app)
    }

    /// Lets the main actor's waiting work run until `done` holds (a held call was reached).
    func until(_ done: () -> Bool) async {
        for _ in 0..<5000 where !done() { await Task.yield() }
        #expect(done())
    }

    func refusal(_ code: String, status: Int = 409) -> ACEAPIError {
        ACEAPIError(status: status, code: code, message: "The sentence of \(code).")
    }

    // MARK: One tap, one draft, one send

    @Test("two taps on Send in a row with the draft call held: one draft, one send, of the text on screen")
    func doubleTap() async {
        let id = "mail:reply:19b0c1d2e3f40001:double"
        let (model, server, _) = await open(id)
        model.body = "Thursday at 4 works."
        server.holdDraft()
        let first = Task { @MainActor in await model.send() }
        let second = Task { @MainActor in await model.send() }
        await until { server.isDraftHeld }
        // More taps on both buttons while the draft call is in flight; the text and the toggle no longer change.
        await model.send()
        await model.save()
        model.body = "Changed after the tap."
        model.all = true
        #expect(model.phase == .drafting(.send))
        #expect(server.draftCalls.count == 1)
        #expect(server.sendCalls.isEmpty)

        server.holdSend()
        server.letDraftGo()
        await until { server.isSendHeld }
        // Taps while the send is in flight.
        await model.send()
        await model.save()
        #expect(model.phase == .sending(Self.firstDraft))
        #expect(server.sendCalls == [Self.firstDraft])

        server.letSendGo()
        await first.value
        await second.value
        #expect(model.phase == .sent)
        #expect(MailSentStore.isSent(id))
        // Taps after "Sent.".
        await model.send()
        await model.save()
        #expect(server.draftCalls.count == 1)
        #expect(server.draftCalls.first?.body == "Thursday at 4 works.")
        #expect(server.draftCalls.first?.all == false)
        #expect(server.draftCalls.first?.basis == "19b0c1d2e3f40001")
        #expect(server.sendCalls == [Self.firstDraft])
    }

    @Test("Send and Save as draft tapped in a row: only the first tap counts")
    func sendThenSave() async {
        let (model, server, _) = await open("mail:reply:19b0c1d2e3f40001:sendsave")
        server.holdDraft()
        let send = Task { @MainActor in await model.send() }
        let save = Task { @MainActor in await model.save() }
        await until { server.isDraftHeld }
        server.letDraftGo()
        await send.value
        await save.value
        #expect(model.phase == .sent)
        #expect(server.draftCalls.count == 1)
        #expect(server.sendCalls == [Self.firstDraft])
    }

    @Test("with sending off the Send tap does nothing; Save as draft makes one draft and nothing is sent")
    func sendingOff() async {
        let (model, server, _) = await open("mail:reply:19b0c1d2e3f40001:off", send: false)
        await model.send()
        #expect(model.phase == .ready)
        #expect(server.draftCalls.isEmpty)
        await model.save()
        await model.save()
        await model.send()
        #expect(model.phase == .saved)
        #expect(server.draftCalls.count == 1)
        #expect(server.sendCalls.isEmpty)
    }

    // MARK: Try again

    @Test("Try again after mail_busy, mail_unreachable and mail_auth sends the same draft and ticket; no second draft")
    func tryAgain() async {
        let (model, server, app) = await open("mail:reply:19b0c1d2e3f40001:again")
        for code in [MailErrorCode.busy, MailErrorCode.unreachable, MailErrorCode.auth] {
            server.onSend(failing: refusal(code, status: 503))
        }
        await model.send()
        #expect(model.phase == .sendFailed(Self.firstDraft, "The sentence of mail_busy."))
        #expect(model.tryAgainIntent == .send)
        await model.save()
        #expect(server.draftCalls.count == 1)
        await model.send()
        await model.send()
        await model.send()
        #expect(model.phase == .sent)
        #expect(server.draftCalls.count == 1)
        #expect(server.sendCalls == Array(repeating: Self.firstDraft, count: 4))
        #expect(app.routeFailures == [MailErrorCode.busy, MailErrorCode.unreachable, MailErrorCode.auth])
    }

    @Test("a draft call that failed with a repeat code is made again on Try again, and still nothing is sent twice")
    func draftAgain() async {
        let (model, server, _) = await open("mail:reply:19b0c1d2e3f40001:draftagain")
        server.onDraft(.failure(refusal(MailErrorCode.busy, status: 503)))
        await model.send()
        #expect(model.phase == .draftFailed(.send, "The sentence of mail_busy."))
        #expect(server.sendCalls.isEmpty)
        await model.save()
        #expect(server.draftCalls.count == 1)
        await model.send()
        #expect(model.phase == .sent)
        #expect(server.draftCalls.count == 2)
        #expect(server.sendCalls.count == 1)
    }

    @Test("an answer that never came reads as unsure; Try again sends the same draft, and mail_gone records the card")
    func unsureThenGone() async {
        let id = "mail:reply:19b0c1d2e3f40001:unsure"
        let (model, server, _) = await open(id)
        server.onSend(failing: .network("Could not reach ACE."))
        server.onSend(failing: refusal(MailErrorCode.gone))
        await model.send()
        #expect(model.phase == .unsure(Self.firstDraft))
        #expect(model.note == MailReplyModel.unsureSentence)
        #expect(!MailSentStore.isSent(id))
        await model.send()
        #expect(model.phase == .ended("The sentence of mail_gone.", openGmail: false))
        #expect(MailSentStore.isSent(id))
        #expect(server.draftCalls.count == 1)
        #expect(server.sendCalls == [Self.firstDraft, Self.firstDraft])
    }

    @Test("mail_gone with no unknown outcome before it records nothing")
    func goneAlone() async {
        let id = "mail:reply:19b0c1d2e3f40001:gone"
        let (model, server, _) = await open(id)
        server.onSend(failing: refusal(MailErrorCode.gone))
        await model.send()
        #expect(model.phase == .ended("The sentence of mail_gone.", openGmail: false))
        #expect(!MailSentStore.isSent(id))
    }

    @Test("unsure, then a refusal that settles nothing: not recorded as sent; the caution shows now and on the next sheet")
    func unsureThenRefused() async {
        let id = "mail:reply:19b0c1d2e3f40001:expired"
        let (model, server, app) = await open(id)
        server.onSend(failing: ACEAPIError(status: 502, code: "server_error", message: "Bad gateway"))
        server.onSend(failing: refusal("bad_request", status: 400))
        await model.send()
        #expect(model.phase == .unsure(Self.firstDraft))
        await model.send()
        #expect(model.phase == .ended("The sentence of bad_request. \(MailReplyModel.maybeSentSentence)", openGmail: true))
        #expect(!MailSentStore.isSent(id))
        // The card is tapped again: a new model, a new read, and the caution above its buttons.
        let next = MailReplyModel.forCard(action: Self.action, buttonID: id, app: app)
        #expect(next !== model)
        await next.load()
        #expect(next.note == MailReplyModel.maybeSentSentence)
        #expect(server.threadCalls == 2)
        #expect(server.draftCalls.count == 1)
    }

    // MARK: The sheet closed and opened again

    @Test("the card opened again while its send is in flight gets the same model: no second read, draft or send")
    func reopenedDuringSend() async {
        let id = "mail:reply:19b0c1d2e3f40001:reopen"
        let (model, server, app) = await open(id)
        server.holdSend()
        let tap = Task { @MainActor in await model.send() }
        await until { server.isSendHeld }
        let again = MailReplyModel.forCard(action: Self.action, buttonID: id, app: app)
        #expect(again === model)
        await again.load()
        await again.send()
        await again.save()
        #expect(server.threadCalls == 1)
        #expect(server.draftCalls.count == 1)
        #expect(server.sendCalls == [Self.firstDraft])
        server.letSendGo()
        await tap.value
        #expect(model.phase == .sent)
        #expect(MailSentStore.isSent(id))
    }

    @Test("mail_moved ends the sheet and sends nothing; the card's next sheet reads the thread again")
    func movedThenReopened() async {
        let id = "mail:reply:19b0c1d2e3f40001:moved"
        let (model, server, app) = await open(id)
        model.body = "His own words."
        server.onDraft(.failure(refusal(MailErrorCode.moved)))
        await model.send()
        #expect(model.phase == .ended("The sentence of mail_moved.", openGmail: false))
        await model.send()
        #expect(server.draftCalls.count == 1)
        #expect(server.sendCalls.isEmpty)
        let next = MailReplyModel.forCard(action: Self.action, buttonID: id, app: app)
        #expect(next !== model)
        #expect(next.body == "His own words.")
        await next.load()
        #expect(server.threadCalls == 2)
        #expect(next.phase == .ready)
    }

    // MARK: Codes that end the sheet (build-log note 36)

    @Test("mail_blocked and mail_cannot_reply end the sheet with the server's sentence; no Try again, nothing sent")
    func blockedAndCannotReply() async {
        let blockedID = "mail:reply:19b0c1d2e3f40001:blocked"
        let (blocked, server, app) = await open(blockedID)
        server.onDraft(.failure(refusal(MailErrorCode.blocked, status: 403)))
        await blocked.send()
        #expect(blocked.phase == .ended("The sentence of mail_blocked.", openGmail: false))
        #expect(blocked.tryAgainIntent == nil)
        #expect(blocked.isFinished)
        await blocked.send()
        await blocked.save()
        #expect(server.draftCalls.count == 1)
        #expect(server.sendCalls.isEmpty)
        #expect(app.routeFailures == [MailErrorCode.blocked])

        let onSendID = "mail:reply:19b0c1d2e3f40001:blockedsend"
        let (onSend, sendServer, _) = await open(onSendID)
        sendServer.onSend(failing: refusal(MailErrorCode.blocked, status: 403))
        await onSend.send()
        #expect(onSend.phase == .ended("The sentence of mail_blocked.", openGmail: false))
        #expect(!MailSentStore.isSent(onSendID))
        await onSend.send()
        #expect(sendServer.sendCalls.count == 1)

        let unreadable = HeldMailAPI()
        unreadable.onThread(.failure(refusal(MailErrorCode.cannotReply, status: 422)))
        let cannot = MailReplyModel.forCard(action: Self.action, buttonID: "mail:reply:19b0c1d2e3f40001:cannot",
                                            app: AppModel(api: unreadable))
        await cannot.load()
        #expect(cannot.phase == .unreadable("The sentence of mail_cannot_reply.", openGmail: true))
        #expect(cannot.offersGmail)
        await cannot.send()
        await cannot.save()
        #expect(unreadable.draftCalls.isEmpty)

        let (cannotDraft, draftServer, _) = await open("mail:reply:19b0c1d2e3f40001:cannotdraft")
        draftServer.onDraft(.failure(refusal(MailErrorCode.cannotReply, status: 422)))
        await cannotDraft.save()
        #expect(cannotDraft.phase == .ended("The sentence of mail_cannot_reply.", openGmail: true))
    }
}
