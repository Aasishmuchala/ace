import AVFoundation

/// What a spoken reply reports.
enum SpeechEvent: Sendable, Hashable {
    case started
    /// Spoken to the end; the stream ends after this.
    case finished
    /// Stopped early (`stop()`, or a newer sentence); the stream ends after this.
    case cancelled
}

/// Speech out for voice mode. One sentence at a time: `speak` stops whatever is still being said.
@MainActor
protocol SpeechOutput: AnyObject {
    func speak(_ text: String) -> AsyncStream<SpeechEvent>
    func stop()
}

/// On-device speech with `AVSpeechSynthesizer`, on the app's audio session (voice mode's `ConversationAudio`).
/// Voice: the best installed `en-IN` voice (premium, then enhanced, then default), else `en-GB`, else the system's
/// default. Only installed voices are used; no download is started. Nothing that is said is logged or kept.
@MainActor
final class SystemSpeechOutput: NSObject, SpeechOutput, AVSpeechSynthesizerDelegate {
    private let synthesizer = AVSpeechSynthesizer()
    private var streams: [ObjectIdentifier: AsyncStream<SpeechEvent>.Continuation] = [:]
    private lazy var voice: AVSpeechSynthesisVoice? = Self.chooseVoice()

    override init() {
        super.init()
        synthesizer.usesApplicationAudioSession = true
        synthesizer.delegate = self
    }

    func speak(_ text: String) -> AsyncStream<SpeechEvent> {
        stop()
        let (stream, continuation) = AsyncStream<SpeechEvent>.makeStream()
        // The session is normally active already (the listening run opened it); a failure here still lets the
        // synthesizer try the current route.
        try? ConversationAudio.shared.activate()
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = voice
        streams[ObjectIdentifier(utterance)] = continuation
        synthesizer.speak(utterance)
        return stream
    }

    func stop() {
        if synthesizer.isSpeaking || synthesizer.isPaused {
            synthesizer.stopSpeaking(at: .immediate)
        }
    }

    // MARK: Delegate (called off the main actor; only the utterance's identity crosses)

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in self.report(id, .started) }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in self.report(id, .finished) }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in self.report(id, .cancelled) }
    }

    private func report(_ id: ObjectIdentifier, _ event: SpeechEvent) {
        guard let continuation = streams[id] else { return }
        continuation.yield(event)
        if event != .started {
            continuation.finish()
            streams[id] = nil
        }
    }

    // MARK: Voice

    private static func chooseVoice() -> AVSpeechSynthesisVoice? {
        let installed = AVSpeechSynthesisVoice.speechVoices()
        for language in ["en-IN", "en-GB"] {
            let voices = installed.filter { $0.language == language }
            for quality in [AVSpeechSynthesisVoiceQuality.premium, .enhanced, .default] {
                if let voice = voices.first(where: { $0.quality == quality }) { return voice }
            }
        }
        // Nil: the synthesizer uses the system's default voice.
        return nil
    }
}

/// Says nothing and finishes at once: voice mode where there is no engine (it ends before anything is spoken).
@MainActor
final class NoSpeechOutput: SpeechOutput {
    func speak(_ text: String) -> AsyncStream<SpeechEvent> {
        AsyncStream { continuation in
            continuation.yield(.finished)
            continuation.finish()
        }
    }

    func stop() {}
}
