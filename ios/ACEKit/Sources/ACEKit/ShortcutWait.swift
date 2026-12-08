import Foundation

/// The one device card waiting for a Shortcut to come back (`ace://x/shortcut/...`, contract 4.16). A link from
/// anywhere else can open that address, so an answer counts once, and only within ten minutes of his tap.
/// Pure: the caller passes the time.
public struct ShortcutWait: Sendable, Equatable {
    /// How long after his tap an answer is still taken, in seconds.
    public static let window: TimeInterval = 600

    private var card: (message: String, button: String, since: Date)?

    public init() {}

    public static func == (lhs: ShortcutWait, rhs: ShortcutWait) -> Bool {
        lhs.card?.message == rhs.card?.message && lhs.card?.button == rhs.card?.button
            && lhs.card?.since == rhs.card?.since
    }

    /// He pressed a Shortcut card: it is the one waiting now (an earlier one is forgotten).
    public mutating func start(message: String, button: String, now: Date) {
        card = (message, button, now)
    }

    /// An answer came back. Always forgets the waiting card; returns it only when it was waiting and `now` is 0 to
    /// `window` seconds after its `start` (both ends included).
    public mutating func take(now: Date) -> (message: String, button: String)? {
        defer { card = nil }
        guard let card else { return nil }
        let elapsed = now.timeIntervalSince(card.since)
        guard elapsed >= 0, elapsed <= Self.window else { return nil }
        return (card.message, card.button)
    }
}
