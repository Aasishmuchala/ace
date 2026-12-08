import ACEKit
import Foundation
import Security

/// Everything ACE keeps about Gmail, as one record: the credential, and the client id and token address it was made
/// with. A record made against the Debug stand-in is never used against Google, and the other way round.
struct GoogleStored: Codable, Sendable, Hashable {
    /// The client id the credential was issued to.
    var clientID: String
    /// The token address's base (`GoogleLinks.tokenBase`, or the Debug stand-in).
    var tokenBase: String
    var credential: GoogleCredential
}

/// The record in the Keychain (contract 4.26): one generic-password item, service `com.aasish.ace.google`, readable
/// after the first unlock, this device only, never synchronised, in the app's own access group (not the App Group).
/// Nothing of it is ever written anywhere else.
enum GoogleKeychain {
    static let service = "com.aasish.ace.google"
    static let account = "gmail"

    enum Failure: Error { case status(OSStatus), encoding }

    private static var query: [CFString: Any] {
        [kSecClass: kSecClassGenericPassword,
         kSecAttrService: service,
         kSecAttrAccount: account,
         kSecAttrSynchronizable: kCFBooleanFalse as Any]
    }

    static func read() -> GoogleStored? {
        var q = query
        q[kSecReturnData] = true
        q[kSecMatchLimit] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return try? JSONDecoder().decode(GoogleStored.self, from: data)
    }

    static func write(_ stored: GoogleStored) throws {
        guard let data = try? JSONEncoder().encode(stored) else { throw Failure.encoding }
        let update: [CFString: Any] = [kSecValueData: data,
                                       kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        let status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound else { throw Failure.status(status) }
        var add = query
        add[kSecValueData] = data
        add[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let added = SecItemAdd(add as CFDictionary, nil)
        guard added == errSecSuccess else { throw Failure.status(added) }
    }

    static func delete() {
        SecItemDelete(query as CFDictionary)
    }
}
