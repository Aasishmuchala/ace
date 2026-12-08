#if DEBUG
import ACEKit
import Foundation
import Observation

/// UI-test stub for sign-in, compiled into Debug builds only and switched on with `-ACESignInStub`.
///
/// The session starts signed out and accepts exactly one made-up pair (`email`, `password`); everything else fails
/// like a wrong password. The app runs in live mode (`LiveAPI`, not fixture mode, so a 401 signs out), but every
/// HTTP request is answered inside the app by `StubServerProtocol`, so nothing reaches the network:
/// - default: `GET api/state` serves the bundled `state.design.json`, `GET api/messages` the design messages,
///   `GET api/connector/tokens` an empty list; anything else is 404.
/// - `-ACEStubServer 401`: every request answers 401 `unauthorized`, one second after the call starts (so Brief
///   shows before the app returns to sign-in).
/// - `-ACESignUpStub confirm|owned|instant` (sign-up; read here from the process arguments, not `LaunchOptions`):
///   `confirm` answers `confirmEmail` and lets the signed-up pair sign in once `signin.confirmed` has been pressed
///   (before that it fails like "Email not confirmed"); `owned` throws `alreadyOwned`; `instant` answers `signedIn`.
///   Without it, every sign-up throws `other`.
enum SignInStub {
    static let email = "stub@ace.invalid"
    static let password = "stub-pass-4127"

    enum SignUpMode: String { case confirm, owned, instant }

    static var isOn: Bool { ProcessInfo.processInfo.arguments.contains("-ACESignInStub") }

    /// `-ACEStubServer 401`
    static var answersUnauthorized: Bool { value("-ACEStubServer") == "401" }

    /// `-ACESignUpStub confirm|owned|instant`
    static var signUpMode: SignUpMode? { value("-ACESignUpStub").flatMap(SignUpMode.init(rawValue:)) }

    /// Set when `signin.confirmed` is pressed, standing in for the tap on the mail's link (`confirm` mode).
    @MainActor static var linkTapped = false

    private static func value(_ flag: String) -> String? {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: flag), i + 1 < args.count else { return nil }
        return args[i + 1]
    }

    @MainActor
    static func makeStore() -> any SessionStore {
        URLProtocol.registerClass(StubServerProtocol.self)
        return StubSessionStore()
    }
}

/// Signed out at launch; `SignInStub`'s pair signs in, after a short pause so the busy button can be seen.
@MainActor
@Observable
final class StubSessionStore: SessionStore {
    private(set) var isSignedIn = false

    struct WrongPair: Error {}
    struct NotConfirmed: Error {}

    /// The pair a `confirm` sign-up was made with, kept only for this run of the stub.
    private var pending: (email: String, password: String)?

    func currentToken() async throws -> String {
        guard isSignedIn else { throw ACEAPIError(status: 401, code: "unauthorized", message: "Signed out.") }
        if SignInStub.answersUnauthorized { try? await Task.sleep(for: .seconds(1)) }
        return "stub"
    }

    func signIn(email: String, password: String) async throws {
        try? await Task.sleep(for: .milliseconds(400))
        let address = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let pending, address == pending.email, password == pending.password {
            guard SignInStub.linkTapped else { throw NotConfirmed() }
            isSignedIn = true
            return
        }
        guard address == SignInStub.email, password == SignInStub.password else { throw WrongPair() }
        isSignedIn = true
    }

    func signUp(email: String, password: String) async throws -> SignUpOutcome {
        try? await Task.sleep(for: .milliseconds(400))
        switch SignInStub.signUpMode {
        case .confirm:
            pending = (email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), password)
            return .confirmEmail
        case .owned:
            throw SignUpError.alreadyOwned
        case .instant:
            isSignedIn = true
            return .signedIn
        case nil:
            throw SignUpError.other
        }
    }

    func signOut() async { isSignedIn = false }
}

/// Answers every http(s) request in the app (stub mode only; see `SignInStub`).
final class StubServerProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool {
        guard let scheme = request.url?.scheme else { return false }
        return scheme == "http" || scheme == "https"
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let (status, body) = Self.answer(method: request.httpMethod ?? "GET", path: request.url?.path ?? "")
        let url = request.url ?? URL(string: "http://localhost")!
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    private static func answer(method: String, path: String) -> (Int, Data) {
        if SignInStub.answersUnauthorized {
            return (401, error("unauthorized", "Signed out."))
        }
        switch (method, path) {
        case ("GET", let p) where p.hasSuffix("api/state"):
            if let data = fixture("state.design.json") { return (200, data) }
        case ("GET", let p) where p.hasSuffix("api/messages"):
            if let data = fixture("messages.design.json") {
                return (200, Data("{\"messages\":".utf8) + data + Data(",\"has_more\":false}".utf8))
            }
        case ("GET", let p) where p.hasSuffix("api/connector/tokens"):
            return (200, Data("[]".utf8))
        default:
            break
        }
        return (404, error("not_found", "Not found."))
    }

    private static func fixture(_ name: String) -> Data? {
        guard let dir = AppConfig.fixturesDirectory else { return nil }
        return try? Data(contentsOf: dir.appendingPathComponent(name))
    }

    private static func error(_ code: String, _ message: String) -> Data {
        Data("{\"error\":{\"code\":\"\(code)\",\"message\":\"\(message)\"}}".utf8)
    }
}
#endif
