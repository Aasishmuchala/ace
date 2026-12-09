import Foundation
import Observation

/// Which reply cards were sent, by button id (contract 4.26: UserDefaults `ace.mail.sent`, the last 200). Only the
/// reply sheet adds an id, and only after the server answered a send with success. The ids are observed, so a card in
/// Thread turns its button off and shows "Sent." as soon as the sheet records it.
///
/// Debug only: `-ACEMailSentReset` forgets every id at launch (UI tests, where a card's id repeats across launches).
@MainActor
enum MailSentStore {
    static let key = "ace.mail.sent"
    static let limit = 200

    static func isSent(_ buttonID: String) -> Bool {
        Box.shared.ids.contains(buttonID)
    }

    /// Remembers a sent reply; the oldest ids beyond the last 200 are dropped.
    static func markSent(_ buttonID: String) {
        let box = Box.shared
        guard !box.ids.contains(buttonID) else { return }
        box.ids.append(buttonID)
        if box.ids.count > limit { box.ids.removeFirst(box.ids.count - limit) }
        UserDefaults.standard.set(box.ids, forKey: key)
    }

    @MainActor
    @Observable
    final class Box {
        static let shared = Box()

        var ids: [String]

        init() {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-ACEMailSentReset") {
                UserDefaults.standard.removeObject(forKey: MailSentStore.key)
            }
            #endif
            ids = UserDefaults.standard.stringArray(forKey: MailSentStore.key) ?? []
        }
    }
}
