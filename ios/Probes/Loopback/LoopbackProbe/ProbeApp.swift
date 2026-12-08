import AuthenticationServices
import CryptoKit
import SafariServices
import SwiftUI
import UIKit

/// One screen, one button. Launch environment (set by the UI test):
///   PROBE_STANDIN  the stand-in's address (default http://127.0.0.1:4190; on a port WebKit refuses, such as
///                  4190, the sheet opens the listener's /authorize, which hands back the stand-in's 302)
///   PROBE_MODE     asweb (default), asweb-ephemeral, or safari (SFSafariViewController)
///   PROBE_PORT     the preferred callback port (default 1455; any free port when it is taken)
@main
struct ProbeApp: App {
    var body: some Scene {
        WindowGroup {
            ProbeScreen().ignoresSafeArea()
        }
    }
}

struct ProbeScreen: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> ProbeViewController { ProbeViewController() }
    func updateUIViewController(_ controller: ProbeViewController, context: Context) {}
}

final class ProbeViewController: UIViewController, ASWebAuthenticationPresentationContextProviding {
    private let button = UIButton(type: .system)
    private let result = UILabel()
    private let detail = UILabel()
    private let listener = LoopbackListener()
    private var session: ASWebAuthenticationSession?
    private var safari: SFSafariViewController?
    private var state = ""
    private var gotCallback = false

    private let env = ProcessInfo.processInfo.environment
    private var mode: String { env["PROBE_MODE"] ?? "asweb" }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        button.setTitle("Sign in to the stand-in", for: .normal)
        button.accessibilityIdentifier = "probe.start"
        button.addTarget(self, action: #selector(start), for: .touchUpInside)
        result.text = "idle"
        result.accessibilityIdentifier = "probe.result"
        detail.text = "mode:\(mode)"
        detail.numberOfLines = 0
        detail.accessibilityIdentifier = "probe.detail"
        let stack = UIStackView(arrangedSubviews: [button, result, detail])
        stack.axis = .vertical
        stack.spacing = 16
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 20),
        ])
    }

    @objc private func start() {
        let port: UInt16
        do {
            port = try listener.start(preferred: UInt16(env["PROBE_PORT"] ?? "") ?? 1455)
        } catch {
            result.text = "error:listener"
            return
        }
        state = Self.random()
        let expected = state
        let standin = URL(string: env["PROBE_STANDIN"] ?? "http://127.0.0.1:4190")!
        let hop = Self.webKitBlockedPorts.contains(standin.port ?? 80)
        listener.forward = hop ? standin : nil
        listener.onEvent = { [weak self] note in
            Task { @MainActor in self?.detail.text = (self?.detail.text ?? "") + " " + note }
        }
        listener.run { [weak self] parts in
            let items = parts.queryItems ?? []
            let code = items.first { $0.name == "code" }?.value ?? ""
            let back = items.first { $0.name == "state" }?.value ?? ""
            Task { @MainActor in self?.received(code: code, stateOK: back == expected) }
        }
        let url = authorizeURL(base: hop ? "http://127.0.0.1:\(port)/authorize" : standin.absoluteString + "/api/accounts/authorize", port: port)
        detail.text = "mode:\(mode) port:\(port)" + (hop ? " hop:listener" : "")

        if mode == "safari" {
            let vc = SFSafariViewController(url: url)
            safari = vc
            present(vc, animated: true)
            return
        }
        // A custom scheme that never comes back: the sheet closes only when the app cancels it after the
        // listener has the code, or when he closes it himself.
        let s = ASWebAuthenticationSession(url: url, callback: .customScheme("aceprobe")) { [weak self] _, error in
            let how = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin ? "cancelled" : "other"
            Task { @MainActor in self?.sessionEnded(how) }
        }
        s.presentationContextProvider = self
        s.prefersEphemeralWebBrowserSession = mode == "asweb-ephemeral"
        session = s
        if !s.start() { result.text = "error:start" }
    }

    private func received(code: String, stateOK: Bool) {
        gotCallback = true
        result.text = stateOK ? "code:\(code.prefix(6))" : "error:state"
        if let safari {
            safari.dismiss(animated: true)
            detail.text = (detail.text ?? "") + " closed:app-dismissed-safari"
        } else {
            session?.cancel() // the app closes the sheet itself
            detail.text = (detail.text ?? "") + " closed:app-cancelled-session"
        }
    }

    private func sessionEnded(_ how: String) {
        if !gotCallback {
            result.text = "error:sheet-\(how)"
            listener.stop()
        }
        detail.text = (detail.text ?? "") + " completion:\(how)"
    }

    /// The Fetch standard's blocked ports at or above 1024 (WebKit refuses to load them).
    private static let webKitBlockedPorts: Set<Int> = [1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]

    private func authorizeURL(base: String, port: UInt16) -> URL {
        let verifier = Self.random()
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
        var c = URLComponents(string: base)!
        c.queryItems = [
            .init(name: "client_id", value: "dynamic_agent_client"),
            .init(name: "agent_name_hint", value: "ACE"),
            .init(name: "ext_agent_host_id", value: "urn:uuid:\(UUID().uuidString.lowercased())"),
            .init(name: "response_type", value: "code"),
            .init(name: "redirect_uri", value: "http://127.0.0.1:\(port)/auth/callback"),
            .init(name: "scope", value: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"),
            .init(name: "resource", value: "https://api.openai.com/v1"),
            .init(name: "state", value: state),
            .init(name: "nonce", value: Self.random()),
            .init(name: "code_challenge_method", value: "S256"),
            .init(name: "code_challenge", value: challenge),
        ]
        // URLComponents leaves "+" and ":" alone; encode the values the way the docs ask (each value URL-encoded).
        c.percentEncodedQuery = c.percentEncodedQuery?
            .replacingOccurrences(of: "+", with: "%2B")
        return c.url!
    }

    private static func random() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return Data(bytes).base64URL
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated { view.window ?? ASPresentationAnchor() }
    }
}

private extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
