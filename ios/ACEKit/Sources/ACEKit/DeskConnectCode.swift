import Foundation

/// The desk's connect code (contract 4.12), checked on the phone before anything leaves it, by the same five rules
/// the server applies (the server checks again and is the authority). String comparison only: no URL parsing,
/// no case folding.
///
/// The result holds the key, so it is never printed: `description`, `debugDescription` and reflection show the
/// address and the key's first 10 characters only.
public struct DeskConnectCode: Sendable, Hashable {
    /// `https://{host}/api/v1`, in exactly that form.
    public let address: String
    /// `desk_` and 40 letters, digits, `-` or `_`.
    public let key: String

    /// The allowed desk hosts; the first is used for a pasted key.
    public static let defaultHosts = ["sthyra-desk.vercel.app"]

    static let maxLength = 600

    /// The first 10 characters of the key, the only part ever shown (as the desk's own Settings does).
    public var keyPrefix: String { String(key.prefix(10)) }

    /// The five rules of 4.12. Throws `DeskConnectCodeError.badCode` or `.badAddress`; neither carries the input.
    public static func parse(_ text: String, allowedHosts: [String] = DeskConnectCode.defaultHosts) throws
        -> DeskConnectCode {
        // 1. Trim; longer than 600 characters (UTF-16 units, as the server counts them) is not a code.
        let t = text.trimmingCharacters(in: trimSet)
        if t.utf16.count > maxLength { throw DeskConnectCodeError.badCode }

        // 2. A pasted key: the address is the first allowed host's.
        if isKey(t) {
            guard let host = allowedHosts.first(where: isHost) else { throw DeskConnectCodeError.badAddress }
            return DeskConnectCode(address: "https://\(host)/api/v1", key: t)
        }

        // 3. The code's JSON object: app exactly "sthyra-desk", v the number 1, key a key, address a string.
        guard let object = try? ACEJSON.decoder().decode(JSONValue.self, from: Data(t.utf8)),
              case .object(let o) = object else { throw DeskConnectCodeError.badCode }
        guard case .string("sthyra-desk") = o["app"] else { throw DeskConnectCodeError.badCode }
        guard case .number(let v) = o["v"], v == 1 else { throw DeskConnectCodeError.badCode }
        guard case .string(let key) = o["key"], isKey(key) else { throw DeskConnectCodeError.badCode }
        guard case .string(let address) = o["address"] else { throw DeskConnectCodeError.badCode }

        // 4. Less one trailing "/", the address must be https://{host}/api/v1 for an allowed host.
        let a = address.hasSuffix("/") ? String(address.dropLast()) : address
        for host in allowedHosts where isHost(host) {
            // 5. The address in that exact form.
            if a == "https://\(host)/api/v1" { return DeskConnectCode(address: a, key: key) }
        }
        throw DeskConnectCodeError.badAddress
    }

    /// `^desk_[A-Za-z0-9_-]{40}$`
    static func isKey(_ s: String) -> Bool {
        let bytes = Array(s.utf8)
        guard bytes.count == 45, s.hasPrefix("desk_") else { return false }
        return bytes.dropFirst(5).allSatisfy { b in
            (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5A) || (b >= 0x61 && b <= 0x7A) || b == 0x5F || b == 0x2D
        }
    }

    /// `^[a-z0-9.-]+$`
    static func isHost(_ s: String) -> Bool {
        !s.isEmpty && s.utf8.allSatisfy { b in
            (b >= 0x30 && b <= 0x39) || (b >= 0x61 && b <= 0x7A) || b == 0x2E || b == 0x2D
        }
    }

    /// What JavaScript's `trim()` removes: white space, line ends and the byte-order mark.
    private static let trimSet = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}"))
}

extension DeskConnectCode: CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
    public var description: String { "DeskConnectCode(\(address), key \(keyPrefix)…)" }
    public var debugDescription: String { description }
    public var customMirror: Mirror { Mirror(self, children: ["address": address, "keyPrefix": keyPrefix]) }
}

/// Why a connect code was refused. The messages are the contract's fixed sentences (4.12).
public enum DeskConnectCodeError: Error, Sendable, Hashable {
    case badCode
    case badAddress

    /// The contract error code.
    public var code: String {
        switch self {
        case .badCode: "bad_code"
        case .badAddress: "bad_address"
        }
    }

    public var message: String {
        switch self {
        case .badCode: "That is not a desk code."
        case .badAddress: "That code points somewhere else. Not connected."
        }
    }

    /// As the server would answer it (HTTP 400).
    public var apiError: ACEAPIError { ACEAPIError(status: 400, code: code, message: message) }
}
