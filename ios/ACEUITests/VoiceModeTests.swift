import XCTest

/// Voice mode with the Debug-only fakes (`-ACEVoiceMode fake`: a scripted engine and a silent speech output that
/// shows each sentence in the hidden `voice.spoken`). No microphone, no audio session.
///
/// The first test runs against the local server (`scripts/dev.sh`: memory store, stub assistant, bearer "dev"; pass
/// `TEST_RUNNER_ACE_LIVE_URL=http://localhost:4156` to `xcodebuild`) and is skipped when the variable is missing or
/// empty (there is no default address) or the server does not answer; the others run on the bundled design fixture.
@MainActor
final class VoiceModeTests: XCTestCase {
    private static let now = "2026-12-07T02:30:00Z"

    private var baseURL: URL!

    override func setUp() {
        continueAfterFailure = false
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    private func text(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label ==[c] %@", label)).firstMatch
    }

    private func launchFixture(_ extra: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "thread"] + extra
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 15))
        return app
    }

    /// Waits until `element`'s label (or, with `value: true`, its value) satisfies the predicate format.
    private func wait(_ element: XCUIElement, _ format: String, _ argument: String, value: Bool = false,
                      timeout: TimeInterval = 10) -> Bool {
        let key = value ? "value" : "label"
        let predicate = NSPredicate(format: "\(key) \(format) %@", argument)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    private func openVoice(_ app: XCUIApplication) {
        let talk = app.buttons["thread.talk"]
        XCTAssertTrue(talk.waitForExistence(timeout: 10), "Talk is drawn with the fake engine")
        XCTAssertEqual(talk.label, "Talk")
        talk.tap()
        XCTAssertTrue(element(app, "voice.screen").waitForExistence(timeout: 5))
    }

    // MARK: (1) A spoken sentence is filed and answered aloud (local server)

    func testTalkFilesAndAnswers() async throws {
        guard let base = ProcessInfo.processInfo.environment["ACE_LIVE_URL"]
            .flatMap({ $0.isEmpty ? nil : URL(string: $0) }) else {
            throw XCTSkip("Set TEST_RUNNER_ACE_LIVE_URL to the local server")
        }
        baseURL = base
        guard await serverAnswers() else {
            throw XCTSkip("No local server at \(baseURL.absoluteString) (start scripts/dev.sh)")
        }
        try await resetDesignSeed()
        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", baseURL.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                               "-ACEScreen", "thread", "-ACEVoiceMode", "fake", "-ACEVoiceScript", "Call the bank"]
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 15))
        openVoice(app)

        let state = app.staticTexts["voice.state"]
        XCTAssertTrue(state.waitForExistence(timeout: 5))
        XCTAssertTrue(element(app, "voice.meter").exists, "the meter is drawn")
        XCTAssertTrue(app.buttons["voice.end"].exists, "the End pill is drawn")
        let spoken = app.staticTexts["voice.spoken"]
        XCTAssertTrue(spoken.waitForExistence(timeout: 15), "ACE spoke")
        XCTAssertTrue(wait(spoken, "==", "Filed."), "spoken: \(spoken.label)")
        // After the reply it listens again; the trail shows it went through Thinking and ACE on the way.
        XCTAssertTrue(wait(state, "==", "Listening", timeout: 5), "state: \(state.label)")
        XCTAssertTrue(wait(state, "BEGINSWITH", "Listening Thinking ACE Listening", value: true, timeout: 5),
                      "trail: \(String(describing: state.value))")

        app.buttons["voice.end"].tap()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 5))
        XCTAssertTrue(text(app, "Call the bank.").waitForExistence(timeout: 5), "his words are in the thread")
        XCTAssertTrue(text(app, "Filed.").exists, "the reply is in the thread")
    }

    // MARK: (2) End closes the screen

    func testEndClosesAndThreadIsBack() {
        let app = launchFixture(["-ACEVoiceMode", "fake"])
        openVoice(app)
        let state = app.staticTexts["voice.state"]
        XCTAssertTrue(state.waitForExistence(timeout: 5))
        XCTAssertEqual(state.label, "Listening")
        app.buttons["voice.end"].tap()
        let gone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"),
                                             object: element(app, "voice.screen"))
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 5), .completed, "voice mode closed")
        XCTAssertTrue(app.buttons["thread.talk"].waitForExistence(timeout: 5), "Thread is back")
        XCTAssertTrue(element(app, "composer").exists || app.textViews["composer"].exists)
    }

    // MARK: (3) ace://voice opens it on launch

    func testOpenURLOpensVoiceOnLaunch() {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEVoiceMode", "fake", "-ACEOpenURL", "ace://voice"]
        app.launch()
        XCTAssertTrue(element(app, "voice.screen").waitForExistence(timeout: 15), "voice mode opened by the link")
        XCTAssertTrue(wait(app.staticTexts["voice.state"], "==", "Listening"))
        app.buttons["voice.end"].tap()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 5), "over Thread")
    }

    // MARK: (4) A failed send is said aloud

    func testFailedSendIsSpoken() {
        let app = launchFixture(["-ACEFixtureFail", "send", "-ACEVoiceMode", "fake", "-ACEVoiceScript", "Call the bank"])
        openVoice(app)
        let spoken = app.staticTexts["voice.spoken"]
        XCTAssertTrue(spoken.waitForExistence(timeout: 15), "ACE spoke")
        XCTAssertTrue(wait(spoken, "==", "That did not go through. Say it once more."), "spoken: \(spoken.label)")
        XCTAssertTrue(wait(app.staticTexts["voice.state"], "==", "Listening", timeout: 5))
    }

    // MARK: Without the fake, the Simulator offers no Talk

    func testNoTalkWithoutVoice() {
        let app = launchFixture([])
        XCTAssertTrue(app.buttons["thread.mic"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["thread.talk"].exists, "no Talk where the engine cannot listen")
    }

    // MARK: (5) Screenshot for scripts/shots.sh voice

    /// Voice mode on the design fixture with ACE speaking the fixture's reply (`ACE_SHOT_OUT` is the PNG path).
    func testScreenshot() throws {
        guard let out = ProcessInfo.processInfo.environment["ACE_SHOT_OUT"], !out.isEmpty else {
            throw XCTSkip("Only for scripts/shots.sh voice")
        }
        let script = ProcessInfo.processInfo.environment["ACE_SHOT_VOICE_SCRIPT"] ?? "Call the bank"
        let app = launchFixture(["-ACEVoiceMode", "fake", "-ACEVoiceScript", script])
        openVoice(app)
        // Mid-utterance: his words, the moving meter, "Listening". The whole utterance shows for 0.6 s, shorter
        // than an expectation's polling, so look ten times a second.
        let words = element(app, "voice.text")
        let deadline = Date().addingTimeInterval(8)
        while Date() < deadline, !(words.exists && words.label == script) {
            Thread.sleep(forTimeInterval: 0.1)
        }
        XCTAssertEqual(words.label, script)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: out))
    }

    // MARK: The server

    private func serverAnswers() async -> Bool {
        var request = URLRequest(url: baseURL.appending(path: "api/health"))
        request.timeoutInterval = 3
        guard let (_, response) = try? await URLSession.shared.data(for: request) else { return false }
        return (response as? HTTPURLResponse)?.statusCode == 200
    }

    private func resetDesignSeed() async throws {
        var request = URLRequest(url: baseURL.appending(path: "api/dev/reset"))
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("Bearer dev", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(#"{"seed":"design"}"#.utf8)
        let (_, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue((200..<300).contains(status), "design seed reset answered \(status)")
    }
}
