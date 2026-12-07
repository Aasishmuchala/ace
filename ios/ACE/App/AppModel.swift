import ACEKit
import Foundation
import Observation
import UIKit

/// The one app model. Holds what the server last said, the screen shown, and the thread.
/// Screens read it with `@Environment(AppModel.self)` and act only through `run`, `send` and `navigate`.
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

    /// True while a sent message waits for its reply (the pulsing "ACE" label).
    var isAwaitingReply: Bool { !pendingMessageIDs.isEmpty }

    // MARK: Navigation

    /// The screen shown. Thread opens from the Brief composer.
    var screen: ScreenName
    /// The settings sheet, opened by the header wordmark.
    var isSettingsPresented = false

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

    private var loadTask: Task<Void, Never>?
    private var reloadRequested = false
    private var requestCounter = 0
    private var appliedRequest = 0

    init(api: any ACEAPI, session: any SessionStore, calendarSource: any CalendarSource,
         voiceEngine: any VoiceEngine, screen: ScreenName = .brief, isFixture: Bool = false,
         openURL: @escaping @Sendable (URL) async -> Bool = AppModel.systemOpenURL) {
        self.api = api
        self.session = session
        self.calendarSource = calendarSource
        self.voiceEngine = voiceEngine
        self.screen = screen
        self.isFixture = isFixture
        self.runner = ActionRunner(api: api, openURL: openURL)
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
            api = LiveAPI(baseURL: options.baseURL ?? AppConfig.baseURL, now: options.now) {
                try await session.currentToken()
            }
        }
        let model = AppModel(api: api, session: session, calendarSource: makeCalendarSource(),
                             voiceEngine: makeVoiceEngine(), screen: options.screen ?? .brief,
                             isFixture: options.isFixture)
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
    /// next message, Thread opens), a navigation, or a WhatsApp link (then its follow-up op).
    /// Returns true when it went through.
    @discardableResult
    func run(_ button: ACEButton) async -> Bool {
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
            case .reply, .navigate:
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

    private func deliver(_ local: Message) async -> Bool {
        pendingMessageIDs.insert(local.id)
        defer { pendingMessageIDs.remove(local.id) }
        let ticket = nextRequest()
        do {
            let reply = try await api.send(text: local.text ?? "")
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

    // MARK: Session

    /// Signs out: first removes this phone's push token from the server (best effort, a few seconds at most), then
    /// drops the session. `sessionEnded` (after a 401) skips the device call, which could not go through.
    func signOut(sessionEnded: Bool = false) async {
        if !sessionEnded { await PushRegistrar.shared.signOut() }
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
