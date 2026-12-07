import Foundation

/// Spoken commands: what he says that is the same as tapping a button on the screen.
public enum VoiceCommand {
    /// The id of the first button with `voice == true` whose normalised label equals the normalised utterance
    /// (and is not empty). Normalising: lower-case, keep letters, digits and spaces, collapse spaces, trim.
    public static func match(_ utterance: String, _ buttons: [VoiceTurn.Button]) -> String? {
        let said = normalise(utterance)
        guard !said.isEmpty else { return nil }
        for button in buttons where button.voice && normalise(button.label) == said {
            return button.id
        }
        return nil
    }

    static func normalise(_ text: String) -> String {
        var kept = ""
        for ch in text.lowercased() {
            if ch.isLetter || ch.isNumber { kept.append(ch) }
            else if ch.isWhitespace { kept.append(" ") }
        }
        return kept.split(separator: " ").joined(separator: " ")
    }
}
