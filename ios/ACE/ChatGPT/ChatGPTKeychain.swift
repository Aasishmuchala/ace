import ACEKit
import Foundation
import Security

/// Everything ACE keeps about ChatGPT, as one record: the host id (made once), the issued client id, and the
/// credential while he is connected. Disconnecting drops only the credential.
struct ChatGPTStored: Codable, Sendable, Hashable {
    /// `urn:uuid:<lower-case uuid>`, made once for this phone and never sent anywhere but the authorize address.
    var hostID: String
    /// The `oaiapp_…` id OpenAI issued at the first sign-in; nil until then.
    var clientID: String?
    /// The auth base the client id and the tokens came from (`ChatGPTConfig.issuer`). A record made against the
    /// Debug stand-in is never used against OpenAI, and the other way round.
    var issuer: String
    var credential: ChatGPTCredential?

    static func fresh(issuer: String, hostID: String? = nil) -> ChatGPTStored {
        ChatGPTStored(hostID: hostID ?? "urn:uuid:" + UUID().uuidString.lowercased(), clientID: nil, issuer: issuer,
                      credential: nil)
    }
}

/// The record in the Keychain: one generic-password item, service `com.aasish.ace.chatgpt`, readable after the first
/// unlock, this device only, never synchronised, in the app's own access group (not the App Group).
enum ChatGPTKeychain {
    static let service = "com.aasish.ace.chatgpt"
    static let account = "chatgpt"

    enum Failure: Error { case status(OSStatus), encoding }

    private static var query: [CFString: Any] {
        [kSecClass: kSecClassGenericPassword,
         kSecAttrService: service,
         kSecAttrAccount: account,
         kSecAttrSynchronizable: kCFBooleanFalse as Any]
    }

    static func read() -> ChatGPTStored? {
        var q = query
        q[kSecReturnData] = true
        q[kSecMatchLimit] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return try? JSONDecoder().decode(ChatGPTStored.self, from: data)
    }

    static func write(_ stored: ChatGPTStored) throws {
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
