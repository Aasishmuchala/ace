import ACEKit
import AVFoundation
import Speech
#if DEBUG
import os
#endif

/// Which recogniser a listening run uses. Chosen on every mic tap, in this order; never a server.
enum VoicePath: Equatable {
    /// (a) SpeechAnalyzer with a transcriber whose `en_IN` model is installed.
    case analyzer
    /// (b) SFSpeechRecognizer `en-IN`, on-device required.
    case recognizerIndia
    /// (c) SFSpeechRecognizer `en-US`, on-device required.
    case recognizerUS
}

/// How the microphone is used.
enum VoiceProfile: Equatable {
    /// The composer's mic: record only, measurement mode, others ducked; the session is released after each run.
    case dictation
    /// Voice mode: the shared conversation session (`ConversationAudio`: play-and-record, voice chat, speaker,
    /// Bluetooth hands-free), with voice processing (echo cancellation) on the input so ACE can listen while it
    /// speaks. Voice mode releases the session when it ends.
    case conversation
}

/// On-device speech for the composer and voice mode. Audio stays on the phone: path (a) is the newer speech analysis API with an
/// installed model; (b) and (c) are `SFSpeechRecognizer` with `requiresOnDeviceRecognition`; when none of them
/// works here the engine reports unavailable and the composer opens the keyboard (whose dictation key still works).
///
/// Microphone and speech permission are asked inside the first `start()`, never at launch. A refusal makes the
/// engine unavailable from then on.
@MainActor
final class OnDeviceVoiceEngine: ConversationEngine {
    static let indiaLocale = Locale(identifier: "en_IN")

    let profile: VoiceProfile
    /// Conversation: true until voice processing could not be switched on for a run (then the microphone stays
    /// closed while ACE speaks). Dictation: always false.
    private(set) var duplex: Bool
    /// True while the system's microphone or speech permission prompt may be on screen.
    private(set) var isAskingPermission = false

    /// Set after a refusal or when no recogniser works on this phone.
    private var unavailable = false
    private var run: VoiceRun?
    /// A background model download for path (a) has been started this launch.
    private var installStarted = false

    private lazy var recognizerIndia = SFSpeechRecognizer(locale: Locale(identifier: "en-IN"))
    private lazy var recognizerUS = SFSpeechRecognizer(locale: Locale(identifier: "en-US"))

    init(profile: VoiceProfile = .dictation) {
        self.profile = profile
        duplex = profile == .conversation
    }

    /// Cheap and silent: reads the permission states and whether any on-device recogniser could exist.
    var isAvailable: Bool {
        if unavailable { return false }
        if AVAudioApplication.shared.recordPermission == .denied { return false }
        switch SFSpeechRecognizer.authorizationStatus() {
        case .denied, .restricted: return false
        default: break
        }
        return SpeechTranscriber.isAvailable
            || recognizerIndia?.supportsOnDeviceRecognition == true
            || recognizerUS?.supportsOnDeviceRecognition == true
    }

    func start() -> AsyncStream<VoiceEvent> {
        run?.cancel()
        let (stream, continuation) = AsyncStream<VoiceEvent>.makeStream()
        let run = VoiceRun(continuation: continuation, profile: profile) { [weak self] on in
            self?.duplex = on
        }
        self.run = run
        continuation.onTermination = { [weak run] _ in
            Task { @MainActor in run?.cancel() }
        }
        Task { await begin(run) }
        return stream
    }

    func stop() {
        run?.stop()
    }

    /// Ends the run at once, without its last words: the microphone and the tap are gone when this returns.
    func cancel() {
        run?.cancel()
        run = nil
    }

    private func begin(_ run: VoiceRun) async {
        isAskingPermission = true
        let allowed = await askPermissions()
        isAskingPermission = false
        guard allowed else {
            voiceLog("permission refused")
            unavailable = true
            await run.finish()
            return
        }
        guard !run.isFinishing else { return }
        guard let (path, recognizer) = await chooseRecognizer() else {
            voiceLog("no on-device recogniser")
            unavailable = true
            await run.finish()
            return
        }
        voiceLog("path \(path)")
        await run.listen(with: recognizer)
        if self.run === run { self.run = nil }
    }

    // MARK: Permissions

    /// Asks for the microphone, then speech recognition; each system dialog shows only while undetermined.
    private func askPermissions() async -> Bool {
        switch AVAudioApplication.shared.recordPermission {
        case .granted: break
        case .denied: return false
        default:
            guard await AVAudioApplication.requestRecordPermission() else { return false }
        }
        var status = SFSpeechRecognizer.authorizationStatus()
        if status == .notDetermined { status = await Self.requestSpeechAuthorization() }
        return status == .authorized
    }

    /// The handler runs on a background queue, so it is built outside the main actor.
    private nonisolated static func requestSpeechAuthorization() async -> SFSpeechRecognizerAuthorizationStatus {
        await withCheckedContinuation { (done: CheckedContinuation<SFSpeechRecognizerAuthorizationStatus, Never>) in
            SFSpeechRecognizer.requestAuthorization { @Sendable status in done.resume(returning: status) }
        }
    }

    // MARK: Choosing a recogniser

    /// (a) if an `en_IN`-equivalent transcriber model is installed (if it is only installable, its download starts
    /// in the background and this run uses (b) or (c)); else (b) `en-IN`; else (c) `en-US`; else nil.
    private func chooseRecognizer() async -> (VoicePath, any VoiceRecognizer)? {
        voiceLog("SFSpeechRecognizer on-device en-IN \(recognizerIndia?.supportsOnDeviceRecognition == true), en-US \(recognizerUS?.supportsOnDeviceRecognition == true)")
        if let module = await installedAnalyzerModule() {
            return (.analyzer, AnalyzerRecognizer(module))
        }
        if let recognizerIndia, let recognizer = OnDeviceSpeechRecognizer(recognizerIndia) {
            return (.recognizerIndia, recognizer)
        }
        if let recognizerUS, let recognizer = OnDeviceSpeechRecognizer(recognizerUS) {
            return (.recognizerUS, recognizer)
        }
        return nil
    }

    private func installedAnalyzerModule() async -> AnalyzerModule? {
        var candidates: [AnalyzerModule] = []
        let speechLocale = SpeechTranscriber.isAvailable
            ? await SpeechTranscriber.supportedLocale(equivalentTo: Self.indiaLocale) : nil
        let dictationLocale = await DictationTranscriber.supportedLocale(equivalentTo: Self.indiaLocale)
        voiceLog("SpeechTranscriber available \(SpeechTranscriber.isAvailable), en_IN -> \(String(describing: speechLocale?.identifier)); DictationTranscriber en_IN -> \(String(describing: dictationLocale?.identifier))")
        if let locale = speechLocale, Self.isIndianEnglish(locale) {
            candidates.append(.speech(SpeechTranscriber(locale: locale, transcriptionOptions: [],
                                                        reportingOptions: [.volatileResults],
                                                        attributeOptions: [])))
        }
        if let locale = dictationLocale, Self.isIndianEnglish(locale) {
            candidates.append(.dictation(DictationTranscriber(locale: locale, preset: .progressiveShortDictation)))
        }
        for candidate in candidates {
            let status = await AssetInventory.status(forModules: [candidate.module])
            voiceLog("asset status \(status)")
            switch status {
            case .installed:
                return candidate
            case .supported, .downloading:
                startInstall(candidate.module)
            default:
                continue
            }
        }
        return nil
    }

    /// Fetches the model for next time; recognition itself never uses the network.
    private func startInstall(_ module: any SpeechModule) {
        guard !installStarted else { return }
        installStarted = true
        Task.detached(priority: .utility) {
            guard let request = try? await AssetInventory.assetInstallationRequest(supporting: [module]) else { return }
            try? await request.downloadAndInstall()
        }
    }

    /// Debug builds only: which path was chosen and why. Never carries what was said.
    private func voiceLog(_ line: String) {
        #if DEBUG
        Logger(subsystem: "com.aasish.ace", category: "voice").notice("\(line, privacy: .public)")
        #endif
    }

    private static func isIndianEnglish(_ locale: Locale) -> Bool {
        locale.language.languageCode == .english && locale.region == .india
    }
}

/// One listening run: from the mic tap to the stream's end.
@MainActor
final class VoiceRun {
    /// How long the room must stay quiet after words before the run stops by itself.
    static let silenceToStop: Duration = .milliseconds(1500)
    /// The meter's tick: 20 levels a second.
    static let tick: Duration = .milliseconds(50)
    /// How long to wait for the recogniser's last words after the audio stops.
    static let finalWait: Duration = .milliseconds(1200)
    /// A run never listens longer than this.
    static let longest: Duration = .seconds(60)

    private let continuation: AsyncStream<VoiceEvent>.Continuation
    private let profile: VoiceProfile
    /// Told whether voice processing went on (conversation runs only).
    private let onVoiceProcessing: (Bool) -> Void
    private let audio = AVAudioEngine()
    private let meter = VoiceMeterInput()
    private var level = VoiceLevel()
    private var recognizer: (any VoiceRecognizer)?
    private var ticker: Task<Void, Never>?
    private var interruptionObserver: (any NSObjectProtocol)?
    private var sessionActive = false
    private var tapInstalled = false
    private var stopRequested = false
    private var lastActivity = ContinuousClock.now
    private(set) var isFinishing = false

    init(continuation: AsyncStream<VoiceEvent>.Continuation, profile: VoiceProfile = .dictation,
         onVoiceProcessing: @escaping (Bool) -> Void = { _ in }) {
        self.continuation = continuation
        self.profile = profile
        self.onVoiceProcessing = onVoiceProcessing
    }

    /// The mic was tapped again: finish with what was heard.
    func stop() {
        stopRequested = true
        guard recognizer != nil else { return }
        Task { await finish() }
    }

    /// The consumer went away or a new run started: end without waiting.
    func cancel() {
        guard !isFinishing else { return }
        isFinishing = true
        recognizer?.cancel()
        tearDown()
        continuation.finish()
    }

    /// Opens the microphone and feeds `recognizer` until stop, silence after speech, an interruption or the cap.
    func listen(with recognizer: any VoiceRecognizer) async {
        guard !isFinishing else { return }
        do {
            try activateSession()
            let input = audio.inputNode
            if profile == .conversation { switchOnVoiceProcessing(input) }
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else { throw VoiceRecognizerError.noAudioFormat }
            let feed = try await recognizer.start(inputFormat: format)
            guard !isFinishing else {
                recognizer.cancel()
                return
            }
            self.recognizer = recognizer
            recognizer.onText = { [weak self] words in self?.heard(words) }
            input.installTap(onBus: 0, bufferSize: 1024, format: format, block: meter.tap(feeding: feed))
            tapInstalled = true
            audio.prepare()
            try audio.start()
        } catch {
            #if DEBUG
            Logger(subsystem: "com.aasish.ace", category: "voice").notice("listen failed: \(String(describing: error), privacy: .public)")
            #endif
            recognizer.cancel()
            await finish()
            return
        }
        observeInterruptions()
        lastActivity = .now
        if stopRequested {
            await finish()
            return
        }
        startTicker()
    }

    /// Stops the audio, waits briefly for the last words, then sends the tidied transcript (if any) and ends.
    func finish() async {
        guard !isFinishing else { return }
        isFinishing = true
        ticker?.cancel()
        ticker = nil
        stopAudio()
        var words = ""
        if let recognizer {
            recognizer.endInput()
            let deadline = ContinuousClock.now + Self.finalWait
            while !recognizer.isDone, ContinuousClock.now < deadline {
                try? await Task.sleep(for: .milliseconds(40))
            }
            words = recognizer.text
            recognizer.cancel()
        }
        tearDown()
        let tidied = VoiceText.tidy(words)
        if !tidied.isEmpty { continuation.yield(.final(tidied)) }
        continuation.finish()
    }

    private func heard(_ words: String) {
        guard !isFinishing else { return }
        lastActivity = .now
        continuation.yield(.partial(words))
    }

    /// 20 times a second: one smoothed level, and the silence and length checks.
    private func startTicker() {
        let started = ContinuousClock.now
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.tick)
                guard let self, !Task.isCancelled, !self.isFinishing else { return }
                let rms = self.meter.latest
                self.continuation.yield(.level(self.level.update(rms: rms)))
                let now = ContinuousClock.now
                if VoiceLevel.decibels(rms) > VoiceLevel.speechDB { self.lastActivity = now }
                let saidSomething = !(self.recognizer?.text.isEmpty ?? true)
                if (saidSomething && now - self.lastActivity >= Self.silenceToStop) || now - started >= Self.longest {
                    await self.finish()
                    return
                }
            }
        }
    }

    // MARK: Audio session

    private func activateSession() throws {
        let session = AVAudioSession.sharedInstance()
        switch profile {
        case .dictation:
            try session.setCategory(.record, mode: .measurement, options: [.duckOthers])
            try session.setActive(true)
            sessionActive = true
        case .conversation:
            // Shared with speech output and kept between runs; voice mode releases it (`sessionActive` stays false).
            try ConversationAudio.shared.activate()
        }
        guard session.isInputAvailable else { throw VoiceRecognizerError.noAudioFormat }
    }

    /// Echo cancellation on the input, before the engine starts (it also changes the input's format). The output
    /// side is wired through the main mixer, which voice processing needs. If it cannot be switched on, the run
    /// still listens and the engine reports `duplex == false`.
    private func switchOnVoiceProcessing(_ input: AVAudioInputNode) {
        do {
            if !input.isVoiceProcessingEnabled { try input.setVoiceProcessingEnabled(true) }
            input.voiceProcessingOtherAudioDuckingConfiguration =
                AVAudioVoiceProcessingOtherAudioDuckingConfiguration(enableAdvancedDucking: false, duckingLevel: .min)
            _ = audio.mainMixerNode
            onVoiceProcessing(input.isVoiceProcessingEnabled)
        } catch {
            onVoiceProcessing(false)
        }
    }

    /// A phone call or another app taking the audio: finish cleanly with what was heard.
    private func observeInterruptions() {
        interruptionObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance(),
            queue: .main, using: Self.interruptionHandler(for: self))
    }

    private nonisolated static func interruptionHandler(for run: VoiceRun) -> @Sendable (Notification) -> Void {
        { [weak run] note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            guard raw.flatMap(AVAudioSession.InterruptionType.init(rawValue:)) == .began else { return }
            Task { @MainActor in await run?.finish() }
        }
    }

    private func stopAudio() {
        if audio.isRunning { audio.stop() }
        if tapInstalled {
            audio.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
    }

    private func tearDown() {
        ticker?.cancel()
        ticker = nil
        stopAudio()
        if let interruptionObserver {
            NotificationCenter.default.removeObserver(interruptionObserver)
            self.interruptionObserver = nil
        }
        if sessionActive {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            sessionActive = false
        }
    }
}
