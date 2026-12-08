import ACEKit
import Foundation

/// The ChatGPT sign-in while the app runs: hands out the access token, refreshes it, and forgets it.
///
/// - One refresh at a time: every caller that needs a fresh token while one is being fetched waits for that one.
/// - Refresh tokens rotate, so the new credential is written to the Keychain before its access token is returned.
/// - A terminal refresh error (docs/CHATGPT.md "Tokens") clears the tokens; the client id and host id stay.
/// - `disconnect()` stops handing out tokens, revokes the refresh token, then clears.
actor ChatGPTSession: PlanTokens {
    enum SessionError: Error {
        /// No credential with plan use, or a disconnect is under way.
        case notConnected
        /// The refresh did not go through (network, server); the tokens are kept.
        case refreshFailed
        /// The refresh token is dead; the tokens were cleared.
        case signInAgain
    }

    let config: ChatGPTConfig
    private let http: URLSession
    private var stored: ChatGPTStored
    private var refreshTask: Task<String, Error>?
    /// Bumped by every connect, clear and disconnect: a refresh that started before one does not save its answer.
    private var generation = 0
    private var isStopping = false

    init(config: ChatGPTConfig, stored: ChatGPTStored, http: URLSession) {
        self.config = config
        self.stored = stored
        self.http = http
    }

    // MARK: State

    var isConnected: Bool { stored.credential?.planUseEnabled == true && !isStopping }
    var email: String? { stored.credential?.email }

    /// The host id and the issued client id for the next sign-in (the host id is made and saved on first use).
    func registration() -> (hostID: String, clientID: String?) {
        try? ChatGPTKeychain.write(stored)
        return (stored.hostID, stored.clientID)
    }

    /// Keeps the client id OpenAI issued, even when the sign-in goes no further.
    func keepClientID(_ clientID: String) {
        stored.clientID = clientID
        try? ChatGPTKeychain.write(stored)
    }

    /// Saves a new sign-in. False when the Keychain refused it (nothing is kept then).
    func connect(_ credential: ChatGPTCredential) -> Bool {
        var next = stored
        next.clientID = credential.clientID
        next.credential = credential
        guard (try? ChatGPTKeychain.write(next)) != nil else { return false }
        generation += 1
        stored = next
        return true
    }

    /// Drops the tokens (a terminal refresh error, or the relay said `auth`). The client id and host id stay.
    func clearTokens() {
        generation += 1
        stored.credential = nil
        try? ChatGPTKeychain.write(stored)
    }

    // MARK: PlanTokens

    func token() async throws -> String {
        guard let credential = stored.credential, credential.planUseEnabled, !isStopping else {
            throw SessionError.notConnected
        }
        if credential.needsRefresh(now: Date()) { return try await refresh(replacing: credential.accessToken) }
        return credential.accessToken
    }

    /// A forced refresh (after a 401).
    func refreshed() async throws -> String {
        try await refresh(replacing: nil)
    }

    /// Refreshes unless `stale` is already replaced: then the current token comes back with no new request. Joins a
    /// refresh that is already running. `stale` nil always refreshes (or joins).
    func refresh(replacing stale: String?) async throws -> String {
        if let refreshTask { return try await refreshTask.value }
        guard let credential = stored.credential, !isStopping else { throw SessionError.notConnected }
        if let stale, credential.accessToken != stale { return credential.accessToken }
        let started = generation
        let task = Task { try await self.performRefresh(credential, generation: started) }
        refreshTask = task
        defer { refreshTask = nil }
        return try await task.value
    }

    private func performRefresh(_ credential: ChatGPTCredential, generation started: Int) async throws -> String {
        var request = URLRequest(url: config.tokenURL)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Data(ChatGPTLinks.refreshBody(clientID: credential.clientID,
                                                         refreshToken: credential.refreshToken).utf8)
        request.timeoutInterval = 30
        let data: Data
        let status: Int
        do {
            let (body, response) = try await http.data(for: request)
            data = body
            status = (response as? HTTPURLResponse)?.statusCode ?? 0
        } catch {
            throw SessionError.refreshFailed
        }
        guard generation == started else { throw SessionError.notConnected }
        if status == 200, let answer = try? ChatGPTTokenResponse.decode(data) {
            let next = credential.refreshed(with: answer, now: Date())
            var record = stored
            record.credential = next.planUseEnabled ? next : nil
            // The old refresh token is spent: the new one is saved before anything uses the new access token.
            try? ChatGPTKeychain.write(record)
            stored = record
            guard next.planUseEnabled else {
                generation += 1
                throw SessionError.signInAgain
            }
            return next.accessToken
        }
        let code = ChatGPTErrors.oauthCode(in: String(decoding: data, as: UTF8.self))
        if let code, ChatGPTCredential.isTerminalRefreshError(code) {
            clearTokens()
            throw SessionError.signInAgain
        }
        throw SessionError.refreshFailed
    }

    // MARK: Disconnect

    /// Stops handing out tokens, revokes the refresh token, then clears it. True when OpenAI confirmed the revoke.
    func disconnect() async -> Bool {
        isStopping = true
        defer { isStopping = false }
        if let refreshTask { _ = try? await refreshTask.value }
        guard let credential = stored.credential else { return true }
        var request = URLRequest(url: config.revokeURL)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(ChatGPTLinks.revokeBody(clientID: credential.clientID,
                                                        refreshToken: credential.refreshToken).utf8)
        request.timeoutInterval = 20
        var confirmed = false
        if let (_, response) = try? await http.data(for: request) {
            confirmed = (response as? HTTPURLResponse)?.statusCode == 200
        }
        clearTokens()
        return confirmed
    }

    // MARK: Models

    /// The models his account lists (`GET /v1/models`), the picker's entries. Empty when it does not answer; a 401
    /// here never refreshes (the next message does).
    func listedModels() async -> [ChatGPTModel] {
        guard let token = try? await token() else { return [] }
        var request = URLRequest(url: config.modelsURL)
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 20
        guard let (data, response) = try? await http.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let models = try? ChatGPTModels.decode(data) else { return [] }
        return ChatGPTModels.pickable(models)
    }
}

/// One send's view of the session. It remembers the token it handed out, so that when several sends meet a 401 with
/// the same token, only the first refreshes and the rest take its answer.
actor ChatGPTSendTokens: PlanTokens {
    private let session: ChatGPTSession
    private var last: String?

    init(session: ChatGPTSession) {
        self.session = session
    }

    func token() async throws -> String {
        let token = try await session.token()
        last = token
        return token
    }

    func refreshed() async throws -> String {
        let token = try await session.refresh(replacing: last)
        last = token
        return token
    }
}
