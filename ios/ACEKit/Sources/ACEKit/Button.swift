import Foundation

/// The four places the app can show. `thread` opens from the Brief composer; the nav shows Brief active there.
public enum ScreenName: String, Sendable, Hashable, Codable, CaseIterable {
    case brief, today, people, thread
}

/// A button the server asks the app to draw (contract 4.5 `Button`).
public struct ACEButton: Sendable, Hashable, Codable, Identifiable {
    public enum Style: String, Sendable, Hashable, Codable { case primary, outline }
    public enum Icon: String, Sendable, Hashable, Codable { case send }

    public var id: String
    public var label: String
    public var style: Style
    public var icon: Icon?
    public var action: ACEAction

    public init(id: String, label: String, style: Style, icon: Icon? = nil, action: ACEAction) {
        self.id = id
        self.label = label
        self.style = style
        self.icon = icon
        self.action = action
    }

    enum CodingKeys: String, CodingKey { case id, label, style, icon, action }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        label = try c.decode(String.self, forKey: .label)
        style = try c.decode(Style.self, forKey: .style)
        icon = try c.decodeIfPresent(Icon.self, forKey: .icon)
        action = try c.decode(ACEAction.self, forKey: .action)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(label, forKey: .label)
        try c.encode(style, forKey: .style)
        try c.encode(icon, forKey: .icon)  // explicit null, as the server sends it
        try c.encode(action, forKey: .action)
    }
}

/// One operation call: `POST /api/action {op, args}`.
public struct OpCall: Sendable, Hashable, Codable {
    public var op: String
    public var args: [String: JSONValue]

    public init(op: String, args: [String: JSONValue] = [:]) {
        self.op = op
        self.args = args
    }

    enum CodingKeys: String, CodingKey { case op, args }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        op = try c.decode(String.self, forKey: .op)
        args = try c.decodeIfPresent([String: JSONValue].self, forKey: .args) ?? [:]
    }

    /// `args.item_id` when present.
    public var itemID: String? { args["item_id"]?.stringValue }
}

/// What a button does (contract 4.5 `Action`).
public enum ACEAction: Sendable, Hashable, Codable {
    case op(OpCall)
    case reply(text: String)
    case openURL(url: String, then: OpCall?)
    case navigate(ScreenName)
    /// Done on the phone only on his tap (contract 4.15); `then` runs after it is done or opened.
    case device(DeviceAction, then: OpCall?)
    /// Opens the reply sheet (contract 4.21); nothing leaves the phone until he taps Send or Save there.
    case mailReply(MailReplyAction)

    enum CodingKeys: String, CodingKey { case type, op, args, text, url, then, screen, device }

    /// True when a spoken button label may trigger it in voice mode (contract 4.16): ops, replies, navigation, and
    /// the two device writes he names aloud (Add reminder, Add to calendar). Everything else needs a tap; a mail reply
    /// is never triggered by voice (4.26).
    public var allowsVoice: Bool {
        switch self {
        case .op, .reply, .navigate: true
        case .openURL, .mailReply: false
        case .device(let action, _):
            switch action {
            case .reminder, .calendarBlock: true
            case .mail, .message, .call, .map, .shortcut: false
            }
        }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let type = try c.decode(String.self, forKey: .type)
        switch type {
        case "op":
            self = .op(OpCall(
                op: try c.decode(String.self, forKey: .op),
                args: try c.decodeIfPresent([String: JSONValue].self, forKey: .args) ?? [:]))
        case "reply":
            self = .reply(text: try c.decode(String.self, forKey: .text))
        case "open_url":
            self = .openURL(url: try c.decode(String.self, forKey: .url),
                            then: try c.decodeIfPresent(OpCall.self, forKey: .then))
        case "navigate":
            self = .navigate(try c.decode(ScreenName.self, forKey: .screen))
        case "device":
            self = .device(try c.decode(DeviceAction.self, forKey: .device),
                           then: try c.decodeIfPresent(OpCall.self, forKey: .then))
        case "mail_reply":
            self = .mailReply(try MailReplyAction(from: decoder))
        default:
            throw DecodingError.dataCorruptedError(forKey: .type, in: c,
                                                   debugDescription: "Unknown action type \(type)")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .op(let call):
            try c.encode("op", forKey: .type)
            try c.encode(call.op, forKey: .op)
            try c.encode(call.args, forKey: .args)
        case .reply(let text):
            try c.encode("reply", forKey: .type)
            try c.encode(text, forKey: .text)
        case .openURL(let url, let then):
            try c.encode("open_url", forKey: .type)
            try c.encode(url, forKey: .url)
            try c.encode(then, forKey: .then)
        case .navigate(let screen):
            try c.encode("navigate", forKey: .type)
            try c.encode(screen, forKey: .screen)
        case .device(let action, let then):
            try c.encode("device", forKey: .type)
            try c.encode(action, forKey: .device)
            try c.encode(then, forKey: .then)
        case .mailReply(let action):
            try c.encode("mail_reply", forKey: .type)
            try action.encode(to: encoder)
        }
    }
}
