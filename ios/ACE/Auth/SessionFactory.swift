import Foundation
import Observation
import SwiftUI

/// The session the app runs with:
/// - `-ACESignInStub` (Debug builds only): a stub that starts signed out and accepts one made-up pair (`SignInStub`).
/// - `-ACEFixture`, or a server on this Mac (simulator Debug builds, `-ACEBaseURL http://localhost...`): the dev
///   session, always signed in with the local server's dev token. Debug builds only: Release never builds it.
/// - Otherwise: the Supabase session (email and password, kept in the Keychain, refreshed automatically).
@MainActor
func makeSessionStore() -> any SessionStore {
    #if DEBUG
    if SignInStub.isOn { return SignInStub.makeStore() }
    if LaunchOptions.current.isFixture || AppConfig.isLocalServer { return DevSessionStore() }
    #endif
    let key = AppConfig.supabasePublishableKey
    guard let url = URL(string: AppConfig.supabaseURL), url.host != nil, !key.isEmpty else {
        return UnconfiguredSessionStore()
    }
    return SupabaseSessionStore(url: url, publishableKey: key)
}

/// The screen shown when signed out.
@MainActor @ViewBuilder
func makeSignInView() -> some View {
    SignInView()
}

/// Always signed in; the bearer is `dev`, the local memory server's `ACE_DEV_TOKEN`.
@MainActor
@Observable
final class DevSessionStore: SessionStore {
    private(set) var isSignedIn = true
    let token: String

    init(token: String = "dev") {
        self.token = token
    }

    func currentToken() async throws -> String { token }

    func signIn(email: String, password: String) async throws { isSignedIn = true }

    func signUp(email: String, password: String) async throws -> SignUpOutcome {
        isSignedIn = true
        return .signedIn
    }

    func signOut() async { isSignedIn = false }
}

/// A build without `SUPABASE_URL` or `SUPABASE_PUBLISHABLE_KEY`: signed out, and sign-in cannot succeed.
@MainActor
@Observable
final class UnconfiguredSessionStore: SessionStore {
    private(set) var isSignedIn = false

    func currentToken() async throws -> String { throw URLError(.userAuthenticationRequired) }

    func signIn(email: String, password: String) async throws { throw URLError(.cannotFindHost) }

    func signUp(email: String, password: String) async throws -> SignUpOutcome { throw SignUpError.other }

    func signOut() async {}
}
