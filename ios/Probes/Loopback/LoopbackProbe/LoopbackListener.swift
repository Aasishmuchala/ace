import Darwin
import Foundation

/// A one-shot HTTP listener on 127.0.0.1 for the sign-in callback. Loopback only: the socket is bound to
/// 127.0.0.1, never to any other address. It answers the first GET to /auth/callback with a short page,
/// hands the query to `onCallback` and stops. Anything else gets a 404 and the listener keeps waiting.
///
/// Test hop: when `forward` is set, a GET to /authorize is passed to `forward` + /api/accounts/authorize with
/// the same query, and the stand-in's 302 is handed back to the sheet unchanged. Only used when the stand-in
/// sits on a port WebKit refuses to load (4190 is on the Fetch standard's blocked-port list).
final class LoopbackListener: @unchecked Sendable {
    var forward: URL?
    /// Short notes for the screen ("get:/authorize", "hop:302", "hop:error …"). Runs off the main thread.
    var onEvent: (@Sendable (String) -> Void)?

    private let queue = DispatchQueue(label: "probe.loopback")
    private let lock = NSLock()
    private var fd: Int32 = -1

    /// Binds 127.0.0.1 on `preferred`, else on any free port. Returns the bound port.
    func start(preferred: UInt16) throws -> UInt16 {
        for port in [preferred, 0] {
            if let bound = bind(port) { return bound }
        }
        throw NSError(domain: "probe.loopback", code: Int(errno), userInfo: [NSLocalizedDescriptionKey: "bind failed (\(errno))"])
    }

    private func bind(_ port: UInt16) -> UInt16? {
        let s = socket(AF_INET, SOCK_STREAM, 0)
        guard s >= 0 else { return nil }
        var yes: Int32 = 1
        setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        let size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let ok = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(s, $0, size) == 0 }
        }
        guard ok, listen(s, 8) == 0 else {
            close(s)
            return nil
        }
        var got = sockaddr_in()
        var gotSize = size
        _ = withUnsafeMutablePointer(to: &got) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(s, $0, &gotSize) }
        }
        lock.withLock { fd = s }
        return UInt16(bigEndian: got.sin_port)
    }

    /// Waits on a background queue for the callback. `onCallback` runs once, off the main thread.
    func run(onCallback: @escaping @Sendable (URLComponents) -> Void) {
        let s = lock.withLock { fd }
        queue.async {
            while true {
                let c = accept(s, nil, nil)
                if c < 0 { return }
                let request = Self.readHead(c)
                let target = request.split(separator: " ").dropFirst().first.map(String.init) ?? ""
                let parts = URLComponents(string: "http://127.0.0.1\(target)")
                self.onEvent?("get:\(parts?.path ?? "?")")
                if request.hasPrefix("GET "), let parts, parts.path == "/authorize", let forward = self.forward {
                    self.onEvent?("hop:" + Self.hop(c, to: forward, query: parts.percentEncodedQuery ?? ""))
                    close(c)
                    continue
                }
                if request.hasPrefix("GET "), let parts, parts.path == "/auth/callback" {
                    Self.reply(c, status: "200 OK", body: "<!doctype html><meta name=viewport content='width=device-width'><title>Signed in</title><p>Signed in. You can return to the app.</p>")
                    close(c)
                    self.stop()
                    onCallback(parts)
                    return
                }
                Self.reply(c, status: "404 Not Found", body: "Not found")
                close(c)
            }
        }
    }

    func stop() {
        lock.withLock {
            if fd >= 0 { close(fd) }
            fd = -1
        }
    }

    /// Asks the stand-in for its authorize answer without following the redirect, and returns that 302.
    @discardableResult
    private static func hop(_ c: Int32, to base: URL, query: String) -> String {
        let url = URL(string: base.absoluteString + "/api/accounts/authorize?" + query)!
        let stop = NoRedirect()
        let session = URLSession(configuration: .ephemeral, delegate: stop, delegateQueue: nil)
        let done = DispatchSemaphore(value: 0)
        let box = LocationBox()
        session.dataTask(with: url) { _, response, error in
            box.value = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Location")
            box.note = error.map { ($0 as NSError).domain + " " + String(($0 as NSError).code) } ?? String((response as? HTTPURLResponse)?.statusCode ?? 0)
            done.signal()
        }.resume()
        _ = done.wait(timeout: .now() + 10)
        session.invalidateAndCancel()
        guard let location = box.value else {
            reply(c, status: "502 Bad Gateway", body: "No answer from the stand-in")
            return "error " + (box.note ?? "timeout")
        }
        let head = "HTTP/1.1 302 Found\r\nLocation: \(location)\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        let all = Array(head.utf8)
        _ = all.withUnsafeBytes { write(c, $0.baseAddress, all.count) }
        return box.note ?? "302"
    }

    private static func readHead(_ c: Int32) -> String {
        var data = [UInt8]()
        var buf = [UInt8](repeating: 0, count: 4096)
        while data.count < 16384 {
            let n = read(c, &buf, buf.count)
            if n <= 0 { break }
            data.append(contentsOf: buf[0..<n])
            if data.count >= 4, data.suffix(4) == [13, 10, 13, 10] { break }
        }
        return String(decoding: data, as: UTF8.self)
    }

    private static func reply(_ c: Int32, status: String, body: String) {
        let bytes = Array(body.utf8)
        let head = "HTTP/1.1 \(status)\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(bytes.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        let all = Array(head.utf8) + bytes
        _ = all.withUnsafeBytes { write(c, $0.baseAddress, all.count) }
    }
}

private final class LocationBox: @unchecked Sendable {
    var value: String?
    var note: String?
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? {
        nil
    }
}
