import Darwin
import Foundation

/// The sign-in callback's listener (docs/CHATGPT.md "iPhone"): a one-shot HTTP listener on a socket bound to
/// 127.0.0.1 only (never another address), port 1455 or, when that is taken, any free port. It answers the first
/// `GET /auth/callback…` with a small page in ACE's colours, hands the request target to `onCallback` and stops.
/// Anything else gets a 404 and it keeps waiting. After 5 minutes with no callback it stops and reports nil.
///
/// A plain BSD socket, as in the spike's probe (`ios/Probes/Loopback`): a Network.framework listener bound the same
/// way took the connection in the simulator but never handed it to the app, so the sheet saw "connection lost".
final class LoopbackListener: @unchecked Sendable {
    static let preferredPort: UInt16 = 1455
    static let lifetime: TimeInterval = 300

    enum Failure: Error { case noPort }

    private let queue = DispatchQueue(label: "com.aasish.ace.chatgpt.loopback")
    private let lock = NSLock()
    // Guarded by `lock`.
    private var fd: Int32 = -1
    private var finished = false
    private var onCallback: (@Sendable (String?) -> Void)?

    /// Binds and starts listening; returns the bound port. `onCallback` runs once, off the main thread, with the
    /// callback's request target, or nil when the listener stopped without one (time limit or `stop()`).
    func start(onCallback: @escaping @Sendable (String?) -> Void) throws -> UInt16 {
        for port in [Self.preferredPort, 0] {
            if let (socket, bound) = Self.bind(port) {
                lock.withLock {
                    fd = socket
                    self.onCallback = onCallback
                }
                queue.async { self.acceptLoop(socket) }
                DispatchQueue.global().asyncAfter(deadline: .now() + Self.lifetime) { self.finish(nil) }
                return bound
            }
        }
        throw Failure.noPort
    }

    /// Stops listening; a callback still waiting is reported as nil.
    func stop() {
        finish(nil)
    }

    private func finish(_ target: String?) {
        let report: (@Sendable (String?) -> Void)? = lock.withLock {
            guard !finished else { return nil }
            finished = true
            if fd >= 0 { close(fd) }
            fd = -1
            defer { onCallback = nil }
            return onCallback
        }
        report?(target)
    }

    /// A listening socket on 127.0.0.1:`port` (0: any free port) and the port it got.
    private static func bind(_ port: UInt16) -> (Int32, UInt16)? {
        let s = socket(AF_INET, SOCK_STREAM, 0)
        guard s >= 0 else { return nil }
        var yes: Int32 = 1
        setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(s, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(s, $0, size) == 0 }
        }
        guard bound, listen(s, 8) == 0 else {
            close(s)
            return nil
        }
        var got = sockaddr_in()
        var gotSize = size
        let named = withUnsafeMutablePointer(to: &got) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(s, $0, &gotSize) == 0 }
        }
        guard named, got.sin_addr.s_addr == inet_addr("127.0.0.1") else {
            close(s)
            return nil
        }
        return (s, UInt16(bigEndian: got.sin_port))
    }

    // MARK: Requests

    /// Runs on `queue` until the socket is closed.
    private func acceptLoop(_ socket: Int32) {
        while true {
            let c = accept(socket, nil, nil)
            if c < 0 {
                if errno == EINTR { continue }
                return
            }
            var yes: Int32 = 1
            setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
            var wait = timeval(tv_sec: 5, tv_usec: 0)
            setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
            let head = Self.readHead(c)
            let requestLine = head.split(separator: "\r\n").first ?? ""
            let parts = requestLine.split(separator: " ")
            let target = parts.count >= 2 ? String(parts[1]) : ""
            let path = target.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
            let done = lock.withLock { finished }
            if !done, parts.first == "GET", path == "/auth/callback" {
                Self.reply(c, status: "200 OK", body: Self.page)
                close(c)
                finish(target)
                return
            }
            Self.reply(c, status: "404 Not Found", body: "Not found")
            close(c)
        }
    }

    /// The request head, up to the blank line (16 KB at most).
    private static func readHead(_ c: Int32) -> String {
        var data = [UInt8]()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while data.count < 16384 {
            let n = read(c, &buffer, buffer.count)
            if n <= 0 { break }
            data.append(contentsOf: buffer[0..<n])
            if let end = data.firstRange(of: [13, 10, 13, 10]) {
                data.removeSubrange(end.upperBound...)
                break
            }
        }
        return String(decoding: data, as: UTF8.self)
    }

    private static func reply(_ c: Int32, status: String, body: String) {
        let bytes = Array(body.utf8)
        let head = "HTTP/1.1 \(status)\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(bytes.count)\r\n"
            + "Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n"
        let all = Array(head.utf8) + bytes
        var sent = 0
        while sent < all.count {
            let n = all.withUnsafeBytes { write(c, $0.baseAddress! + sent, all.count - sent) }
            if n <= 0 { return }
            sent += n
        }
    }

    /// Slate ground, ivory serif, the clay rule.
    static let page = """
    <!doctype html><html lang="en"><head><meta charset="utf-8">\
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>ACE</title>\
    <style>html,body{margin:0;height:100%;background:#141413;color:#FAF9F5}\
    body{display:flex;align-items:center;justify-content:center;font:400 28px/1.2 Newsreader,Georgia,serif}\
    p{margin:0;padding-bottom:14px;border-bottom:1px solid #D97757}</style></head>\
    <body><p>Back to ACE.</p></body></html>
    """
}
