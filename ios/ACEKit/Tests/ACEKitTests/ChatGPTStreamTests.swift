import Foundation
import Testing
@testable import ACEKit

@Suite("ChatGPT stream")
struct ChatGPTStreamTests {
    func feedAll(_ text: String, chunk: Int? = nil) -> [SSEEvent] {
        var p = SSEParser()
        let bytes = Array(text.utf8)
        guard let chunk else { return p.feed(Data(bytes)) }
        var out: [SSEEvent] = []
        var i = 0
        while i < bytes.count {
            out += p.feed(Data(bytes[i..<min(i + chunk, bytes.count)]))
            i += chunk
        }
        return out
    }

    @Test func oneEvent() {
        #expect(feedAll("event: a\ndata: {\"x\":1}\n\n") == [SSEEvent(event: "a", data: "{\"x\":1}")])
    }

    @Test func crlfEndings() {
        #expect(feedAll("event: a\r\ndata: 1\r\n\r\nevent: b\r\ndata: 2\r\n\r\n")
                == [SSEEvent(event: "a", data: "1"), SSEEvent(event: "b", data: "2")])
    }

    @Test func dataLinesJoinWithNewline() {
        #expect(feedAll("data: a\ndata: b\ndata:c\n\n") == [SSEEvent(event: nil, data: "a\nb\nc")])
    }

    @Test func commentsAreIgnored() {
        #expect(feedAll(": keep-alive\ndata: 1\n: more\n\n") == [SSEEvent(event: nil, data: "1")])
        #expect(feedAll(": only a comment\n\n").isEmpty)
    }

    @Test func eventWithoutDataIsDropped() {
        #expect(feedAll("event: ping\n\ndata: 1\n\n") == [SSEEvent(event: nil, data: "1")])
    }

    @Test func nameDoesNotLeakIntoTheNextEvent() {
        #expect(feedAll("event: a\ndata: 1\n\ndata: 2\n\n") == [SSEEvent(event: "a", data: "1"), SSEEvent(event: nil, data: "2")])
    }

    @Test func incompleteEventWaits() {
        var p = SSEParser()
        #expect(p.feed(Data("event: a\ndata: 1".utf8)).isEmpty)
        #expect(p.feed(Data("\n".utf8)).isEmpty)
        #expect(p.feed(Data("\n".utf8)) == [SSEEvent(event: "a", data: "1")])
    }

    @Test func byteByByteGivesTheSameEvents() {
        let text = "event: a\r\ndata: {\"t\":\"héllo 😀\"}\r\n\r\n: c\ndata: x\ndata: y\n\n"
        #expect(feedAll(text, chunk: 1) == feedAll(text))
        #expect(feedAll(text, chunk: 1).count == 2)
        for n in 2...7 { #expect(feedAll(text, chunk: n) == feedAll(text)) }
    }

    @Test func chunkCutInsideAUTF8Character() {
        var p = SSEParser()
        let bytes = Array("data: 😀é\n\n".utf8)
        #expect(p.feed(Data(bytes[0..<8])).isEmpty)
        #expect(p.feed(Data(bytes[8...])) == [SSEEvent(event: nil, data: "😀é")])
    }

    @Test func valueKeepsInnerSpacesAndDropsOneLeadingSpace() {
        #expect(feedAll("data:  two\n\n") == [SSEEvent(event: nil, data: " two")])
        #expect(feedAll("data:\n\n") == [SSEEvent(event: nil, data: "")])
        #expect(feedAll("data\n\n") == [SSEEvent(event: nil, data: "")])
    }

    @Test func unknownFieldsAreIgnored() {
        #expect(feedAll("id: 5\nretry: 10\ndata: 1\n\n") == [SSEEvent(event: nil, data: "1")])
    }

    @Test func manyEventsInOneChunk() {
        #expect(feedAll("data: 1\n\ndata: 2\n\ndata: 3\n\n").map(\.data) == ["1", "2", "3"])
    }

    @Test func lastEventTypes() {
        for type in ["response.completed", "response.failed", "response.incomplete", "error"] {
            #expect(ChatGPTStreamReader.isLast(#"{"type":"\#(type)"}"#))
        }
        for text in [#"{"type":"response.output_text.delta"}"#, #"{"type":"response.created"}"#, "[DONE]", "{}", "",
                     #"{"type":5}"#, #"[1]"#] {
            #expect(!ChatGPTStreamReader.isLast(text))
        }
    }

    @Test func readerReturnsTheLastEventOnce() {
        var r = ChatGPTStreamReader()
        #expect(r.feed(Data("data: {\"type\":\"response.created\"}\n\n".utf8)) == nil)
        #expect(r.run == .cut)
        let done = #"{"type":"response.completed","response":{"status":"completed"}}"#
        #expect(r.feed(Data("data: \(done)\n\n".utf8)) == done)
        #expect(r.run == .event(done))
        r.feed(Data("data: {\"type\":\"error\"}\n\n".utf8))
        #expect(r.last == done)
    }

    @Test func readerHandlesAStreamCutBeforeTheLastEvent() {
        var r = ChatGPTStreamReader()
        r.feed(Data("data: {\"type\":\"response.completed\"".utf8))
        #expect(r.last == nil)
        #expect(r.run == .cut)
    }

    @Test func readerKeepsMultiLineDataAsOneText() {
        var r = ChatGPTStreamReader()
        r.feed(Data("data: {\"type\":\ndata: \"error\"}\n\n".utf8))
        #expect(r.last == "{\"type\":\n\"error\"}")
    }

    @Test func readerFindsTheFailedEventWithItsCode() {
        var r = ChatGPTStreamReader()
        let failed = #"{"type":"response.failed","response":{"status":"failed","error":{"code":"subscription_sharing_usage_limit_exceeded"}}}"#
        r.feed(Data("event: response.failed\ndata: \(failed)\n\n".utf8))
        #expect(r.run == .event(failed))
    }
}
