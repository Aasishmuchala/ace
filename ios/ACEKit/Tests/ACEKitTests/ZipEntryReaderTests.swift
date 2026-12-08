import Foundation
import Testing
@testable import ACEKit

@Suite struct ZipEntryReaderTests {
    private var chat: String { Array(repeating: WhatsAppExportTests.iPhone(), count: 3).joined(separator: "\n") + "\n" }

    @Test func readsADeflatedEntry() throws {
        #expect(ZipEntryReader.text(in: ZipSamples.deflated, named: "_chat.txt") == chat)
    }
    @Test func readsAStoredEntry() {
        #expect(ZipEntryReader.text(in: ZipSamples.stored, named: "_chat.txt") == chat)
    }
    @Test func theTwoZipsHoldDifferentMethods() {
        // Method is at offset 8 of the local header.
        #expect(ZipSamples.deflated[8] == 8)
        #expect(ZipSamples.stored[8] == 0)
    }
    @Test func theTextParsesAsTheChat() throws {
        let t = try #require(ZipEntryReader.text(in: ZipSamples.deflated))
        #expect(try #require(WhatsAppExport.parse(t)).count == 18)
    }
    @Test func fallsBackToTheFirstTxt() {
        #expect(ZipEntryReader.text(in: ZipSamples.otherName, named: "_chat.txt") == "Hello there\nsecond line\n")
    }
    @Test func aNameThatIsNotThereAndNoTxtGivesNil() {
        // Both samples hold only .txt files; a zip with none is a damaged copy whose names were cut.
        var d = Array(ZipSamples.stored)
        for i in d.indices.dropFirst(0) where i + 9 <= d.count && Array(d[i..<(i + 9)]) == Array("_chat.txt".utf8) {
            d[i + 6] = UInt8(ascii: "x"); d[i + 7] = UInt8(ascii: "y"); d[i + 8] = UInt8(ascii: "z")
        }
        #expect(ZipEntryReader.text(in: Data(d), named: "_chat.txt") == nil)
    }
    @Test func theSixMegabyteClaimIsRefused() {
        #expect(ZipEntryReader.text(in: ZipSamples.claims6MB) == nil)
    }
    @Test func aSizeClaimOfFourGigabytesIsRefused() {
        var d = Array(ZipSamples.stored)
        let cd = findCentral(d)!
        d[cd + 24] = 0xFE; d[cd + 25] = 0xFF; d[cd + 26] = 0xFF; d[cd + 27] = 0xFF
        #expect(ZipEntryReader.text(in: Data(d)) == nil)
    }
    @Test func aStreamLongerThanItsClaimIsRefused() {
        // Claim 100 bytes for a deflated stream that holds 1281.
        var d = Array(ZipSamples.deflated)
        let cd = findCentral(d)!
        d[cd + 24] = 100; d[cd + 25] = 0; d[cd + 26] = 0; d[cd + 27] = 0
        #expect(ZipEntryReader.text(in: Data(d)) == nil)
    }
    @Test func aBadCRCIsRefused() {
        var d = Array(ZipSamples.stored)
        let cd = findCentral(d)!
        d[cd + 16] ^= 0xFF
        #expect(ZipEntryReader.text(in: Data(d)) == nil)
    }
    @Test func aChangedByteInTheDataIsRefused() {
        var d = Array(ZipSamples.stored)
        let start = 30 + 9 + Int(d[28]) + Int(d[29]) << 8  // after the local header, name and extra
        d[start + 5] ^= 0x01  // inside the stored text
        #expect(ZipEntryReader.text(in: Data(d)) == nil)
    }
    @Test func encryptionIsRefused() {
        var d = Array(ZipSamples.stored)
        let cd = findCentral(d)!
        d[cd + 8] |= 0x01
        #expect(ZipEntryReader.text(in: Data(d)) == nil)
    }
    @Test func anotherMethodIsRefused() {
        var d = Array(ZipSamples.stored)
        let cd = findCentral(d)!
        d[cd + 10] = 9
        #expect(ZipEntryReader.text(in: Data(d)) == nil)
    }
    @Test func zip64MarkersAreRefused() {
        var d = Array(ZipSamples.stored)
        let eocd = d.count - 22
        for k in 16..<20 { d[eocd + k] = 0xFF }
        #expect(ZipEntryReader.text(in: Data(d)) == nil)
        var e = Array(ZipSamples.stored)
        let cd = findCentral(e)!
        for k in 42..<46 { e[cd + k] = 0xFF }
        #expect(ZipEntryReader.text(in: Data(e)) == nil)
    }
    @Test func aLocalOffsetPastTheEndIsRefused() {
        var d = Array(ZipSamples.stored)
        let cd = findCentral(d)!
        d[cd + 42] = 0xF0; d[cd + 43] = 0xFF; d[cd + 44] = 0x0F; d[cd + 45] = 0
        #expect(ZipEntryReader.text(in: Data(d)) == nil)
    }
    @Test func aDirectoryPastTheEndIsRefused() {
        var d = Array(ZipSamples.stored)
        let eocd = d.count - 22
        d[eocd + 16] = 0xF0; d[eocd + 17] = 0xFF; d[eocd + 18] = 0x0F; d[eocd + 19] = 0
        #expect(ZipEntryReader.text(in: Data(d)) == nil)
    }
    @Test func zeroLengthAndTinyFilesGiveNil() {
        #expect(ZipEntryReader.text(in: Data()) == nil)
        #expect(ZipEntryReader.text(in: Data([0x50])) == nil)
        #expect(ZipEntryReader.text(in: Data(count: 21)) == nil)
        #expect(ZipEntryReader.text(in: Data(count: 22)) == nil)
        #expect(ZipEntryReader.text(in: Data(count: 100_000)) == nil)
    }
    @Test func anEmptyZipGivesNil() {
        var d = Data([0x50, 0x4B, 0x05, 0x06])
        d.append(Data(count: 18))
        #expect(ZipEntryReader.text(in: d) == nil)
    }
    @Test func everyCutOffCopyGivesNilWithoutACrash() {
        for sample in [ZipSamples.deflated, ZipSamples.stored, ZipSamples.otherName] {
            for length in 0..<sample.count {
                #expect(ZipEntryReader.text(in: sample.prefix(length)) == nil)
            }
        }
    }
    @Test func everySingleByteDamageNeverCrashes() {
        // The answer is nil or the text; the point is that every byte of the directory can be anything.
        for sample in [ZipSamples.deflated, ZipSamples.stored] {
            var d = Array(sample)
            for i in d.indices {
                let keep = d[i]
                d[i] = 0xFF
                _ = ZipEntryReader.text(in: Data(d))
                d[i] = 0
                _ = ZipEntryReader.text(in: Data(d))
                d[i] = keep
            }
        }
    }
    @Test func randomBytesGiveNil() {
        var g = SeededGenerator(seed: 42)
        for _ in 0..<300 {
            let n = Int.random(in: 0...3000, using: &g)
            let d = Data((0..<n).map { _ in UInt8.random(in: 0...255, using: &g) })
            #expect(ZipEntryReader.text(in: d) == nil)
        }
    }
    @Test func randomBytesAfterAValidEndRecordNeverCrash() {
        var g = SeededGenerator(seed: 7)
        let tail = Array(ZipSamples.stored.suffix(22))
        for _ in 0..<300 {
            let n = Int.random(in: 0...500, using: &g)
            var d = (0..<n).map { _ in UInt8.random(in: 0...255, using: &g) }
            d += tail
            _ = ZipEntryReader.text(in: Data(d))
        }
    }
    @Test func aSliceOfBiggerDataIsReadFromItsOwnStart() {
        var big = Data(count: 77)
        big.append(ZipSamples.stored)
        #expect(ZipEntryReader.text(in: big.suffix(from: 77)) == chat)
    }
    @Test func crc32OfKnownText() {
        #expect(ZipEntryReader.crc32(Array("123456789".utf8)) == 0xCBF4_3926)
        #expect(ZipEntryReader.crc32([]) == 0)
    }

    /// Offset of the first central directory header ("PK\u{1}\u{2}").
    private func findCentral(_ d: [UInt8]) -> Int? {
        d.indices.dropLast(3).first { d[$0] == 0x50 && d[$0 + 1] == 0x4B && d[$0 + 2] == 0x01 && d[$0 + 3] == 0x02 }
    }
}

struct SeededGenerator: RandomNumberGenerator {
    var state: UInt64
    init(seed: UInt64) { state = seed &+ 0x9E37_79B9_7F4A_7C15 }
    mutating func next() -> UInt64 {
        state = state &+ 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}


/// Zips made once with /usr/bin/zip from the vector chat (three copies of it, 18 messages) and one other file.
/// `claims6MBZip` is the deflated one with its unpacked size patched to 6 MB in both headers.
enum ZipSamples {
    private static func data(_ b64: String) -> Data { Data(base64Encoded: b64, options: .ignoreUnknownCharacters)! }

    static let deflated: Data = data("""
UEsDBBQAAAAIAAZPiF2nPJKJFQEAAAEFAAAJABwAX2NoYXQudHh0VVQJAAPjhhdr44YXa3V4CwABBPUBAAAEAAAAAO3RvU7DMBQF
4D1PcXYaars/JBYCIRhACLWCSgwVg5vcNobEthwnqBtPwEPyJKTt1JaNtXe7y3eP7pmzpM9FX4x7SCUfSSZw8/SGZ9VqPDaV8hIv
2vcQCkKtA8EVNtgayhMaV1qVUx7ND5AhO0JulcHaNlDOedvSzivVAs42HkvrMSsaX+dqfb3PCSY533J31GLyaajTXnVZIiso+4iU
yZFZs9S+wmINasloszowuGTHkX6+vi9VCKpzcgm2HS7i6f1kNokFE+O421gSszQWPGbs/N2trg5gIQc7+CzlSBMuBhiOxheJxINp
rc6oc4cCukYdNpmtIxN1h/eVwSbe9DiertSKYCsdwh9fPlV1qupU1X+r+gVQSwECHgMUAAAACAAGT4hdpzySiRUBAAABBQAACQAY
AAAAAAABAAAApIEAAAAAX2NoYXQudHh0VVQFAAPjhhdrdXgLAAEE9QEAAAQAAAAAUEsFBgAAAAABAAEATwAAAFgBAAAAAA==
""")

    static let stored: Data = data("""
UEsDBAoAAAAAAAZPiF2nPJKJAQUAAAEFAAAJABwAX2NoYXQudHh0VVQJAAPjhhdr44YXa3V4CwABBPUBAAAEAAAAAFswOC8xMi8y
NiwgOToxNTowMiBBTV0gUmF2aSBLdW1hcjogU2lyLCB0aGUgc2l0ZSBwaG90b3MgYXJlIHVwbG9hZGVkClswOC8xMi8yNiwgOTox
NTo0MCBBTV0gUmF2aSBLdW1hcjogQ2FuIHlvdSBhcHByb3ZlIHRoZSBzbGFiIHBvdXIgZm9yIFRodXJzZGF5PwpbMDgvMTIvMjYs
IDk6MjA6MTEgQU1dIERldiBPd25lcjogV2lsbCBjaGVjawphbmQgY29uZmlybSBieSBldmVuaW5nClswOC8xMi8yNiwgOToyMTow
MCBBTV0gUmF2aSBLdW1hcjog4oCOPGF0dGFjaGVkOiAwMDAwMDAxMi1QSE9UTy0yMDI2LTEyLTA4LTA5LTIxLTAwLmpwZz4KWzA4
LzEyLzI2LCA5OjIyOjMwIEFNXSArOTEgOTgxMjMgNDU2Nzg6IEludm9pY2UgMDA0MiBpcyBzdGlsbCBvcGVuCuKAjlswOC8xMi8y
NiwgOToyMzowMCBQTV0gUmF2aSBLdW1hcjog4oCOaW1hZ2Ugb21pdHRlZApbMDgvMTIvMjYsIDk6MTU6MDIgQU1dIFJhdmkgS3Vt
YXI6IFNpciwgdGhlIHNpdGUgcGhvdG9zIGFyZSB1cGxvYWRlZApbMDgvMTIvMjYsIDk6MTU6NDAgQU1dIFJhdmkgS3VtYXI6IENh
biB5b3UgYXBwcm92ZSB0aGUgc2xhYiBwb3VyIGZvciBUaHVyc2RheT8KWzA4LzEyLzI2LCA5OjIwOjExIEFNXSBEZXYgT3duZXI6
IFdpbGwgY2hlY2sKYW5kIGNvbmZpcm0gYnkgZXZlbmluZwpbMDgvMTIvMjYsIDk6MjE6MDAgQU1dIFJhdmkgS3VtYXI6IOKAjjxh
dHRhY2hlZDogMDAwMDAwMTItUEhPVE8tMjAyNi0xMi0wOC0wOS0yMS0wMC5qcGc+ClswOC8xMi8yNiwgOToyMjozMCBBTV0gKzkx
IDk4MTIzIDQ1Njc4OiBJbnZvaWNlIDAwNDIgaXMgc3RpbGwgb3BlbgrigI5bMDgvMTIvMjYsIDk6MjM6MDAgUE1dIFJhdmkgS3Vt
YXI6IOKAjmltYWdlIG9taXR0ZWQKWzA4LzEyLzI2LCA5OjE1OjAyIEFNXSBSYXZpIEt1bWFyOiBTaXIsIHRoZSBzaXRlIHBob3Rv
cyBhcmUgdXBsb2FkZWQKWzA4LzEyLzI2LCA5OjE1OjQwIEFNXSBSYXZpIEt1bWFyOiBDYW4geW91IGFwcHJvdmUgdGhlIHNsYWIg
cG91ciBmb3IgVGh1cnNkYXk/ClswOC8xMi8yNiwgOToyMDoxMSBBTV0gRGV2IE93bmVyOiBXaWxsIGNoZWNrCmFuZCBjb25maXJt
IGJ5IGV2ZW5pbmcKWzA4LzEyLzI2LCA5OjIxOjAwIEFNXSBSYXZpIEt1bWFyOiDigI48YXR0YWNoZWQ6IDAwMDAwMDEyLVBIT1RP
LTIwMjYtMTItMDgtMDktMjEtMDAuanBnPgpbMDgvMTIvMjYsIDk6MjI6MzAgQU1dICs5MSA5ODEyMyA0NTY3ODogSW52b2ljZSAw
MDQyIGlzIHN0aWxsIG9wZW4K4oCOWzA4LzEyLzI2LCA5OjIzOjAwIFBNXSBSYXZpIEt1bWFyOiDigI5pbWFnZSBvbWl0dGVkClBL
AQIeAwoAAAAAAAZPiF2nPJKJAQUAAAEFAAAJABgAAAAAAAAAAACkgQAAAABfY2hhdC50eHRVVAUAA+OGF2t1eAsAAQT1AQAABAAA
AABQSwUGAAAAAAEAAQBPAAAARAUAAAAA
""")

    static let otherName: Data = data("""
UEsDBAoAAAAAAAZPiF0+11sTGAAAABgAAAAJABwAT3RoZXIudHh0VVQJAAPjhhdr44YXa3V4CwABBPUBAAAEAAAAAEhlbGxvIHRo
ZXJlCnNlY29uZCBsaW5lClBLAQIeAwoAAAAAAAZPiF0+11sTGAAAABgAAAAJABgAAAAAAAAAAACkgQAAAABPdGhlci50eHRVVAUA
A+OGF2t1eAsAAQT1AQAABAAAAABQSwUGAAAAAAEAAQBPAAAAWwAAAAAA
""")

    static let claims6MB: Data = data("""
UEsDBBQAAAAIAAZPiF2nPJKJFQEAAAAAYAAJABwAX2NoYXQudHh0VVQJAAPjhhdr44YXa3V4CwABBPUBAAAEAAAAAO3RvU7DMBQF
4D1PcXYaars/JBYCIRhACLWCSgwVg5vcNobEthwnqBtPwEPyJKTt1JaNtXe7y3eP7pmzpM9FX4x7SCUfSSZw8/SGZ9VqPDaV8hIv
2vcQCkKtA8EVNtgayhMaV1qVUx7ND5AhO0JulcHaNlDOedvSzivVAs42HkvrMSsaX+dqfb3PCSY533J31GLyaajTXnVZIiso+4iU
yZFZs9S+wmINasloszowuGTHkX6+vi9VCKpzcgm2HS7i6f1kNokFE+O421gSszQWPGbs/N2trg5gIQc7+CzlSBMuBhiOxheJxINp
rc6oc4cCukYdNpmtIxN1h/eVwSbe9DiertSKYCsdwh9fPlV1qupU1X+r+gVQSwECHgMUAAAACAAGT4hdpzySiRUBAAAAAGAACQAY
AAAAAAABAAAApIEAAAAAX2NoYXQudHh0VVQFAAPjhhdrdXgLAAEE9QEAAAQAAAAAUEsFBgAAAAABAAEATwAAAFgBAAAAAA==
""")
}
