import Foundation

/// Contract 4.5 `Message`. A user message has exactly one `text` block.
public struct Message: Sendable, Hashable, Codable, Identifiable {
    public enum Role: String, Sendable, Hashable, Codable { case user, assistant }

    public var id: String
    public var role: Role
    public var origin: String
    public var createdAt: String
    public var blocks: [Block]

    public init(id: String, role: Role, origin: String = "chat", createdAt: String, blocks: [Block]) {
        self.id = id
        self.role = role
        self.origin = origin
        self.createdAt = createdAt
        self.blocks = blocks
    }

    enum CodingKeys: String, CodingKey {
        case id, role, origin, blocks
        case createdAt = "created_at"
    }

    /// The text of the first `text` block (a user message's whole content).
    public var text: String? {
        for block in blocks { if case .text(let t) = block { return t } }
        return nil
    }
}

/// Contract 4.5 `Block`. In `text`, `==word==` marks accent colour (see `AccentText`).
public enum Block: Sendable, Hashable, Codable {
    public struct Row: Sendable, Hashable, Codable {
        public var label: String
        public var value: String?
        public var accent: Bool

        public init(label: String, value: String?, accent: Bool) {
            self.label = label
            self.value = value
            self.accent = accent
        }
    }

    case text(String)
    case headline(String)
    case rows([Row])
    case buttons([ACEButton])
    case source(String)

    enum CodingKeys: String, CodingKey { case type, text, rows, buttons }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let type = try c.decode(String.self, forKey: .type)
        switch type {
        case "text": self = .text(try c.decode(String.self, forKey: .text))
        case "headline": self = .headline(try c.decode(String.self, forKey: .text))
        case "rows": self = .rows(try c.decode([Row].self, forKey: .rows))
        case "buttons": self = .buttons(try c.decode([ACEButton].self, forKey: .buttons))
        case "source": self = .source(try c.decode(String.self, forKey: .text))
        default:
            throw DecodingError.dataCorruptedError(forKey: .type, in: c,
                                                   debugDescription: "Unknown block type \(type)")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .text(let t):
            try c.encode("text", forKey: .type); try c.encode(t, forKey: .text)
        case .headline(let t):
            try c.encode("headline", forKey: .type); try c.encode(t, forKey: .text)
        case .rows(let rows):
            try c.encode("rows", forKey: .type); try c.encode(rows, forKey: .rows)
        case .buttons(let buttons):
            try c.encode("buttons", forKey: .type); try c.encode(buttons, forKey: .buttons)
        case .source(let t):
            try c.encode("source", forKey: .type); try c.encode(t, forKey: .text)
        }
    }
}

/// Splits server text on `==` markers: odd segments are accent. "a ==b== c" gives
/// [("a ", false), ("b", true), (" c", false)]. An unclosed marker is kept as plain text.
public enum AccentText {
    public struct Run: Sendable, Hashable {
        public var text: String
        public var accent: Bool
    }

    public static func runs(_ text: String) -> [Run] {
        let parts = text.components(separatedBy: "==")
        guard parts.count >= 3 else { return [Run(text: text, accent: false)] }
        var runs: [Run] = []
        for (i, part) in parts.enumerated() {
            let accent = i % 2 == 1
            // An odd number of markers leaves the last segment unclosed: show it plain with its marker.
            if accent && i == parts.count - 1 {
                runs.append(Run(text: "==" + part, accent: false))
                continue
            }
            if !part.isEmpty { runs.append(Run(text: part, accent: accent)) }
        }
        return runs
    }
}
