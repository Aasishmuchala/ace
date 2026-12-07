import AVFoundation
import Speech

/// Called on the audio thread with every microphone buffer while listening.
typealias AudioFeed = @Sendable (AVAudioPCMBuffer) -> Void

/// One listening run's speech recogniser. Both kinds keep the audio on the phone.
@MainActor
protocol VoiceRecognizer: AnyObject {
    /// The words so far (finished parts plus the part still changing).
    var text: String { get }
    /// True once the recogniser has delivered its last result (or failed).
    var isDone: Bool { get }
    /// Called whenever `text` changes.
    var onText: ((String) -> Void)? { get set }
    /// Starts recognising audio of `inputFormat`; returns what the microphone tap feeds.
    func start(inputFormat: AVAudioFormat) async throws -> AudioFeed
    /// No more audio: finish recognising what has arrived.
    func endInput()
    /// Stops at once; `text` keeps the last words.
    func cancel()
}

enum VoiceRecognizerError: Error {
    case noAudioFormat
    case notOnDevice
}

// MARK: - (a) SpeechAnalyzer

/// The transcriber module chosen for the newer speech analysis API.
enum AnalyzerModule {
    case speech(SpeechTranscriber)
    case dictation(DictationTranscriber)

    var module: any SpeechModule {
        switch self {
        case .speech(let transcriber): transcriber
        case .dictation(let transcriber): transcriber
        }
    }
}

/// Path (a): `SpeechAnalyzer` with a `SpeechTranscriber` or `DictationTranscriber` whose model is installed on the
/// phone. The analyser never uses the network.
@MainActor
final class AnalyzerRecognizer: VoiceRecognizer {
    private let transcriber: AnalyzerModule
    private let analyzer: SpeechAnalyzer
    private let inputStream: AsyncStream<AnalyzerInput>
    private let input: AsyncStream<AnalyzerInput>.Continuation
    private var pump: Task<Void, Never>?
    private var finished = ""
    private var volatile = ""

    private(set) var isDone = false
    var onText: ((String) -> Void)?

    var text: String {
        [finished, volatile].filter { !$0.isEmpty }.joined(separator: " ")
    }

    init(_ transcriber: AnalyzerModule) {
        self.transcriber = transcriber
        analyzer = SpeechAnalyzer(modules: [transcriber.module])
        (inputStream, input) = AsyncStream<AnalyzerInput>.makeStream()
    }

    func start(inputFormat: AVAudioFormat) async throws -> AudioFeed {
        let modules = [transcriber.module]
        guard let target = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: modules,
                                                                       considering: inputFormat) else {
            throw VoiceRecognizerError.noAudioFormat
        }
        let feed = try Self.makeFeed(from: inputFormat, to: target, into: input)
        pump = makePump()
        try await analyzer.prepareToAnalyze(in: target)
        try await analyzer.start(inputSequence: inputStream)
        return feed
    }

    func endInput() {
        input.finish()
        let analyzer = analyzer
        Task { try? await analyzer.finalizeAndFinishThroughEndOfInput() }
    }

    func cancel() {
        input.finish()
        pump?.cancel()
        pump = nil
        isDone = true
        let analyzer = analyzer
        Task { await analyzer.cancelAndFinishNow() }
    }

    /// Reads results on the main actor: a final result fixes its stretch of audio; a volatile one may still change.
    private func makePump() -> Task<Void, Never> {
        switch transcriber {
        case .speech(let module):
            Task { [weak self] in
                do {
                    for try await result in module.results {
                        self?.receive(String(result.text.characters), isFinal: result.isFinal)
                    }
                } catch {}
                self?.isDone = true
            }
        case .dictation(let module):
            Task { [weak self] in
                do {
                    for try await result in module.results {
                        self?.receive(String(result.text.characters), isFinal: result.isFinal)
                    }
                } catch {}
                self?.isDone = true
            }
        }
    }

    private func receive(_ words: String, isFinal: Bool) {
        let words = words.trimmingCharacters(in: .whitespacesAndNewlines)
        if isFinal {
            finished = [finished, words].filter { !$0.isEmpty }.joined(separator: " ")
            volatile = ""
        } else {
            volatile = words
        }
        onText?(text)
    }

    /// Built outside the main actor: the tap calls it on the audio thread.
    private nonisolated static func makeFeed(from inputFormat: AVAudioFormat, to target: AVAudioFormat,
                                             into input: AsyncStream<AnalyzerInput>.Continuation) throws -> AudioFeed {
        if inputFormat == target {
            return { buffer in input.yield(AnalyzerInput(buffer: buffer)) }
        }
        guard let converter = AVAudioConverter(from: inputFormat, to: target) else {
            throw VoiceRecognizerError.noAudioFormat
        }
        let box = ConverterBox(converter: converter, target: target)
        return { buffer in
            if let converted = box.convert(buffer) { input.yield(AnalyzerInput(buffer: converted)) }
        }
    }
}

/// The format converter for path (a). Only the audio tap uses it, one buffer at a time, so it is never shared
/// across threads at once.
private final class ConverterBox: @unchecked Sendable {
    private let converter: AVAudioConverter
    private let target: AVAudioFormat

    init(converter: AVAudioConverter, target: AVAudioFormat) {
        self.converter = converter
        self.target = target
    }

    func convert(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        let ratio = target.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up)) + 1
        guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return nil }
        var supplied = false
        var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, outStatus in
            if supplied {
                outStatus.pointee = .noDataNow
                return nil
            }
            supplied = true
            outStatus.pointee = .haveData
            return buffer
        }
        guard status != .error, error == nil, output.frameLength > 0 else { return nil }
        return output
    }
}

// MARK: - (b, c) SFSpeechRecognizer, on-device only

/// Paths (b) and (c): `SFSpeechRecognizer` for one locale with `requiresOnDeviceRecognition = true`. It is only
/// ever made for a recogniser whose `supportsOnDeviceRecognition` is true, and `start` refuses to begin a task
/// unless the request requires on-device recognition, so audio never goes to a server.
@MainActor
final class OnDeviceSpeechRecognizer: VoiceRecognizer {
    private let recognizer: SFSpeechRecognizer
    private let request = SFSpeechAudioBufferRecognitionRequest()
    private var task: SFSpeechRecognitionTask?

    private(set) var text = ""
    private(set) var isDone = false
    var onText: ((String) -> Void)?

    /// Nil when this recogniser cannot work without the network.
    init?(_ recognizer: SFSpeechRecognizer) {
        guard recognizer.supportsOnDeviceRecognition else { return nil }
        self.recognizer = recognizer
    }

    func start(inputFormat: AVAudioFormat) async throws -> AudioFeed {
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        request.taskHint = .dictation
        guard recognizer.supportsOnDeviceRecognition, request.requiresOnDeviceRecognition else {
            throw VoiceRecognizerError.notOnDevice
        }
        recognizer.queue = .main
        task = recognizer.recognitionTask(with: request, resultHandler: Self.handler(for: self))
        return Self.makeFeed(RequestBox(request: request))
    }

    func endInput() {
        request.endAudio()
    }

    func cancel() {
        request.endAudio()
        task?.cancel()
        task = nil
        isDone = true
    }

    private func receive(_ words: String?, isFinal: Bool, failed: Bool) {
        if let words, words != text {
            text = words
            onText?(words)
        }
        if isFinal || failed { isDone = true }
    }

    /// The result handler runs on `recognizer.queue`, which is the main queue.
    private nonisolated static func handler(for owner: OnDeviceSpeechRecognizer)
        -> @Sendable (SFSpeechRecognitionResult?, (any Error)?) -> Void {
        { [weak owner] result, error in
            let words = result?.bestTranscription.formattedString
            let isFinal = result?.isFinal ?? false
            let failed = error != nil
            MainActor.assumeIsolated {
                owner?.receive(words, isFinal: isFinal, failed: failed)
            }
        }
    }

    private nonisolated static func makeFeed(_ box: RequestBox) -> AudioFeed {
        { buffer in box.request.append(buffer) }
    }
}

/// Lets the audio tap append to the request; `append` is made to be called from the tap's thread.
private final class RequestBox: @unchecked Sendable {
    let request: SFSpeechAudioBufferRecognitionRequest
    init(request: SFSpeechAudioBufferRecognitionRequest) { self.request = request }
}
