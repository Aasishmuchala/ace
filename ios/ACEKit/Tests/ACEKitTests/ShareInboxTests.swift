import Foundation
import Testing
@testable import ACEKit

@Suite struct ShareInboxTests {
    private func tempDir() throws -> URL {
        let d = FileManager.default.temporaryDirectory.appendingPathComponent("inbox-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }
    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    @Test func sharedIsNilWithoutContainer() { #expect(ShareInbox.shared == nil) }

    @Test func drainEmptyDirectory() throws {
        #expect(try ShareInbox(directory: tempDir()).drain().isEmpty)
    }
    @Test func appendThenDrain() throws {
        let dir = try tempDir()
        let inbox = ShareInbox(directory: dir)
        try inbox.append(title: "one", now: t0)
        try inbox.append(title: "two", now: t0.addingTimeInterval(5))
        let got = try inbox.drain()
        #expect(got.map(\.title) == ["one", "two"])
        #expect(got[1].createdAt.timeIntervalSince(t0) == 5)
        #expect(Set(got.map(\.id)).count == 2)
    }
    @Test func drainEmptiesTheFile() throws {
        let dir = try tempDir()
        let inbox = ShareInbox(directory: dir)
        try inbox.append(title: "x", now: t0)
        _ = try inbox.drain()
        #expect(!FileManager.default.fileExists(atPath: dir.appendingPathComponent("inbox.jsonl").path))
        #expect(try inbox.drain().isEmpty)
        try inbox.append(title: "y", now: t0)
        #expect(try inbox.drain().map(\.title) == ["y"])
    }
    @Test func oneJSONObjectPerLine() throws {
        let dir = try tempDir()
        let inbox = ShareInbox(directory: dir)
        try inbox.append(title: "a\nb \"q\" é", now: t0)
        try inbox.append(title: "c", now: t0)
        let text = try String(contentsOf: dir.appendingPathComponent("inbox.jsonl"), encoding: .utf8)
        let lines = text.split(separator: "\n")
        #expect(lines.count == 2)
        #expect(text.hasSuffix("\n"))
        let obj = try #require(JSONSerialization.jsonObject(with: Data(lines[0].utf8)) as? [String: Any])
        #expect(Set(obj.keys) == ["id", "title", "created_at"])
        #expect(obj["title"] as? String == "a\nb \"q\" é")
        #expect(obj["created_at"] as? String == "2027-01-15T08:00:00.000Z")
    }
    @Test func skipsBrokenLines() throws {
        let dir = try tempDir()
        let inbox = ShareInbox(directory: dir)
        try inbox.append(title: "good1", now: t0)
        let f = try FileHandle(forWritingTo: dir.appendingPathComponent("inbox.jsonl"))
        try f.seekToEnd()
        try f.write(contentsOf: Data("not json\n{\"id\":1}\n\n{\"title\":\"x\"}\n".utf8))
        try f.close()
        try inbox.append(title: "good2", now: t0)
        #expect(try inbox.drain().map(\.title) == ["good1", "good2"])
    }
    @Test func truncatedLastLineIsSkipped() throws {
        let dir = try tempDir()
        let inbox = ShareInbox(directory: dir)
        try inbox.append(title: "ok", now: t0)
        let f = try FileHandle(forWritingTo: dir.appendingPathComponent("inbox.jsonl"))
        try f.seekToEnd()
        try f.write(contentsOf: Data("{\"id\":\"z\",\"tit".utf8))
        try f.close()
        #expect(try inbox.drain().map(\.title) == ["ok"])
    }
    @Test func capKeepsNewest50() throws {
        let inbox = ShareInbox(directory: try tempDir())
        for i in 1...60 { try inbox.append(title: "t\(i)", now: t0.addingTimeInterval(Double(i))) }
        let got = try inbox.drain()
        #expect(got.count == 50)
        #expect(got.first?.title == "t11")
        #expect(got.last?.title == "t60")
    }
    @Test func exactly50Kept() throws {
        let inbox = ShareInbox(directory: try tempDir())
        for i in 1...50 { try inbox.append(title: "t\(i)", now: t0) }
        #expect(try inbox.drain().count == 50)
    }
    @Test func concurrentAppendsAndDrainsLoseNothing() async throws {
        let dir = try tempDir()
        let inbox = ShareInbox(directory: dir)
        let total = 40
        let collected = await withTaskGroup(of: [String].self) { group in
            group.addTask {
                for i in 0..<total { try? inbox.append(title: "n\(i)", now: Date()) }
                return []
            }
            group.addTask {
                var got: [String] = []
                for _ in 0..<30 { got += ((try? inbox.drain()) ?? []).map(\.title) }
                return got
            }
            var all: [String] = []
            for await part in group { all += part }
            return all
        }
        let rest = try inbox.drain().map(\.title)
        let all = collected + rest
        #expect(Set(all).count == total)
        #expect(all.count == total)
    }
    @Test func leftoverFromAStoppedDrainIsTakenFirst() throws {
        let dir = try tempDir()
        let inbox = ShareInbox(directory: dir)
        try inbox.append(title: "old", now: t0)
        try FileManager.default.moveItem(at: dir.appendingPathComponent("inbox.jsonl"),
                                         to: dir.appendingPathComponent("inbox.draining.crashed"))
        try inbox.append(title: "new", now: t0)
        #expect(try inbox.drain().map(\.title) == ["old", "new"])
        #expect(try inbox.drain().isEmpty)
    }
    @Test func entryRoundTrip() throws {
        let e = ShareInbox.Entry(id: "abc", title: "T", createdAt: t0)
        let back = try ACEJSON.decoder().decode(ShareInbox.Entry.self, from: ACEJSON.encoder().encode(e))
        #expect(back == e)
    }

    // MARK: Stage 8: chats and long texts

    @Test func aLineWithNoKindIsAnItem() throws {
        let line = #"{"id":"old1","title":"from before","created_at":"2027-01-15T08:00:00.000Z"}"#
        let e = try ACEJSON.decoder().decode(ShareInbox.Entry.self, from: Data(line.utf8))
        #expect(e.kind == .item)
        #expect(e.text == nil)
        #expect(e.title == "from before")
    }
    @Test func anOldFileDrainsAsItems() throws {
        let dir = try tempDir()
        let line = #"{"id":"a","title":"one","created_at":"2027-01-15T08:00:00.000Z"}"# + "\n"
        try Data(line.utf8).write(to: dir.appendingPathComponent("inbox.jsonl"))
        let got = try ShareInbox(directory: dir).drain(now: t0)
        #expect(got.map(\.title) == ["one"])
        #expect(got[0].kind == .item)
    }
    @Test func anUnknownKindIsReadAsAnItem() throws {
        let line = #"{"id":"a","title":"t","kind":"future","created_at":"2027-01-15T08:00:00.000Z"}"#
        #expect(try ACEJSON.decoder().decode(ShareInbox.Entry.self, from: Data(line.utf8)).kind == .item)
    }
    @Test func anItemStillEncodesWithoutKindOrText() throws {
        let data = try ACEJSON.encoder().encode(ShareInbox.Entry(id: "a", title: "t", createdAt: t0))
        let obj = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(Set(obj.keys) == ["id", "title", "created_at"])
    }
    @Test func aChatLineHasKindAndText() throws {
        let dir = try tempDir()
        let inbox = ShareInbox(directory: dir)
        try inbox.append(chat: "Site Team", text: "8 Dec 09:15 A: hi\n8 Dec 09:16 B: yes", now: t0)
        let text = try String(contentsOf: dir.appendingPathComponent("inbox.jsonl"), encoding: .utf8)
        let lines = text.split(separator: "\n")
        #expect(lines.count == 1)
        let obj = try #require(JSONSerialization.jsonObject(with: Data(lines[0].utf8)) as? [String: Any])
        #expect(Set(obj.keys) == ["id", "title", "created_at", "kind", "text"])
        #expect(obj["kind"] as? String == "whatsapp")
        #expect(obj["text"] as? String == "8 Dec 09:15 A: hi\n8 Dec 09:16 B: yes")
        #expect(obj["created_at"] as? String == "2027-01-15T08:00:00.000Z")
    }
    @Test func aChatRoundTripsThroughDrain() throws {
        let inbox = ShareInbox(directory: try tempDir())
        try inbox.append(chat: "Site Team", text: "body", now: t0)
        let got = try inbox.drain(now: t0)
        #expect(got.count == 1)
        #expect(got[0].kind == .whatsapp)
        #expect(got[0].title == "Site Team")
        #expect(got[0].text == "body")
    }
    @Test func aLongTextKindIsKept() throws {
        let inbox = ShareInbox(directory: try tempDir())
        try inbox.append(chat: "A note", text: "long", from: .text, now: t0)
        #expect(try inbox.drain(now: t0).first?.kind == .text)
    }
    @Test func anItemCannotBeFiledAsAChat() throws {
        let inbox = ShareInbox(directory: try tempDir())
        #expect(throws: (any Error).self) { try inbox.append(chat: "x", text: "y", from: .item, now: t0) }
    }
    @Test func titleAndTextAreCut() throws {
        let inbox = ShareInbox(directory: try tempDir())
        try inbox.append(chat: String(repeating: "t", count: 300), text: String(repeating: "x", count: 20_000), now: t0)
        let e = try #require(inbox.drain(now: t0).first)
        #expect(e.title.count == 80)
        #expect(e.text?.count == 12_000)
    }
    @Test func atMostFiveChatsWaitAndTheOldestIsDropped() throws {
        let inbox = ShareInbox(directory: try tempDir())
        for i in 1...7 { try inbox.append(chat: "c\(i)", text: "t\(i)", now: t0.addingTimeInterval(Double(i))) }
        let got = try inbox.drain(now: t0.addingTimeInterval(10))
        #expect(got.map(\.title) == ["c3", "c4", "c5", "c6", "c7"])
    }
    @Test func droppingAChatLeavesItemsAlone() throws {
        let inbox = ShareInbox(directory: try tempDir())
        try inbox.append(title: "item1", now: t0)
        for i in 1...6 {
            try inbox.append(chat: "c\(i)", text: "t", now: t0.addingTimeInterval(Double(i)))
            try inbox.append(title: "item\(i + 1)", now: t0.addingTimeInterval(Double(i)))
        }
        let got = try inbox.drain(now: t0.addingTimeInterval(10))
        #expect(got.filter { $0.kind == .item }.count == 7)
        #expect(got.filter { $0.kind != .item }.map(\.title) == ["c2", "c3", "c4", "c5", "c6"])
        #expect(got.first?.title == "item1")
    }
    @Test func aChatOlderThanSevenDaysIsDroppedOnDrain() throws {
        let inbox = ShareInbox(directory: try tempDir())
        try inbox.append(chat: "stale", text: "t", now: t0)
        try inbox.append(chat: "fresh", text: "t", now: t0.addingTimeInterval(6 * 24 * 3600))
        let got = try inbox.drain(now: t0.addingTimeInterval(8 * 24 * 3600))
        #expect(got.map(\.title) == ["fresh"])
    }
    @Test func aChatOfExactlySevenDaysStays() throws {
        let inbox = ShareInbox(directory: try tempDir())
        try inbox.append(chat: "edge", text: "t", now: t0)
        #expect(try inbox.drain(now: t0.addingTimeInterval(7 * 24 * 3600)).count == 1)
    }
    @Test func anOldItemIsNeverDropped() throws {
        let inbox = ShareInbox(directory: try tempDir())
        try inbox.append(title: "old item", now: t0)
        #expect(try inbox.drain(now: t0.addingTimeInterval(400 * 24 * 3600)).map(\.title) == ["old item"])
    }
    @Test func drainKeepsOnlyTheNewestFiveChatsEvenFromLeftoverFiles() throws {
        let dir = try tempDir()
        let inbox = ShareInbox(directory: dir)
        try inbox.append(chat: "a", text: "t", now: t0)
        try FileManager.default.moveItem(at: dir.appendingPathComponent("inbox.jsonl"),
                                         to: dir.appendingPathComponent("inbox.draining.crashed"))
        for n in ["b", "c", "d", "e", "f"] { try inbox.append(chat: n, text: "t", now: t0) }
        #expect(try inbox.drain(now: t0).map(\.title) == ["b", "c", "d", "e", "f"])
    }
    @Test func chatEntryRoundTrip() throws {
        let e = ShareInbox.Entry(id: "abc", title: "T", createdAt: t0, kind: .whatsapp, text: "line\nline")
        let back = try ACEJSON.decoder().decode(ShareInbox.Entry.self, from: ACEJSON.encoder().encode(e))
        #expect(back == e)
    }
}
