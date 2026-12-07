import ACEKit
import EventKit
import Foundation

/// Reads today's and tomorrow's meeting times (IST) from every calendar and uploads them as busy blocks.
/// Only start, end, all-day, status and his own reply are read from an event; nothing else is touched.
@MainActor
final class EventKitCalendarSource: CalendarSource {
    private let store = EKEventStore()
    private var observer: (any NSObjectProtocol)?
    private var settleTask: Task<Void, Never>?
    private var api: (any ACEAPI)?
    private var isAsking = false
    #if DEBUG
    private var seeded = false
    #endif

    var status: CalendarStatus {
        switch EKEventStore.authorizationStatus(for: .event) {
        case .notDetermined: .notDetermined
        case .restricted, .denied, .writeOnly: .denied
        case .fullAccess: .authorized
        @unknown default: .unavailable
        }
    }

    func sync(_ api: any ACEAPI) async {
        self.api = api
        if status == .notDetermined, !isAsking {
            isAsking = true
            await CalendarPrompt.showLine()
            _ = try? await store.requestFullAccessToEvents()
            isAsking = false
        }
        guard status == .authorized else { return }
        startObserving()
        #if DEBUG
        if !seeded {
            seeded = true
            CalendarSeed.addIfRequested(to: store)
        }
        #endif
        await upload(api)
    }

    /// Sends both days, even an empty one, so blocks the server still holds for a moved meeting are replaced.
    private func upload(_ api: any ACEAPI) async {
        let now = Date()
        let days = [0, 1].map { offset -> CalendarDay in
            let day = CalendarBlocks.istDay(of: now, offsetDays: offset)
            return CalendarDay(day: day, blocks: CalendarBlocks.blocks(for: events(on: day), istDay: day))
        }
        _ = try? await api.putCalendar(days: days)
    }

    private func events(on day: String) -> [CalendarEventTimes] {
        guard let range = CalendarBlocks.istRange(of: day) else { return [] }
        let predicate = store.predicateForEvents(withStart: range.start, end: range.end, calendars: nil)
        return store.events(matching: predicate).map { event in
            CalendarEventTimes(start: event.startDate, end: event.endDate, isAllDay: event.isAllDay,
                               status: Self.status(of: event))
        }
    }

    private static func status(of event: EKEvent) -> CalendarEventStatus {
        if event.status == .canceled { return .cancelled }
        if event.attendees?.contains(where: { $0.isCurrentUser && $0.participantStatus == .declined }) == true {
            return .declined
        }
        return .normal
    }

    private func startObserving() {
        guard observer == nil else { return }
        observer = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store,
                                                          queue: .main) { [weak self] _ in
            Task { @MainActor in self?.storeChanged() }
        }
    }

    /// A burst of changes (a sync from the cloud) settles for 2 seconds, then one upload and one reload request.
    private func storeChanged() {
        settleTask?.cancel()
        settleTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled, let self, let api = self.api, self.status == .authorized else { return }
            await self.upload(api)
            NotificationCenter.default.post(name: .aceNeedsReload, object: nil)
        }
    }
}
