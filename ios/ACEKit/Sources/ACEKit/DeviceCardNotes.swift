import Foundation

/// What came of the device cards he pressed, for one app run. A card is one button of one message: button ids
/// repeat from reply to reply (`device:reminder:0`, contract 4.15), so a sentence kept by the button id alone would
/// also show under every later card with that id, though he never pressed it.
public struct DeviceCardNotes: Sendable, Equatable {
    private struct Card: Hashable, Sendable {
        var message: String
        var button: String
    }

    private var notes: [Card: String] = [:]
    private var written: Set<Card> = []

    public init() {}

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
        case .reminder, .calendarBlock: written.insert(card)
        case .mail, .message, .call, .map, .shortcut: break
        }
    }

    /// A Shortcut came back (`ace://x/shortcut/...`): its sentence goes under the card that started it.
    public mutating func setNote(_ note: String, message: String, button: String) {
        notes[Card(message: message, button: button)] = note
    }
}
