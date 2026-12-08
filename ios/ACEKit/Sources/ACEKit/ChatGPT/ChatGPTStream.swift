import Foundation

// The model's stream: server-sent events, cut anywhere, and the one event the relay hands back.

public struct SSEEvent: Sendable, Hashable {
    public var event: String?
    public var data: String

    public init(event: String?, data: String) {
        self.event = event
        self.data = data
    }
}

/// Reads server-sent events from chunks of any size. Lines end at `\n` or `\r\n`; an event ends at a blank line;
/// several `data:` lines join with "\n"; a line that starts with ":" is ignored. Bytes are decoded one whole line at
/// a time, so a chunk may end inside a UTF-8 character.
public struct SSEParser: Sendable {
    private var buffer = Data()
    private var eventName: String?
    private var dataLines: [String] = []
    private var hasData = false

    public init() {}

    public mutating func feed(_ data: Data) -> [SSEEvent] {
        buffer.append(data)
        var events: [SSEEvent] = []
        while let newline = buffer.firstIndex(of: 0x0A) {
            var lineBytes = buffer[buffer.startIndex..<newline]
            buffer = Data(buffer[buffer.index(after: newline)...])
            if lineBytes.last == 0x0D { lineBytes = lineBytes.dropLast() }
            let line = String(decoding: lineBytes, as: UTF8.self)
            if line.isEmpty {
                if hasData { events.append(SSEEvent(event: eventName, data: dataLines.joined(separator: "\n"))) }
                eventName = nil
                dataLines = []
                hasData = false
            } else if !line.hasPrefix(":") {
                let name: String
                var value: String
                if let colon = line.firstIndex(of: ":") {
                    name = String(line[..<colon])
                    value = String(line[line.index(after: colon)...])
                    if value.hasPrefix(" ") { value.removeFirst() }
                } else {
                    name = line
                    value = ""
                }
                if name == "event" {
                    eventName = value
                } else if name == "data" {
                    dataLines.append(value)
                    hasData = true
                }
            }
        }
        return events
    }
}

/// How one model request ended, as the relay sees it.
public enum ModelRun: Sendable, Hashable {
    /// The data text of the stream's last event (`response.completed`, `response.failed`, `response.incomplete`
    /// or `error`).
    case event(String)
    /// The request failed before a stream: the status and the raw body text.
    case http(status: Int, body: String)
    /// The stream ended or broke without a last event.
    case cut
}

/// Finds the last event in a stream: feed it the bytes as they come.
public struct ChatGPTStreamReader: Sendable {
    private var parser = SSEParser()
    /// The data text of the last event once it has arrived.
    public private(set) var last: String?

    public init() {}

    /// Feeds a chunk; returns the last event's data the moment it completes (and ignores everything after it).
    @discardableResult
    public mutating func feed(_ data: Data) -> String? {
        for event in parser.feed(data) where last == nil {
            if Self.isLast(event.data) { last = event.data }
        }
        return last
    }

    /// What the finished stream amounts to.
    public var run: ModelRun { last.map(ModelRun.event) ?? .cut }

    /// True when the JSON `type` is `response.completed`, `response.failed`, `response.incomplete` or `error`.
    public static func isLast(_ data: String) -> Bool {
        guard let object = try? JSONSerialization.jsonObject(with: Data(data.utf8)) as? [String: Any],
              let type = object["type"] as? String else { return false }
        return ["response.completed", "response.failed", "response.incomplete", "error"].contains(type)
    }
}
