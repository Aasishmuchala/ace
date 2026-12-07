import Foundation

/// The voice engine the composer uses. Fixture mode (`-ACEFixture`, every UI test) gets the unavailable engine, so
/// the mic opens the keyboard and no test meets a permission dialog. Otherwise on-device speech
/// (`OnDeviceVoiceEngine`), which reports unavailable when this phone cannot recognise speech without the network.
@MainActor
func makeVoiceEngine() -> any VoiceEngine {
    if LaunchOptions.current.isFixture { return UnavailableVoiceEngine() }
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
