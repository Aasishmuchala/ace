import Foundation
import Observation

/// Which reply cards were sent, by button id (contract 4.26: UserDefaults `ace.mail.sent`, the last 200). Only the
/// reply sheet adds an id, and only after the server answered a send with success. The ids are observed, so a card in
/// Thread turns its button off and shows "Sent." as soon as the sheet records it.
///
/// Beside it, the cards with a send whose outcome nobody knows (UserDefaults `ace.mail.unsure`, the last 50). The
/// reply sheet writes an id just before it asks the server to send and takes it out once an answer settles it, so an
/// id is still here when ACE was closed before the answer came, or when no answer told. The card's next sheet then
/// opens with the caution, also after a restart.
///
/// Debug only: `-ACEMailSentReset` forgets both lists at launch (UI tests, where a card's id repeats across launches).
@MainActor
enum MailSentStore {
    static let key = "ace.mail.sent"
    static let limit = 200
    static let unsureKey = "ace.mail.unsure"
    static let unsureLimit = 50

    static func isSent(_ buttonID: String) -> Bool {
        Box.shared.ids.contains(buttonID)
    }

    /// Remembers a sent reply; the oldest ids beyond the last 200 are dropped. The card is no longer unsure.
    static func markSent(_ buttonID: String) {
        clearUnsure(buttonID)
        let box = Box.shared
        guard !box.ids.contains(buttonID) else { return }
        box.ids.append(buttonID)
        if box.ids.count > limit { box.ids.removeFirst(box.ids.count - limit) }
        UserDefaults.standard.set(box.ids, forKey: key)
    }

    /// True while a send from this card may have gone out without ACE knowing.
    static func isUnsure(_ buttonID: String) -> Bool {
        Box.shared.unsure.contains(buttonID)
    }

    /// Remembers that a send from this card is about to be asked for; the oldest ids beyond the last 50 are dropped.
    static func markUnsure(_ buttonID: String) {
        let box = Box.shared
        guard !box.unsure.contains(buttonID) else { return }
        box.unsure.append(buttonID)
        if box.unsure.count > unsureLimit { box.unsure.removeFirst(box.unsure.count - unsureLimit) }
        UserDefaults.standard.set(box.unsure, forKey: unsureKey)
    }

    /// An answer settled it: nothing of this card is in doubt.
    static func clearUnsure(_ buttonID: String) {
        let box = Box.shared
        guard box.unsure.contains(buttonID) else { return }
        box.unsure.removeAll { $0 == buttonID }
        UserDefaults.standard.set(box.unsure, forKey: unsureKey)
    }

    @MainActor
    @Observable
    final class Box {
        static let shared = Box()

        var ids: [String]
        /// Not observed: no view draws from it; a sheet's model reads it once, when it is made.
        @ObservationIgnored var unsure: [String]

        init() {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-ACEMailSentReset") {
                UserDefaults.standard.removeObject(forKey: MailSentStore.key)
                UserDefaults.standard.removeObject(forKey: MailSentStore.unsureKey)
            }
            #endif
            ids = UserDefaults.standard.stringArray(forKey: MailSentStore.key) ?? []
            unsure = UserDefaults.standard.stringArray(forKey: MailSentStore.unsureKey) ?? []
        }
    }
}
