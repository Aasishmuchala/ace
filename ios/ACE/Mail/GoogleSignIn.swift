import ACEKit
import AuthenticationServices
import Foundation
import Security
import UIKit

/// "Connect Gmail" (contract 4.26, docs/GMAIL.md "Sign-in", "Tokens"): the system sign-in sheet (not ephemeral) on
/// Google's authorize address with PKCE S256, the callback caught by the sheet on the client's reversed-id scheme and
/// read with `GoogleCallback.parse` (state first), the code exchanged on the token address, and both Gmail scopes
/// required. When a box was left unticked the token is revoked at once and nothing is kept.
///
/// It talks only to the two sign-in hosts (in a Debug build, the stand-in named by `-ACEGoogleBaseURL`), never to a
/// Gmail address, and it keeps nothing itself: a connected outcome hands the credential to `MailSession`.
@MainActor
final class GoogleSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    enum Outcome: Sendable {
        case connected(GoogleCredential)
        /// He declined, or closed the sheet.
        case cancelled
        /// Signed in with a Gmail box unticked. The token was revoked; nothing was saved.
        case partial
        case failed

        /// The sentence shown under the section (nil when connected).
        var sentence: String? {
            switch self {
            case .connected: nil
            case .cancelled: "Sign-in was cancelled."
            case .partial: "Gmail signed in, but a box was left unticked. Try again and allow both."
            case .failed: "That did not work. Try again."
            }
        }
    }

    private let config: GoogleConfig
    private let http: URLSession
    private var sheet: ASWebAuthenticationSession?

    init(config: GoogleConfig, http: URLSession) {
        self.config = config
        self.http = http
    }

    /// One attempt.
    func run() async -> Outcome {
        guard let state = Self.random(), let verifierBytes = Self.randomBytes() else { return .failed }
        let verifier = PKCE.verifier(from: verifierBytes)
        let client = config.client
        let url = GoogleLinks.authorizeURL(client: client, state: state, challenge: PKCE.challenge(for: verifier),
                                           base: config.authorizeBase)

        let ending = SheetEnding()
        let sheet = ASWebAuthenticationSession(url: url, callback: .customScheme(client.callbackScheme)) { url, error in
            if let url {
                ending.finish(.callback(url))
            } else {
                let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
                ending.finish(.closed(cancelled: cancelled))
            }
        }
        sheet.presentationContextProvider = self
        sheet.prefersEphemeralWebBrowserSession = false
        self.sheet = sheet
        let presenter = Self.topViewController()
        if !sheet.start() { ending.finish(.closed(cancelled: false)) }

        let end = await ending.value()
        sheet.cancel()
        self.sheet = nil
        // The sheet still slides away after it hands the callback back; nothing is shown until it is gone.
        await Self.waitUntilClosed(on: presenter)

        let callbackURL: URL
        switch end {
        case .closed(let cancelled):
            return cancelled ? .cancelled : .failed
        case .callback(let url):
            callbackURL = url
        }
        switch GoogleCallback.parse(callbackURL, client: client, state: state) {
        case .cancelled:
            return .cancelled
        case .failed:
            return .failed
        case .code(let code):
            return await exchange(code: code, verifier: verifier)
        }
    }

    /// Exchanges the code and checks the granted scopes.
    private func exchange(code: String, verifier: String) async -> Outcome {
        var request = GoogleLinks.exchangeRequest(client: config.client, code: code, verifier: verifier,
                                                  base: config.tokenBase)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 30
        guard let (data, response) = try? await http.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let answer = try? GoogleTokenAnswer.decode(data) else { return .failed }
        guard answer.hasBothMailScopes else {
            await Self.revoke(answer.refreshToken ?? answer.accessToken, config: config, http: http)
            return .partial
        }
        guard let credential = try? GoogleCredential(exchange: answer, now: Date()) else {
            await Self.revoke(answer.refreshToken ?? answer.accessToken, config: config, http: http)
            return .failed
        }
        return .connected(credential)
    }

    // MARK: Shared with MailSession

    /// Revokes a refresh or an access token (the token in the form body, never in the address). Best effort: true
    /// when Google answered 200.
    @discardableResult
    static func revoke(_ token: String, config: GoogleConfig, http: URLSession) async -> Bool {
        var request = GoogleLinks.revokeRequest(token: token, base: config.tokenBase)
        request.timeoutInterval = 10
        guard let (_, response) = try? await http.data(for: request) else { return false }
        return (response as? HTTPURLResponse)?.statusCode == 200
    }

    /// Ephemeral, no cache, no cookies, no stored credentials, redirects refused: every request to Google's sign-in
    /// hosts goes through it.
    static func makeSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCredentialStorage = nil
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 30
        return URLSession(configuration: configuration, delegate: GoogleNoRedirects(), delegateQueue: nil)
    }

    // MARK: Helpers

    private static func randomBytes(_ count: Int = 32) -> Data? {
        var bytes = [UInt8](repeating: 0, count: count)
        guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { return nil }
        return Data(bytes)
    }

    /// 32 random bytes as base64url (43 characters).
    private static func random() -> String? {
        randomBytes().map(PKCE.verifier(from:))
    }

    /// The view controller the sheet is presented on: the top of the key window's chain when it starts.
    private static func topViewController() -> UIViewController? {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        var top = (windows.first(where: \.isKeyWindow) ?? windows.first)?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }

    /// UIKit refuses a presentation on `presenter` while the sheet is still on its way out (STAGE7 T48b). Returns once
    /// `presenter` presents nothing and runs no transition, or after 2 s, so sign-in never hangs here.
    private static func waitUntilClosed(on presenter: UIViewController?) async {
        let deadline = ContinuousClock.now + .seconds(2)
        while ContinuousClock.now < deadline, let presenter,
              presenter.presentedViewController != nil || presenter.transitionCoordinator != nil {
            try? await Task.sleep(for: .milliseconds(50))
        }
    }

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let windows = scenes.flatMap(\.windows)
            if let window = windows.first(where: \.isKeyWindow) ?? windows.first { return window }
            return ASPresentationAnchor(windowScene: scenes.first!)
        }
    }
}

/// How the sheet ended: the callback address, or closed without one.
private enum SheetEnd: Sendable {
    case callback(URL)
    case closed(cancelled: Bool)
}

/// The first ending wins; later ones are ignored.
private final class SheetEnding: @unchecked Sendable {
    private let lock = NSLock()
    private var result: SheetEnd?
    private var waiter: CheckedContinuation<SheetEnd, Never>?

    func finish(_ end: SheetEnd) {
        let resume: CheckedContinuation<SheetEnd, Never>? = lock.withLock {
            guard result == nil else { return nil }
            result = end
            defer { waiter = nil }
            return waiter
        }
        resume?.resume(returning: end)
    }

    func value() async -> SheetEnd {
        await withCheckedContinuation { continuation in
            let ready: SheetEnd? = lock.withLock {
                if let result { return result }
                waiter = continuation
                return nil
            }
            if let ready { continuation.resume(returning: ready) }
        }
    }
}

/// A redirect answer comes back as it is instead of being followed with a token.
private final class GoogleNoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? {
        nil
    }
}
