import Foundation

/// Turns a server `Button` into what it means: an API call, a reply in the thread, a navigation,
/// a request to open a URL, or a device action. Only `https://wa.me/...` URLs are ever opened (Decision 8: chase never
/// sends; the app opens WhatsApp with the text written and he presses send). A device action goes to `perform`,
/// which the app supplies (Decision 24); its `then` op runs only when `perform` reports it done. A mail reply makes no
/// call: the action is handed back for the app's reply sheet (contract 4.21).
public struct ActionRunner: Sendable {
    /// What a button asks for, decided without side effects.
    public enum Step: Sendable, Hashable {
        case op(OpCall)
        case reply(String)
        case navigate(ScreenName)
        case openURL(URL, then: OpCall?)
        case device(DeviceAction, then: OpCall?)
        case mailReply(MailReplyAction)
        case refused(String)
    }

    /// What happened after running a button.
    public enum Outcome: Sendable {
        /// An op ran; the response carries the new state.
        case op(ActionResponse)
        /// A reply was sent as his next message.
        case reply(AssistantResponse)
        /// The app should show this screen.
        case navigate(ScreenName)
        /// The URL was opened; `then` ran when present.
        case opened(URL, ActionResponse?)
        /// The URL was allowed but the system did not open it (WhatsApp missing); `then` did not run.
        case notOpened(URL)
        /// The device action was performed (or not, see `done`); `then` ran only when it was done.
        case device(DeviceOutcome, ActionResponse?)
        /// The app should open the reply sheet for this action; nothing was called.
        case mailReply(MailReplyAction)
        /// The button was refused (a URL whose host is not wa.me, or a malformed URL).
        case refused(String)
    }

    /// Performs a device action on the phone (Reminders, Calendar, Mail, Messages, Phone, Maps, Shortcuts).
    public typealias Perform = @Sendable (DeviceAction) async -> DeviceOutcome

    /// The performer of a build that has none: nothing happens, the note says so.
    public static let unavailablePerform: Perform = { _ in .unavailable }

    public static let allowedURLHost = "wa.me"

    public let api: any ACEAPI
    public let openURL: @Sendable (URL) async -> Bool
    public let perform: Perform

    public init(api: any ACEAPI, openURL: @escaping @Sendable (URL) async -> Bool,
                perform: @escaping Perform = ActionRunner.unavailablePerform) {
        self.api = api
        self.openURL = openURL
        self.perform = perform
    }

    /// True only for `https://wa.me/...`: scheme https, host exactly `wa.me`, no user or port.
    public static func isAllowed(_ url: URL) -> Bool {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        return c.scheme?.lowercased() == "https"
            && c.host?.lowercased() == allowedURLHost
            && c.user == nil && c.password == nil && c.port == nil
    }

    public static func step(for button: ACEButton) -> Step {
        switch button.action {
        case .op(let call):
            return .op(call)
        case .reply(let text):
            return .reply(text)
        case .navigate(let screen):
            return .navigate(screen)
        case .openURL(let string, let then):
            guard let url = URL(string: string) else { return .refused("That link is not valid.") }
            guard isAllowed(url) else { return .refused("ACE only opens WhatsApp links.") }
            return .openURL(url, then: then)
        case .device(let action, let then):
            return .device(action, then: then)
        case .mailReply(let action):
            return .mailReply(action)
        }
    }

    public func run(_ button: ACEButton) async throws -> Outcome {
        switch Self.step(for: button) {
        case .op(let call):
            return .op(try await api.action(call))
        case .reply(let text):
            return .reply(try await api.send(text: text, shortcuts: [], shared: nil))
        case .navigate(let screen):
            return .navigate(screen)
        case .refused(let reason):
            return .refused(reason)
        case .openURL(let url, let then):
            guard await openURL(url) else { return .notOpened(url) }
            guard let then else { return .opened(url, nil) }
            return .opened(url, try await api.action(then))
        case .device(let action, let then):
            let outcome = await perform(action)
            guard outcome.done, let then else { return .device(outcome, nil) }
            return .device(outcome, try await api.action(then))
        case .mailReply(let action):
            return .mailReply(action)
        }
    }
}
