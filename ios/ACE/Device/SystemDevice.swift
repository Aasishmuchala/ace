import EventKit
import Foundation
import MessageUI
import UIKit

/// The real phone: EventKit for Reminders and Calendar, the system composers for Mail and Messages, and
/// `UIApplication.open` for Phone, Maps, Shortcuts and the `mailto` fallback. Used only by `DevicePerformer`.
/// The event store is made on the first tap that needs it, so nothing here runs at launch.
@MainActor
final class SystemDevice: DeviceSystem {
    private lazy var store = EKEventStore()
    private let closer = ComposerCloser()

    // MARK: Reminders

    func remindersAllowed() async -> Bool {
        switch EKEventStore.authorizationStatus(for: .reminder) {
        case .fullAccess:
            return true
        case .notDetermined:
            return (try? await store.requestFullAccessToReminders()) == true
        default:
            return false
        }
    }

    func save(_ reminder: ReminderDraft) -> Bool {
        guard let list = store.defaultCalendarForNewReminders() else { return false }
        let item = EKReminder(eventStore: store)
        item.calendar = list
        item.title = reminder.title
        item.notes = reminder.notes
        item.dueDateComponents = reminder.due
        if let alarm = reminder.alarm { item.addAlarm(EKAlarm(absoluteDate: alarm)) }
        do {
            try store.save(item, commit: true)
            return true
        } catch {
            return false
        }
    }

    // MARK: Calendar

    /// Full access (what the app already asks for to read meeting times) or write-only both let ACE add a block.
    func calendarAllowed() async -> Bool {
        switch EKEventStore.authorizationStatus(for: .event) {
        case .fullAccess, .writeOnly:
            return true
        case .notDetermined:
            return (try? await store.requestFullAccessToEvents()) == true
        default:
            return false
        }
    }

    func save(_ event: EventDraft) -> Bool {
        guard let calendar = store.defaultCalendarForNewEvents else { return false }
        let item = EKEvent(eventStore: store)
        item.calendar = calendar
        item.title = event.title
        item.startDate = event.start
        item.endDate = event.end
        item.timeZone = TimeZone.current
        do {
            try store.save(item, span: .thisEvent, commit: true)
            return true
        } catch {
            return false
        }
    }

    // MARK: Composers

    var canSendMail: Bool { MFMailComposeViewController.canSendMail() }

    func composeMail(subject: String, body: String) async -> Bool {
        let composer = MFMailComposeViewController()
        composer.mailComposeDelegate = closer
        composer.setSubject(subject)
        composer.setMessageBody(body, isHTML: false)
        return await present(composer)
    }

    var canSendText: Bool { MFMessageComposeViewController.canSendText() }

    func composeMessage(recipient: String?, body: String) async -> Bool {
        let composer = MFMessageComposeViewController()
        composer.messageComposeDelegate = closer
        if let recipient { composer.recipients = [recipient] }
        composer.body = body
        return await present(composer)
    }

    // MARK: Links

    func open(_ url: URL) async -> Bool {
        await UIApplication.shared.open(url)
    }

    // MARK: Helpers

    /// Presents over whatever is on top; true once it is on screen.
    private func present(_ controller: UIViewController) async -> Bool {
        guard let top = Self.topViewController() else { return false }
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            top.present(controller, animated: true) { done.resume() }
        }
        return true
    }

    static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        let window = scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first
        var top = window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }
}

/// Closes a composer when he sends or cancels. Nothing about the result is kept or shown. MessageUI calls these
/// on the main thread.
private final class ComposerCloser: NSObject, MFMailComposeViewControllerDelegate,
    MFMessageComposeViewControllerDelegate {
    nonisolated func mailComposeController(_ controller: MFMailComposeViewController,
                                           didFinishWith result: MFMailComposeResult, error: (any Error)?) {
        MainActor.assumeIsolated { controller.dismiss(animated: true) }
    }

    nonisolated func messageComposeViewController(_ controller: MFMessageComposeViewController,
                                                  didFinishWith result: MessageComposeResult) {
        MainActor.assumeIsolated { controller.dismiss(animated: true) }
    }
}
