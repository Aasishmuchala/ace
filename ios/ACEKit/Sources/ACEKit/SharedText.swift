import Foundation

/// Text he shared from another app, sent with one assistant turn (contract 4.24): `{from, title, text}`. The server
/// masks it, fences the turn and never stores it; the phone sends it once and keeps no copy.
public struct SharedText: Sendable, Hashable, Codable {
    /// The same two names as the inbox's kinds (`ShareInbox.Entry.Kind`).
    public enum From: String, Sendable, Hashable, Codable {
        case whatsapp, text
    }

    public static let titleLimit = 80
    public static let textLimit = 12_000

    public var from: From
    /// 1 to 80 characters.
    public var title: String
    /// 1 to 12000 characters.
    public var text: String

    public init(from: From, title: String, text: String) {
        self.from = from
        self.title = title
        self.text = text
    }

    /// True when the server would accept it: a title of 1 to 80 characters and a text of 1 to 12000, counted as the
    /// server counts them (UTF-16 units, JavaScript's `length`).
    public var isValid: Bool {
        (1...Self.titleLimit).contains(title.utf16.count) && (1...Self.textLimit).contains(text.utf16.count)
    }
}
