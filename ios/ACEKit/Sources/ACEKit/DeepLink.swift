import Foundation

/// How a Shortcut ACE started came back (`ace://x/shortcut/<status>`, the x-callback-url Shortcuts calls).
public enum ShortcutStatus: String, Sendable, Hashable, CaseIterable {
    case ok, cancel, error

    /// The fixed sentence drawn under the Shortcut's card (contract 4.16). `text` is what came back: the result
    /// (ok), shown after a colon and cut to 120 characters; for cancel and error it is not shown.
    public func sentence(text: String?) -> String {
        switch self {
        case .ok:
            let result = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return result.isEmpty ? "Shortcut finished." : "Shortcut finished: \(result.prefix(120))"
        case .cancel:
            return "Shortcut cancelled."
        case .error:
            return "The shortcut failed. Check its name in Shortcuts."
        }
    }
}

/// A link into the app (contract 4.16, URL scheme `ace`):
/// - `ace://voice`: open voice mode (any query ignored; any path refused);
/// - `ace://open/<brief|today|people|thread>`: show that screen;
/// - `ace://x/shortcut/<ok|cancel|error>`: a Shortcut came back, with `result` (ok) or `errorMessage` (error).
public enum DeepLink: Sendable, Hashable {
    case voice
    case open(ScreenName)
    case shortcut(status: ShortcutStatus, text: String?)

    public static let scheme = "ace"
    /// The longest `text` kept from a Shortcut's answer.
    public static let maxText = 500

    /// The link, or nil for anything that is not exactly one of the three forms. Scheme and host are compared
    /// without case; the path is compared exactly.
    public static func parse(_ url: URL) -> DeepLink? {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false),
              c.scheme?.lowercased() == scheme,
              c.user == nil, c.password == nil, c.port == nil,
              let host = c.host?.lowercased() else { return nil }
        let parts = c.path.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
        switch host {
        case "voice":
            return c.path.isEmpty ? .voice : nil
        case "open":
            guard parts.count == 1, let screen = ScreenName(rawValue: parts[0]) else { return nil }
            return .open(screen)
        case "x":
            guard parts.count == 2, parts[0] == "shortcut", let status = ShortcutStatus(rawValue: parts[1]) else {
                return nil
            }
            let key: String? = switch status {
            case .ok: "result"
            case .error: "errorMessage"
            case .cancel: nil
            }
            // `queryItems` are already percent-decoded.
            let text = key.flatMap { k in c.queryItems?.first(where: { $0.name == k })?.value }
                .map { String($0.prefix(maxText)) }
            return .shortcut(status: status, text: text?.isEmpty == true ? nil : text)
        default:
            return nil
        }
    }
}
