import ACEKit
import Foundation

/// What one sent message came back with: the stored messages and state, and on the ChatGPT plan path the relay's
/// error code (`usage_limit`, `not_eligible`, `auth`, `failed`; nil otherwise).
struct AssistantReply: Sendable {
    var response: AssistantResponse
    var relayError: String?
}

/// How his message reaches an assistant. `AppModel.send`, `AppModel.sendShared` (and every reply button) go through
/// it. `shared` is text he shared from another app (contract 4.24), sent with the turn only when present.
/// `makeAssistantTransport(api:)` (ChatGPT/AssistantTransportFactory.swift) picks the one the app runs with.
protocol AssistantTransport: Sendable {
    func send(text: String, shortcuts: [String], shared: SharedText?) async throws -> AssistantReply
}

/// The server's own assistant: `POST /api/assistant` (Claude on the live server, the stub locally).
struct ServerAssistantTransport: AssistantTransport {
    let api: any ACEAPI

    func send(text: String, shortcuts: [String], shared: SharedText?) async throws -> AssistantReply {
        AssistantReply(response: try await api.send(text: text, shortcuts: shortcuts, shared: shared), relayError: nil)
    }
}
