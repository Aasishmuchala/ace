import ACEKit
import Foundation

/// What `ActionRunner` calls when he taps a device card's button (or says the label of a Reminders or Calendar
/// button in voice mode). This closure is the only way into `DevicePerformer`, and the performer is the only code
/// that writes to Reminders or Calendar for a card, opens a composer, or hands a link for another app to the system.
/// One action per tap: no background use, no batch, no retry.
@MainActor
func makeDevicePerformer() -> ActionRunner.Perform {
    let performer = DevicePerformer(system: makeDeviceSystem())
    return { @MainActor action in await performer.perform(action) }
}

/// The real system, or in Debug builds with `-ACEDeviceFake` the recorders (`FakeDevice`).
@MainActor
private func makeDeviceSystem() -> any DeviceSystem {
    #if DEBUG
    if let fake = FakeDevice.fromLaunchArguments() { return fake }
    #endif
    return SystemDevice()
}

/// A reminder as it is saved: `due` holds the date, and the time when there is one (then `alarm` is that moment).
struct ReminderDraft {
    var title: String
    var notes: String?
    var due: DateComponents?
    var alarm: Date?
}

/// A calendar block as it is saved, in the phone's time zone.
struct EventDraft {
    var title: String
    var start: Date
    var end: Date
}

/// The parts of the phone the performer touches. `SystemDevice` is EventKit, MessageUI and `UIApplication.open`;
/// the Debug fake records instead. Access is asked for only from `remindersAllowed` and `calendarAllowed`.
@MainActor
protocol DeviceSystem: AnyObject {
    /// True with full access to Reminders; asks once when not yet decided.
    func remindersAllowed() async -> Bool
    func save(_ reminder: ReminderDraft) -> Bool
    /// True when ACE may add events; asks once when not yet decided.
    func calendarAllowed() async -> Bool
    func save(_ event: EventDraft) -> Bool
    var canSendMail: Bool { get }
    /// Shows the Mail composer; true when it is on screen. He presses send himself.
    func composeMail(subject: String, body: String) async -> Bool
    var canSendText: Bool { get }
    /// Shows the Messages composer; true when it is on screen. He presses send himself.
    func composeMessage(recipient: String?, body: String) async -> Bool
    /// Hands a link to the system (Phone asks him before it dials); true when it opened.
    func open(_ url: URL) async -> Bool
}

/// Performs one `DeviceAction` and answers the outcome and its fixed sentence (contract 4.16). Opening Mail,
/// Messages, Phone, Maps or a Shortcut has no sentence of its own: `done` is true and the other app is in front.
@MainActor
final class DevicePerformer {
    enum Sentence {
        static let reminderAdded = "Added to Reminders."
        static let remindersOff = "Reminders is off for ACE. Turn it on in Settings."
        static let calendarAdded = "Added to your calendar."
        static let calendarOff = "Calendar is off for ACE. Turn it on in Settings."
        static let notSaved = "That did not save. Try again."
        static let mailOff = "Mail is not set up on this iPhone."
        static let messagesOff = "Messages is not available on this device."
        static let callsOff = "This device cannot place calls."
        static let notOpened = "That did not open."
    }

    private let system: any DeviceSystem

    init(system: any DeviceSystem) {
        self.system = system
    }

    func perform(_ action: DeviceAction) async -> DeviceOutcome {
        switch action {
        case .reminder(let title, let notes, let date, let time):
            return await addReminder(title: title, notes: notes, date: date, time: time)
        case .calendarBlock(let title, let date, let time, let minutes):
            return await addBlock(title: title, date: date, time: time, minutes: minutes)
        case .mail(let subject, let body):
            return await openMail(subject: subject, body: body)
        case .message(let phone, let body):
            guard system.canSendText else { return DeviceOutcome(done: false, note: Sentence.messagesOff) }
            // The same digits rule as a call link; anything else opens the composer with no recipient.
            let recipient = phone.flatMap { DeviceLinks.tel($0) == nil ? nil : "+\($0)" }
            guard await system.composeMessage(recipient: recipient, body: body) else {
                return DeviceOutcome(done: false, note: Sentence.messagesOff)
            }
            return DeviceOutcome(done: true)
        case .call(let phone):
            return await open(DeviceLinks.tel(phone), failure: Sentence.callsOff)
        case .map(let query):
            return await open(DeviceLinks.maps(query: query), failure: Sentence.notOpened)
        case .shortcut(let name, let input):
            // Only a name he typed into ACE's list runs, whatever the card says (Decision 24).
            guard ShortcutsStore.allows(name) else { return DeviceOutcome(done: false, note: Sentence.notOpened) }
            return await open(DeviceLinks.shortcut(name: name, input: input), failure: Sentence.notOpened)
        }
    }

    // MARK: Reminders and Calendar

    private func addReminder(title: String, notes: String?, date: String?, time: String?) async -> DeviceOutcome {
        var due: DateComponents?
        var alarm: Date?
        if let date {
            guard let parts = Self.components(date: date, time: time) else {
                return DeviceOutcome(done: false, note: Sentence.notSaved)
            }
            due = parts
            if time != nil { alarm = Calendar.current.date(from: parts) }
        }
        guard await system.remindersAllowed() else { return DeviceOutcome(done: false, note: Sentence.remindersOff) }
        let draft = ReminderDraft(title: title, notes: notes, due: due, alarm: alarm)
        guard system.save(draft) else { return DeviceOutcome(done: false, note: Sentence.notSaved) }
        return DeviceOutcome(done: true, note: Sentence.reminderAdded)
    }

    private func addBlock(title: String, date: String, time: String, minutes: Int) async -> DeviceOutcome {
        guard (5...480).contains(minutes), let parts = Self.components(date: date, time: time),
              let start = Calendar.current.date(from: parts) else {
            return DeviceOutcome(done: false, note: Sentence.notSaved)
        }
        guard await system.calendarAllowed() else { return DeviceOutcome(done: false, note: Sentence.calendarOff) }
        let draft = EventDraft(title: title, start: start, end: start.addingTimeInterval(TimeInterval(minutes * 60)))
        guard system.save(draft) else { return DeviceOutcome(done: false, note: Sentence.notSaved) }
        // The new block is busy time: the next load uploads it and the free time changes.
        NotificationCenter.default.post(name: .aceNeedsReload, object: nil)
        return DeviceOutcome(done: true, note: Sentence.calendarAdded)
    }

    /// `YYYY-MM-DD` and, when given, `HH:MM` in the phone's calendar and time zone; nil for a day or time that does
    /// not exist. A date alone has no time zone (an all-day reminder stays on that day wherever he is).
    static func components(date: String, time: String?) -> DateComponents? {
        let d = date.split(separator: "-", omittingEmptySubsequences: false)
        guard date.count == 10, d.count == 3, d[0].count == 4, d[1].count == 2, d[2].count == 2,
              let year = Int(d[0]), let month = Int(d[1]), let day = Int(d[2]) else { return nil }
        let calendar = Calendar.current
        var parts = DateComponents(calendar: calendar, year: year, month: month, day: day)
        guard let noon = calendar.date(from: DateComponents(year: year, month: month, day: day, hour: 12)) else {
            return nil
        }
        let back = calendar.dateComponents([.year, .month, .day], from: noon)
        guard back.year == year, back.month == month, back.day == day else { return nil }
        if let time {
            let t = time.split(separator: ":", omittingEmptySubsequences: false)
            guard time.count == 5, t.count == 2, t[0].count == 2, t[1].count == 2,
                  let hour = Int(t[0]), let minute = Int(t[1]), (0...23).contains(hour), (0...59).contains(minute)
            else { return nil }
            parts.hour = hour
            parts.minute = minute
            parts.timeZone = TimeZone.current
        }
        return parts
    }

    // MARK: Other apps

    private func openMail(subject: String, body: String) async -> DeviceOutcome {
        if system.canSendMail, await system.composeMail(subject: subject, body: body) {
            return DeviceOutcome(done: true)
        }
        // No account for Apple Mail: the Gmail app if it takes the link, then `mailto`, then the sentence (4.26).
        // No link-support probe: `open` answers false when no app takes the link.
        if let gmail = DeviceLinks.gmailCompose(subject: subject, body: body), await system.open(gmail) {
            return DeviceOutcome(done: true)
        }
        return await open(DeviceLinks.mailto(subject: subject, body: body), failure: Sentence.mailOff)
    }

    private func open(_ url: URL?, failure: String) async -> DeviceOutcome {
        guard let url, await system.open(url) else { return DeviceOutcome(done: false, note: failure) }
        return DeviceOutcome(done: true)
    }
}
