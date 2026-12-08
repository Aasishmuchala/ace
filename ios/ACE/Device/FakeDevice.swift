#if DEBUG
import Foundation
import UIKit

/// Debug builds only (UI tests and the demo). `-ACEDeviceFake` replaces EventKit, the composers and the system's
/// link opening with recorders that succeed and show the last thing done as text in a hidden element `device.last`
/// (`reminder|Call the bank|2026-12-09|16:00`). With `-ACEDeviceDeny` as well, every recorder answers as if access
/// were refused or the other app were missing, and nothing is recorded. A Shortcut "comes back" by opening
/// `ace://x/shortcut/ok?result=Done` a moment later, as the Shortcuts app would. With `-ACEDeviceGmailApp` (4.26) the
/// mail composer cannot send and the Gmail link opens (`gmail|Render farm quote|...`); without it that link does not
/// open. A Release build has none of this.
@MainActor
final class FakeDevice: DeviceSystem {
    private let deny: Bool
    private let gmailApp: Bool

    init(deny: Bool, gmailApp: Bool = false) {
        self.deny = deny
        self.gmailApp = gmailApp
    }

    static func fromLaunchArguments() -> FakeDevice? {
        let arguments = ProcessInfo.processInfo.arguments
        guard arguments.contains("-ACEDeviceFake") else { return nil }
        return FakeDevice(deny: arguments.contains("-ACEDeviceDeny"),
                          gmailApp: arguments.contains("-ACEDeviceGmailApp"))
    }

    func remindersAllowed() async -> Bool { !deny }

    func save(_ reminder: ReminderDraft) -> Bool {
        let due = reminder.due
        let date = due.map { String(format: "%04d-%02d-%02d", $0.year ?? 0, $0.month ?? 0, $0.day ?? 0) } ?? ""
        let time = due?.hour.map { String(format: "%02d:%02d", $0, due?.minute ?? 0) } ?? ""
        record(["reminder", reminder.title, date, time])
        return true
    }

    func calendarAllowed() async -> Bool { !deny }

    func save(_ event: EventDraft) -> Bool {
        let parts = Calendar.current.dateComponents(in: TimeZone.current, from: event.start)
        let date = String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
        let time = String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
        let minutes = Int(event.end.timeIntervalSince(event.start) / 60)
        record(["calendar_block", event.title, date, time, String(minutes)])
        return true
    }

    var canSendMail: Bool { !deny && !gmailApp }

    func composeMail(subject: String, body: String) async -> Bool {
        record(["mail", subject, body])
        return true
    }

    var canSendText: Bool { !deny }

    func composeMessage(recipient: String?, body: String) async -> Bool {
        record(["message", recipient ?? "", body])
        return true
    }

    func open(_ url: URL) async -> Bool {
        guard !deny else { return false }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String { query.first { $0.name == name }?.value ?? "" }
        switch url.scheme {
        case "tel":
            record(["call", String(url.absoluteString.dropFirst("tel:".count))])
        case "shortcuts":
            record(["shortcut", value("name"), value("text")])
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(800))
                if let back = URL(string: "ace://x/shortcut/ok?result=Done") { await UIApplication.shared.open(back) }
            }
        case "googlegmail":
            guard gmailApp else { return false }
            record(["gmail", value("subject"), value("body")])
        case "mailto":
            record(["mail", value("subject"), value("body")])
        default:
            record(["map", value("q")])
        }
        return true
    }

    private func record(_ fields: [String]) {
        DeviceLastProbe.show(fields.joined(separator: "|"))
    }
}

/// The hidden `device.last` element: a clear one-point label on the key window, so it is on every screen without
/// touching any view of the app.
@MainActor
enum DeviceLastProbe {
    private static weak var label: UILabel?

    static func show(_ text: String) {
        let probe: UILabel
        if let label, label.window != nil {
            probe = label
        } else {
            guard let window = SystemDevice.topViewController()?.view.window else { return }
            probe = UILabel(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
            probe.textColor = .clear
            probe.isUserInteractionEnabled = false
            probe.isAccessibilityElement = true
            probe.accessibilityIdentifier = "device.last"
            window.addSubview(probe)
            label = probe
        }
        probe.text = text
        probe.accessibilityLabel = text
        probe.superview?.bringSubviewToFront(probe)
    }
}
#endif
