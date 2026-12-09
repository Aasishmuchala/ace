import Foundation

/// Talks to the ACE server over HTTPS (or `http://localhost:4127` in simulator debug builds).
/// The bearer comes from an injected async token provider (the session store), asked on every request.
/// The Gmail access token he lends (contract 4.18) comes from `mailToken`, which is asked only for the six paths of
/// `mailTokenPaths` and sent only as the header `x-ace-mail` on them: never on another path, never in a URL.
/// A redirect is never followed, so no answer can move a request (its headers, its body) to another address.
public final class LiveAPI: ACEAPI {
    public typealias TokenProvider = @Sendable () async throws -> String
    /// The lent Gmail access token, or nil when Gmail is not connected.
    public typealias MailTokenProvider = @Sendable () async -> String?

    /// The only paths that carry `x-ace-mail`: the three assistant routes and the three mail routes (4.18).
    public static let mailTokenPaths: Set<String> = [
        "api/assistant", "api/assistant/turn", "api/assistant/turn/continue",
        "api/mail/thread", "api/mail/draft", "api/mail/send",
    ]
    /// The header's name.
    static let mailHeader = "x-ace-mail"

    public let baseURL: URL
    private let session: URLSession
    private let token: TokenProvider
    private let mailToken: MailTokenProvider?
    /// Sent as `x-ace-now` (memory mode only; the server ignores it in production).
    private let now: String?

    public init(baseURL: URL, session: URLSession = .shared, now: String? = nil,
                mailToken: MailTokenProvider? = nil, token: @escaping TokenProvider) {
        self.baseURL = baseURL
        self.session = session
        self.now = now
        self.mailToken = mailToken
        self.token = token
    }

    /// The form the server accepts (`^[\x21-\x7E]{20,2048}$`); anything else is left out, as the server would
    /// ignore it, so no stray byte reaches a header.
    static func isUsableMailToken(_ value: String) -> Bool {
        let bytes = Array(value.utf8)
        return (20...2048).contains(bytes.count) && bytes.allSatisfy { (0x21...0x7E).contains($0) }
    }

    // MARK: ACEAPI

    public func state() async throws -> ACEState {
        try await request("GET", "api/state")
    }

    public func action(_ call: OpCall) async throws -> ActionResponse {
        try await request("POST", "api/action", body: call)
    }

    public func send(text: String, shortcuts: [String], shared: SharedText?) async throws -> AssistantResponse {
        try await request("POST", "api/assistant",
                          body: AssistantBody(text: text, shortcuts: shortcuts, shared: shared))
    }

    public func messages(before: String?, limit: Int) async throws -> MessagesPage {
        var query = [URLQueryItem(name: "limit", value: String(limit))]
        if let before { query.append(URLQueryItem(name: "before", value: before)) }
        return try await request("GET", "api/messages", query: query)
    }

    public func putCalendar(days: [CalendarDay]) async throws -> ACEState {
        let response: StateResponse = try await request("PUT", "api/calendar", body: ["days": days])
        return response.state
    }

    public func registerDevice(apnsToken: String, env: DeviceEnvironment) async throws {
        let _: Ack = try await request("POST", "api/devices", body: DeviceBody(apnsToken: apnsToken, env: env))
    }

    public func unregisterDevice(apnsToken: String, env: DeviceEnvironment) async throws {
        let _: Ack = try await request("DELETE", "api/devices", body: DeviceBody(apnsToken: apnsToken, env: env))
    }

    public func createConnectorToken(label: String) async throws -> ConnectorTokenCreated {
        try await request("POST", "api/connector/token", body: ["label": label])
    }

    public func connectorTokens() async throws -> [ConnectorTokenInfo] {
        try await request("GET", "api/connector/tokens")
    }

    public func revokeConnectorToken(id: String) async throws {
        let escaped = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let _: Ack = try await request("DELETE", "api/connector/token/\(escaped)")
    }

    public func deskConnect(code: String) async throws -> ACEState {
        let response: StateResponse = try await request("POST", "api/desk/connect", body: ["code": code])
        return response.state
    }

    public func deskStatus() async throws -> DeskInfo {
        try await request("GET", "api/desk")
    }

    public func deskRefresh() async throws -> ACEState {
        let response: StateResponse = try await request("POST", "api/desk/refresh")
        return response.state
    }

    public func deskDisconnect() async throws -> ACEState {
        let response: StateResponse = try await request("DELETE", "api/desk")
        return response.state
    }

    public func mailThread(threadID: String) async throws -> MailThread {
        try await request("POST", "api/mail/thread", body: MailThreadBody(threadID: threadID))
    }

    public func mailDraft(threadID: String, basis: String, body: String, all: Bool) async throws -> MailDraft {
        try await request("POST", "api/mail/draft",
                          body: MailDraftBody(threadID: threadID, basis: basis, body: body, all: all))
    }

    public func mailSend(draftID: String, ticket: String) async throws {
        let _: Ack = try await request("POST", "api/mail/send", body: MailSendBody(draftID: draftID, ticket: ticket))
    }

    // MARK: Transport

    struct Ack: Decodable {}

    /// `{text, shortcuts?, shared?}`: the list is left out when it is empty, `shared` when there is none.
    struct AssistantBody: Encodable {
        var text: String
        var shortcuts: [String]
        var shared: SharedText?

        enum CodingKeys: String, CodingKey { case text, shortcuts, shared }

        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(text, forKey: .text)
            if !shortcuts.isEmpty { try c.encode(shortcuts, forKey: .shortcuts) }
            try c.encodeIfPresent(shared, forKey: .shared)
        }
    }

    struct DeviceBody: Encodable {
        var apnsToken: String
        var env: DeviceEnvironment
        enum CodingKeys: String, CodingKey {
            case env
            case apnsToken = "apns_token"
        }
    }

    /// Builds the request; `internal` so tests can check headers and paths.
    func makeRequest(_ method: String, _ path: String, query: [URLQueryItem] = [], body: Data?) async throws
        -> URLRequest {
        var components = URLComponents(url: baseURL.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query }
        var req = URLRequest(url: components.url!)
        req.httpMethod = method
        // The server gives an assistant turn 25 seconds (`TURN_BUDGET_MS` in `server/lib/assistant/live.ts`). The two
        // numbers move together: this wait stays above that budget and under the route's 60 seconds, otherwise a reply
        // the server stored is shown as failed and Retry files the message twice.
        req.timeoutInterval = 30
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        let bearer: String
        do {
            bearer = try await token()
        } catch let error as ACEAPIError {
            throw error
        } catch {
            throw ACEAPIError(status: 401, code: "unauthorized", message: "Signed out.")
        }
        req.setValue("Bearer \(bearer)", forHTTPHeaderField: "Authorization")
        if let now { req.setValue(now, forHTTPHeaderField: "x-ace-now") }
        if Self.mailTokenPaths.contains(path), let mailToken, let lent = await mailToken(),
           Self.isUsableMailToken(lent) {
            req.setValue(lent, forHTTPHeaderField: Self.mailHeader)
        }
        if let body {
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return req
    }

    func request<T: Decodable>(_ method: String, _ path: String, query: [URLQueryItem] = []) async throws -> T {
        try await perform(makeRequest(method, path, query: query, body: nil))
    }

    func request<T: Decodable, B: Encodable>(_ method: String, _ path: String, body: B) async throws -> T {
        let data: Data
        do {
            data = try ACEJSON.encoder().encode(body)
        } catch {
            throw ACEAPIError(status: 0, code: "bad_request", message: "Could not encode the request.")
        }
        return try await perform(makeRequest(method, path, body: data))
    }

    private func perform<T: Decodable>(_ req: URLRequest) async throws -> T {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: req, delegate: NoRedirects.shared)
        } catch {
            throw ACEAPIError.network("Could not reach ACE.")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            throw ACEAPIError.from(status: status, data: data)
        }
        do {
            return try ACEJSON.decoder().decode(T.self, from: data)
        } catch {
            throw ACEAPIError(status: status, code: "decoding", message: "The answer did not match the contract.")
        }
    }
}

/// A redirect answer comes back as it is (a 3xx, read as a server error) instead of being followed: the system
/// would carry `x-ace-mail` and the body to whatever address the answer names.
private final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    static let shared = NoRedirects()

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? {
        nil
    }
}
