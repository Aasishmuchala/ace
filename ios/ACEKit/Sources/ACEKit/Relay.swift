import Foundation

// The relay's wire types (contract 4.14, the ChatGPT plan path). The server builds every model request and runs every
// tool; the phone forwards `request_body` to OpenAI with its own token and hands back what the stream ended with.
// The phone never reads or re-encodes `request_body`: it is carried as the exact text the server sent.

/// One answer of `POST /api/assistant/turn` or `/turn/continue`.
public enum RelayStep: Sendable, Hashable, Decodable {
    /// Send `body` to OpenAI byte for byte, then post the result with `turn` (opaque, signed by the server).
    case request(turn: String, body: String)
    /// The turn ended: the stored messages and state (with `mail_error`, 4.20); `relayError` is `usage_limit`,
    /// `not_eligible`, `auth`, `failed`, or nil.
    case done(AssistantResponse, relayError: String?)

    enum CodingKeys: String, CodingKey {
        case done, turn, state
        case requestBody = "request_body"
        case userMessage = "user_message"
        case assistantMessage = "assistant_message"
        case relayError = "relay_error"
        case mailError = "mail_error"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if try c.decode(Bool.self, forKey: .done) {
            let response = AssistantResponse(userMessage: try c.decode(Message.self, forKey: .userMessage),
                                             assistantMessage: try c.decode(Message.self, forKey: .assistantMessage),
                                             state: try c.decode(ACEState.self, forKey: .state),
                                             mailError: try c.decodeIfPresent(String.self, forKey: .mailError))
            self = .done(response, relayError: try c.decodeIfPresent(String.self, forKey: .relayError))
        } else {
            self = .request(turn: try c.decode(String.self, forKey: .turn),
                            body: try c.decode(String.self, forKey: .requestBody))
        }
    }
}

/// What the phone saw from OpenAI for one request.
public enum RelayResult: Sendable, Hashable, Codable {
    /// The data text of the stream's last event, unchanged.
    case event(String)
    /// No last event: an HTTP error (`httpStatus`), or the stream was cut (`code` `stream_cut`).
    case transport(httpStatus: Int?, code: String?)

    enum CodingKeys: String, CodingKey {
        case status, event, code
        case httpStatus = "http_status"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let status = try c.decode(String.self, forKey: .status)
        switch status {
        case "event":
            self = .event(try c.decode(String.self, forKey: .event))
        case "transport":
            self = .transport(httpStatus: try c.decodeIfPresent(Int.self, forKey: .httpStatus),
                              code: try c.decodeIfPresent(String.self, forKey: .code))
        default:
            throw DecodingError.dataCorruptedError(forKey: .status, in: c,
                                                   debugDescription: "Unknown relay result \(status)")
        }
    }

    /// `{status:"event", event}` or `{status:"transport", http_status, code}` with explicit nulls.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .event(let event):
            try c.encode("event", forKey: .status)
            try c.encode(event, forKey: .event)
        case .transport(let httpStatus, let code):
            try c.encode("transport", forKey: .status)
            try c.encode(httpStatus, forKey: .httpStatus)
            try c.encode(code, forKey: .code)
        }
    }
}

/// `POST /api/assistant/turn` body: `{text, shortcuts?, shared?, model?}` (empty list, nil shared and nil model
/// left out).
struct RelayStartBody: Encodable {
    var text: String
    var shortcuts: [String]
    var model: String?
    var shared: SharedText?

    enum CodingKeys: String, CodingKey { case text, shortcuts, model, shared }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(text, forKey: .text)
        if !shortcuts.isEmpty { try c.encode(shortcuts, forKey: .shortcuts) }
        try c.encodeIfPresent(shared, forKey: .shared)
        try c.encodeIfPresent(model, forKey: .model)
    }
}

/// `POST /api/assistant/turn/continue` body.
struct RelayContinueBody: Encodable {
    var turn: String
    var requestBody: String
    var result: RelayResult

    enum CodingKeys: String, CodingKey {
        case turn, result
        case requestBody = "request_body"
    }
}

extension LiveAPI {
    /// `POST /api/assistant/turn`: starts a turn on the ChatGPT plan path. Not on `ACEAPI`: only the live server
    /// relays. `shared` (4.24) is sent only when present.
    public func relayStart(text: String, shortcuts: [String], model: String?, shared: SharedText?) async throws
        -> RelayStep {
        try await request("POST", "api/assistant/turn",
                          body: RelayStartBody(text: text, shortcuts: shortcuts, model: model, shared: shared))
    }

    /// `POST /api/assistant/turn/continue`: hands back what OpenAI answered to `requestBody` (the exact text the
    /// last step carried).
    public func relayNext(turn: String, requestBody: String, result: RelayResult) async throws -> RelayStep {
        try await request("POST", "api/assistant/turn/continue",
                          body: RelayContinueBody(turn: turn, requestBody: requestBody, result: result))
    }
}
