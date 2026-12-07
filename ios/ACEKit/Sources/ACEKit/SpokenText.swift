import Foundation

/// What voice mode reads aloud for a reply's blocks.
public enum SpokenText {
    /// Sentences in block order, joined by one space. `voice` says which buttons he can say aloud.
    public static func from(_ blocks: [Block], voice: (ACEButton) -> Bool) -> String {
        var sentences: [String] = []
        for block in blocks {
            switch block {
            case .text(let t):
                if let s = sentence(t.replacingOccurrences(of: "==", with: "")) { sentences.append(s) }
            case .headline(let t):
                let flat = t.replacingOccurrences(of: "\r\n", with: " ")
                    .replacingOccurrences(of: "\n", with: " ")
                    .replacingOccurrences(of: "\r", with: " ")
                    .replacingOccurrences(of: "==", with: "")
                if let s = sentence(flat) { sentences.append(s) }
            case .rows(let rows):
                for row in rows {
                    let raw: String
                    if let value = row.value, !value.isEmpty { raw = "\(row.label): \(value)" } else { raw = row.label }
                    if let s = sentence(raw) { sentences.append(s) }
                }
            case .buttons(let buttons):
                sentences.append(contentsOf: buttonSentences(buttons, voice: voice))
            case .source:
                break
            }
        }
        return sentences.map { $0.replacingOccurrences(of: " · ", with: ", ") }.joined(separator: " ")
    }

    /// Collapse whitespace, trim, skip when empty, end with ".", "?" or "!".
    private static func sentence(_ text: String) -> String? {
        let words = text.split(whereSeparator: { $0.isWhitespace || $0.isNewline })
        guard !words.isEmpty else { return nil }
        var s = words.joined(separator: " ")
        if let last = s.last, !".?!".contains(last) { s.append(".") }
        return s
    }

    private static func buttonSentences(_ buttons: [ACEButton], voice: (ACEButton) -> Bool) -> [String] {
        var out: [String] = []
        let spoken = buttons.filter(voice).map(\.label)
        switch spoken.count {
        case 0: break
        case 1: out.append("Say \(spoken[0]).")
        case 2: out.append("Say \(spoken[0]) or \(spoken[1]).")
        default:
            let head = spoken.dropLast().joined(separator: ", ")
            out.append("Say \(head) or \(spoken[spoken.count - 1]).")
        }
        let silent = buttons.count - spoken.count
        switch silent {
        case 0: break
        case 1: out.append("One button is on the screen.")
        case 2: out.append("Two buttons are on the screen.")
        case 3: out.append("Three buttons are on the screen.")
        default: out.append("\(silent) buttons are on the screen.")
        }
        return out
    }
}
