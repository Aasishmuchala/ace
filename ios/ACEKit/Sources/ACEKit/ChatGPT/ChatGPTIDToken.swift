import Foundation
import Security

// The ID token from sign-in: read the claims, check them, and verify the RS256 signature against OpenAI's published
// keys with the Security framework (docs/CHATGPT.md "Sign-in"). The pages say: check the issuer, the audience against
// the issued client id, expiry and the attempt's nonce; use the validated `sub` as the identity.

/// What the checks name when they fail.
public enum IDTokenError: Error, Sendable, Hashable {
    case malformed
    /// The header's `alg` is not `RS256` (also `none`, `HS256`).
    case algorithm(String)
    case issuer
    case audience
    case expired
    case nonce
    case keyNotFound
    case signature
}

/// The claims ACE reads. `aud` is a string or an array in the token; here it is always a list.
public struct IDTokenClaims: Sendable, Hashable {
    public var issuer: String?
    public var subject: String?
    public var audience: [String]
    public var expiresAt: Date?
    public var nonce: String?
    public var email: String?
    public var emailVerified: Bool?
}

public enum IDToken {
    /// The payload of a three-part token. Does not check anything.
    public static func claims(_ jwt: String) throws -> IDTokenClaims {
        let parts = jwt.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, let data = base64URLDecode(String(parts[1])),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw IDTokenError.malformed
        }
        var audience: [String] = []
        if let one = object["aud"] as? String {
            audience = [one]
        } else if let many = object["aud"] as? [Any] {
            audience = many.compactMap { $0 as? String }
        }
        return IDTokenClaims(issuer: object["iss"] as? String, subject: object["sub"] as? String,
                             audience: audience,
                             expiresAt: (object["exp"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue) },
                             nonce: object["nonce"] as? String, email: object["email"] as? String,
                             emailVerified: object["email_verified"] as? Bool)
    }

    /// Issuer equal, the issued client id is `aud` (string) or in `aud` (array), not expired at `now`, nonce equal.
    /// The first failing check is thrown.
    public static func check(claims: IDTokenClaims, issuer: String, audience: String, nonce: String,
                             now: Date) throws {
        guard claims.issuer == issuer else { throw IDTokenError.issuer }
        guard claims.audience.contains(audience) else { throw IDTokenError.audience }
        guard let exp = claims.expiresAt, exp > now else { throw IDTokenError.expired }
        guard claims.nonce == nonce else { throw IDTokenError.nonce }
    }

    /// Signature, then claims, then checks. Returns the validated claims (`subject` is the account identity).
    public static func validate(jwt: String, jwks: Data, issuer: String, audience: String, nonce: String,
                                now: Date) throws -> IDTokenClaims {
        try verify(jwt: jwt, jwks: jwks)
        let claims = try claims(jwt)
        try check(claims: claims, issuer: issuer, audience: audience, nonce: nonce, now: now)
        return claims
    }

    /// Checks the RS256 signature against a JWKS document (`{"keys":[{kty,kid,n,e,...}]}`). A header `kid` picks the
    /// key; without one, every RSA key is tried. Any `alg` but `RS256` is refused before any key is read.
    public static func verify(jwt: String, jwks: Data) throws {
        let parts = jwt.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, let headerData = base64URLDecode(String(parts[0])),
              let header = try? JSONSerialization.jsonObject(with: headerData) as? [String: Any],
              let signature = base64URLDecode(String(parts[2])), !signature.isEmpty else {
            throw IDTokenError.malformed
        }
        let alg = header["alg"] as? String ?? ""
        guard alg == "RS256" else { throw IDTokenError.algorithm(alg) }
        guard let doc = try? JSONSerialization.jsonObject(with: jwks) as? [String: Any],
              let keys = doc["keys"] as? [[String: Any]] else { throw IDTokenError.keyNotFound }
        let kid = header["kid"] as? String
        let candidates = keys.filter { key in
            (key["kty"] as? String ?? "RSA") == "RSA" && (kid == nil || key["kid"] as? String == kid)
        }
        guard !candidates.isEmpty else { throw IDTokenError.keyNotFound }
        let signed = Data((String(parts[0]) + "." + String(parts[1])).utf8)
        for key in candidates {
            guard let n = (key["n"] as? String).flatMap(base64URLDecode),
                  let e = (key["e"] as? String).flatMap(base64URLDecode),
                  let secKey = publicKey(modulus: n, exponent: e) else { continue }
            if SecKeyVerifySignature(secKey, .rsaSignatureMessagePKCS1v15SHA256, signed as CFData,
                                     signature as CFData, nil) {
                return
            }
        }
        throw IDTokenError.signature
    }

    /// An RSA public key from its modulus and exponent: the PKCS#1 `RSAPublicKey` DER that `SecKeyCreateWithData`
    /// reads.
    static func publicKey(modulus: Data, exponent: Data) -> SecKey? {
        let der = DER.sequence(DER.integer(modulus) + DER.integer(exponent))
        let attributes: [CFString: Any] = [kSecAttrKeyType: kSecAttrKeyTypeRSA,
                                           kSecAttrKeyClass: kSecAttrKeyClassPublic]
        return SecKeyCreateWithData(Data(der) as CFData, attributes as CFDictionary, nil)
    }
}

/// Just enough DER to write an RSA public key.
enum DER {
    static func length(_ n: Int) -> [UInt8] {
        if n < 0x80 { return [UInt8(n)] }
        var bytes: [UInt8] = []
        var v = n
        while v > 0 {
            bytes.insert(UInt8(v & 0xFF), at: 0)
            v >>= 8
        }
        return [0x80 | UInt8(bytes.count)] + bytes
    }

    static func integer(_ value: Data) -> [UInt8] {
        var bytes = Array(value)
        while bytes.count > 1, bytes[0] == 0 { bytes.removeFirst() }
        if bytes.isEmpty { bytes = [0] }
        if bytes[0] & 0x80 != 0 { bytes.insert(0, at: 0) }
        return [0x02] + length(bytes.count) + bytes
    }

    static func sequence(_ content: [UInt8]) -> [UInt8] {
        [0x30] + length(content.count) + content
    }
}
