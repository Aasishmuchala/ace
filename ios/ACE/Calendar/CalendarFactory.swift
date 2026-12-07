import ACEKit
import Foundation

/// The calendar source `AppModel.load()` syncs before each state fetch. Fixture mode (`-ACEFixture`, every UI
/// test) gets a source that does nothing and never shows a permission prompt; otherwise EventKit.
/// `-ACENoCalendar` does the same against a live server: the demo and the live-local UI test use it, so the
/// simulator's empty calendar never replaces the sample day's meetings.
@MainActor
func makeCalendarSource() -> any CalendarSource {
    if LaunchOptions.current.isFixture { return NoCalendarSource() }
    if ProcessInfo.processInfo.arguments.contains("-ACENoCalendar") { return NoCalendarSource() }
    return EventKitCalendarSource()
}

@MainActor
final class NoCalendarSource: CalendarSource {
    var status: CalendarStatus { .unavailable }

    func sync(_ api: any ACEAPI) async {}
}
