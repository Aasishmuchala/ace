import Foundation

/// The widget's data: a small file the app writes into the App Group and the widget reads. No token, key or
/// session is ever part of it.
public struct WidgetSnapshot: Sendable, Hashable, Codable {
    public struct Item: Sendable, Hashable, Codable {
        public var numberLabel: String
        public var title: String
        public var done: Bool

        public init(numberLabel: String, title: String, done: Bool) {
            self.numberLabel = numberLabel
            self.title = title
            self.done = done
        }

        enum CodingKeys: String, CodingKey {
            case title, done
            case numberLabel = "number_label"
        }
    }

    public static let fileName = "snapshot.json"

    /// IST date (`YYYY-MM-DD`) the snapshot is for.
    public var today: String
    public var count: Int
    public var countCaption: String
    public var progressLabel: String
    public var items: [Item]
    public var writtenAt: Date

    public init(today: String, count: Int, countCaption: String, progressLabel: String, items: [Item], writtenAt: Date) {
        self.today = today
        self.count = count
        self.countCaption = countCaption
        self.progressLabel = progressLabel
        self.items = items
        self.writtenAt = writtenAt
    }

    enum CodingKeys: String, CodingKey {
        case today, count, items
        case countCaption = "count_caption"
        case progressLabel = "progress_label"
        case writtenAt = "written_at"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        today = try c.decode(String.self, forKey: .today)
        count = try c.decode(Int.self, forKey: .count)
        countCaption = try c.decode(String.self, forKey: .countCaption)
        progressLabel = try c.decode(String.self, forKey: .progressLabel)
        items = try c.decode([Item].self, forKey: .items)
        writtenAt = try StoreTimestamp.decode(c, forKey: .writtenAt)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(today, forKey: .today)
        try c.encode(count, forKey: .count)
        try c.encode(countCaption, forKey: .countCaption)
        try c.encode(progressLabel, forKey: .progressLabel)
        try c.encode(items, forKey: .items)
        try c.encode(ACEJSON.timestamp(writtenAt), forKey: .writtenAt)
    }

    public static func from(_ state: ACEState, now: Date) -> WidgetSnapshot {
        WidgetSnapshot(
            today: state.today,
            count: state.brief.count,
            countCaption: state.brief.countCaption,
            progressLabel: state.todayScreen.progressLabel,
            items: state.todayScreen.items.map { Item(numberLabel: $0.numberLabel, title: $0.title, done: $0.done) },
            writtenAt: now)
    }

    /// True when the snapshot is for the IST date of `now`.
    public func isFresh(now: Date) -> Bool {
        today == CalendarBlocks.istDay(of: now)
    }

    public func write(to directory: URL) throws {
        let data = try ACEJSON.encoder().encode(self)
        try data.write(to: directory.appendingPathComponent(Self.fileName), options: .atomic)
    }

    /// nil when the file is missing or cannot be read.
    public static func read(from directory: URL) -> WidgetSnapshot? {
        guard let data = try? Data(contentsOf: directory.appendingPathComponent(fileName)) else { return nil }
        return try? ACEJSON.decoder().decode(WidgetSnapshot.self, from: data)
    }
}

/// Reads the server-style timestamp (`ACEJSON.timestamp`) back into a `Date`.
enum StoreTimestamp {
    static func decode<K: CodingKey>(_ c: KeyedDecodingContainer<K>, forKey key: K) throws -> Date {
        let s = try c.decode(String.self, forKey: key)
        let style = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        if let d = try? style.parse(s) { return d }
        if let d = try? Date.ISO8601FormatStyle().parse(s) { return d }
        throw DecodingError.dataCorruptedError(forKey: key, in: c, debugDescription: "bad timestamp")
    }
}
