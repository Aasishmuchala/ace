import ACEKit
import Foundation
import Observation
import UIKit

/// The one app model. Holds what the server last said, the screen shown, and the thread.
/// Screens read it with `@Environment(AppModel.self)` and act only through `run`, `send`, `sendShared` and `navigate`.
@MainActor
@Observable
final class AppModel {
    // MARK: Server data

    /// The last state from the server; nil until the first load finishes.
    private(set) var state: ACEState?
    /// The thread, oldest first. Includes local messages still sending or failed.
    private(set) var messages: [Message] = []
    /// More messages exist before `messages.first`.
    private(set) var hasMoreMessages = false

    // MARK: Flags

    private(set) var isLoading = false
    private(set) var isLoadingMessages = false
    /// True after the first successful state fetch.
    private(set) var hasLoaded = false
    /// The last failure, for a quiet inline note. Screens may clear it.
    var lastError: ACEAPIError?
    /// Local user messages waiting for the assistant's reply.
    private(set) var pendingMessageIDs: Set<String> = []
    /// Local user messages that did not send ("Not sent. Tap to retry.").
    private(set) var failedMessageIDs: Set<String> = []
    /// Buttons whose call is in flight (draw them disabled).
    private(set) var busyButtonIDs: Set<String> = []
    /// The sentence drawn under a device card (contract 4.16: "Added to Reminders.", ...) and whether the card
    /// already wrote, by message and button: button ids repeat from reply to reply.
    private(set) var deviceNotes = DeviceCardNotes(kept: DeviceWrittenStore.load())
    /// The relay error of the last reply (`usage_limit`, `not_eligible`, `auth`, `failed`), nil when it went through
    /// or came from the server's own assistant.
    private(set) var lastRelayError: String?

    /// True while a sent message waits for its reply (the pulsing "ACE" label).
    var isAwaitingReply: Bool { !pendingMessageIDs.isEmpty }

    // MARK: Navigation

    /// The screen shown. Thread opens from the Brief composer.
    var screen: ScreenName
    /// The settings sheet, opened by the header wordmark.
    var isSettingsPresented = false
    /// The reply sheet's action while it is open (a "Review reply" card was tapped; contract 4.21).
    private(set) var mailReply: MailReplyAction?
    /// The id of the button that opened the reply sheet (`mail:reply:{thread_id}:{h}`), for `MailSentStore`.
    private(set) var mailReplyButtonID: String?
    /// Voice mode, full screen over the shell (`ace://voice`).
    var isVoicePresented = false

    /// The tab the nav marks active: Thread shows Brief active, as in the design.
    var activeTab: ScreenName { screen == .thread ? .brief : screen }

    // MARK: Dependencies

    let api: any ACEAPI
    let session: any SessionStore
    let calendarSource: any CalendarSource
    let voiceEngine: any VoiceEngine
    /// True when running on bundled fixtures (`-ACEFixture`).
    let isFixture: Bool
    private let runner: ActionRunner
    private let transport: any AssistantTransport
    /// The Shortcut card he pressed: a Shortcut coming back (`ace://x/shortcut/...`) notes under it, once, within
    /// ten minutes. Real clock, not `-ACENow`: this is elapsed time.
    private var shortcutWait = ShortcutWait()
    /// A link to route once after the first load (`-ACEOpenURL`).
    private var pendingLink: DeepLink?

    private var loadTask: Task<Void, Never>?
    private var reloadRequested = false
    private var requestCounter = 0
    private var appliedRequest = 0

    init(api: any ACEAPI, session: any SessionStore, calendarSource: any CalendarSource,
         voiceEngine: any VoiceEngine, screen: ScreenName = .brief, isFixture: Bool = false,
         openURL: @escaping @Sendable (URL) async -> Bool = AppModel.systemOpenURL,
         perform: ActionRunner.Perform? = nil, transport: (any AssistantTransport)? = nil,
         launchLink: DeepLink? = nil) {
        self.api = api
        self.session = session
        self.calendarSource = calendarSource
        self.voiceEngine = voiceEngine
        self.screen = screen
        self.isFixture = isFixture
        self.runner = ActionRunner(api: api, openURL: openURL, perform: perform ?? makeDevicePerformer())
        self.transport = transport ?? makeAssistantTransport(api: api)
        self.pendingLink = launchLink
    }

    /// Builds the model the app runs with, from the launch arguments and the factories.
    static func makeDefault(options: LaunchOptions = .current) -> AppModel {
        let session = makeSessionStore()
        let api: any ACEAPI
        if let name = options.fixture {
            guard let dir = AppConfig.fixturesDirectory,
                  let fixture = try? FixtureAPI.load(name: name, from: dir, failing: options.fixtureFailing,
                                                     delay: options.fixtureDelay) else {
                preconditionFailure("No bundled fixture fixtures/state.\(name).json")
            }
            api = fixture
        } else {
            // The lent Gmail token is asked for only on the six paths that carry it (LiveAPI.mailTokenPaths).
            api = LiveAPI(baseURL: options.baseURL ?? AppConfig.baseURL, now: options.now,
                          mailToken: { @MainActor in await MailSession.shared.accessToken() }) {
                try await session.currentToken()
            }
        }
        let model = AppModel(api: api, session: session, calendarSource: makeCalendarSource(),
                             voiceEngine: makeVoiceEngine(), screen: options.screen ?? .brief,
                             isFixture: options.isFixture, launchLink: options.openURL.flatMap(DeepLink.parse))
        PushRegistrar.shared.attach(model, enabled: pushAllowed(options: options))
        return model
    }

    /// Push never runs on fixtures, the sign-in stub or the dev session (UI tests must never meet the system
    /// prompt), except the dev session with `-ACEPushTest`. The build's `ACEPush` decides the rest.
    private static func pushAllowed(options: LaunchOptions) -> Bool {
        if options.isFixture { return false }
        #if DEBUG
        if SignInStub.isOn { return false }
        if AppConfig.isLocalServer { return options.pushTest }
        #endif
        return true
    }

    /// Opens a URL with the system (WhatsApp, or Safari when WhatsApp is missing).
    nonisolated static let systemOpenURL: @Sendable (URL) async -> Bool = { @MainActor url in
        await UIApplication.shared.open(url)
    }

    // MARK: Loading

    /// Syncs the calendar, fetches state (then posts `ACEDidLoadState`) and the newest messages.
    /// Calls made while a load runs are folded into one more pass, so callers always see fresh data.
    func load() async {
        if let loadTask {
            reloadRequested = true
            await loadTask.value
            return
        }
        let task = Task { [weak self] in
            guard let self else { return }
            repeat {
                self.reloadRequested = false
                await self.loadOnce()
            } while self.reloadRequested
        }
        loadTask = task
        isLoading = true
        await task.value
        loadTask = nil
        isLoading = false
    }

    private func loadOnce() async {
        await calendarSource.sync(api)
        let ticket = nextRequest()
        do {
            let fresh = try await api.state()
            apply(fresh, request: ticket)
            hasLoaded = true
            NotificationCenter.default.post(name: .aceDidLoadState, object: self)
        } catch {
            await handle(error)
        }
        await loadMessages()
        if hasLoaded, let link = pendingLink {
            pendingLink = nil
            route(link)
        }
    }

    /// Replaces the thread with the newest page, keeping local messages that are sending or failed.
    func loadMessages(limit: Int = 30) async {
        isLoadingMessages = true
        defer { isLoadingMessages = false }
        do {
            let page = try await api.messages(before: nil, limit: limit)
            let local = messages.filter { pendingMessageIDs.contains($0.id) || failedMessageIDs.contains($0.id) }
            messages = page.messages + local
            hasMoreMessages = page.hasMore
        } catch {
            await handle(error)
        }
    }

    /// Loads the page before the oldest message shown (scroll to top in Thread).
    func loadOlderMessages(limit: Int = 30) async {
        guard hasMoreMessages, !isLoadingMessages, let oldest = messages.first else { return }
        isLoadingMessages = true
        defer { isLoadingMessages = false }
        do {
            let page = try await api.messages(before: oldest.createdAt, limit: limit)
            let known = Set(messages.map(\.id))
            messages = page.messages.filter { !known.contains($0.id) } + messages
            hasMoreMessages = page.hasMore
        } catch {
            await handle(error)
        }
    }

    /// Takes a state the caller fetched itself (settings, desk), unless a newer one already arrived.
    func apply(_ newState: ACEState) {
        apply(newState, request: nextRequest())
    }

    // MARK: Buttons

    /// Runs a server button: an op (ticks and decisions show at once and revert on failure), a reply (sent as his
    /// next message, Thread opens), a navigation, a WhatsApp link (then its follow-up op), or a device action (its
    /// outcome sentence goes to `deviceNotes`, then its follow-up op when it was done), or a mail reply (opens the
    /// reply sheet; nothing is called, and a card already sent opens nothing). `message` is the id of the message
    /// the button sits in ("" outside a reply): a card that already added its reminder or calendar block does
    /// nothing more.
    /// Returns true when it went through.
    @discardableResult
    func run(_ button: ACEButton, in message: String = "") async -> Bool {
        let step = ActionRunner.step(for: button)
        switch step {
        case .reply(let text):
            navigate(to: .thread)
            return await send(text)
        case .navigate(let target):
            navigate(to: target)
            return true
        case .refused(let reason):
            lastError = ACEAPIError(status: 0, code: "refused", message: reason)
            return false
        case .device(let action, _):
            guard !deviceNotes.isWritten(message: message, button: button.id) else { return false }
            if case .shortcut = action { shortcutWait.start(message: message, button: button.id, now: Date()) }
        case .mailReply(let action):
            guard !MailSentStore.isSent(button.id) else { return false }
            mailReplyButtonID = button.id
            mailReply = action
            return true
        case .op, .openURL:
            break
        }

        busyButtonIDs.insert(button.id)
        defer { busyButtonIDs.remove(button.id) }
        let undo: (() -> Void)? = if case .op(let call) = step { applyOptimistic(call) } else { nil }
        let ticket = nextRequest()
        do {
            switch try await runner.run(button) {
            case .op(let response):
                apply(response.state, request: ticket)
            case .opened(_, let response):
                if let response { apply(response.state, request: ticket) }
            case .notOpened:
                lastError = ACEAPIError(status: 0, code: "not_opened", message: "WhatsApp did not open.")
                return false
            case .refused(let reason):
                lastError = ACEAPIError(status: 0, code: "refused", message: reason)
                return false
            case .device(let outcome, let response):
                if case .device(let action, _) = step {
                    let before = deviceNotes.kept
                    deviceNotes.record(outcome, of: action, message: message, button: button.id)
                    if deviceNotes.kept != before { DeviceWrittenStore.save(deviceNotes.kept) }
                }
                if let response { apply(response.state, request: ticket) }
                return outcome.done
            case .reply, .navigate, .mailReply:
                break
            }
            return true
        } catch {
            undo?()
            await handle(error)
            return false
        }
    }

    /// Runs an op directly (for screens whose control is not a server button, e.g. a tick or Day changed).
    @discardableResult
    func runOp(_ op: String, _ args: [String: JSONValue] = [:]) async -> Bool {
        let call = OpCall(op: op, args: args)
        return await run(ACEButton(id: "local:\(op):\(call.itemID ?? "")", label: "", style: .outline,
                                   action: .op(call)))
    }

    /// The optimistic part of an op, returning how to undo it.
    private func applyOptimistic(_ call: OpCall) -> (() -> Void)? {
        guard var current = state, let id = call.itemID else { return nil }
        switch call.op {
        case "complete", "reopen":
            guard let i = current.todayScreen.items.firstIndex(where: { $0.itemID == id }) else { return nil }
            let done = call.op == "complete"
            current.todayScreen.items[i].done = done
            state = current
            return { [weak self] in
                guard var s = self?.state, let j = s.todayScreen.items.firstIndex(where: { $0.itemID == id })
                else { return }
                s.todayScreen.items[j].done = !done
                self?.state = s
            }
        case "decide":
            guard let i = current.brief.rows.firstIndex(where: { $0.itemID == id }) else { return nil }
            let row = current.brief.rows.remove(at: i)
            state = current
            return { [weak self] in
                guard var s = self?.state, !s.brief.rows.contains(where: { $0.itemID == id }) else { return }
                s.brief.rows.insert(row, at: min(i, s.brief.rows.count))
                self?.state = s
            }
        default:
            return nil
        }
    }

    // MARK: Thread

    /// Sends his words: the bubble shows at once, the reply is appended when it arrives.
    /// On failure the bubble stays, marked failed; `retry(messageID:)` sends it again.
    @discardableResult
    func send(_ text: String) async -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        let local = Message(id: "local-\(UUID().uuidString)", role: .user, origin: "chat",
                            createdAt: ACEJSON.timestamp(Date()), blocks: [.text(trimmed)])
        messages.append(local)
        return await deliver(local)
    }

    /// Sends a failed message again.
    @discardableResult
    func retry(messageID: String) async -> Bool {
        guard failedMessageIDs.contains(messageID),
              let message = messages.first(where: { $0.id == messageID }) else { return false }
        failedMessageIDs.remove(messageID)
        return await deliver(message)
    }

    /// Sends one turn with text he shared from another app (contract 4.24), through the current transport, and shows
    /// it in Thread like any message. The shared text itself is never kept here: on failure the bubble is removed and
    /// false comes back, so the caller (Share to ACE's hand-over) can keep the entry for later. No retry line.
    @discardableResult
    func sendShared(_ shared: SharedText, text: String) async -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, shared.isValid else { return false }
        let local = Message(id: "local-\(UUID().uuidString)", role: .user, origin: "chat",
                            createdAt: ACEJSON.timestamp(Date()), blocks: [.text(trimmed)])
        messages.append(local)
        let ok = await deliver(local, shared: shared)
        if !ok {
            failedMessageIDs.remove(local.id)
            messages.removeAll { $0.id == local.id }
        }
        return ok
    }

    private func deliver(_ local: Message, shared: SharedText? = nil) async -> Bool {
        pendingMessageIDs.insert(local.id)
        defer { pendingMessageIDs.remove(local.id) }
        let ticket = nextRequest()
        do {
            let sent = try await transport.send(text: local.text ?? "", shortcuts: ShortcutsStore.names(),
                                                shared: shared)
            lastRelayError = sent.relayError
            let reply = sent.response
            if reply.mailTokenRefused { await MailSession.shared.rejected() }
            if let i = messages.firstIndex(where: { $0.id == local.id }) {
                messages[i] = reply.userMessage
                messages.insert(reply.assistantMessage, at: i + 1)
            } else {
                messages.append(contentsOf: [reply.userMessage, reply.assistantMessage])
            }
            apply(reply.state, request: ticket)
            return true
        } catch {
            failedMessageIDs.insert(local.id)
            await handle(error)
            return false
        }
    }

    // MARK: Mail

    /// Closes the reply sheet.
    func closeMailReply() {
        mailReply = nil
        mailReplyButtonID = nil
    }

    /// The reply sheet passes every error of a mail route (`mail/thread`, `mail/draft`, `mail/send`) here. Only
    /// `mail_auth` (Gmail refused the lent token) tells the session; every other code, `mail_blocked`, `mail_scope`,
    /// `mail_api_off`, `mail_cannot_reply` and codes the app does not know included, changes nothing here and is
    /// shown by the sheet as the server's sentence (`ACEAPIError.message`).
    func mailRouteFailed(_ error: any Error) async {
        guard let apiError = error as? ACEAPIError, apiError.isMailAuth else { return }
        await MailSession.shared.rejected()
    }

    // MARK: Navigation

    func navigate(to target: ScreenName) {
        screen = target
    }

    /// The Brief composer opens the thread.
    func openThread() {
        navigate(to: .thread)
    }

    /// The header wordmark opens settings.
    func openSettings() {
        isSettingsPresented = true
    }

    /// Follows a link into the app (contract 4.16): voice mode over Thread, a screen, or a Shortcut coming back
    /// (its sentence goes under the last Shortcut button he pressed).
    func route(_ link: DeepLink) {
        switch link {
        case .voice:
            navigate(to: .thread)
            isVoicePresented = true
        case .open(let target):
            navigate(to: target)
        case .shortcut(let status, let text):
            guard let card = shortcutWait.take(now: Date()) else { return }
            deviceNotes.setNote(status.sentence(text: text), message: card.message, button: card.button)
        }
    }

    // MARK: Session

    /// Signs out: first removes this phone's push token from the server (best effort, a few seconds at most), then
    /// drops the session. `sessionEnded` (after a 401) skips the device call, which could not go through. Gmail is
    /// disconnected too (its credential deleted, then revoked), so the next person to sign in finds no mail lent.
    func signOut(sessionEnded: Bool = false) async {
        if !sessionEnded { await PushRegistrar.shared.signOut() }
        await MailSession.shared.disconnect()
        await session.signOut()
    }

    // MARK: Helpers

    private func nextRequest() -> Int {
        requestCounter += 1
        return requestCounter
    }

    /// Applies a state unless a later request's state was applied already.
    private func apply(_ newState: ACEState, request: Int) {
        guard request >= appliedRequest else { return }
        appliedRequest = request
        state = newState
    }

    /// Records the error; a 401 signs out, which returns the app to the sign-in screen.
    private func handle(_ error: any Error) async {
        let apiError = (error as? ACEAPIError) ?? ACEAPIError.network("Could not reach ACE.")
        lastError = apiError
        if apiError.isUnauthorized, !isFixture {
            await signOut(sessionEnded: true)
        }
    }
}
