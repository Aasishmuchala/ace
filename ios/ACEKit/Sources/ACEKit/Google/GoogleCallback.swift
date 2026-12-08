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
        // Google's page says the fragment; its samples use the query. A name in the query wins.
        for (name, value) in fragmentPairs(parts.percentEncodedFragment) where values[name] == nil {
            values[name] = value
        }
        guard let got = values["state"], !got.isEmpty, got == state else { return .failed }
        if let error = values["error"] { return error == "access_denied" ? .cancelled : .failed }
        guard let code = values["code"], !code.isEmpty else { return .failed }
        return .code(code)
    }

    /// The fragment read as a query string: split at `&`, then at the first `=`, percent-decoded,
    /// `+` left as it is. Later repeats of a name are ignored by the caller's first-wins rule.
    private static func fragmentPairs(_ fragment: String?) -> [(String, String)] {
        guard let fragment, !fragment.isEmpty else { return [] }
        var seen = Set<String>()
        var out: [(String, String)] = []
        for piece in fragment.split(separator: "&", omittingEmptySubsequences: true) {
            let halves = piece.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            let name = String(halves[0]).removingPercentEncoding ?? String(halves[0])
            let raw = halves.count > 1 ? String(halves[1]) : ""
            guard seen.insert(name).inserted else { continue }
            out.append((name, raw.removingPercentEncoding ?? raw))
        }
        return out
    }
}
