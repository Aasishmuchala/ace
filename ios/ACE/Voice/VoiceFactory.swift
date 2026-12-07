import Foundation

// T22 replaces this with on-device speech behind `VoiceEngine` (App/Protocols.swift).

/// The voice engine the composer uses. Default: unavailable, so the mic opens the keyboard.
@MainActor
func makeVoiceEngine() -> any VoiceEngine {
    UnavailableVoiceEngine()
}

@MainActor
final class UnavailableVoiceEngine: VoiceEngine {
    var isAvailable: Bool { false }

    func start() -> AsyncStream<VoiceEvent> {
        AsyncStream { $0.finish() }
    }

    func stop() {}
}
