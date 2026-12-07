import Foundation

/// How an event counts toward busy time. The EventKit source maps its own values onto these.
public enum CalendarEventStatus: Sendable, Hashable {
    case normal
    /// The event itself is cancelled.
    case cancelled
    /// He declined the invitation.
    case declined
}

/// The only facts about an event that ever leave the phone: when, all-day or not, and its status.
public struct CalendarEventTimes: Sendable, Hashable {
    public var start: Date
    public var end: Date
    public var isAllDay: Bool
    public var status: CalendarEventStatus

    public init(start: Date, end: Date, isAllDay: Bool, status: CalendarEventStatus = .normal) {
        self.start = start
        self.end = end
        self.isAllDay = isAllDay
        self.status = status
    }
}

/// Turns events into the `{start_min, end_min}` blocks `PUT /api/calendar` takes.
/// Everything is computed in `Asia/Kolkata` (fixed UTC+05:30), whatever time zone the phone is in.
public enum CalendarBlocks {
    /// IST has no daylight saving, so a fixed offset is exact.
    public static let istOffsetSeconds = 19_800

    private static var ist: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: istOffsetSeconds)!
        return calendar
    }

    /// The IST date (`YYYY-MM-DD`) of an instant, shifted by `offsetDays` days.
    public static func istDay(of date: Date, offsetDays: Int = 0) -> String {
        let calendar = ist
        let start = calendar.startOfDay(for: date)
        let shifted = calendar.date(byAdding: .day, value: offsetDays, to: start) ?? start
        let c = calendar.dateComponents([.year, .month, .day], from: shifted)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// IST midnight at the start of `day` (`YYYY-MM-DD`), or nil if the string is not a date.
    public static func istMidnight(of day: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return ist.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    /// The `[istMidnight, next istMidnight)` range of `day`, for fetching events.
    public static func istRange(of day: String) -> (start: Date, end: Date)? {
        guard let start = istMidnight(of: day),
              let end = ist.date(byAdding: .day, value: 1, to: start) else { return nil }
        return (start, end)
    }

    /// Busy blocks for one IST day: all-day, cancelled and declined events are skipped, the rest are
    /// clipped to 0...1440 minutes from IST midnight, empty ranges are dropped, and overlapping or touching
    /// blocks are merged. The result is sorted by start. (The server merges too; merging here keeps the upload small.)
    public static func blocks(for events: [CalendarEventTimes], istDay day: String) -> [CalendarDay.Block] {
        guard let range = istRange(of: day) else { return [] }
        var raw: [(Int, Int)] = []
        for event in events where !event.isAllDay && event.status == .normal {
            let startMin = minutes(from: range.start, to: event.start)
            let endMin = minutes(from: range.start, to: event.end)
            let lo = min(max(startMin, 0), 1440)
            let hi = min(max(endMin, 0), 1440)
            if hi > lo { raw.append((lo, hi)) }
        }
        raw.sort { $0.0 != $1.0 ? $0.0 < $1.0 : $0.1 < $1.1 }
        var merged: [(Int, Int)] = []
        for block in raw {
            if let last = merged.last, block.0 <= last.1 {
                merged[merged.count - 1].1 = max(last.1, block.1)
            } else {
                merged.append(block)
            }
        }
        return merged.map { CalendarDay.Block(startMin: $0.0, endMin: $0.1) }
    }

    /// Whole minutes between two instants (start rounds down, so a 09:40:30 start is minute 580).
    private static func minutes(from origin: Date, to date: Date) -> Int {
        Int((date.timeIntervalSince(origin) / 60).rounded(.down))
    }
}
