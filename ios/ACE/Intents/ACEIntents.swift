import ACEKit
import AppIntents
import Foundation

// Siri phrases and the Action Button (Decision 25). They reach the server only through the app's own `LiveAPI` and
// his stored ACE session; none reads the ChatGPT token, none calls the assistant, none sends, deletes or pays.

/// "Add to ACE": files one `do` item for later without opening the app. One call: `POST /api/action add_item`.
struct AddToACEIntent: AppIntent {
    static let title: LocalizedStringResource = "Add to ACE"
    static let description = IntentDescription("Files a task for later in ACE, without opening it.")
    static let supportedModes: IntentModes = .background

    /// The longest title filed.
    static let maxTitle = 140

    @Parameter(title: "Task", requestValueDialog: "What should I add?")
    var text: String

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let title = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.maxTitle))
        guard !title.isEmpty else { throw $text.needsValueError("What should I add?") }
        guard let api = IntentBackend.api() else { return .result(dialog: "\(IntentSpeech.signedOut)") }
        do {
            let response = try await api.action(
                OpCall(op: "add_item", args: ["kind": .string("do"), "title": .string(title)]))
            AppHooks.model?.apply(response.state)
            return .result(dialog: "\(IntentSpeech.filed)")
        } catch {
            return .result(dialog: "\(IntentBackend.sentence(for: error))")
        }
    }
}

/// "Today in ACE": says what is left today and the Brief's summary.
struct TodayInACEIntent: AppIntent {
    static let title: LocalizedStringResource = "Today in ACE"
    static let description = IntentDescription("Says what is left today in ACE.")
    static let supportedModes: IntentModes = .background

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let api = IntentBackend.api() else { return .result(dialog: "\(IntentSpeech.signedOut)") }
        do {
            let state = try await api.state()
            return .result(dialog: "\(IntentSpeech.today(state))")
        } catch {
            return .result(dialog: "\(IntentBackend.sentence(for: error))")
        }
    }
}

/// The screens "Open ACE" can show.
enum ACEScreenOption: String, AppEnum {
    case brief, today, people, thread

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Screen"
    static let caseDisplayRepresentations: [ACEScreenOption: DisplayRepresentation] = [
        .brief: "Brief", .today: "Today", .people: "People", .thread: "Thread",
    ]
}

/// "Open ACE": opens the app on one screen (`ace://open/<screen>`).
struct OpenACEIntent: AppIntent {
    static let title: LocalizedStringResource = "Open ACE"
    static let description = IntentDescription("Opens ACE on Brief, Today, People or Thread.")
    static let supportedModes: IntentModes = .foreground

    @Parameter(title: "Screen", default: .today)
    var screen: ACEScreenOption

    @MainActor
    func perform() async throws -> some IntentResult {
        AppHooks.route(.open(ScreenName(rawValue: screen.rawValue) ?? .today))
        return .result()
    }
}

/// The phrases Siri knows without setup. Every phrase holds the app's name.
struct ACEShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AskACEIntent(),
                    phrases: ["Ask \(.applicationName)", "Talk to \(.applicationName)"],
                    shortTitle: "Ask ACE", systemImageName: "waveform")
        AppShortcut(intent: AddToACEIntent(),
                    phrases: ["Add to \(.applicationName)"],
                    shortTitle: "Add to ACE", systemImageName: "plus")
        AppShortcut(intent: TodayInACEIntent(),
                    phrases: ["What's on today in \(.applicationName)", "Today in \(.applicationName)"],
                    shortTitle: "Today in ACE", systemImageName: "checklist")
        AppShortcut(intent: OpenACEIntent(),
                    phrases: ["Open \(\.$screen) in \(.applicationName)"],
                    shortTitle: "Open ACE", systemImageName: "rectangle.stack")
    }
}

/// The API an intent uses: the running app's own (its `LiveAPI` over his stored session), or, if the model is not
/// made yet, a `LiveAPI` over a fresh session store reading the same stored session. Nil when he is signed out.
@MainActor
enum IntentBackend {
    static func api() -> (any ACEAPI)? {
        if let model = AppHooks.model {
            return model.session.isSignedIn ? model.api : nil
        }
        let session = makeSessionStore()
        guard session.isSignedIn else { return nil }
        let options = LaunchOptions.current
        return LiveAPI(baseURL: options.baseURL ?? AppConfig.baseURL, now: options.now) {
            try await session.currentToken()
        }
    }

    /// What Siri says when a call did not go through.
    static func sentence(for error: any Error) -> String {
        (error as? ACEAPIError)?.isUnauthorized == true ? IntentSpeech.signedOut : IntentSpeech.failed
    }
}
