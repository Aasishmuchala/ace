import ACEKit
import Foundation
import Observation

// Shared protocols. Defaults live in the factory files (Auth/, Calendar/, Voice/); later tasks replace those
// factories and never need to edit App/.

/// The signed-in session. `isSignedIn` is observed by `RootView`; `currentToken()` feeds `LiveAPI`'s bearer.
/// `signUp` makes his one account (Decision 26); it throws only `SignUpError` (Auth/SignUp.swift).
@MainActor
protocol SessionStore: AnyObject, Observable, Sendable {
    var isSignedIn: Bool { get }
    func currentToken() async throws -> String
    func signIn(email: String, password: String) async throws
    func signUp(email: String, password: String) async throws -> SignUpOutcome
    func signOut() async
}

enum CalendarStatus: Sendable, Hashable {
    case notDetermined, denied, authorized, unavailable
}

/// Uploads today's and tomorrow's busy times. `AppModel.load()` calls `sync` before every state fetch.
@MainActor
protocol CalendarSource: AnyObject, Sendable {
    var status: CalendarStatus { get }
    func sync(_ api: any ACEAPI) async
}

/// What a voice engine reports while listening.
enum VoiceEvent: Sendable, Hashable {
    /// Words so far.
    case partial(String)
    /// Input level, 0 to 1, about 20 times a second.
    case level(Double)
    /// The finished transcript; the stream ends after this.
    case final(String)
}

/// On-device speech for the composer (T22 implements it; the default is unavailable, so the mic opens the keyboard).
@MainActor
protocol VoiceEngine: AnyObject, Sendable {
    var isAvailable: Bool { get }
    func start() -> AsyncStream<VoiceEvent>
    func stop()
}

extension Notification.Name {
    /// Posted by `AppModel` after every successful state fetch.
    static let aceDidLoadState = Notification.Name("ACEDidLoadState")
    /// Post this to make the app reload state (calendar changes, desk connect).
    static let aceNeedsReload = Notification.Name("ACENeedsReload")
}
