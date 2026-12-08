import Foundation

// Response bodies of contract 4.4 and operation results of 4.3.

/// `POST /api/action` success body.
public struct ActionResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var result: OpResult
    public var state: ACEState

    public init(ok: Bool = true, result: OpResult = OpResult(), state: ACEState) {
        self.ok = ok
        self.result = result
        self.state = state
    }
}

/// The `result` of an operation. Fields depend on the op, so every one is optional; `raw` keeps the whole value.
public struct OpResult: Sendable, Hashable, Codable {
    public var item: Item?
    public var placed: Bool?
    public var dayFull: Bool?
    public var dayItems: [DayItem]?
    public var overflow: [String]?
    public var raw: JSONValue

    public init(item: Item? = nil, placed: Bool? = nil, dayFull: Bool? = nil, dayItems: [DayItem]? = nil,
                overflow: [String]? = nil, raw: JSONValue = .object([:])) {
        self.item = item
        self.placed = placed
        self.dayFull = dayFull
        self.dayItems = dayItems
        self.overflow = overflow
        self.raw = raw
    }

    enum CodingKeys: String, CodingKey {
        case item, placed, overflow
        case dayFull = "day_full"
        case dayItems = "day_items"
    }

    public init(from decoder: Decoder) throws {
        raw = try JSONValue(from: decoder)
        guard case .object = raw else { return }
        let c = try decoder.container(keyedBy: CodingKeys.self)
        item = try c.decodeIfPresent(Item.self, forKey: .item)
        placed = try c.decodeIfPresent(Bool.self, forKey: .placed)
        dayFull = try c.decodeIfPresent(Bool.self, forKey: .dayFull)
        dayItems = try c.decodeIfPresent([DayItem].self, forKey: .dayItems)
        overflow = try c.decodeIfPresent([String].self, forKey: .overflow)
    }

    public func encode(to encoder: Encoder) throws {
        try raw.encode(to: encoder)
    }
}

/// An item as operations return it (contract 4.9 shape plus `short_title` and `window_label`).
public struct Item: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var kind: String
    public var title: String
    public var shortTitle: String?
    public var person: String?
    public var dueDate: String?
    public var day: String?
    public var slot: Int?
    public var status: String
    public var slipCount: Int?
    public var needsChoice: Bool?
    public var estMinutes: Int?
    public var windowLabel: String?
    public var source: String?

    enum CodingKeys: String, CodingKey {
        case id, kind, title, person, day, slot, status, source
        case shortTitle = "short_title"
        case dueDate = "due_date"
        case slipCount = "slip_count"
        case needsChoice = "needs_choice"
        case estMinutes = "est_minutes"
        case windowLabel = "window_label"
    }
}

/// One of today's items as listed in `day_full` results and errors.
public struct DayItem: Sendable, Hashable, Codable, Identifiable {
    public var itemID: String
    public var title: String
    public var shortTitle: String?
    public var done: Bool

    public var id: String { itemID }

    enum CodingKeys: String, CodingKey {
        case title, done
        case itemID = "item_id"
        case shortTitle = "short_title"
    }
}

/// `POST /api/assistant` body.
public struct AssistantResponse: Sendable, Hashable, Codable {
    public var userMessage: Message
    public var assistantMessage: Message
    public var state: ACEState
    /// `mail_error` (contract 4.20): `"auth"` when a Gmail call in the turn was refused with `mail_auth`; nil when
    /// absent or null.
    public var mailError: String?

    public init(userMessage: Message, assistantMessage: Message, state: ACEState, mailError: String? = nil) {
        self.userMessage = userMessage
        self.assistantMessage = assistantMessage
        self.state = state
        self.mailError = mailError
    }

    enum CodingKeys: String, CodingKey {
        case state
        case userMessage = "user_message"
        case assistantMessage = "assistant_message"
        case mailError = "mail_error"
    }
}

/// `GET /api/messages` body. Oldest first.
public struct MessagesPage: Sendable, Hashable, Codable {
    public var messages: [Message]
    public var hasMore: Bool

    public init(messages: [Message], hasMore: Bool) {
        self.messages = messages
        self.hasMore = hasMore
    }

    enum CodingKeys: String, CodingKey {
        case messages
        case hasMore = "has_more"
    }
}

/// `PUT /api/calendar` body parts. Minutes from IST midnight; no titles.
public struct CalendarDay: Sendable, Hashable, Codable {
    public struct Block: Sendable, Hashable, Codable {
        public var startMin: Int
        public var endMin: Int

        public init(startMin: Int, endMin: Int) {
            self.startMin = startMin
            self.endMin = endMin
        }

        enum CodingKeys: String, CodingKey {
            case startMin = "start_min"
            case endMin = "end_min"
        }
    }

    public var day: String
    public var blocks: [Block]

    public init(day: String, blocks: [Block]) {
        self.day = day
        self.blocks = blocks
    }
}

/// `{ok:true, state}` bodies (calendar, desk routes).
public struct StateResponse: Sendable, Hashable, Codable {
    public var ok: Bool
    public var state: ACEState
}

/// `GET /api/desk` body: the desk connection as Settings shows it. Nulls when not connected; never the key.
public struct DeskInfo: Sendable, Hashable, Codable {
    public var connected: Bool
    /// `ok` or `key_off`; nil when not connected.
    public var status: String?
    public var deskName: String?
    public var host: String?
    /// The key's first 10 characters, the only part ever shown.
    public var keyPrefix: String?
    public var connectedAt: String?
    public var lastOkAt: String?

    public init(connected: Bool, status: String? = nil, deskName: String? = nil, host: String? = nil,
                keyPrefix: String? = nil, connectedAt: String? = nil, lastOkAt: String? = nil) {
        self.connected = connected
        self.status = status
        self.deskName = deskName
        self.host = host
        self.keyPrefix = keyPrefix
        self.connectedAt = connectedAt
        self.lastOkAt = lastOkAt
    }

    /// Not connected.
    public static let notConnected = DeskInfo(connected: false)

    enum CodingKeys: String, CodingKey {
        case connected, status, host
        case deskName = "desk_name"
        case keyPrefix = "key_prefix"
        case connectedAt = "connected_at"
        case lastOkAt = "last_ok_at"
    }
}

/// `GET /api/health` body.
public struct Health: Sendable, Hashable, Codable {
    public var ok: Bool
    public var store: String
    public var assistant: String
    public var version: String?
}

public enum DeviceEnvironment: String, Sendable, Hashable, Codable { case development, production }

/// `POST /api/connector/token` body. The token is shown once.
public struct ConnectorTokenCreated: Sendable, Hashable, Codable {
    public var id: String
    public var token: String
}

/// One row of `GET /api/connector/tokens`.
public struct ConnectorTokenInfo: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var label: String
    public var createdAt: String
    public var lastUsedAt: String?
    public var revokedAt: String?

    enum CodingKeys: String, CodingKey {
        case id, label
        case createdAt = "created_at"
        case lastUsedAt = "last_used_at"
        case revokedAt = "revoked_at"
    }
}

/// The error body of contract 4.3, plus the HTTP status. `code` is one of the contract codes,
/// or `network` / `decoding` for failures that never reached a server answer.
public struct ACEAPIError: Error, Sendable, Hashable, Codable {
    public var status: Int
    public var code: String
    public var message: String
    public var details: JSONValue?

    public init(status: Int, code: String, message: String, details: JSONValue? = nil) {
        self.status = status
        self.code = code
        self.message = message
        self.details = details
    }

    public var isUnauthorized: Bool { status == 401 || code == "unauthorized" }

    /// `details.day_items` of a `day_full` error.
    public var dayItems: [DayItem] {
        guard let items = details?["day_items"],
              let data = try? ACEJSON.encoder().encode(items),
              let decoded = try? ACEJSON.decoder().decode([DayItem].self, from: data) else { return [] }
        return decoded
    }

    public static func network(_ message: String) -> ACEAPIError {
        ACEAPIError(status: 0, code: "network", message: message)
    }

    struct Body: Codable {
        struct Inner: Codable {
            var code: String
            var message: String
            var details: JSONValue?
        }
        var error: Inner
    }

    /// Decodes `{error:{code,message,details}}`; anything else becomes `server_error`.
    public static func from(status: Int, data: Data) -> ACEAPIError {
        if let body = try? ACEJSON.decoder().decode(Body.self, from: data) {
            return ACEAPIError(status: status, code: body.error.code, message: body.error.message,
                               details: body.error.details)
        }
        let code = status == 401 ? "unauthorized" : "server_error"
        return ACEAPIError(status: status, code: code, message: "That did not go through.")
    }
}
