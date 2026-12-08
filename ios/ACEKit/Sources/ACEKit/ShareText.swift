import Foundation

/// Turns what the Share sheet hands over (some text, a link, or both) into one line to file.
public enum ShareText {
    public static let limit = 140

    public static func title(text: String?, url: URL?) -> String? {
        let line = text?
            .split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty }
        let link = url.flatMap(display)
        switch (line, link) {
        case let (line?, link?): return clip("\(line) · \(link.host)", limit)
        case let (line?, nil): return clip(line, limit)
        case let (nil, link?): return clip("Read \(link.host)\(link.path)", limit)
        case (nil, nil): return nil
        }
    }

    /// Host without a leading "www." and the path without trailing slashes; no scheme, query or fragment.
    private static func display(_ url: URL) -> (host: String, path: String)? {
        guard var host = url.host, !host.isEmpty else { return nil }
        if host.lowercased().hasPrefix("www.") { host.removeFirst(4) }
        var path = url.path
        while path.hasSuffix("/") { path.removeLast() }
        return (host, path)
    }

    /// At most `limit` characters: longer text keeps `limit - 1` and ends with "…".
    static func clip(_ s: String, _ limit: Int) -> String {
        s.count > limit ? String(s.prefix(limit - 1)) + "…" : s
    }
}
