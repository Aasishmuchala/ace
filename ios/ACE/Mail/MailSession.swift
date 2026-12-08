import Foundation
import Observation

/// The Gmail connection on this phone (contract 4.26). Placeholder until T68: there is no sign-in yet, so the state
/// is "not set up" and the only token it lends is a Debug build's `-ACEMailAccessToken` (a stand-in token in tests).
/// `LiveAPI` asks `accessToken()` before each of the six requests that carry it; `AppModel` calls `rejected()` when
/// the server reports the token refused (`mail_error: "auth"`, or `mail_auth` from a mail route), and for nothing else.
@MainActor
@Observable
final class MailSession {
    static let shared = MailSession()

    enum State: Equatable {
        /// The build has no Google client id.
        case notSetUp
        case disconnected
        /// Connected, with the account's address (shown in Settings only, never sent to ACE's server).
        case connected(email: String)
    }

    private(set) var state: State = .notSetUp

    /// The access token to lend, or nil when Gmail is not connected.
    func accessToken() async -> String? {
        LaunchOptions.current.mailAccessToken
    }

    /// The server says Gmail refused the token. The placeholder has nothing to refresh.
    func rejected() async {}
}
