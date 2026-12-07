import Foundation

/// Serves the bundled contract fixtures with no network. Keeps its own copy of the state and applies
/// `complete`, `reopen` and `decide` to it, the way the server would for those three fields:
/// the Today row's `done`, `progress_label`, `all_done`, `can_day_change`, the Brief count and the decided row.
/// `send` appends the user message and an assistant message with one text block "Filed.".
/// Every other op returns the state unchanged.
public actor FixtureAPI: ACEAPI {
    private var current: ACEState
    private var thread: [Message]
    private var tokens: [ConnectorTokenInfo] = []
    private var counter = 0
    private var failing: Set<String>
    private let delay: Duration

    /// - Parameters:
    ///   - failing: op names (and `"send"`) that fail with `server_error`, to exercise revert paths.
    ///   - delay: added to every call, to make in-flight states visible in UI tests.
    public init(state: ACEState, messages: [Message], failing: Set<String> = [], delay: Duration = .zero) {
        self.current = state
        self.thread = messages
        self.failing = failing
        self.delay = delay
    }

    /// Loads `state.<name>.json` and `messages.design.json` from a folder of fixtures.
    public static func load(name: String, from directory: URL, failing: Set<String> = [],
                            delay: Duration = .zero) throws -> FixtureAPI {
        let decoder = ACEJSON.decoder()
        let stateData = try Data(contentsOf: directory.appendingPathComponent("state.\(name).json"))
        let messagesData = try Data(contentsOf: directory.appendingPathComponent("messages.design.json"))
        return FixtureAPI(state: try decoder.decode(ACEState.self, from: stateData),
                          messages: try decoder.decode([Message].self, from: messagesData),
                          failing: failing, delay: delay)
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
        default:
            break
        }
        return ActionResponse(ok: true, result: OpResult(), state: current)
    }

    public func send(text: String) async throws -> AssistantResponse {
        try await pause()
        if failing.contains("send") { throw Self.failure }
        let user = Message(id: nextID("user"), role: .user, origin: "chat", createdAt: nextTimestamp(),
                           blocks: [.text(text)])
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

    // MARK: Helpers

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
}

extension ParseStrategy where Self == Date.ISO8601FormatStyle {
    static var iso8601WithFractions: Date.ISO8601FormatStyle {
        Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    }
}
