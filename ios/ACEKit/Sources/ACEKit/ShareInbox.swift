import Foundation

/// Text shared to ACE from another app, waiting to be filed. The Share extension appends; the app drains on open.
/// One JSON object per line in `inbox.jsonl`. Holds no token, key or session.
///
/// Appends and the rename in `drain` both run under an advisory lock on `inbox.lock`, so a line is either in the
/// file the drain takes or in the new file the next append creates; none is lost between reading and removing.
public struct ShareInbox: Sendable {
    public struct Entry: Sendable, Hashable, Codable {
        public var id: String
        public var title: String
        public var createdAt: Date
        /// `item` is one line to file. `whatsapp` and `text` carry `text` for the assistant to read on his tap.
        public var kind: Kind
        public var text: String?

        public enum Kind: String, Sendable, Hashable, Codable {
            case item, whatsapp, text
        }

        public init(id: String = UUID().uuidString, title: String, createdAt: Date, kind: Kind = .item, text: String? = nil) {
            self.id = id
            self.title = title
            self.createdAt = createdAt
            self.kind = kind
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case id, title, kind, text
            case createdAt = "created_at"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            title = try c.decode(String.self, forKey: .title)
            createdAt = try StoreTimestamp.decode(c, forKey: .createdAt)
            // A line written before Stage 8 has no kind; an unknown kind is read as an item.
            kind = (try? c.decodeIfPresent(String.self, forKey: .kind)).flatMap { $0 }.flatMap(Kind.init(rawValue:)) ?? .item
            text = try? c.decodeIfPresent(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(title, forKey: .title)
            try c.encode(ACEJSON.timestamp(createdAt), forKey: .createdAt)
            // An item keeps the old three-key line.
            if kind != .item { try c.encode(kind, forKey: .kind) }
            try c.encodeIfPresent(text, forKey: .text)
        }
    }

    public static let appGroup = "group.com.aasish.ace"
    public static let fileName = "inbox.jsonl"
    public static let maxEntries = 50
    /// Shared chats and long texts waiting at once; the oldest is dropped.
    public static let maxShared = 5
    /// A shared chat or text older than this is dropped on drain.
    public static let sharedLifetime: TimeInterval = 7 * 24 * 3600
    static let maxSharedText = 12000
    static let maxSharedTitle = 80
    static let lockName = "inbox.lock"
    static let drainingPrefix = "inbox.draining."

    public let directory: URL

    public init(directory: URL) { self.directory = directory }

    /// The App Group container, or nil when it does not exist (tests, an unsigned build).
    public static var shared: ShareInbox? {
        guard let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else { return nil }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue else { return nil }
        return ShareInbox(directory: url)
    }

    private var file: URL { directory.appendingPathComponent(Self.fileName) }

    public func append(title: String, now: Date) throws {
        try appendLine(Entry(title: title, createdAt: now))
    }

    /// Files a chat (or long text) for the assistant to read on his tap. `from` is `.whatsapp` or `.text`.
    /// At most 5 of these wait: when a sixth arrives the oldest is dropped. Title is cut to 80, text to 12000.
    public func append(chat title: String, text: String, from: Entry.Kind = .whatsapp, now: Date) throws {
        guard from != .item else { throw CocoaError(.fileWriteUnknown) }
        let entry = Entry(title: ShareText.clip(title, Self.maxSharedTitle), createdAt: now, kind: from,
                          text: String(text.prefix(Self.maxSharedText)))
        try appendLine(entry, trimShared: true)
    }

    private func appendLine(_ entry: Entry, trimShared: Bool = false) throws {
        var line = try ACEJSON.encoder().encode(entry)
        line.append(0x0A)
        try withLock {
            if trimShared { try dropOldShared(keeping: Self.maxShared - 1) }
            let fd = open(file.path, O_WRONLY | O_APPEND | O_CREAT, 0o644)
            guard fd >= 0 else { throw CocoaError(.fileWriteUnknown) }
            defer { close(fd) }
            var written = 0
            try line.withUnsafeBytes { buf in
                while written < buf.count {
                    let n = write(fd, buf.baseAddress! + written, buf.count - written)
                    guard n > 0 else { throw CocoaError(.fileWriteUnknown) }
                    written += n
                }
            }
        }
    }

    /// Rewrites the file without its oldest shared lines so that at most `keeping` remain. Runs under the lock.
    private func dropOldShared(keeping: Int) throws {
        guard let data = try? Data(contentsOf: file) else { return }
        let decoder = ACEJSON.decoder()
        let lines = data.split(separator: 0x0A, omittingEmptySubsequences: true).map { Data($0) }
        let shared = lines.indices.filter { i in
            guard let e = try? decoder.decode(Entry.self, from: lines[i]) else { return false }
            return e.kind != .item
        }
        guard shared.count > keeping else { return }
        let drop = Set(shared.prefix(shared.count - keeping))
        var out = Data()
        for i in lines.indices where !drop.contains(i) {
            out.append(lines[i])
            out.append(0x0A)
        }
        try out.write(to: file, options: .atomic)
    }

    /// Entries oldest first (at most the newest 50). A shared chat or text older than 7 days is dropped, and at most
    /// the newest 5 of them are kept. The file is renamed away in one atomic step (under the lock) and deleted,
    /// so it is absent afterwards. Lines that are not valid entries are skipped.
    public func drain(now: Date = Date()) throws -> [Entry] {
        let fm = FileManager.default
        return try withLock {
            // A drain that stopped half way left its file behind; take it first, it holds the older lines.
            var taken = ((try? fm.contentsOfDirectory(atPath: directory.path)) ?? [])
                .filter { $0.hasPrefix(Self.drainingPrefix) }
                .sorted()
                .map { directory.appendingPathComponent($0) }
            if fm.fileExists(atPath: file.path) {
                let mine = directory.appendingPathComponent(Self.drainingPrefix + UUID().uuidString)
                try fm.moveItem(at: file, to: mine)
                taken.append(mine)
            }
            var entries: [Entry] = []
            let decoder = ACEJSON.decoder()
            for url in taken {
                if let data = try? Data(contentsOf: url) {
                    for line in data.split(separator: 0x0A) {
                        if let entry = try? decoder.decode(Entry.self, from: Data(line)) { entries.append(entry) }
                    }
                }
                try? fm.removeItem(at: url)
            }
            let oldest = now.addingTimeInterval(-Self.sharedLifetime)
            entries.removeAll { $0.kind != .item && $0.createdAt < oldest }
            var extra = entries.filter { $0.kind != .item }.count - Self.maxShared
            if extra > 0 {
                entries.removeAll { e in
                    guard e.kind != .item, extra > 0 else { return false }
                    extra -= 1
                    return true
                }
            }
            return Array(entries.suffix(Self.maxEntries))
        }
    }

    private func withLock<T>(_ body: () throws -> T) throws -> T {
        let path = directory.appendingPathComponent(Self.lockName).path
        let fd = open(path, O_RDWR | O_CREAT, 0o644)
        guard fd >= 0 else { throw CocoaError(.fileWriteUnknown) }
        defer { close(fd) }
        guard flock(fd, LOCK_EX) == 0 else { throw CocoaError(.fileWriteUnknown) }
        defer { flock(fd, LOCK_UN) }
        return try body()
    }
}
