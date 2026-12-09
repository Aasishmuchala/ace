import Foundation

/// What came of the device cards he pressed, for one app run. A card is one button of one message: button ids
/// repeat from reply to reply (`device:reminder:0`, contract 4.15), so a sentence kept by the button id alone would
/// also show under every later card with that id, though he never pressed it.
public struct DeviceCardNotes: Sendable, Equatable {
    private struct Card: Hashable, Sendable {
        var message: String
        var button: String
    }

    /// A card that wrote, as kept between app runs (a small list in the app's store; this type holds no defaults).
    public struct WrittenCard: Codable, Sendable, Hashable {
        public var message: String
        public var button: String
        public var note: String?

        public init(message: String, button: String, note: String?) {
            self.message = message
            self.button = button
            self.note = note
        }
    }

    /// How many written cards are kept; beyond it the oldest are dropped (and stop being written).
    public static let keptLimit = 200

    private var notes: [Card: String] = [:]
    private var written: Set<Card> = []
    /// The written cards, oldest first, at most `keptLimit`.
    public private(set) var kept: [WrittenCard] = []

    public init() {}

    /// The cards read at launch: each is written and shows its kept sentence. Repeats count once; beyond
    /// `keptLimit` the last ones are kept.
    public init(kept cards: [WrittenCard]) {
        for card in cards { keep(card) }
    }

    private mutating func keep(_ card: WrittenCard) {
        let key = Card(message: card.message, button: card.button)
        if let index = kept.firstIndex(where: { $0.message == card.message && $0.button == card.button }) {
            kept[index].note = card.note
        } else {
            kept.append(card)
        }
        written.insert(key)
        notes[key] = card.note
        while kept.count > Self.keptLimit {
            let dropped = kept.removeFirst()
            written.remove(Card(message: dropped.message, button: dropped.button))
        }
    }

    /// The sentence under that card (contract 4.16), nil when it has none.
    public func note(message: String, button: String) -> String? {
        notes[Card(message: message, button: button)]
    }

    /// True once ACE itself added that card's reminder or calendar block. The button then stays off, so a second
    /// tap, or its label said twice, cannot add it twice. The other kinds open something he finishes himself (a
    /// composer, a call, Maps, a Shortcut) and stay live.
    public func isWritten(message: String, button: String) -> Bool {
        written.contains(Card(message: message, button: button))
    }

    /// Keeps the outcome of a press: its sentence (none clears an earlier one), and that the card wrote.
    public mutating func record(_ outcome: DeviceOutcome, of action: DeviceAction, message: String, button: String) {
        let card = Card(message: message, button: button)
        notes[card] = outcome.note
        guard outcome.done else { return }
        switch action {
        case .reminder, .calendarBlock:
            keep(WrittenCard(message: message, button: button, note: outcome.note))
        case .mail, .message, .call, .map, .shortcut: break
        }
    }

    /// A Shortcut came back (`ace://x/shortcut/...`): its sentence goes under the card that started it.
    public mutating func setNote(_ note: String, message: String, button: String) {
        notes[Card(message: message, button: button)] = note
    }
}
