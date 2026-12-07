#if DEBUG
import ACEKit
import EventKit
import Foundation

/// Debug builds only: `-ACECalendarSeed 10:00-11:00` puts one event today (IST wall time) in the simulator's
/// default calendar before the first upload, for the live check. Replaces its own earlier copy.
enum CalendarSeed {
    private static let title = "ACE seed"

    static func addIfRequested(to store: EKEventStore) {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-ACECalendarSeed"), i + 1 < args.count else { return }
        let parts = args[i + 1].split(separator: "-").map { $0.split(separator: ":").compactMap { Int($0) } }
        guard parts.count == 2, parts[0].count == 2, parts[1].count == 2,
              let calendar = store.defaultCalendarForNewEvents else { return }
        let day = CalendarBlocks.istDay(of: Date())
        guard let range = CalendarBlocks.istRange(of: day) else { return }
        let old = store.events(matching: store.predicateForEvents(withStart: range.start, end: range.end, calendars: nil))
        for event in old where event.title == title { try? store.remove(event, span: .thisEvent, commit: false) }
        let event = EKEvent(eventStore: store)
        event.calendar = calendar
        event.title = title
        event.startDate = range.start.addingTimeInterval(Double(parts[0][0] * 60 + parts[0][1]) * 60)
        event.endDate = range.start.addingTimeInterval(Double(parts[1][0] * 60 + parts[1][1]) * 60)
        try? store.save(event, span: .thisEvent, commit: false)
        try? store.commit()
    }
}
#endif
