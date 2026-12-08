import Foundation

/// Which reply cards were sent, by button id (contract 4.26: UserDefaults `ace.mail.sent`, the last 200).
/// Placeholder until T69: nothing is remembered, so no card reads as sent.
@MainActor
enum MailSentStore {
    static func isSent(_ buttonID: String) -> Bool {
        false
    }
}
