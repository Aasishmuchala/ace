import Observation
import SwiftUI

// T20 replaces both factories with the Supabase session and the sign-in screen. Until then, and later in fixture
// mode or against the local server, the app runs on the dev session.

/// The session the app runs with. Default: always signed in with the local server's dev token.
@MainActor
func makeSessionStore() -> any SessionStore {
    DevSessionStore()
}

/// The screen shown when signed out. Placeholder.
@MainActor @ViewBuilder
func makeSignInView() -> some View {
    VStack(spacing: 12) {
        Text("ACE").textStyle(ACEType.wordmark).foregroundStyle(ACEColor.ivory)
        SmallLabel("Signed out")
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background { GlowBackground(glow: .brief) }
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

    func signOut() async { isSignedIn = false }
}
