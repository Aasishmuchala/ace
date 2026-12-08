import Foundation

/// A voice engine voice mode can drive: listening may continue while ACE speaks when `duplex` is true.
@MainActor
protocol ConversationEngine: VoiceEngine {
    /// True when the microphone may stay open while ACE speaks (echo cancellation is on).
    var duplex: Bool { get }
    /// True while a system permission prompt may be on screen (the app is inactive for it; voice mode stays).
    var isAskingPermission: Bool { get }
    /// Ends listening at once, without waiting for the last words.
    func cancel()
}

/// Whether Thread offers voice mode (the Talk button): when the composer's engine can listen
/// (`makeVoiceEngine()`'s rule: never on fixtures, never in the Simulator unless asked), or when the Debug-only
/// fake is asked for (`-ACEVoiceMode fake`).
@MainActor
func voiceModeOffered(dictation: any VoiceEngine) -> Bool {
    #if DEBUG
    if VoiceModeLaunch.isFake { return true }
    #endif
    return dictation.isAvailable
}

/// The model of one voice-mode session. The real parts are the on-device engine with the conversation profile and
/// the system's speech; where the composer has no real engine (fixtures, the Simulator), an engine that is never
/// available, so voice mode ends at once without opening the microphone. Debug builds swap in the scripted fakes
/// with `-ACEVoiceMode fake` (`VoiceModeFakes.swift`).
@MainActor
func makeVoiceModeModel(app: AppModel) -> VoiceModeModel {
    #if DEBUG
    if VoiceModeLaunch.isFake {
        return VoiceModeModel(app: app, engine: ScriptedVoiceEngine(script: VoiceModeLaunch.script,
                                                                    duplex: VoiceModeLaunch.duplex),
                              speech: SilentSpeechOutput(), isFake: true)
    }
    #endif
    guard app.voiceEngine is OnDeviceVoiceEngine else {
        return VoiceModeModel(app: app, engine: UnavailableConversationEngine(), speech: NoSpeechOutput())
    }
    return VoiceModeModel(app: app, engine: OnDeviceVoiceEngine(profile: .conversation), speech: SystemSpeechOutput())
}

@MainActor
final class UnavailableConversationEngine: ConversationEngine {
    var isAvailable: Bool { false }
    var duplex: Bool { false }
    var isAskingPermission: Bool { false }

    func start() -> AsyncStream<VoiceEvent> {
        AsyncStream { $0.finish() }
    }

    func stop() {}
    func cancel() {}
}
