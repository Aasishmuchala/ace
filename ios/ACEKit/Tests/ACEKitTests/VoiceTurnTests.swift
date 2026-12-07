import XCTest
@testable import ACEKit

final class VoiceTurnTests: XCTestCase {
    typealias VT = VoiceTurn
    private let half = VT.Config(duplex: false)
    private let full = VT.Config(duplex: true)
    private let btn = VT.Button(id: "b1", label: "Send it", voice: true)

    private func state(_ phase: VT.Phase, heard: String = "", buttons: [VT.Button] = []) -> VT.State {
        var s = VT.State()
        s.phase = phase; s.heard = heard; s.buttons = buttons
        return s
    }
    private func run(_ s: VT.State, _ e: VT.Event, _ c: VT.Config) -> (VT.State, [VT.Effect]) {
        VT.reduce(s, e, config: c)
    }

    private let allEvents: [VT.Event] = [.start, .partial("a b"), .final("a b"), .replyReady(speech: "x", buttons: []),
                                         .replyFailed, .speechFinished, .tap, .idleTimeout, .engineFailed, .end]

    func testInitialState() {
        let s = VT.State()
        XCTAssertEqual(s.phase, .idle); XCTAssertEqual(s.heard, ""); XCTAssertEqual(s.buttons, [])
        XCTAssertEqual(VT.Config(duplex: true).bargeWords, 2)
    }

    // Rule 1
    func testEndedIgnoresEveryEvent() {
        for reason in [VT.EndReason.user, .quiet, .failed] {
            let s = state(.ended(reason), heard: "h", buttons: [btn])
            for e in allEvents {
                let (n, fx) = run(s, e, full)
                XCTAssertEqual(n, s); XCTAssertEqual(fx, [])
            }
        }
    }

    // Rule 2
    func testEndFromEveryLivePhase() {
        for p in [VT.Phase.idle, .listening, .thinking, .speaking] {
            let (n, fx) = run(state(p), .end, half)
            XCTAssertEqual(n.phase, .ended(.user))
            XCTAssertEqual(fx, [.stopListening, .stopSpeaking])
        }
    }
    func testEngineFailedFromEveryLivePhase() {
        for p in [VT.Phase.idle, .listening, .thinking, .speaking] {
            let (n, fx) = run(state(p), .engineFailed, full)
            XCTAssertEqual(n.phase, .ended(.failed))
            XCTAssertEqual(fx, [.stopListening, .stopSpeaking])
        }
    }

    // Rule 3
    func testIdleStart() {
        let (n, fx) = run(VT.State(), .start, half)
        XCTAssertEqual(n.phase, .listening); XCTAssertEqual(n.heard, ""); XCTAssertEqual(fx, [.startListening])
    }
    func testIdleOtherEventsDoNothing() {
        let s = VT.State()
        for e in allEvents where e != .start && e != .end && e != .engineFailed {
            let (n, fx) = run(s, e, full)
            XCTAssertEqual(n, s); XCTAssertEqual(fx, [])
        }
    }

    // Rule 4
    func testListeningPartialSetsHeard() {
        let (n, fx) = run(state(.listening), .partial("hello wor"), half)
        XCTAssertEqual(n.heard, "hello wor"); XCTAssertEqual(n.phase, .listening); XCTAssertEqual(fx, [])
    }
    func testListeningTapStopsListeningOnly() {
        let s = state(.listening, heard: "hi")
        let (n, fx) = run(s, .tap, half)
        XCTAssertEqual(n, s); XCTAssertEqual(fx, [.stopListening])
    }
    func testListeningIdleTimeout() {
        let (n, fx) = run(state(.listening), .idleTimeout, half)
        XCTAssertEqual(n.phase, .ended(.quiet)); XCTAssertEqual(fx, [.stopListening, .stopSpeaking])
    }
    func testListeningFinalSends() {
        let (n, fx) = run(state(.listening, buttons: [btn]), .final("  call arun "), half)
        XCTAssertEqual(n.phase, .thinking); XCTAssertEqual(n.heard, "Call arun."); XCTAssertEqual(n.buttons, [])
        XCTAssertEqual(fx, [.send("Call arun.")])
    }
    func testListeningFinalEmptyRestarts() {
        let (n, fx) = run(state(.listening, heard: "x"), .final("   "), half)
        XCTAssertEqual(n.phase, .listening); XCTAssertEqual(n.heard, ""); XCTAssertEqual(fx, [.startListening])
    }
    func testListeningFinalRunsButton() {
        let (n, fx) = run(state(.listening, buttons: [btn]), .final("send it"), half)
        XCTAssertEqual(n.phase, .thinking); XCTAssertEqual(n.heard, "Send it."); XCTAssertEqual(n.buttons, [])
        XCTAssertEqual(fx, [.runButton("b1")])
    }
    func testListeningFinalNonVoiceButtonIsSent() {
        let quiet = VT.Button(id: "q", label: "Open", voice: false)
        let (_, fx) = run(state(.listening, buttons: [quiet]), .final("open"), half)
        XCTAssertEqual(fx, [.send("Open.")])
    }
    func testListeningOtherEventsDoNothing() {
        let s = state(.listening, heard: "h")
        for e in [VT.Event.start, .replyFailed, .speechFinished, .replyReady(speech: "x", buttons: [])] {
            let (n, fx) = run(s, e, full)
            XCTAssertEqual(n, s); XCTAssertEqual(fx, [])
        }
    }

    // Rule 5
    func testReplyReadyHalfDuplex() {
        let (n, fx) = run(state(.thinking, heard: "Q."), .replyReady(speech: "Hi.", buttons: [btn]), half)
        XCTAssertEqual(n.phase, .speaking); XCTAssertEqual(n.buttons, [btn]); XCTAssertEqual(fx, [.speak("Hi.")])
    }
    func testReplyReadyDuplex() {
        let (n, fx) = run(state(.thinking), .replyReady(speech: "Hi.", buttons: []), full)
        XCTAssertEqual(n.phase, .speaking); XCTAssertEqual(fx, [.speak("Hi."), .startListening])
    }
    func testReplyReadyEmptySpeechListens() {
        let (n, fx) = run(state(.thinking, heard: "Q."), .replyReady(speech: "", buttons: [btn]), full)
        XCTAssertEqual(n.phase, .listening); XCTAssertEqual(n.heard, ""); XCTAssertEqual(n.buttons, [btn])
        XCTAssertEqual(fx, [.startListening])
    }
    func testReplyFailedSpeaksApology() {
        let (n, fx) = run(state(.thinking), .replyFailed, half)
        XCTAssertEqual(n.phase, .speaking); XCTAssertEqual(n.buttons, [])
        XCTAssertEqual(fx, [.speak("That did not go through. Say it once more.")])
    }
    func testThinkingOtherEventsDoNothing() {
        let s = state(.thinking, heard: "Q.")
        for e in [VT.Event.start, .partial("a b c"), .final("a b c"), .speechFinished, .tap, .idleTimeout] {
            let (n, fx) = run(s, e, full)
            XCTAssertEqual(n, s); XCTAssertEqual(fx, [])
        }
    }

    // Rule 6
    func testSpeechFinishedHalf() {
        let (n, fx) = run(state(.speaking, heard: "x", buttons: [btn]), .speechFinished, half)
        XCTAssertEqual(n.phase, .listening); XCTAssertEqual(n.heard, ""); XCTAssertEqual(n.buttons, [btn])
        XCTAssertEqual(fx, [.startListening])
    }
    func testSpeechFinishedDuplex() {
        let (n, fx) = run(state(.speaking), .speechFinished, full)
        XCTAssertEqual(n.phase, .listening); XCTAssertEqual(fx, [])
    }
    func testSpeakingTapHalf() {
        let (n, fx) = run(state(.speaking), .tap, half)
        XCTAssertEqual(n.phase, .listening); XCTAssertEqual(fx, [.stopSpeaking, .startListening])
    }
    func testSpeakingTapDuplex() {
        let (n, fx) = run(state(.speaking), .tap, full)
        XCTAssertEqual(n.phase, .listening); XCTAssertEqual(n.heard, ""); XCTAssertEqual(fx, [.stopSpeaking])
    }
    func testBargePartialEnoughWords() {
        let (n, fx) = run(state(.speaking), .partial("wait stop"), full)
        XCTAssertEqual(n.phase, .listening); XCTAssertEqual(n.heard, "wait stop"); XCTAssertEqual(fx, [.stopSpeaking])
    }
    func testBargePartialTooFewWords() {
        let s = state(.speaking)
        let (n, fx) = run(s, .partial("uh"), full)
        XCTAssertEqual(n, s); XCTAssertEqual(fx, [])
    }
    func testBargePartialCountsWordsOnWhitespace() {
        let (n, _) = run(state(.speaking), .partial("  a   b  "), full)
        XCTAssertEqual(n.phase, .listening)
    }
    func testBargeWordsConfigurable() {
        let c = VT.Config(duplex: true, bargeWords: 3)
        XCTAssertEqual(run(state(.speaking), .partial("a b"), c).0.phase, .speaking)
        XCTAssertEqual(run(state(.speaking), .partial("a b c"), c).0.phase, .listening)
    }
    func testPartialHalfDuplexIgnored() {
        let s = state(.speaking)
        let (n, fx) = run(s, .partial("a b c d"), half)
        XCTAssertEqual(n, s); XCTAssertEqual(fx, [])
    }
    func testSpeakingFinalTooShortDuplex() {
        let s = state(.speaking)
        let (n, fx) = run(s, .final("ok"), full)
        XCTAssertEqual(n, s); XCTAssertEqual(fx, [.startListening])
    }
    func testSpeakingFinalDuplexSends() {
        let (n, fx) = run(state(.speaking, buttons: [btn]), .final("what about friday"), full)
        XCTAssertEqual(n.phase, .thinking); XCTAssertEqual(n.heard, "What about friday.")
        XCTAssertEqual(fx, [.stopSpeaking, .send("What about friday.")])
    }
    func testSpeakingFinalDuplexRunsButton() {
        let b = VT.Button(id: "b2", label: "Mark it done", voice: true)
        let (n, fx) = run(state(.speaking, buttons: [b]), .final("mark it done"), full)
        XCTAssertEqual(n.phase, .thinking); XCTAssertEqual(n.buttons, [])
        XCTAssertEqual(fx, [.stopSpeaking, .runButton("b2")])
    }
    func testSpeakingFinalHalfIgnored() {
        let s = state(.speaking)
        let (n, fx) = run(s, .final("a long thing to say"), half)
        XCTAssertEqual(n, s); XCTAssertEqual(fx, [])
    }
    func testSpeakingOtherEventsDoNothing() {
        let s = state(.speaking)
        for e in [VT.Event.start, .replyFailed, .idleTimeout, .replyReady(speech: "x", buttons: [])] {
            let (n, fx) = run(s, e, full)
            XCTAssertEqual(n, s); XCTAssertEqual(fx, [])
        }
    }

    // A whole turn
    func testFullTurnHalfDuplex() {
        var s = VT.State()
        var fx: [VT.Effect]
        (s, fx) = run(s, .start, half); XCTAssertEqual(fx, [.startListening])
        (s, fx) = run(s, .partial("what is"), half)
        (s, fx) = run(s, .final("what is on today"), half); XCTAssertEqual(fx, [.send("What is on today.")])
        (s, fx) = run(s, .replyReady(speech: "Two calls.", buttons: []), half); XCTAssertEqual(fx, [.speak("Two calls.")])
        (s, fx) = run(s, .speechFinished, half); XCTAssertEqual(fx, [.startListening])
        (s, fx) = run(s, .idleTimeout, half)
        XCTAssertEqual(s.phase, .ended(.quiet))
    }
}
