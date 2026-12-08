import ACEKit
import Foundation
import Observation

/// One voice-mode session. Owns a `VoiceTurn.State` and does exactly the effects `VoiceTurn.reduce` returns; nothing
/// here decides whose turn it is. The engine's words and the speech's end come back in as events; his words go to
/// `AppModel.send`, spoken button labels to `AppModel.run`. Holds no audio after the turn has ended.
@MainActor
@Observable
final class VoiceModeModel {
    /// How long listening may hear nothing before voice mode ends by itself.
    static let quietLimit: Duration = .seconds(20)
    /// Spoken after an op or navigation button ran by voice.
    static let doneSpeech = "Done."

    private(set) var turn = VoiceTurn.State()
    /// The 14 live bars of the composer's meter, newest on the right.
    private(set) var levels: [Double] = Array(repeating: 0, count: LevelMeter.liveBars)
    /// The one paragraph: his words while listening and thinking, the reply's first sentence while ACE speaks.
    private(set) var paragraph = ""
    /// The last reply's buttons (all of them; the ones he can say are in `turn.buttons`).
    private(set) var replyButtons: [ACEButton] = []
    /// Identifies the last reply's buttons block, for `UsedBlocks`.
    private(set) var buttonsKey = "voice"
    /// The last reply's message id: its device cards are the same cards as in Thread.
    private(set) var replyID = ""

    let engine: any ConversationEngine
    let speech: any SpeechOutput
    /// The Debug-only fakes are in use (`-ACEVoiceMode fake`).
    let isFake: Bool
    #if DEBUG
    /// The state words in the order they were shown (fakes only; the UI tests read it).
    private(set) var trail: [String] = []
    #endif

    @ObservationIgnored private let app: AppModel
    @ObservationIgnored private var listenTask: Task<Void, Never>?
    @ObservationIgnored private var listenRun = 0
    @ObservationIgnored private var quickEnds = 0
    @ObservationIgnored private var speakTask: Task<Void, Never>?
    @ObservationIgnored private var speakRun = 0
    @ObservationIgnored private var quietTask: Task<Void, Never>?
    @ObservationIgnored private var isShutDown = false

    init(app: AppModel, engine: any ConversationEngine, speech: any SpeechOutput, isFake: Bool = false) {
        self.app = app
        self.engine = engine
        self.speech = speech
        self.isFake = isFake
    }

    /// The buttons shown on screen: the last reply's, while the turn still holds them.
    var shownButtons: [ACEButton] {
        let ids = Set(turn.buttons.map(\.id))
        return replyButtons.filter { ids.contains($0.id) }
    }

    /// "Listening", "Thinking", "ACE" or "Ended".
    var stateWord: String {
        switch turn.phase {
        case .idle, .listening: "Listening"
        case .thinking: "Thinking"
        case .speaking: "ACE"
        case .ended: "Ended"
        }
    }

    var isEnded: Bool { if case .ended = turn.phase { true } else { false } }

    // MARK: From the screen

    func begin() { feed(.start) }
    func tap() { feed(.tap) }
    func end() { feed(.end) }

    /// The app is no longer in front. A system permission prompt also makes it inactive; that one does not end it.
    func appLeft(background: Bool) {
        if !background, engine.isAskingPermission { return }
        end()
    }

    // MARK: Turn-taking

    private func feed(_ event: VoiceTurn.Event) {
        let (next, effects) = VoiceTurn.reduce(turn, event, config: VoiceTurn.Config(duplex: engine.duplex))
        turn = next
        for effect in effects { perform(effect) }
        settle()
    }

    /// Feeds an event on the next main-actor turn (never from inside `perform`, so effects run in order).
    private func feedLater(_ event: VoiceTurn.Event) {
        Task { [weak self] in self?.feed(event) }
    }

    private func perform(_ effect: VoiceTurn.Effect) {
        switch effect {
        case .startListening: startListening()
        case .stopListening: engine.stop()
        case .send(let text): send(text)
        case .runButton(let id): runButton(id)
        case .speak(let text): speak(text)
        case .stopSpeaking:
            speakRun += 1
            speech.stop()
        }
    }

    /// After every event: the paragraph, the quiet timer, the trail, and the release once ended.
    private func settle() {
        switch turn.phase {
        case .listening, .thinking: paragraph = turn.heard
        case .idle: paragraph = ""
        case .speaking, .ended: break
        }
        if case .listening = turn.phase, turn.heard.isEmpty {
            if quietTask == nil {
                quietTask = Task { [weak self] in
                    try? await Task.sleep(for: Self.quietLimit)
                    guard !Task.isCancelled, let self else { return }
                    self.quietTask = nil
                    self.feed(.idleTimeout)
                }
            }
        } else {
            quietTask?.cancel()
            quietTask = nil
        }
        #if DEBUG
        if isFake, trail.last != stateWord { trail.append(stateWord) }
        #endif
        if isEnded { shutDown() }
    }

    // MARK: Effects

    private func startListening() {
        guard engine.isAvailable else {
            feedLater(.engineFailed)
            return
        }
        listenRun += 1
        let run = listenRun
        listenTask?.cancel()
        let stream = engine.start()
        let started = ContinuousClock.now
        listenTask = Task { [weak self] in
            var gotFinal = false
            var gotAnything = false
            for await event in stream {
                guard let self, self.listenRun == run else { return }
                gotAnything = true
                switch event {
                case .level(let level): self.push(level)
                case .partial(let words): self.feed(.partial(words))
                case .final(let words):
                    gotFinal = true
                    self.feed(.final(words))
                }
            }
            guard let self, self.listenRun == run else { return }
            self.listeningEnded(gotFinal: gotFinal, gotAnything: gotAnything, after: ContinuousClock.now - started)
        }
    }

    /// The run ended. Without final words it is an empty `final` (rule 4 listens again). A run that ends at once
    /// with nothing at all, three times in a row, means the engine cannot listen here.
    private func listeningEnded(gotFinal: Bool, gotAnything: Bool, after: Duration) {
        levels = Array(repeating: 0, count: LevelMeter.liveBars)
        if gotAnything || after >= .seconds(1) { quickEnds = 0 } else { quickEnds += 1 }
        if quickEnds >= 3 {
            feed(.engineFailed)
            return
        }
        if !gotFinal { feed(.final("")) }
    }

    private func send(_ text: String) {
        Task { [weak self] in
            guard let self else { return }
            let sent = await self.app.send(text)
            if sent, let reply = self.app.messages.last(where: { $0.role == .assistant }) {
                self.feedReply(reply)
            } else {
                self.feed(.replyFailed)
            }
        }
    }

    /// A button he said aloud: the device note, "Done." for an op or a navigation, the reply's own speech for a
    /// reply button.
    private func runButton(_ id: String) {
        guard let button = replyButtons.first(where: { $0.id == id }), button.action.allowsVoice else {
            feedLater(.replyFailed)
            return
        }
        let before = app.messages.last(where: { $0.role == .assistant })?.id
        let message = replyID
        Task { [weak self] in
            guard let self else { return }
            let ok = await self.app.run(button, in: message)
            switch button.action {
            case .device:
                if let note = self.app.deviceNotes.note(message: message, button: button.id) {
                    self.feed(.replyReady(speech: note, buttons: []))
                } else {
                    self.feed(.replyFailed)
                }
            case .reply:
                if ok, let reply = self.app.messages.last(where: { $0.role == .assistant }), reply.id != before {
                    self.feedReply(reply)
                } else {
                    self.feed(.replyFailed)
                }
            case .op, .navigate:
                self.feed(ok ? .replyReady(speech: Self.doneSpeech, buttons: []) : .replyFailed)
            case .openURL, .mailReply:
                self.feed(.replyFailed)
            }
        }
    }

    /// What ACE says for a reply, and the buttons he may then say.
    private func feedReply(_ reply: Message) {
        let buttons = reply.blocks.flatMap { block -> [ACEButton] in
            if case .buttons(let buttons) = block { buttons } else { [] }
        }
        replyButtons = buttons
        buttonsKey = "voice#\(reply.id)"
        replyID = reply.id
        let speech = SpokenText.from(reply.blocks, voice: { $0.action.allowsVoice })
        feed(.replyReady(speech: speech, buttons: buttons.map {
            VoiceTurn.Button(id: $0.id, label: $0.label, voice: $0.action.allowsVoice)
        }))
    }

    private func speak(_ text: String) {
        speakRun += 1
        let run = speakRun
        paragraph = Self.firstSentence(text)
        let stream = speech.speak(text)
        speakTask?.cancel()
        speakTask = Task { [weak self] in
            for await event in stream {
                guard let self, self.speakRun == run else { return }
                if event == .finished { self.feed(.speechFinished) }
            }
        }
    }

    /// Stops the microphone, the voice and the timers, and gives the audio session back. Idempotent.
    func shutDown() {
        // Ending the turn comes first; `settle()` then calls back here.
        guard isEnded else { return feed(.end) }
        guard !isShutDown else { return }
        isShutDown = true
        listenRun += 1
        listenTask?.cancel()
        listenTask = nil
        engine.cancel()
        speakRun += 1
        speakTask?.cancel()
        speakTask = nil
        speech.stop()
        quietTask?.cancel()
        quietTask = nil
        levels = Array(repeating: 0, count: LevelMeter.liveBars)
        ConversationAudio.shared.release()
    }

    // MARK: Helpers

    /// The newest level enters on the right.
    private func push(_ level: Double) {
        var next = levels
        next.removeFirst()
        next.append(max(0, min(1, level)))
        levels = next
    }

    /// Up to and including the first ".", "?" or "!" that ends a sentence; the whole text when there is none.
    static func firstSentence(_ text: String) -> String {
        var previous: Character?
        for index in text.indices {
            let ch = text[index]
            if ch == " ", let previous, ".?!".contains(previous) {
                return String(text[..<index])
            }
            previous = ch
        }
        return text
    }
}
