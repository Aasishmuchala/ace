import Foundation
import Observation
import Supabase

/// The real session, on supabase-swift's Auth client (2.55): email and password sign-in; the library keeps the session in
/// the Keychain (`KeychainLocalStorage`, its default on iOS) and refreshes it while the app is active
/// (`autoRefreshToken`, on by default). `currentToken()` asks the library for a valid session on every request,
/// refreshing first when the access token has expired, so `LiveAPI` always sends a fresh bearer.
/// Nothing here logs: the tokens and the password never leave this file except as the bearer and the sign-in call.
@MainActor
@Observable
final class SupabaseSessionStore: SessionStore {
    private(set) var isSignedIn: Bool

    @ObservationIgnored private let auth: AuthClient
    @ObservationIgnored private var listener: Task<Void, Never>?

    /// Only the Auth client (re-exported by `Supabase`), not `SupabaseClient`: the app needs no database, storage
    /// or realtime client. URL and storage key are the ones `SupabaseClient` uses for its own Auth client; the
    /// publishable key goes in the `apikey` header only (it is not a JWT, so it is never sent as a bearer).
    init(url: URL, publishableKey: String) {
        let ref = url.host(percentEncoded: false)?.split(separator: ".").first.map(String.init) ?? "ace"
        auth = AuthClient(
            url: url.appendingPathComponent("/auth/v1"),
            headers: ["apikey": publishableKey],
            storageKey: "sb-\(ref)-auth-token",
            localStorage: AuthClient.Configuration.defaultLocalStorage,
            // Emit the stored session at once (it may be expired; `session` refreshes it on first use).
            emitLocalSessionAsInitialSession: true
        )
        // The stored session decides the first screen, so a signed-in launch never flashes the sign-in screen.
        isSignedIn = auth.currentSession != nil
        let changes = auth.authStateChanges
        listener = Task { [weak self] in
            for await change in changes {
                guard let self else { return }
                // Signed out, user deleted, or a refresh that failed for good: no session.
                self.isSignedIn = change.session != nil
            }
        }
    }

    func currentToken() async throws -> String {
        // Throws when there is no session or the refresh token is no longer valid; `LiveAPI` turns that into a
        // 401 and the app model signs out.
        try await auth.session.accessToken
    }

    func signIn(email: String, password: String) async throws {
        try await auth.signIn(email: email, password: password)
        isSignedIn = true
    }

    /// A session in the answer means the project confirms mail automatically; none means a confirmation mail was
    /// sent (the hosted project's setting). Every failure is thrown as a `SignUpError`.
    func signUp(email: String, password: String) async throws -> SignUpOutcome {
        let response: AuthResponse
        do {
            response = try await auth.signUp(email: email, password: password)
        } catch {
            throw SignUpError(error)
        }
        guard response.session != nil else { return .confirmEmail }
        isSignedIn = true
        return .signedIn
    }

    func signOut() async {
        // `.local` ends this phone's session only. The library drops the stored session before it calls the
        // server, so a failed network call still leaves the app signed out.
        try? await auth.signOut(scope: .local)
        isSignedIn = false
    }
}
