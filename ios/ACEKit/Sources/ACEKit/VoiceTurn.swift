import Foundation

/// The turn-taking rules of voice mode as one pure function: state and event in, new state and effects out.
public enum VoiceTurn {
    public struct Config: Sendable, Equatable {
        public var duplex: Bool
        public var bargeWords: Int

        public init(duplex: Bool, bargeWords: Int = 2) {
            self.duplex = duplex
            self.bargeWords = bargeWords
        }
    }

    public enum EndReason: Sendable, Equatable { case user, quiet, failed }

    public enum Phase: Sendable, Equatable {
        case idle, listening, thinking, speaking
        case ended(EndReason)
    }

    public struct Button: Sendable, Equatable {
        public var id: String
        public var label: String
        public var voice: Bool

        public init(id: String, label: String, voice: Bool) {
            self.id = id
            self.label = label
            self.voice = voice
        }
    }

    public struct State: Sendable, Equatable {
        public var phase: Phase
        public var heard: String
        public var buttons: [Button]

        public init() {
            phase = .idle
            heard = ""
            buttons = []
        }
    }

    public enum Event: Sendable, Equatable {
        case start
        case partial(String)
        case final(String)
        case replyReady(speech: String, buttons: [Button])
        case replyFailed
        case speechFinished
        case tap
        case idleTimeout
        case engineFailed
        case end
    }

    public enum Effect: Sendable, Equatable {
        case startListening
        case stopListening
        case send(String)
        case runButton(String)
        case speak(String)
        case stopSpeaking
    }

    static let failedSpeech = "That did not go through. Say it once more."

    public static func reduce(_ state: State, _ event: Event, config: Config) -> (State, [Effect]) {
        var next = state

        // 1. Once ended, nothing changes.
        if case .ended = state.phase { return (state, []) }

        // 2. `end` and `engineFailed` close the turn from any phase.
        switch event {
        case .end:
            next.phase = .ended(.user)
            return (next, [.stopListening, .stopSpeaking])
        case .engineFailed:
            next.phase = .ended(.failed)
            return (next, [.stopListening, .stopSpeaking])
        default:
            break
        }

        switch state.phase {
        case .ended:
            return (state, [])

        case .idle:
            if case .start = event {
                next.phase = .listening
                next.heard = ""
                return (next, [.startListening])
            }
            return (state, [])

        case .listening:
            switch event {
            case .partial(let t):
                next.heard = t
                return (next, [])
            case .tap:
                return (state, [.stopListening])
            case .idleTimeout:
                next.phase = .ended(.quiet)
                return (next, [.stopListening, .stopSpeaking])
            case .final(let t):
                let said = VoiceText.tidy(t)
                if said.isEmpty {
                    next.heard = ""
                    return (next, [.startListening])
                }
                next.phase = .thinking
                next.heard = said
                if let id = VoiceCommand.match(t, state.buttons) {
                    next.buttons = []
                    return (next, [.runButton(id)])
                }
                next.buttons = []
                return (next, [.send(said)])
            default:
                return (state, [])
            }

        case .thinking:
            switch event {
            case .replyReady(let speech, let buttons):
                return reply(state, speech: speech, buttons: buttons, config: config)
            case .replyFailed:
                return reply(state, speech: failedSpeech, buttons: [], config: config)
            default:
                return (state, [])
            }

        case .speaking:
            switch event {
            case .speechFinished:
                next.phase = .listening
                next.heard = ""
                return (next, config.duplex ? [] : [.startListening])
            case .tap:
                next.phase = .listening
                next.heard = ""
                return (next, config.duplex ? [.stopSpeaking] : [.stopSpeaking, .startListening])
            case .partial(let t):
                guard config.duplex, wordCount(t) >= config.bargeWords else { return (state, []) }
                next.phase = .listening
                next.heard = t
                return (next, [.stopSpeaking])
            case .final(let t):
                guard config.duplex else { return (state, []) }
                if wordCount(t) < config.bargeWords { return (state, [.startListening]) }
                // Rule 4 applied as if the phase were already `listening`.
                var asListening = state
                asListening.phase = .listening
                let (after, effects) = reduce(asListening, .final(t), config: config)
                return (after, [.stopSpeaking] + effects)
            default:
                return (state, [])
            }
        }
    }

    private static func reply(_ state: State, speech: String, buttons: [Button], config: Config) -> (State, [Effect]) {
        var next = state
        next.buttons = buttons
        if speech.isEmpty {
            next.phase = .listening
            next.heard = ""
            return (next, [.startListening])
        }
        next.phase = .speaking
        return (next, config.duplex ? [.speak(speech), .startListening] : [.speak(speech)])
    }

    private static func wordCount(_ text: String) -> Int {
        text.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).count
    }
}
