import Foundation

/// The sentences Siri says back (Siri phrases and the Action Button). Pure; the app reads the state itself.
public enum IntentSpeech {
    private static let words = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"]

    /// 1 to 10 as "One" to "Ten", anything else as digits.
    public static func numberWord(_ n: Int) -> String {
        (1...10).contains(n) ? words[n - 1] : String(n)
    }

    public static func today(_ state: ACEState) -> String {
        let items = state.todayScreen.items
        let open = items.filter { !$0.done }
        let head: String
        if items.isEmpty {
            head = "Nothing is set for today."
        } else if open.isEmpty {
            head = "Everything for today is done."
        } else {
            head = "\(numberWord(open.count)) left today: \(open.map(\.title).joined(separator: ", "))."
        }
        let summary = state.brief.summary
        return summary.isEmpty ? head : "\(head) \(summary)"
    }

    public static let filed = "Filed for later."
    public static let signedOut = "Open ACE and sign in first."
    public static let failed = "That did not go through. Try again in ACE."
}
