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

        public init(id: String = UUID().uuidString, title: String, createdAt: Date) {
            self.id = id
            self.title = title
            self.createdAt = createdAt
        }

        enum CodingKeys: String, CodingKey {
            case id, title
            case createdAt = "created_at"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            title = try c.decode(String.self, forKey: .title)
            createdAt = try StoreTimestamp.decode(c, forKey: .createdAt)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(title, forKey: .title)
            try c.encode(ACEJSON.timestamp(createdAt), forKey: .createdAt)
        }
    }

    public static let appGroup = "group.com.aasish.ace"
    public static let fileName = "inbox.jsonl"
    public static let maxEntries = 50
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
        var line = try ACEJSON.encoder().encode(Entry(title: title, createdAt: now))
        line.append(0x0A)
        try withLock {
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

    /// Entries oldest first (at most the newest 50). The file is renamed away in one atomic step (under the lock) and deleted,
    /// so it is absent afterwards. Lines that are not valid entries are skipped.
    public func drain() throws -> [Entry] {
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
