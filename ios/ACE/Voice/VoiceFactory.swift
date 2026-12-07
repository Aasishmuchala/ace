import Foundation

/// The voice engine the composer uses. Fixture mode (`-ACEFixture`, every UI test) gets the unavailable engine, so
/// the mic opens the keyboard and no test meets a permission dialog. Otherwise on-device speech
/// (`OnDeviceVoiceEngine`), which reports unavailable when this phone cannot recognise speech without the network.
@MainActor
func makeVoiceEngine() -> any VoiceEngine {
    if LaunchOptions.current.isFixture { return UnavailableVoiceEngine() }
    #if targetEnvironment(simulator)
    // On this Mac the Simulator aborts inside CoreAudio when an app opens the microphone (seen in T22: "RPC timeout"
    // in AURemoteIO), and the app cannot catch that. So in the Simulator the mic opens the keyboard, unless
    // `-ACEVoiceLive` (Debug builds only) asks for the real engine. A real iPhone always gets the real engine.
    #if DEBUG
    if !ProcessInfo.processInfo.arguments.contains("-ACEVoiceLive") { return UnavailableVoiceEngine() }
    #else
    return UnavailableVoiceEngine()
    #endif
    #endif
    return OnDeviceVoiceEngine()
}

@MainActor
final class UnavailableVoiceEngine: VoiceEngine {
    var isAvailable: Bool { false }

    func start() -> AsyncStream<VoiceEvent> {
        AsyncStream { $0.finish() }
    }

    func stop() {}
}
