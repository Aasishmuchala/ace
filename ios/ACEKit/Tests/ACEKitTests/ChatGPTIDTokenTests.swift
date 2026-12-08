import Foundation
import Security
import Testing
@testable import ACEKit

/// An RSA key made inside the test (not kept in any keychain).
struct TestRSAKey: @unchecked Sendable {
    let privateKey: SecKey
    let modulus: Data
    let exponent: Data

    init() throws {
        let attrs: [CFString: Any] = [kSecAttrKeyType: kSecAttrKeyTypeRSA, kSecAttrKeySizeInBits: 2048,
                                      kSecAttrIsPermanent: false]
        var error: Unmanaged<CFError>?
        guard let key = SecKeyCreateRandomKey(attrs as CFDictionary, &error),
              let pub = SecKeyCopyPublicKey(key),
              let der = SecKeyCopyExternalRepresentation(pub, &error) as Data? else { throw error!.takeRetainedValue() }
        privateKey = key
        // PKCS#1: SEQUENCE { INTEGER n, INTEGER e }
        let bytes = Array(der)
        var i = 1
        func readLength() -> Int {
            let b = Int(bytes[i]); i += 1
            if b < 0x80 { return b }
            var n = 0
            for _ in 0..<(b & 0x7F) { n = n << 8 | Int(bytes[i]); i += 1 }
            return n
        }
        _ = readLength()
        func readInteger() -> Data {
            i += 1
            let len = readLength()
            var v = Array(bytes[i..<(i + len)]); i += len
            while v.count > 1, v[0] == 0 { v.removeFirst() }
            return Data(v)
        }
        modulus = readInteger()
        exponent = readInteger()
    }

    func sign(_ message: String) throws -> String {
        var error: Unmanaged<CFError>?
        guard let sig = SecKeyCreateSignature(privateKey, .rsaSignatureMessagePKCS1v15SHA256,
                                              Data(message.utf8) as CFData, &error) as Data? else { throw error!.takeRetainedValue() }
        return base64URL(sig)
    }

    func jwks(kid: String? = "k1") -> Data {
        var key: [String: Any] = ["kty": "RSA", "alg": "RS256", "use": "sig", "n": base64URL(modulus), "e": base64URL(exponent)]
        if let kid { key["kid"] = kid }
        return try! JSONSerialization.data(withJSONObject: ["keys": [key]])
    }

    func token(claims: [String: Any], header: [String: Any]? = nil) throws -> String {
        let h = header ?? ["alg": "RS256", "typ": "JWT", "kid": "k1"]
        let head = base64URL(try JSONSerialization.data(withJSONObject: h))
        let body = base64URL(try JSONSerialization.data(withJSONObject: claims))
        return "\(head).\(body).\(try sign("\(head).\(body)"))"
    }
}

@Suite("ChatGPT ID token")
struct ChatGPTIDTokenTests {
    static let key = try! TestRSAKey()
    let now = Date(timeIntervalSince1970: 1_800_000_000)

    func claims(aud: Any = ["oaiapp_abc"], iss: String = "https://auth.openai.com", exp: Double = 1_800_003_600,
                nonce: String = "no") -> [String: Any] {
        ["iss": iss, "sub": "user-1", "aud": aud, "exp": exp, "nonce": nonce, "email": "me@example.com", "email_verified": true]
    }

    func unsigned(_ header: [String: Any], _ body: [String: Any]) throws -> String {
        let h = base64URL(try JSONSerialization.data(withJSONObject: header))
        let b = base64URL(try JSONSerialization.data(withJSONObject: body))
        return "\(h).\(b).\(base64URL(Data(repeating: 1, count: 256)))"
    }

    @Test func claimsReadsAudienceArray() throws {
        let c = try IDToken.claims(try Self.key.token(claims: claims()))
        #expect(c.audience == ["oaiapp_abc"])
        #expect(c.subject == "user-1")
        #expect(c.issuer == "https://auth.openai.com")
        #expect(c.nonce == "no")
        #expect(c.email == "me@example.com")
        #expect(c.emailVerified == true)
        #expect(c.expiresAt == Date(timeIntervalSince1970: 1_800_003_600))
    }

    @Test func claimsReadsAudienceString() throws {
        let c = try IDToken.claims(try Self.key.token(claims: claims(aud: "oaiapp_abc")))
        #expect(c.audience == ["oaiapp_abc"])
    }

    @Test func claimsRejectsMalformedTokens() {
        #expect(throws: IDTokenError.malformed) { try IDToken.claims("abc") }
        #expect(throws: IDTokenError.malformed) { try IDToken.claims("a.b") }
        #expect(throws: IDTokenError.malformed) { try IDToken.claims("a.!!!.c") }
        #expect(throws: IDTokenError.malformed) { try IDToken.claims("a." + base64URL(Data("[1]".utf8)) + ".c") }
    }

    @Test func checkPassesWithAudienceString() throws {
        let c = try IDToken.claims(try Self.key.token(claims: claims(aud: "oaiapp_abc")))
        try IDToken.check(claims: c, issuer: "https://auth.openai.com", audience: "oaiapp_abc", nonce: "no", now: now)
    }

    @Test func checkPassesWithAudienceInArray() throws {
        let c = try IDToken.claims(try Self.key.token(claims: claims(aud: ["other", "oaiapp_abc"])))
        try IDToken.check(claims: c, issuer: "https://auth.openai.com", audience: "oaiapp_abc", nonce: "no", now: now)
    }

    @Test func checkNamesEachFailure() throws {
        let good = try IDToken.claims(try Self.key.token(claims: claims()))
        let iss = "https://auth.openai.com"
        #expect(throws: IDTokenError.issuer) {
            try IDToken.check(claims: good, issuer: "https://evil.example", audience: "oaiapp_abc", nonce: "no", now: now)
        }
        #expect(throws: IDTokenError.audience) {
            try IDToken.check(claims: good, issuer: iss, audience: "oaiapp_zzz", nonce: "no", now: now)
        }
        #expect(throws: IDTokenError.nonce) {
            try IDToken.check(claims: good, issuer: iss, audience: "oaiapp_abc", nonce: "other", now: now)
        }
        #expect(throws: IDTokenError.expired) {
            try IDToken.check(claims: good, issuer: iss, audience: "oaiapp_abc", nonce: "no", now: now.addingTimeInterval(3601))
        }
    }

    @Test func missingClaimsFail() throws {
        let bare = try IDToken.claims(try Self.key.token(claims: ["sub": "x"]))
        #expect(throws: IDTokenError.issuer) {
            try IDToken.check(claims: bare, issuer: "i", audience: "a", nonce: "n", now: now)
        }
        let noExp = try IDToken.claims(try Self.key.token(claims: ["iss": "i", "aud": "a", "nonce": "n"]))
        #expect(throws: IDTokenError.expired) {
            try IDToken.check(claims: noExp, issuer: "i", audience: "a", nonce: "n", now: now)
        }
    }

    @Test func signatureVerifies() throws {
        let jwt = try Self.key.token(claims: claims())
        try IDToken.verify(jwt: jwt, jwks: Self.key.jwks())
    }

    @Test func signatureVerifiesWithoutKidInHeaderOrKey() throws {
        let jwt = try Self.key.token(claims: claims(), header: ["alg": "RS256"])
        try IDToken.verify(jwt: jwt, jwks: Self.key.jwks(kid: nil))
        try IDToken.verify(jwt: jwt, jwks: Self.key.jwks())
    }

    @Test func tamperedPayloadFails() throws {
        let jwt = try Self.key.token(claims: claims())
        let parts = jwt.split(separator: ".").map(String.init)
        let forged = base64URL(try JSONSerialization.data(withJSONObject: claims(aud: ["oaiapp_evil"])))
        #expect(throws: IDTokenError.signature) {
            try IDToken.verify(jwt: "\(parts[0]).\(forged).\(parts[2])", jwks: Self.key.jwks())
        }
    }

    @Test func otherKeyFails() throws {
        let other = try TestRSAKey()
        let jwt = try other.token(claims: claims())
        #expect(throws: IDTokenError.signature) { try IDToken.verify(jwt: jwt, jwks: Self.key.jwks()) }
    }

    @Test func unknownKidFails() throws {
        let jwt = try Self.key.token(claims: claims(), header: ["alg": "RS256", "kid": "nope"])
        #expect(throws: IDTokenError.keyNotFound) { try IDToken.verify(jwt: jwt, jwks: Self.key.jwks()) }
    }

    @Test func badJWKSFails() throws {
        let jwt = try Self.key.token(claims: claims())
        #expect(throws: IDTokenError.keyNotFound) { try IDToken.verify(jwt: jwt, jwks: Data("{}".utf8)) }
        #expect(throws: IDTokenError.keyNotFound) { try IDToken.verify(jwt: jwt, jwks: Data("nope".utf8)) }
        #expect(throws: IDTokenError.keyNotFound) { try IDToken.verify(jwt: jwt, jwks: Data(#"{"keys":[]}"#.utf8)) }
    }

    @Test func algorithmsOtherThanRS256AreRefused() throws {
        for alg in ["none", "HS256", "RS384", "ES256", "rs256"] {
            let jwt = try unsigned(["alg": alg, "kid": "k1"], claims())
            #expect(throws: IDTokenError.algorithm(alg)) { try IDToken.verify(jwt: jwt, jwks: Self.key.jwks()) }
        }
    }

    @Test func missingAlgIsRefused() throws {
        let jwt = try unsigned(["kid": "k1"], claims())
        #expect(throws: IDTokenError.algorithm("")) { try IDToken.verify(jwt: jwt, jwks: Self.key.jwks()) }
    }

    @Test func hmacTokenSignedWithPublicKeyBytesIsRefused() throws {
        let head = base64URL(try JSONSerialization.data(withJSONObject: ["alg": "HS256", "kid": "k1"]))
        let body = base64URL(try JSONSerialization.data(withJSONObject: claims()))
        let jwt = "\(head).\(body).\(base64URL(Data(repeating: 7, count: 32)))"
        #expect(throws: IDTokenError.algorithm("HS256")) { try IDToken.verify(jwt: jwt, jwks: Self.key.jwks()) }
    }

    @Test func emptySignatureAndBadShapeAreMalformed() throws {
        let jwt = try Self.key.token(claims: claims())
        let parts = jwt.split(separator: ".").map(String.init)
        #expect(throws: IDTokenError.malformed) { try IDToken.verify(jwt: "\(parts[0]).\(parts[1]).", jwks: Self.key.jwks()) }
        #expect(throws: IDTokenError.malformed) { try IDToken.verify(jwt: "x.y", jwks: Self.key.jwks()) }
    }

    @Test func validateRunsEverythingAndReturnsClaims() throws {
        let jwt = try Self.key.token(claims: claims())
        let c = try IDToken.validate(jwt: jwt, jwks: Self.key.jwks(), issuer: "https://auth.openai.com",
                                     audience: "oaiapp_abc", nonce: "no", now: now)
        #expect(c.subject == "user-1")
        #expect(throws: IDTokenError.nonce) {
            try IDToken.validate(jwt: jwt, jwks: Self.key.jwks(), issuer: "https://auth.openai.com",
                                 audience: "oaiapp_abc", nonce: "x", now: now)
        }
    }

    @Test func derIntegerKeepsPositive() {
        #expect(DER.integer(Data([0x80])) == [0x02, 0x02, 0x00, 0x80])
        #expect(DER.integer(Data([0x00, 0x00, 0x7F])) == [0x02, 0x01, 0x7F])
        #expect(DER.length(300) == [0x82, 0x01, 0x2C])
    }
}
