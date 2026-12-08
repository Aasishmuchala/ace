import Foundation

/// Links that open other apps with everything filled in (contract 4.15, 4.16). Foundation only; nothing is sent
/// or opened here, the caller hands the URL to the system.
public enum DeviceLinks {
    private static let unreserved = Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~".utf8)

    /// Percent-encodes every UTF-8 byte except `A-Z a-z 0-9 - . _ ~`, with upper-case hex.
    public static func encode(_ value: String) -> String {
        var out = ""
        for byte in value.utf8 {
            if unreserved.contains(byte) {
                out.unicodeScalars.append(Unicode.Scalar(byte))
            } else {
                out += String(format: "%%%02X", byte)
            }
        }
        return out
    }

    /// `tel:+<digits>` for 8 to 15 digits (digits only in the input), else nil.
    public static func tel(_ phone: String) -> URL? {
        guard (8...15).contains(phone.count), phone.utf8.allSatisfy({ $0 >= 0x30 && $0 <= 0x39 }) else { return nil }
        return URL(string: "tel:+\(phone)")
    }

    public static func mailto(subject: String, body: String) -> URL? {
        URL(string: "mailto:?subject=\(encode(subject))&body=\(encode(body))")
    }

    /// The Gmail app's composer: `googlegmail://co?` and exactly the query `mailto` builds (STAGE8 4.26).
    public static func gmailCompose(subject: String, body: String) -> URL? {
        URL(string: "googlegmail://co?subject=\(encode(subject))&body=\(encode(body))")
    }

    /// nil for an empty (or whitespace-only) query.
    public static func maps(query: String) -> URL? {
        guard !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return URL(string: "https://maps.apple.com/?q=\(encode(query))")
    }

    /// Runs a Shortcut and comes back through `ace://x/shortcut/{ok|cancel|error}`. nil for an empty name.
    public static func shortcut(name: String, input: String?) -> URL? {
        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        var s = "shortcuts://x-callback-url/run-shortcut?name=\(encode(name))"
        if let input { s += "&input=text&text=\(encode(input))" }
        s += "&x-success=\(encode("ace://x/shortcut/ok"))"
        s += "&x-cancel=\(encode("ace://x/shortcut/cancel"))"
        s += "&x-error=\(encode("ace://x/shortcut/error"))"
        return URL(string: s)
    }
}
