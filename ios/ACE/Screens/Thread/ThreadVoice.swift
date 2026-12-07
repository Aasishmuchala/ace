import Foundation

/// Thread-only launch arguments, for UI tests and screenshots of the composer's states. Debug builds only.
///
/// - `-ACEThreadVoice fake`: the composer uses `FakeVoiceEngine` instead of `model.voiceEngine`, so the mic opens
///   the listening state (levels and words are made up; stop gives "Call the bank").
/// - `-ACEThreadVoice listening`: the same, and listening starts as soon as Thread appears.
/// - `-ACEThreadDraft <text>`: the composer opens in the typing state with this text and the keyboard up.
enum ThreadLaunch {
    #if DEBUG
    static let arguments = ProcessInfo.processInfo.arguments
    #else
    static let arguments: [String] = []
    #endif

    private static func value(_ flag: String) -> String? {
        guard let i = arguments.firstIndex(of: flag), i + 1 < arguments.count else { return nil }
        return arguments[i + 1]
    }

    static let voice: String? = value("-ACEThreadVoice")
    static let draft: String? = value("-ACEThreadDraft")

    /// True when Thread should start listening on appear.
    static var listenOnAppear: Bool { voice == "listening" }

    /// The fake engine when asked for, else nil (use the app's engine).
    @MainActor static let fakeEngine: (any VoiceEngine)? = voice == nil ? nil : FakeVoiceEngine()
}

/// A stand-in `VoiceEngine` for checking the listening state's look: reports a moving level about 20 times a
/// second and the words "Call the bank" one at a time; `stop()` sends the final text and ends the stream.
@MainActor
final class FakeVoiceEngine: VoiceEngine {
    private var continuation: AsyncStream<VoiceEvent>.Continuation?
    private var feed: Task<Void, Never>?
    private let words = ["Call", "the", "bank"]
    private var spoken = 0

    var isAvailable: Bool { true }

    func start() -> AsyncStream<VoiceEvent> {
        stopFeed()
        spoken = 0
        let (stream, continuation) = AsyncStream<VoiceEvent>.makeStream()
        self.continuation = continuation
        feed = Task { [weak self] in
            var tick = 0
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(50))
                guard let self, !Task.isCancelled else { return }
                tick += 1
                // A voice-like envelope: a slow swell times a faster flutter, never quite silent.
                let t = Double(tick)
                let swell = 0.75 + 0.25 * sin(t / 9)
                let flutter = abs(sin(t * 1.3)) * (0.45 + 0.55 * abs(cos(t * 0.71)))
                self.continuation?.yield(.level(min(1, 0.06 + 1.05 * swell * flutter)))
                if tick % 14 == 0, self.spoken < self.words.count {
                    self.spoken += 1
                    self.continuation?.yield(.partial(self.words.prefix(self.spoken).joined(separator: " ")))
                }
            }
        }
        return stream
    }

    func stop() {
        stopFeed()
        continuation?.yield(.final(words.joined(separator: " ")))
        continuation?.finish()
        continuation = nil
    }

    private func stopFeed() {
        feed?.cancel()
        feed = nil
    }
}
