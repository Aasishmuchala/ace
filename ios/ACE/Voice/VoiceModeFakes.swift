#if DEBUG
import Foundation
import Observation

/// Voice mode's launch arguments, for UI tests and screenshots. Debug builds only: this whole file is left out of a
/// Release build, so it reads none of them.
///
/// - `-ACEVoiceMode fake`: voice mode uses `ScriptedVoiceEngine` and `SilentSpeechOutput`, and Thread shows Talk.
/// - `-ACEVoiceScript "<a>|<b>"`: one utterance per listening start (nothing once the script is used up).
/// - `-ACEVoiceDuplex`: the scripted engine reports duplex (listening while ACE speaks).
enum VoiceModeLaunch {
    static let arguments = ProcessInfo.processInfo.arguments

    private static func value(_ flag: String) -> String? {
        guard let i = arguments.firstIndex(of: flag), i + 1 < arguments.count else { return nil }
        return arguments[i + 1]
    }

    static let isFake = value("-ACEVoiceMode") == "fake"
    static let script: [String] = (value("-ACEVoiceScript") ?? "")
        .split(separator: "|")
        .map { $0.trimmingCharacters(in: .whitespaces) }
        .filter { !$0.isEmpty }
    static let duplex = arguments.contains("-ACEVoiceDuplex")
}

/// A scripted engine: each `start()` takes the next utterance and reports two partials, then the final, 0.6 s
/// apart, with a voice-like level in between; once the script is used up a run stays silent until stopped.
/// `stop()` gives the current utterance as the final words. Opens no microphone and no audio session.
@MainActor
final class ScriptedVoiceEngine: ConversationEngine {
    static let step: Duration = .milliseconds(600)

    private var script: [String]
    let duplex: Bool
    private var continuation: AsyncStream<VoiceEvent>.Continuation?
    private var feed: Task<Void, Never>?
    private var current: String?

    init(script: [String], duplex: Bool) {
        self.script = script
        self.duplex = duplex
    }

    var isAvailable: Bool { true }
    var isAskingPermission: Bool { false }

    func start() -> AsyncStream<VoiceEvent> {
        cancel()
        let (stream, continuation) = AsyncStream<VoiceEvent>.makeStream()
        self.continuation = continuation
        guard !script.isEmpty else { return stream }
        let utterance = script.removeFirst()
        current = utterance
        let words = utterance.split(separator: " ")
        let half = words.prefix(max(1, words.count / 2)).joined(separator: " ")
        feed = Task { [weak self] in
            for partial in [half, utterance] {
                guard await self?.levels(for: Self.step) == true else { return }
                self?.continuation?.yield(.partial(partial))
            }
            guard await self?.levels(for: Self.step) == true else { return }
            self?.end(with: utterance)
        }
        return stream
    }

    func stop() {
        feed?.cancel()
        feed = nil
        end(with: current)
    }

    func cancel() {
        feed?.cancel()
        feed = nil
        current = nil
        continuation?.finish()
        continuation = nil
    }

    private func end(with words: String?) {
        if let words { continuation?.yield(.final(words)) }
        continuation?.finish()
        continuation = nil
        current = nil
    }

    /// Reports a moving level 20 times a second for `duration`; false when cancelled.
    private func levels(for duration: Duration) async -> Bool {
        let ticks = Int(duration / .milliseconds(50))
        for tick in 0..<ticks {
            try? await Task.sleep(for: .milliseconds(50))
            if Task.isCancelled { return false }
            let t = Double(tick)
            continuation?.yield(.level(min(1, 0.15 + 0.75 * abs(sin(t * 1.3)) * (0.5 + 0.5 * abs(cos(t * 0.7))))))
        }
        return true
    }
}

/// Says nothing: shows the sentence in the hidden element `voice.spoken` and reports `finished` after 0.3 s.
@MainActor
@Observable
final class SilentSpeechOutput: SpeechOutput {
    private(set) var spoken = ""
    @ObservationIgnored private var continuation: AsyncStream<SpeechEvent>.Continuation?
    @ObservationIgnored private var timer: Task<Void, Never>?

    func speak(_ text: String) -> AsyncStream<SpeechEvent> {
        stop()
        let (stream, continuation) = AsyncStream<SpeechEvent>.makeStream()
        self.continuation = continuation
        spoken = text
        continuation.yield(.started)
        timer = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled, let self else { return }
            self.continuation?.yield(.finished)
            self.continuation?.finish()
            self.continuation = nil
        }
        return stream
    }

    func stop() {
        timer?.cancel()
        timer = nil
        continuation?.yield(.cancelled)
        continuation?.finish()
        continuation = nil
    }
}
#endif
