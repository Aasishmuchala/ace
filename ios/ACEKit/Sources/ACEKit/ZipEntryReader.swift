import Compression
import Foundation

/// Reads one text file out of a zip (the WhatsApp "Export Chat" archive). Pure: no I/O.
/// The zip comes from outside the app, so every offset and length is checked before it is used, the unpacked size is
/// capped, and anything odd (ZIP64, encryption, another method, a bad CRC, a cut-off file) gives nil.
public enum ZipEntryReader {
    /// The most an entry may unpack to.
    public static let maxUnpacked = 5 * 1024 * 1024

    public static func text(in data: Data, named name: String = "_chat.txt") -> String? {
        guard data.count >= 22 else { return nil }
        return data.withUnsafeBytes { read($0, named: name) }
    }

    private struct Entry {
        var name: String
        var flags: Int
        var method: Int
        var crc: UInt32
        var compressed: Int
        var size: Int
        var localOffset: Int
    }

    private static func read(_ b: UnsafeRawBufferPointer, named wanted: String) -> String? {
        let n = b.count
        func u16(_ at: Int) -> Int? {
            guard at >= 0, at <= n - 2 else { return nil }
            return Int(b[at]) | Int(b[at + 1]) << 8
        }
        func u32(_ at: Int) -> Int? {
            guard at >= 0, at <= n - 4 else { return nil }
            return Int(b[at]) | Int(b[at + 1]) << 8 | Int(b[at + 2]) << 16 | Int(b[at + 3]) << 24
        }

        // End of central directory: the last signature in the final 22 + 65535 bytes whose comment fits the file.
        var eocd = -1
        var p = n - 22
        let lowest = max(0, n - 22 - 65535)
        while p >= lowest {
            if u32(p) == 0x0605_4b50, let c = u16(p + 20), p + 22 + c <= n {
                eocd = p
                break
            }
            p -= 1
        }
        guard eocd >= 0,
              let disk = u16(eocd + 4), let cdDisk = u16(eocd + 6),
              let onDisk = u16(eocd + 8), let total = u16(eocd + 10),
              let cdSize = u32(eocd + 12), let cdOffset = u32(eocd + 16),
              disk == 0, cdDisk == 0, onDisk == total,
              total != 0xFFFF, cdSize != 0xFFFF_FFFF, cdOffset != 0xFFFF_FFFF,
              cdOffset <= n, cdSize <= n - cdOffset, cdOffset + cdSize <= eocd
        else { return nil }
        // A ZIP64 locator sits just before the end record.
        if eocd >= 20, u32(eocd - 20) == 0x0706_4b50 { return nil }

        let cdEnd = cdOffset + cdSize
        var exact: Entry?
        var firstTxt: Entry?
        var pos = cdOffset
        for _ in 0..<total {
            guard pos <= cdEnd - 46, u32(pos) == 0x0201_4b50,
                  let flags = u16(pos + 8), let method = u16(pos + 10),
                  let crc = u32(pos + 16), let csize = u32(pos + 20), let usize = u32(pos + 24),
                  let nameLen = u16(pos + 28), let extraLen = u16(pos + 30), let commentLen = u16(pos + 32),
                  let local = u32(pos + 42)
            else { return nil }
            let nameStart = pos + 46
            guard nameLen <= cdEnd - nameStart else { return nil }
            let next = nameStart + nameLen + extraLen + commentLen
            guard next <= cdEnd else { return nil }
            let raw = UnsafeRawBufferPointer(rebasing: b[nameStart..<(nameStart + nameLen)])
            let entryName = String(decoding: raw, as: UTF8.self)
            let e = Entry(name: entryName, flags: flags, method: method, crc: UInt32(truncatingIfNeeded: crc),
                          compressed: csize, size: usize, localOffset: local)
            pos = next
            if entryName.hasSuffix("/") || entryName.hasPrefix("__MACOSX/") { continue }
            let last = entryName.split(separator: "/").last.map(String.init) ?? entryName
            if last.hasPrefix("._") { continue }
            if exact == nil, entryName == wanted || last == wanted { exact = e }
            if firstTxt == nil, entryName.lowercased().hasSuffix(".txt") { firstTxt = e }
        }
        guard let entry = exact ?? firstTxt else { return nil }

        // The chosen entry.
        guard entry.flags & 0x1 == 0, entry.flags & 0x40 == 0,
              entry.method == 0 || entry.method == 8,
              entry.compressed != 0xFFFF_FFFF, entry.size != 0xFFFF_FFFF, entry.localOffset != 0xFFFF_FFFF,
              entry.size <= maxUnpacked, entry.compressed <= n
        else { return nil }
        let lh = entry.localOffset
        guard u32(lh) == 0x0403_4b50, let lName = u16(lh + 26), let lExtra = u16(lh + 28) else { return nil }
        let start = lh + 30 + lName + lExtra
        guard start <= n, entry.compressed <= n - start else { return nil }
        let packed = UnsafeRawBufferPointer(rebasing: b[start..<(start + entry.compressed)])

        var out: [UInt8]
        if entry.method == 0 {
            guard entry.compressed == entry.size else { return nil }
            out = Array(packed)
        } else {
            guard entry.size > 0, entry.compressed > 0, let src = packed.baseAddress else { return entry.size == 0 && entry.crc == 0 ? "" : nil }
            // One byte more than claimed, so a stream longer than its claim is seen as a mismatch.
            out = [UInt8](repeating: 0, count: entry.size + 1)
            let got = out.withUnsafeMutableBufferPointer { dst in
                compression_decode_buffer(dst.baseAddress!, dst.count,
                                          src.assumingMemoryBound(to: UInt8.self), packed.count,
                                          nil, COMPRESSION_ZLIB)
            }
            guard got == entry.size else { return nil }
            out.removeLast()
        }
        guard out.count == entry.size, crc32(out) == entry.crc else { return nil }
        var body = out[...]
        if body.starts(with: [0xEF, 0xBB, 0xBF]) { body = body.dropFirst(3) }
        return String(data: Data(body), encoding: .utf8)
    }

    private static let table: [UInt32] = (0..<256).map { i -> UInt32 in
        var c = UInt32(i)
        for _ in 0..<8 { c = c & 1 == 1 ? 0xEDB8_8320 ^ (c >> 1) : c >> 1 }
        return c
    }

    static func crc32(_ bytes: [UInt8]) -> UInt32 {
        var c: UInt32 = 0xFFFF_FFFF
        for byte in bytes { c = table[Int((c ^ UInt32(byte)) & 0xFF)] ^ (c >> 8) }
        return c ^ 0xFFFF_FFFF
    }
}
