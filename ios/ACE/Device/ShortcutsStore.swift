import Foundation

/// The names of his Shortcuts ACE may run, sent with every message (at most 12, each 1 to 40 characters after
/// trimming, no two the same ignoring case). Kept in `UserDefaults` under `ace.shortcuts`; nothing else about a
/// Shortcut is stored. The device performer runs a Shortcut only when its name is here (Decision 24).
@MainActor
enum ShortcutsStore {
    static let key = "ace.shortcuts"
    static let limit = 12
    static let maxLength = 40

    /// Why a name was not added.
    enum Refusal: Error, Equatable {
        case empty, tooLong, duplicate, full
    }

    /// The stored names, cleaned again on every read (a damaged value never reaches the server).
    static func names() -> [String] {
        let stored = UserDefaults.standard.stringArray(forKey: key) ?? []
        var kept: [String] = []
        for raw in stored {
            let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard (1...maxLength).contains(name.count), !contains(name, in: kept) else { continue }
            kept.append(name)
            if kept.count == limit { break }
        }
        return kept
    }

    /// Adds a name (trimmed). Returns the refusal, or nil when it was added.
    @discardableResult
    static func add(_ raw: String) -> Refusal? {
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        var current = names()
        if let refusal = check(name, against: current) { return refusal }
        current.append(name)
        UserDefaults.standard.set(current, forKey: key)
        return nil
    }

    /// Why `name` (already trimmed) cannot join `current`, or nil when it can.
    static func check(_ name: String, against current: [String]) -> Refusal? {
        if name.isEmpty { return .empty }
        if name.count > maxLength { return .tooLong }
        if current.count >= limit { return .full }
        if contains(name, in: current) { return .duplicate }
        return nil
    }

    static func remove(at index: Int) {
        var current = names()
        guard current.indices.contains(index) else { return }
        current.remove(at: index)
        UserDefaults.standard.set(current, forKey: key)
    }

    /// True when `name` is in the list, trimmed and ignoring case.
    static func allows(_ name: String) -> Bool {
        contains(name.trimmingCharacters(in: .whitespacesAndNewlines), in: names())
    }

    private static func contains(_ name: String, in list: [String]) -> Bool {
        list.contains { $0.caseInsensitiveCompare(name) == .orderedSame }
    }
}
