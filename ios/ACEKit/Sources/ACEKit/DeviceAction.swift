import Foundation

/// Something the phone does on his tap (contract 4.15 `DeviceAction`). The server draws the card and fills every
/// field; the app only performs it. An unknown `kind` fails decoding, so a newer server cannot slip a new kind
/// past an older app.
public enum DeviceAction: Sendable, Hashable, Codable {
    /// `time` only with a `date` (`YYYY-MM-DD`, `HH:MM`).
    case reminder(title: String, notes: String?, date: String?, time: String?)
    /// `minutes` 5 to 480.
    case calendarBlock(title: String, date: String, time: String, minutes: Int)
    /// No recipient: he picks it in Mail.
    case mail(subject: String, body: String)
    /// Digits only, country code first; nil opens the composer with no recipient.
    case message(phone: String?, body: String)
    case call(phone: String)
    case map(query: String)
    case shortcut(name: String, input: String?)

    /// The contract's `kind` string.
    public var kind: String {
        switch self {
        case .reminder: "reminder"
        case .calendarBlock: "calendar_block"
        case .mail: "mail"
        case .message: "message"
        case .call: "call"
        case .map: "map"
        case .shortcut: "shortcut"
        }
    }

    enum CodingKeys: String, CodingKey {
        case kind, title, notes, date, time, minutes, subject, body, phone, query, name, input
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decode(String.self, forKey: .kind)
        switch kind {
        case "reminder":
            self = .reminder(title: try c.decode(String.self, forKey: .title),
                             notes: try c.decodeIfPresent(String.self, forKey: .notes),
                             date: try c.decodeIfPresent(String.self, forKey: .date),
                             time: try c.decodeIfPresent(String.self, forKey: .time))
        case "calendar_block":
            self = .calendarBlock(title: try c.decode(String.self, forKey: .title),
                                  date: try c.decode(String.self, forKey: .date),
                                  time: try c.decode(String.self, forKey: .time),
                                  minutes: try c.decode(Int.self, forKey: .minutes))
        case "mail":
            self = .mail(subject: try c.decode(String.self, forKey: .subject),
                         body: try c.decode(String.self, forKey: .body))
        case "message":
            self = .message(phone: try c.decodeIfPresent(String.self, forKey: .phone),
                            body: try c.decode(String.self, forKey: .body))
        case "call":
            self = .call(phone: try c.decode(String.self, forKey: .phone))
        case "map":
            self = .map(query: try c.decode(String.self, forKey: .query))
        case "shortcut":
            self = .shortcut(name: try c.decode(String.self, forKey: .name),
                             input: try c.decodeIfPresent(String.self, forKey: .input))
        default:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c,
                                                   debugDescription: "Unknown device kind \(kind)")
        }
    }

    /// Encodes the server's shape, with explicit nulls.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(kind, forKey: .kind)
        switch self {
        case .reminder(let title, let notes, let date, let time):
            try c.encode(title, forKey: .title)
            try c.encode(notes, forKey: .notes)
            try c.encode(date, forKey: .date)
            try c.encode(time, forKey: .time)
        case .calendarBlock(let title, let date, let time, let minutes):
            try c.encode(title, forKey: .title)
            try c.encode(date, forKey: .date)
            try c.encode(time, forKey: .time)
            try c.encode(minutes, forKey: .minutes)
        case .mail(let subject, let body):
            try c.encode(subject, forKey: .subject)
            try c.encode(body, forKey: .body)
        case .message(let phone, let body):
            try c.encode(phone, forKey: .phone)
            try c.encode(body, forKey: .body)
        case .call(let phone):
            try c.encode(phone, forKey: .phone)
        case .map(let query):
            try c.encode(query, forKey: .query)
        case .shortcut(let name, let input):
            try c.encode(name, forKey: .name)
            try c.encode(input, forKey: .input)
        }
    }
}

/// What came of performing a device action. `done` is true when it was saved or the other app opened; `note` is the
/// fixed sentence drawn under the card (contract 4.16), or nil for none.
public struct DeviceOutcome: Sendable, Hashable {
    public var done: Bool
    public var note: String?

    public init(done: Bool, note: String? = nil) {
        self.done = done
        self.note = note
    }

    /// What a build with no device performer answers.
    public static let unavailable = DeviceOutcome(done: false, note: "Not available yet.")
}
