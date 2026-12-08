import ACEKit
import Foundation

/// What `ActionRunner` calls when he taps a device card's button. Placeholder (T40): nothing happens and the note
/// says "Not available yet.". T50 rewrites this file (Reminders, Calendar, Mail, Messages, Phone, Maps, Shortcuts).
@MainActor
func makeDevicePerformer() -> ActionRunner.Perform {
    ActionRunner.unavailablePerform
}
