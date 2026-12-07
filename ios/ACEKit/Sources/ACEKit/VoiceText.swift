import Foundation

/// Cleans up what on-device speech recognition returns before it goes into the composer's field.
public enum VoiceText {
    /// Trims the ends, collapses every run of spaces, tabs and newlines to one space, capitalises the first
    /// letter (nothing else: names and days are left as the recogniser wrote them) and adds a full stop when the
    /// text does not already end in `.`, `?` or `!`. Empty or whitespace-only input gives `""`.
    ///
    ///     VoiceText.tidy("  arun sends the render farm quote by thursday ")
    ///     // "Arun sends the render farm quote by thursday."
    public static func tidy(_ text: String) -> String {
        let words = text.split(whereSeparator: { $0.isWhitespace || $0.isNewline })
        guard !words.isEmpty else { return "" }
        var result = words.joined(separator: " ")
        if let first = result.first {
            result = first.uppercased() + result.dropFirst()
        }
        if let last = result.last, !endPunctuation.contains(last) {
            result.append(".")
        }
        return result
    }

    private static let endPunctuation: Set<Character> = [".", "?", "!"]
}
