import ACEKit
import Foundation

/// Sends one relay step to OpenAI: `POST {apiBase}/v1/responses` with the server's body bytes unchanged and his
/// access token, then reads the event stream until its last event (contract 4.14). The address is the app's own
/// constant (`ChatGPTConfig`); nothing from the server or the body chooses where the token goes, and a redirect is
/// never followed. It never retries: the relay decides what happens next.
struct OpenAITransport: ModelTransport {
    static let timeLimit: TimeInterval = 90
    /// An error body is read up to this many bytes (only its `error.code` is used).
    static let errorBodyLimit = 65_536

    let responsesURL: URL
    let http: URLSession

    init(config: ChatGPTConfig, http: URLSession) {
        self.responsesURL = config.responsesURL
        self.http = http
    }

    func run(body: String, token: String) async -> ModelRun {
        var request = URLRequest(url: responsesURL)
        request.httpMethod = "POST"
        request.httpBody = Data(body.utf8)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.timeoutInterval = Self.timeLimit

        let bytes: URLSession.AsyncBytes
        let status: Int
        do {
            let (stream, response) = try await http.bytes(for: request)
            bytes = stream
            status = (response as? HTTPURLResponse)?.statusCode ?? 0
        } catch {
            return .cut
        }

        guard status == 200 else {
            var data = Data()
            do {
                for try await byte in bytes {
                    data.append(byte)
                    if data.count >= Self.errorBodyLimit { break }
                }
            } catch {}
            return .http(status: status, body: String(decoding: data, as: UTF8.self))
        }

        var reader = ChatGPTStreamReader()
        var line = Data()
        do {
            for try await byte in bytes {
                line.append(byte)
                guard byte == 0x0A else { continue }
                if let last = reader.feed(line) { return .event(last) }
                line.removeAll(keepingCapacity: true)
            }
            if !line.isEmpty, let last = reader.feed(line) { return .event(last) }
        } catch {}
        return reader.run
    }

    /// The session every ChatGPT request uses: ephemeral, no cache, no cookies, no stored credentials, 90 seconds at
    /// most, and redirects refused.
    static func makeSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCredentialStorage = nil
        configuration.timeoutIntervalForRequest = timeLimit
        configuration.timeoutIntervalForResource = timeLimit
        return URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }
}

/// A redirect answer comes back as it is instead of being followed with the token.
private final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? {
        nil
    }
}
