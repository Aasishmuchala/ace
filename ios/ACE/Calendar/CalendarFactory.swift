import ACEKit
import Foundation

// T23 replaces this with an EventKit source behind `CalendarSource` (App/Protocols.swift).

/// The calendar source `AppModel.load()` syncs before each state fetch. Default: does nothing.
@MainActor
func makeCalendarSource() -> any CalendarSource {
    NoCalendarSource()
}

@MainActor
final class NoCalendarSource: CalendarSource {
    var status: CalendarStatus { .unavailable }

    func sync(_ api: any ACEAPI) async {}
}
