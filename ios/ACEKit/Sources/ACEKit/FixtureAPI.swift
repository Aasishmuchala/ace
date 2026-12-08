import Foundation

/// Serves the bundled contract fixtures with no network. Keeps its own copy of the state and applies
/// `complete`, `reopen` and `decide` to it, the way the server would for those three fields:
/// the Today row's `done`, `progress_label`, `all_done`, `can_day_change`, the Brief count and the decided row.
/// `send` appends the user message and an assistant message with one text block "Filed."; with shared text the user
/// message is stored the way the server stores it, `{text}\n[Shared: {title}, {n} lines]` (4.24, unmasked here).
/// Mail (4.21): `mailThread` answers thread t1's values of the mail fixtures for any thread, `mailDraft` the draft
/// `r-fixture-1` with a ticket of the right form, and `mailSend` succeeds; `mail_thread`, `mail_draft` and
/// `mail_send` in `failing` make them fail.
/// The desk: `deskConnect` runs `DeskConnectCode.parse` and, when it passes, draws the connected card (`desk`, from
/// `state.desk.json`); `deskDisconnect` and `dismiss_desk_prompt` remove the card; `desk_skip` and `desk_accept`
/// remove that suggestion. Every other op returns the state unchanged.
public actor FixtureAPI: ACEAPI {
    private var current: ACEState
    private var thread: [Message]
    private var tokens: [ConnectorTokenInfo] = []
    /// The card a connect draws.
    private let connectedDesk: DeskCard?
    private var deskInfo: DeskInfo
    private var counter = 0
    private var failing: Set<String>
    private let delay: Duration

    /// - Parameters:
    ///   - failing: op names (and `"send"`) that fail with `server_error`, to exercise revert paths.
    ///   - delay: added to every call, to make in-flight states visible in UI tests.
    ///   - desk: the card drawn after a successful `deskConnect` (nil: connecting fails with `desk_not_ready`).
    public init(state: ACEState, messages: [Message], desk: DeskCard? = nil, failing: Set<String> = [],
                delay: Duration = .zero) {
        self.current = state
        self.thread = messages
        self.connectedDesk = desk
        self.deskInfo = state.brief.desk?.connected == true ? Self.connectedInfo(keyPrefix: "desk_01234") : .notConnected
        self.failing = failing
        self.delay = delay
    }

    /// Loads `state.<name>.json` and `messages.<name>.json` (else `messages.design.json`) from a folder of fixtures,
    /// and the connected desk card from `state.desk.json` when the folder has it.
    public static func load(name: String, from directory: URL, failing: Set<String> = [],
                            delay: Duration = .zero) throws -> FixtureAPI {
        let decoder = ACEJSON.decoder()
        let stateData = try Data(contentsOf: directory.appendingPathComponent("state.\(name).json"))
        let named = directory.appendingPathComponent("messages.\(name).json")
        let messagesURL = FileManager.default.fileExists(atPath: named.path)
            ? named : directory.appendingPathComponent("messages.design.json")
        let messagesData = try Data(contentsOf: messagesURL)
        let desk = (try? Data(contentsOf: directory.appendingPathComponent("state.desk.json")))
            .flatMap { try? decoder.decode(ACEState.self, from: $0) }?.brief.desk
        return FixtureAPI(state: try decoder.decode(ACEState.self, from: stateData),
                          messages: try decoder.decode([Message].self, from: messagesData),
                          desk: desk, failing: failing, delay: delay)
    }

    public func setFailing(_ ops: Set<String>) {
        failing = ops
    }

    // MARK: ACEAPI

    public func state() async throws -> ACEState {
        try await pause()
        return current
    }

    public func action(_ call: OpCall) async throws -> ActionResponse {
        try await pause()
        if failing.contains(call.op) { throw Self.failure }
        switch call.op {
        case "complete", "reopen":
            guard let id = call.itemID,
                  let index = current.todayScreen.items.firstIndex(where: { $0.itemID == id }) else {
                throw Self.notFound
            }
            current.todayScreen.items[index].done = call.op == "complete"
            recomputeToday()
        case "decide":
            guard let id = call.itemID,
                  let index = current.brief.rows.firstIndex(where: { $0.itemID == id && $0.kind == .decide }) else {
                throw Self.notFound
            }
            current.brief.rows.remove(at: index)
            current.brief.count = max(0, current.brief.count - 1)
        case "dismiss_desk_prompt":
            current.brief.desk = nil
        case "desk_skip", "desk_accept":
            guard let ref = call.args["ref"]?.stringValue,
                  let index = current.brief.desk?.suggestions.firstIndex(where: { $0.ref == ref }) else {
                throw Self.notFound
            }
            current.brief.desk?.suggestions.remove(at: index)
        default:
            break
        }
        return ActionResponse(ok: true, result: OpResult(), state: current)
    }

    public func send(text: String, shortcuts: [String], shared: SharedText?) async throws -> AssistantResponse {
        try await pause()
        if failing.contains("send") { throw Self.failure }
        let stored = shared.map { Self.storedText(text, shared: $0) } ?? text
        let user = Message(id: nextID("user"), role: .user, origin: "chat", createdAt: nextTimestamp(),
                           blocks: [.text(stored)])
        thread.append(user)
        let reply = Message(id: nextID("assistant"), role: .assistant, origin: "chat", createdAt: nextTimestamp(),
                            blocks: [.text("Filed.")])
        thread.append(reply)
        return AssistantResponse(userMessage: user, assistantMessage: reply, state: current)
    }

    public func messages(before: String?, limit: Int) async throws -> MessagesPage {
        try await pause()
        let older = before.map { b in thread.filter { $0.createdAt < b } } ?? thread
        let page = Array(older.suffix(max(0, limit)))
        return MessagesPage(messages: page, hasMore: older.count > page.count)
    }

    public func putCalendar(days: [CalendarDay]) async throws -> ACEState {
        try await pause()
        return current
    }

    public func registerDevice(apnsToken: String, env: DeviceEnvironment) async throws {
        try await pause()
    }

    public func unregisterDevice(apnsToken: String, env: DeviceEnvironment) async throws {
        try await pause()
    }

    public func createConnectorToken(label: String) async throws -> ConnectorTokenCreated {
        try await pause()
        let id = nextID("token")
        tokens.append(ConnectorTokenInfo(id: id, label: label, createdAt: nextTimestamp(),
                                         lastUsedAt: nil, revokedAt: nil))
        // A made-up token in the real format: "ace_" + 43 base64url characters.
        let body = (id + String(repeating: "0", count: 43)).prefix(43)
        return ConnectorTokenCreated(id: id, token: "ace_" + body)
    }

    public func connectorTokens() async throws -> [ConnectorTokenInfo] {
        try await pause()
        return tokens
    }

    public func revokeConnectorToken(id: String) async throws {
        try await pause()
        guard let index = tokens.firstIndex(where: { $0.id == id }) else { throw Self.notFound }
        tokens[index].revokedAt = nextTimestamp()
    }

    public func deskConnect(code: String) async throws -> ACEState {
        try await pause()
        if failing.contains("desk_connect") { throw Self.failure }
        let parsed: DeskConnectCode
        do {
            parsed = try DeskConnectCode.parse(code)
        } catch let error as DeskConnectCodeError {
            throw error.apiError
        }
        guard let connectedDesk else {
            throw ACEAPIError(status: 503, code: "desk_not_ready", message: "The desk connection is not set up yet.")
        }
        deskInfo = Self.connectedInfo(keyPrefix: parsed.keyPrefix)
        current.brief.desk = connectedDesk
        return current
    }

    public func deskStatus() async throws -> DeskInfo {
        try await pause()
        return deskInfo
    }

    public func deskRefresh() async throws -> ACEState {
        try await pause()
        if failing.contains("desk_refresh") { throw Self.failure }
        guard deskInfo.connected else { throw Self.deskNotConnected }
        deskInfo.lastOkAt = ACEJSON.timestamp(Date())
        return current
    }

    public func deskDisconnect() async throws -> ACEState {
        try await pause()
        if failing.contains("desk_disconnect") { throw Self.failure }
        deskInfo = .notConnected
        current.brief.desk = nil
        return current
    }

    public func mailThread(threadID: String) async throws -> MailThread {
        try await pause()
        if failing.contains("mail_thread") { throw Self.failure }
        return Self.mailThreadT1
    }

    public func mailDraft(threadID: String, basis: String, body: String, all: Bool) async throws -> MailDraft {
        try await pause()
        if failing.contains("mail_draft") { throw Self.failure }
        return MailDraft(draftID: "r-fixture-1", ticket: Self.mailTicket)
    }

    public func mailSend(draftID: String, ticket: String) async throws {
        try await pause()
        if failing.contains("mail_send") { throw Self.failure }
    }

    // MARK: Helpers

    /// Thread t1 of the mail fixtures (contract 4.25), as `POST /api/mail/thread` answers it.
    public static let mailThreadT1 = MailThread(basis: "19b0c1d2e3f40001", to: "Arun Mehta <arun@renderfarm.example>",
                                                others: [], subject: "Re: Render farm quote")
    /// A ticket in the contract's form (`v1.{issued_ms}.{43 base64url}`); the fixture checks nothing.
    static let mailTicket = "v1.1765168200000." + String(repeating: "A", count: 43)

    /// The user message the server stores for a turn with shared text: his words, then one line naming it.
    static func storedText(_ text: String, shared: SharedText) -> String {
        let lines = shared.text.split(omittingEmptySubsequences: true, whereSeparator: \.isNewline).count
        return "\(text)\n[Shared: \(shared.title), \(lines) lines]"
    }

    private static func connectedInfo(keyPrefix: String) -> DeskInfo {
        let now = ACEJSON.timestamp(Date())
        return DeskInfo(connected: true, status: "ok", deskName: "Sthyra Desk", host: DeskConnectCode.defaultHosts[0],
                        keyPrefix: keyPrefix, connectedAt: now, lastOkAt: now)
    }

    private func recomputeToday() {
        let items = current.todayScreen.items
        let done = items.filter(\.done).count
        current.todayScreen.progressLabel = "\(done) of \(items.count) done"
        current.todayScreen.allDone = items.count == 3 && done == 3
        current.todayScreen.canDayChange = items.count - done >= 2
    }

    private func pause() async throws {
        if delay > .zero { try await Task.sleep(for: delay) }
    }

    private func nextID(_ prefix: String) -> String {
        counter += 1
        return "fixture-\(prefix)-\(counter)"
    }

    /// One second after the newest message, so new messages always sort last.
    private func nextTimestamp() -> String {
        let last = thread.last.flatMap { try? Date($0.createdAt, strategy: .iso8601WithFractions) }
        let base = max(Date(), (last ?? .distantPast).addingTimeInterval(1))
        return ACEJSON.timestamp(base)
    }

    static let failure = ACEAPIError(status: 500, code: "server_error", message: "That did not go through.")
    static let notFound = ACEAPIError(status: 404, code: "not_found", message: "Not found.")
    static let deskNotConnected = ACEAPIError(status: 409, code: "desk_not_connected",
                                              message: "The desk is not connected.")
}

extension ParseStrategy where Self == Date.ISO8601FormatStyle {
    static var iso8601WithFractions: Date.ISO8601FormatStyle {
        Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    }
}
