import Foundation
import Testing
@testable import ACEKit

@Suite("CalendarBlocks")
struct CalendarBlocksTests {
    private func date(_ iso: String) -> Date {
        ISO8601DateFormatter().date(from: iso)!
    }

    /// An IST wall-clock time as an instant (IST = UTC+05:30).
    private func ist(_ stamp: String) -> Date { date(stamp + "+05:30") }

    private func event(_ start: String, _ end: String, allDay: Bool = false,
                       status: CalendarEventStatus = .normal) -> CalendarEventTimes {
        CalendarEventTimes(start: ist(start), end: ist(end), isAllDay: allDay, status: status)
    }

    private func pairs(_ blocks: [CalendarDay.Block]) -> [[Int]] { blocks.map { [$0.startMin, $0.endMin] } }

    @Test func morningMeeting() {
        let blocks = CalendarBlocks.blocks(for: [event("2026-12-07T09:40:00", "2026-12-07T13:00:00")],
                                           istDay: "2026-12-07")
        #expect(blocks == [CalendarDay.Block(startMin: 580, endMin: 780)])
    }

    @Test func allDayDropped() {
        let e = event("2026-12-07T00:00:00", "2026-12-08T00:00:00", allDay: true)
        #expect(CalendarBlocks.blocks(for: [e], istDay: "2026-12-07").isEmpty)
    }

    @Test func declinedAndCancelledDropped() {
        let declined = event("2026-12-07T10:00:00", "2026-12-07T11:00:00", status: .declined)
        let cancelled = event("2026-12-07T12:00:00", "2026-12-07T13:00:00", status: .cancelled)
        #expect(CalendarBlocks.blocks(for: [declined, cancelled], istDay: "2026-12-07").isEmpty)
    }

    @Test func crossingMidnightIsClippedOnBothDays() {
        let e = event("2026-12-07T23:00:00", "2026-12-08T01:30:00")
        #expect(pairs(CalendarBlocks.blocks(for: [e], istDay: "2026-12-07")) == [[1380, 1440]])
        #expect(pairs(CalendarBlocks.blocks(for: [e], istDay: "2026-12-08")) == [[0, 90]])
    }

    @Test func otherDayGivesNothing() {
        let e = event("2026-12-09T10:00:00", "2026-12-09T11:00:00")
        #expect(CalendarBlocks.blocks(for: [e], istDay: "2026-12-07").isEmpty)
        #expect(CalendarBlocks.blocks(for: [e], istDay: "2026-12-08").isEmpty)
    }

    @Test func emptyRangeDropped() {
        let e = event("2026-12-07T10:00:00", "2026-12-07T10:00:00")
        #expect(CalendarBlocks.blocks(for: [e], istDay: "2026-12-07").isEmpty)
    }

    @Test func overlapsMergedAndSorted() {
        let events = [
            event("2026-12-07T14:00:00", "2026-12-07T15:00:00"),
            event("2026-12-07T09:00:00", "2026-12-07T10:30:00"),
            event("2026-12-07T10:00:00", "2026-12-07T11:00:00"),
        ]
        #expect(pairs(CalendarBlocks.blocks(for: events, istDay: "2026-12-07")) == [[540, 660], [840, 900]])
    }

    /// The same instants give the same blocks whatever the phone's own zone is.
    @Test func independentOfDeviceTimeZone() {
        let e = event("2026-12-07T09:40:00", "2026-12-07T13:00:00")
        let original = NSTimeZone.default
        defer { NSTimeZone.default = original }
        for name in ["America/Los_Angeles", "Pacific/Auckland", "Asia/Kolkata", "UTC"] {
            NSTimeZone.default = TimeZone(identifier: name)!
            #expect(pairs(CalendarBlocks.blocks(for: [e], istDay: "2026-12-07")) == [[580, 780]], "\(name)")
        }
    }

    @Test func istDayNotDeviceDay() {
        // 2026-12-07 20:00 UTC is 2026-12-08 01:30 IST.
        let instant = date("2026-12-07T20:00:00Z")
        #expect(CalendarBlocks.istDay(of: instant) == "2026-12-08")
        #expect(CalendarBlocks.istDay(of: instant, offsetDays: 1) == "2026-12-09")
    }
}
