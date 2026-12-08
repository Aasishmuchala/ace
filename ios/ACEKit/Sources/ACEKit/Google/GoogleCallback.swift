import Foundation

/// What the redirect back from the sign-in sheet means.
public enum GoogleCallback: Sendable, Hashable {
    case code(String)
    /// `error=access_denied` with the right state: he declined; exchange nothing.
    case cancelled
    /// Wrong scheme or path, wrong or missing state, no code, any other error.
    case failed

    /// `state` is compared before anything else in the address is trusted.
    public static func parse(_ url: URL, client: GoogleClient, state: String) -> GoogleCallback {
        guard url.scheme?.lowercased() == client.callbackScheme.lowercased(), url.path == "/oauth2redirect",
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return .failed }
        var values: [String: String] = [:]
        for item in parts.queryItems ?? [] where values[item.name] == nil {
            values[item.name] = item.value ?? ""
        }
        guard let got = values["state"], !got.isEmpty, got == state else { return .failed }
        if let error = values["error"] { return error == "access_denied" ? .cancelled : .failed }
        guard let code = values["code"], !code.isEmpty else { return .failed }
        return .code(code)
    }
}
