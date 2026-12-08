import ACEKit
import Foundation
import Observation

/// Google's side of this build: the client (from `ACEGoogleClientID`, the build setting `GOOGLE_CLIENT_ID`) and the
/// two sign-in hosts. Nil when the build has no valid client id ("Gmail is not set up in this build.").
struct GoogleConfig: Sendable, Hashable {
    let client: GoogleClient
    let authorizeBase: URL
    let tokenBase: URL
}

/// Where Google is for this build: Google's own two sign-in hosts, or in a Debug build the stand-in named by
/// `-ACEGoogleBaseURL <url>` (both hosts). `-ACEGoogleClientID <id>` replaces the build's client id (an id that is not
/// valid gives "not set up"). A Release build has no code that reads either argument.
enum GoogleEnvironment {
    static var config: GoogleConfig? {
        var id = Bundle.main.object(forInfoDictionaryKey: "ACEGoogleClientID") as? String ?? ""
        var authorizeBase = GoogleLinks.authorizeBase
        var tokenBase = GoogleLinks.tokenBase
        #if DEBUG
        if let debugID = argument("-ACEGoogleClientID") { id = debugID }
        if let base = argument("-ACEGoogleBaseURL").flatMap(URL.init(string:)),
           base.scheme == "http" || base.scheme == "https", base.host != nil {
            authorizeBase = base
            tokenBase = base
        }
        #endif
        guard let client = GoogleClient(id: id) else { return nil }
        return GoogleConfig(client: client, authorizeBase: authorizeBase, tokenBase: tokenBase)
    }

    #if DEBUG
    /// `-ACEGoogleKeychainReset`: forget the Gmail record when the session starts (UI tests). Debug only.
    static var resetOnLaunch: Bool { ProcessInfo.processInfo.arguments.contains("-ACEGoogleKeychainReset") }

    private static func argument(_ flag: String) -> String? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let i = arguments.firstIndex(of: flag), i + 1 < arguments.count,
              !arguments[i + 1].hasPrefix("-") else { return nil }
        return arguments[i + 1]
    }
    #endif
}

/// The Gmail connection on this phone (contract 4.26). The refresh token lives only in the Keychain
/// (`GoogleKeychain`); the access token lives in memory and is lent to ACE's server only through `LiveAPI`'s header
/// on its six paths.
///
/// - `accessToken()`: nil with no credential; refreshes first when under 5 minutes remain. Callers that meet a
///   refresh under way wait for that one. `invalid_grant` deletes the credential; a network failure returns nil and
///   keeps it.
/// - `rejected()`: one forced refresh under the same rules. `AppModel` calls it for `mail_auth` only
///   (`mail_error: "auth"`, or the code from a mail route); every other mail code changes nothing here.
/// - `disconnect()`: stops lending, deletes the credential, revokes it (best effort). Signing out of ACE does it too.
/// - A Debug build's `-ACEMailAccessToken` is lent as it is, with no sign-in, and is never refreshed.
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
    private(set) var isSigningIn = false
    private(set) var isDisconnecting = false
    /// The last sign-in sentence.
    var note: String?

    @ObservationIgnored private let config: GoogleConfig?
    /// Ephemeral, no cache or cookies, redirects refused: every request to Google goes through it.
    @ObservationIgnored private let http: URLSession
    @ObservationIgnored private var stored: GoogleStored?
    @ObservationIgnored private var refreshTask: Task<String?, Never>?
    /// Bumped by every connect, forget and disconnect: a refresh that started before one does not save its answer.
    @ObservationIgnored private var generation = 0

    private init() {
        #if DEBUG
        if GoogleEnvironment.resetOnLaunch { GoogleKeychain.delete() }
        #endif
        let config = GoogleEnvironment.config
        self.config = config
        self.http = GoogleSignIn.makeSession()
        if let config, let record = GoogleKeychain.read(), Self.belongs(record, to: config) {
            stored = record
        }
        updateState()
    }

    /// A record is used only with the client and the token address it was made with.
    private static func belongs(_ record: GoogleStored, to config: GoogleConfig) -> Bool {
        record.clientID == config.client.id && record.tokenBase == config.tokenBase.absoluteString
    }

    private func updateState() {
        guard config != nil else {
            state = .notSetUp
            return
        }
        if let credential = stored?.credential {
            state = .connected(email: credential.email ?? "")
        } else {
            state = .disconnected
        }
    }

    // MARK: Lending

    /// The access token to lend, or nil when Gmail is not connected (or the refresh it needed did not go through).
    func accessToken() async -> String? {
        if let lent = LaunchOptions.current.mailAccessToken { return lent }
        if let refreshTask { return await refreshTask.value }
        guard let credential = stored?.credential else { return nil }
        if credential.needsRefresh(now: Date()) { return await refresh() }
        return credential.accessToken
    }

    /// The server says Gmail refused the token: one forced refresh (or the one already under way).
    func rejected() async {
        guard LaunchOptions.current.mailAccessToken == nil else { return }
        _ = await refresh()
    }

    /// Joins a refresh under way, else starts one.
    private func refresh() async -> String? {
        if let refreshTask { return await refreshTask.value }
        guard let config, let record = stored else { return nil }
        let started = generation
        let task = Task { await self.performRefresh(record, config: config, generation: started) }
        refreshTask = task
        let token = await task.value
        refreshTask = nil
        return token
    }

    private func performRefresh(_ record: GoogleStored, config: GoogleConfig, generation started: Int) async -> String? {
        var request = GoogleLinks.refreshRequest(client: config.client, refreshToken: record.credential.refreshToken,
                                                 base: config.tokenBase)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 20
        // A network failure keeps the credential; the next request tries again.
        guard let (data, response) = try? await http.data(for: request) else { return nil }
        guard generation == started else { return nil }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 200, let answer = try? GoogleTokenAnswer.decode(data) {
            var next = record
            next.credential = record.credential.refreshed(with: answer, now: Date())
            try? GoogleKeychain.write(next)
            stored = next
            updateState()
            return next.credential.accessToken
        }
        if let code = Self.oauthError(data), GoogleRefreshError.isTerminal(code: code) { forget() }
        return nil
    }

    /// `{"error": "invalid_grant", ...}` → `invalid_grant`.
    private static func oauthError(_ data: Data) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return object["error"] as? String
    }

    /// Deletes the credential (Google said the sign-in is dead). Settings then offers Connect again.
    private func forget() {
        generation += 1
        stored = nil
        GoogleKeychain.delete()
        updateState()
    }

    // MARK: Connect and disconnect

    /// "Connect Gmail".
    func connect() async {
        guard let config, !isSigningIn else { return }
        isSigningIn = true
        note = nil
        defer { isSigningIn = false }
        let outcome = await GoogleSignIn(config: config, http: http).run()
        guard case .connected(let credential) = outcome else {
            note = outcome.sentence
            return
        }
        let record = GoogleStored(clientID: config.client.id, tokenBase: config.tokenBase.absoluteString,
                                  credential: credential)
        guard (try? GoogleKeychain.write(record)) != nil else {
            // Nothing could be kept, so nothing is left alive at Google either.
            await GoogleSignIn.revoke(credential.refreshToken, config: config, http: http)
            note = GoogleSignIn.Outcome.failed.sentence
            return
        }
        generation += 1
        stored = record
        updateState()
    }

    /// "Disconnect", and signing out of ACE: stops lending at once, deletes the credential, then revokes it at Google
    /// (best effort; a revoke that does not go through leaves nothing on the phone).
    func disconnect() async {
        guard !isDisconnecting else { return }
        isDisconnecting = true
        defer { isDisconnecting = false }
        note = nil
        let record = stored
        forget()
        if let refreshTask { _ = await refreshTask.value }
        guard let config, let record else { return }
        await GoogleSignIn.revoke(record.credential.refreshToken, config: config, http: http)
    }
}
