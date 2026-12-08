import AppIntents
import Foundation

/// "Ask ACE": opens ACE in voice mode (`ace://voice`). Siri, the Action Button and the Control Center control
/// "Talk to ACE" run it. This file is compiled into the app and into the widget extension (the control needs the
/// type); the system runs a foreground intent in the app, where it routes the link through `AppHooks`.
struct AskACEIntent: AppIntent {
    static let title: LocalizedStringResource = "Ask ACE"
    static let description = IntentDescription("Opens ACE listening, so you can say what you need.")
    static let supportedModes: IntentModes = .foreground

    #if ACE_WIDGETS
    /// Only reached if the system ever performs it in the extension: hand the same link to the system.
    func perform() async throws -> some IntentResult & OpensIntent {
        .result(opensIntent: OpenURLIntent(URL(string: "ace://voice")!))
    }
    #else
    @MainActor
    func perform() async throws -> some IntentResult {
        AppHooks.route(.voice)
        return .result()
    }
    #endif
}
