import ACEKit
import AuthenticationServices
import Foundation
import Security
import UIKit

/// "Continue with ChatGPT" (docs/CHATGPT.md "Sign-in", "iPhone"; STAGE7 plan revision 10): the loopback listener on
/// 127.0.0.1, the system sign-in sheet (not ephemeral) on the authorize address, the code exchanged on the token
/// address, the ID token checked against OpenAI's keys, and the plan scope required before anything is saved.
///
/// The sheet's own callback scheme never arrives: the listener takes the code, then the app closes the sheet, and the
/// `canceledLogin` that follows is not read as his cancel.
@MainActor
final class ChatGPTSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    enum Outcome: Sendable, Equatable {
        case connected
        /// He declined, or closed the sheet.
        case cancelled
        /// Signed in, but the grant has no `chatgpt.tokens.use.direct`. Nothing was saved.
        case noPlan
        case failed

        /// The sentence shown under the button (nil when connected).
        var sentence: String? {
            switch self {
            case .connected: nil
            case .cancelled: "Sign-in was cancelled."
            case .noPlan: "ChatGPT signed in, but plan use was not allowed. Try again and allow it."
            case .failed: "That did not work. Try again."
            }
        }
    }

    /// A custom scheme that never comes back (the listener gets the code instead).
    private static let sheetScheme = "acechatgpt"

    private let config: ChatGPTConfig
    private let session: ChatGPTSession
    private let http: URLSession
    private var sheet: ASWebAuthenticationSession?

    init(config: ChatGPTConfig, session: ChatGPTSession, http: URLSession) {
        self.config = config
        self.session = session
        self.http = http
    }

    /// One attempt. `consent` repeats the sign-in with `prompt=consent` (plan use was not allowed last time).
    func run(consent: Bool) async -> Outcome {
        guard let state = Self.random(), let nonce = Self.random(), let verifierBytes = Self.randomBytes() else {
            return .failed
        }
        let verifier = PKCE.verifier(from: verifierBytes)
        let (hostID, clientID) = await session.registration()

        let listener = LoopbackListener()
        let ending = AttemptEnding()
        let target: String?
        let port: UInt16
        do {
            port = try listener.start { target in ending.finish(.callback(target)) }
        } catch {
            return .failed
        }
        let url = ChatGPTLinks.authorize(config: config, clientID: clientID, hostID: hostID, port: Int(port),
                                         state: state, nonce: nonce, challenge: PKCE.challenge(for: verifier),
                                         promptConsent: consent && clientID != nil)
        let sheet = ASWebAuthenticationSession(url: url, callback: .customScheme(Self.sheetScheme)) { _, error in
            let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
            ending.finish(.sheetClosed(cancelled: cancelled))
        }
        sheet.presentationContextProvider = self
        sheet.prefersEphemeralWebBrowserSession = false
        self.sheet = sheet
        let presenter = Self.topViewController()
        if !sheet.start() { ending.finish(.sheetClosed(cancelled: false)) }

        let end = await ending.value()
        listener.stop()
        sheet.cancel()
        self.sheet = nil
        await Self.waitUntilClosed(on: presenter)

        switch end {
        case .sheetClosed(let cancelled):
            return cancelled ? .cancelled : .failed
        case .callback(let value):
            target = value
        }
        guard let target else { return .failed }

        switch ChatGPTCallback.parse(target: target, expectedState: state) {
        case .denied:
            return .cancelled
        case .stateMismatch, .wrongPath, .malformed:
            return .failed
        case .code(let code, let issued, let scopes):
            let client: String
            if let clientID {
                if let issued, issued != clientID { return .failed }
                client = clientID
            } else {
                // A new registration without an issued id is incomplete.
                guard let issued else { return .failed }
                await session.keepClientID(issued)
                client = issued
            }
            if !scopes.isEmpty, !ChatGPTCallback.hasPlanScope(scopes) { return .noPlan }
            return await finish(code: code, clientID: client, hostID: hostID, verifier: verifier, nonce: nonce,
                                port: Int(port), callbackScopes: scopes)
        }
    }

    /// Exchanges the code, checks the ID token, requires the plan scope, saves.
    private func finish(code: String, clientID: String, hostID: String, verifier: String, nonce: String, port: Int,
                        callbackScopes: [String]) async -> Outcome {
        var request = URLRequest(url: config.tokenURL)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Data(ChatGPTLinks.exchangeBody(clientID: clientID, code: code, verifier: verifier,
                                                          port: port).utf8)
        request.timeoutInterval = 30
        guard let (data, response) = try? await http.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let answer = try? ChatGPTTokenResponse.decode(data),
              let idToken = answer.idToken else { return .failed }

        var keysRequest = URLRequest(url: config.jwksURL)
        keysRequest.timeoutInterval = 20
        guard let (jwks, keysResponse) = try? await http.data(for: keysRequest),
              (keysResponse as? HTTPURLResponse)?.statusCode == 200,
              let claims = try? IDToken.validate(jwt: idToken, jwks: jwks, issuer: config.issuer, audience: clientID,
                                                 nonce: nonce, now: Date()) else { return .failed }

        let scopes = answer.scopes ?? callbackScopes
        guard ChatGPTCallback.hasPlanScope(scopes) else { return .noPlan }
        guard let credential = try? ChatGPTCredential(exchange: answer, clientID: clientID, hostID: hostID,
                                                      email: claims.email, fallbackScopes: callbackScopes,
                                                      now: Date()),
              await session.connect(credential) else { return .failed }
        return .connected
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

    /// After `cancel()` the sheet still slides away; UIKit refuses a presentation on `presenter` until it is gone, and
    /// SwiftUI does not try again (the one-time notice would never show). Returns once `presenter` presents nothing and
    /// runs no transition, or after 2 s, so sign-in never hangs here.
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

/// How an attempt ended: the listener's callback (nil after its time limit) or the sheet closing first.
private enum AttemptEnd: Sendable {
    case callback(String?)
    case sheetClosed(cancelled: Bool)
}

/// The first ending wins; later ones are ignored.
private final class AttemptEnding: @unchecked Sendable {
    private let lock = NSLock()
    private var result: AttemptEnd?
    private var waiter: CheckedContinuation<AttemptEnd, Never>?

    func finish(_ end: AttemptEnd) {
        let resume: CheckedContinuation<AttemptEnd, Never>? = lock.withLock {
            guard result == nil else { return nil }
            result = end
            defer { waiter = nil }
            return waiter
        }
        resume?.resume(returning: end)
    }

    func value() async -> AttemptEnd {
        await withCheckedContinuation { continuation in
            let ready: AttemptEnd? = lock.withLock {
                if let result { return result }
                waiter = continuation
                return nil
            }
            if let ready { continuation.resume(returning: ready) }
        }
    }
}
