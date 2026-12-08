import Foundation

/// Everything the app asks of the server (contract 4.4). Implemented by `LiveAPI` (HTTP) and `FixtureAPI`
/// (bundled JSON, no network). Every method throws `ACEAPIError`.
///
/// Implementations must be `Sendable`: the app model is main-actor isolated and awaits these calls,
/// so an implementation is an actor (FixtureAPI) or an immutable final class (LiveAPI).
public protocol ACEAPI: Sendable {
    /// `GET /api/state`
    func state() async throws -> ACEState
    /// `POST /api/action {op, args}`
    func action(_ call: OpCall) async throws -> ActionResponse
    /// `POST /api/assistant {text, shortcuts?, shared?}`; `shortcuts` are the names of his Shortcuts ACE may run
    /// (4.15); `shared` is text he shared from another app (4.24), sent only when present.
    func send(text: String, shortcuts: [String], shared: SharedText?) async throws -> AssistantResponse
    /// `GET /api/messages?before=&limit=`; `before` is a message's `created_at`; nil gives the newest page.
    func messages(before: String?, limit: Int) async throws -> MessagesPage
    /// `PUT /api/calendar`; replaces the blocks of each listed day.
    func putCalendar(days: [CalendarDay]) async throws -> ACEState
    /// `POST /api/devices`
    func registerDevice(apnsToken: String, env: DeviceEnvironment) async throws
    /// `DELETE /api/devices`
    func unregisterDevice(apnsToken: String, env: DeviceEnvironment) async throws
    /// `POST /api/connector/token`
    func createConnectorToken(label: String) async throws -> ConnectorTokenCreated
    /// `GET /api/connector/tokens`
    func connectorTokens() async throws -> [ConnectorTokenInfo]
    /// `DELETE /api/connector/token/{id}`
    func revokeConnectorToken(id: String) async throws
    /// `POST /api/desk/connect {code}`: the scanned text or a pasted key, sent once and kept nowhere.
    func deskConnect(code: String) async throws -> ACEState
    /// `GET /api/desk`
    func deskStatus() async throws -> DeskInfo
    /// `POST /api/desk/refresh`
    func deskRefresh() async throws -> ACEState
    /// `DELETE /api/desk`: forgets the key and the digest.
    func deskDisconnect() async throws -> ACEState
    /// `POST /api/mail/thread {thread_id}`: who a reply to the thread goes to (contract 4.21).
    func mailThread(threadID: String) async throws -> MailThread
    /// `POST /api/mail/draft {thread_id, basis, body, all}`: makes one Gmail draft; the server works out the
    /// recipients again from the thread.
    func mailDraft(threadID: String, basis: String, body: String, all: Bool) async throws -> MailDraft
    /// `POST /api/mail/send {draft_id, ticket}`: sends that draft once; a repeat answers `mail_gone`.
    func mailSend(draftID: String, ticket: String) async throws
}

extension ACEAPI {
    /// Convenience for `action(OpCall(op:args:))`.
    public func action(_ op: String, _ args: [String: JSONValue] = [:]) async throws -> ActionResponse {
        try await action(OpCall(op: op, args: args))
    }
}
