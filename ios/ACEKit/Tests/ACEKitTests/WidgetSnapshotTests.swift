import Foundation
import Testing
@testable import ACEKit

@Suite struct WidgetSnapshotTests {
    private func tempDir() throws -> URL {
        let d = FileManager.default.temporaryDirectory.appendingPathComponent("snap-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }
    // 2026-12-07 10:00 IST
    private let now = Date(timeIntervalSince1970: 1_796_617_800)

    @Test func fromDesignFixture() throws {
        let s = try Fixtures.designState()
        let snap = WidgetSnapshot.from(s, now: now)
        #expect(snap.today == "2026-12-07")
        #expect(snap.count == 3)
        #expect(snap.countCaption == "need you\ntoday")
        #expect(snap.progressLabel == "0 of 3 done")
        #expect(snap.items.map(\.numberLabel) == ["01", "02", "03"])
        #expect(snap.items[0].title == "Approve the final cut")
        #expect(snap.items.allSatisfy { !$0.done })
        #expect(snap.writtenAt == now)
    }
    @Test func doneFlagCarried() throws {
        var s = try Fixtures.designState()
        s.todayScreen.items[1].done = true
        #expect(WidgetSnapshot.from(s, now: now).items.map(\.done) == [false, true, false])
    }
    @Test func freshOnSameISTDate() throws {
        let snap = WidgetSnapshot.from(try Fixtures.designState(), now: now)
        #expect(snap.isFresh(now: now))
        #expect(snap.isFresh(now: now.addingTimeInterval(3 * 3600)))
    }
    @Test func staleNextISTDay() throws {
        let snap = WidgetSnapshot.from(try Fixtures.designState(), now: now)
        #expect(!snap.isFresh(now: now.addingTimeInterval(14 * 3600)))
        #expect(!snap.isFresh(now: now.addingTimeInterval(-11 * 3600)))
    }
    @Test func freshUsesISTNotUTC() throws {
        var snap = WidgetSnapshot.from(try Fixtures.designState(), now: now)
        snap.today = "2026-12-08"
        // 2026-12-07 19:30 UTC is already 2026-12-08 01:00 IST
        let late = Date(timeIntervalSince1970: 1_796_617_800 + 15 * 3600)
        #expect(snap.isFresh(now: late))
    }
    @Test func writeThenRead() throws {
        let dir = try tempDir()
        let snap = WidgetSnapshot.from(try Fixtures.designState(), now: now)
        try snap.write(to: dir)
        #expect(WidgetSnapshot.read(from: dir) == snap)
    }
    @Test func readMissingIsNil() throws { #expect(WidgetSnapshot.read(from: try tempDir()) == nil) }
    @Test func readGarbageIsNil() throws {
        let dir = try tempDir()
        try Data("{nope".utf8).write(to: dir.appendingPathComponent("snapshot.json"))
        #expect(WidgetSnapshot.read(from: dir) == nil)
    }
    @Test func writeReplacesAndLeavesNoTempFile() throws {
        let dir = try tempDir()
        var snap = WidgetSnapshot.from(try Fixtures.designState(), now: now)
        try snap.write(to: dir)
        snap.count = 9
        try snap.write(to: dir)
        #expect(WidgetSnapshot.read(from: dir)?.count == 9)
        #expect(try FileManager.default.contentsOfDirectory(atPath: dir.path) == ["snapshot.json"])
    }
    @Test func jsonKeysAreSnakeCase() throws {
        let dir = try tempDir()
        try WidgetSnapshot.from(try Fixtures.designState(), now: now).write(to: dir)
        let data = try Data(contentsOf: dir.appendingPathComponent("snapshot.json"))
        let obj = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(Set(obj.keys) == ["today", "count", "count_caption", "progress_label", "items", "written_at"])
        let item = try #require((obj["items"] as? [[String: Any]])?.first)
        #expect(Set(item.keys) == ["number_label", "title", "done"])
        #expect(obj["written_at"] as? String == "2026-12-07T04:30:00.000Z")
    }
}
