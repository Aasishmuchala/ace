import XCTest

/// Stage 7 across its features (T52): voice mode, a device card said aloud, the ChatGPT relay, and Share to ACE, all
/// in one app run each. The fakes are the Debug-only ones the feature tests use: `-ACEVoiceMode fake` (a scripted
/// engine and a silent speech output that shows each sentence in the hidden `voice.spoken`), `-ACEDeviceFake`
/// (recorders behind the hidden `device.last`), `-ACEOpenAIBase` (the OpenAI stand-in) and `-ACEShareSeed`.
///
/// Needs, from the test runner's environment (pass them as `TEST_RUNNER_<name>=…` in front of `xcodebuild`):
/// - `ACE_LIVE_URL`: the local server (`ACE_PORT=4162 sh scripts/dev.sh`: memory store, stub assistant, bearer "dev").
///   Every live test is skipped without it; there is no default address.
/// - `ACE_OPENAI_STANDIN`: the stand-in (`PORT=4192 node scripts/openai-standin.mjs`), as `http://127.0.0.1:4192`.
///   Only the ChatGPT test needs it and is skipped without it.
/// The design seed is loaded again before each live test. Nothing here reaches OpenAI, Supabase or the real desk.
@MainActor
final class StageSevenTests: XCTestCase {
    private static let now = "2026-12-07T02:30:00Z"
    private static let addedReminder = "Added to Reminders."

    private var env: [String: String] { ProcessInfo.processInfo.environment }
    private var groupOff: Bool { env["ACE_EXPECT_GROUP"] == "off" }

    override func setUp() {
        continueAfterFailure = false
    }

    // MARK: (1) A reminder by voice: the card is offered aloud, "Add reminder" said back adds it

    func testVoiceReminderSaidBack() async throws {
        let server = try await liveServer()
        let app = try await launchLive(server, script: "remind me to call the bank|Add reminder", ["-ACEDeviceFake"])
        openVoice(app)

        let seen = spokenSentences(app, until: Self.addedReminder, timeout: 30)
        XCTAssertEqual(seen.last, Self.addedReminder, "spoken: \(seen)")
        XCTAssertGreaterThanOrEqual(seen.count, 2, "spoken: \(seen)")
        XCTAssertTrue(seen.first?.hasSuffix("Say Add reminder.") == true, "first spoken: \(seen.first ?? "nothing")")
        XCTAssertTrue(seen.first?.hasPrefix("Ready. Tap to add.") == true, "the stub's card: \(seen.first ?? "")")
        assertDeviceLast(app, startsWith: "reminder|Call the bank")
        XCTAssertTrue(wait(app.staticTexts["voice.state"], "label", "==", "Listening"), "listens again")

        endVoice(app)
        XCTAssertTrue(text(app, "Remind me to call the bank.").waitForExistence(timeout: 5), "his words in Thread")
    }

    // MARK: (2) The same through the ChatGPT plan: the card arrives through the relay

    func testVoiceReminderThroughChatGPT() async throws {
        let server = try await liveServer()
        let standin = try await openAIStandIn()
        try await post(standin.appending(path: "__reset"), "{}")
        addTeardownBlock { @MainActor in Self.clearChatGPT() }

        let app = try await launchLive(server, script: "remind me to call the bank|Add reminder",
                             ["-ACEDeviceFake", "-ACEOpenAIBase", standin.absoluteString, "-ACEChatGPTReset"])
        connectChatGPT(app)
        let plan = app.staticTexts["thread.plan"]
        XCTAssertTrue(plan.waitForExistence(timeout: 10), "the plan line")
        XCTAssertEqual(plan.label, "Using ChatGPT plan")
        openVoice(app)

        let seen = spokenSentences(app, until: Self.addedReminder, timeout: 40)
        XCTAssertEqual(seen.last, Self.addedReminder, "spoken: \(seen)")
        XCTAssertGreaterThanOrEqual(seen.count, 2, "spoken: \(seen)")
        XCTAssertTrue(seen.first?.hasSuffix("Say Add reminder.") == true, "first spoken: \(seen.first ?? "nothing")")
        assertDeviceLast(app, startsWith: "reminder|Call the bank")

        let log = try await standinLog(standin)
        XCTAssertEqual(log["responses"], 2, "a device_action call, then the reply: \(log)")
        XCTAssertEqual(log["bad_requests"], 0, "\(log)")
        XCTAssertEqual(log["token_in_url"], 0, "\(log)")
        endVoice(app)
    }

    // MARK: (3) A question: the stub's sentence, then listening again

    func testVoiceQuestionGetsStubAnswer() async throws {
        let server = try await liveServer()
        let app = try await launchLive(server, script: "What is waiting?", [])
        openVoice(app)
        let spoken = app.staticTexts["voice.spoken"]
        XCTAssertTrue(spoken.waitForExistence(timeout: 15))
        XCTAssertTrue(wait(spoken, "label", "==", "Stub mode. No answer yet.", timeout: 20), "spoken: \(spoken.label)")
        let state = app.staticTexts["voice.state"]
        XCTAssertTrue(wait(state, "label", "==", "Listening"), "state: \(state.label)")
        XCTAssertTrue(wait(state, "value", "BEGINSWITH", "Listening Thinking ACE Listening"),
                      "trail: \(String(describing: state.value))")
        endVoice(app)
        XCTAssertTrue(text(app, "What is waiting?").waitForExistence(timeout: 5))
    }

    // MARK: (4) Share, then voice: the shared entry is filed first and the spoken turn still completes

    func testSharedEntryThenVoiceTurn() async throws {
        let server = try await liveServer()
        try XCTSkipIf(groupOff, "no App Group in this build")
        try emptyInbox()
        try await resetDesignSeed(server)
        let before = try await laterCount(server)

        let app = try await launchLive(server, script: "Call the bank", ["-ACEShareSeed", "Read the lease"],
                                       reset: false)
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 20), "the hooks ran after the load")
        XCTAssertTrue(wait(inbox, "label", "==", "0", timeout: 20), "inbox: \(inbox.label)")
        let shared = try await laterCount(server)
        XCTAssertEqual(shared, before + 1, "Later grows by one before the first spoken turn")

        openVoice(app)
        let spoken = app.staticTexts["voice.spoken"]
        XCTAssertTrue(spoken.waitForExistence(timeout: 15))
        XCTAssertTrue(wait(spoken, "label", "==", "Filed.", timeout: 20), "spoken: \(spoken.label)")
        XCTAssertTrue(wait(app.staticTexts["voice.state"], "label", "==", "Listening"))
        let after = try await laterCount(server)
        XCTAssertEqual(after, before + 2, "the spoken turn filed one more")
        endVoice(app)
        XCTAssertTrue(text(app, "Call the bank.").waitForExistence(timeout: 5))
    }

    // MARK: Screenshot for scripts/shots.sh chatgpt

    /// Settings with the ChatGPT section, on the design fixture (`ACE_SHOT_OUT` is the PNG path). With
    /// `ACE_OPENAI_STANDIN` set it connects to the stand-in first and shows the connected face; otherwise the face
    /// with "Continue with ChatGPT".
    func testScreenshotChatGPT() async throws {
        guard let out = env["ACE_SHOT_OUT"], !out.isEmpty else {
            throw XCTSkip("Only for scripts/shots.sh chatgpt")
        }
        addTeardownBlock { @MainActor in Self.clearChatGPT() }
        var arguments = ["-ACEFixture", "design", "-ACEScreen", "thread", "-ACEChatGPTReset"]
        let standin = try? await openAIStandIn()
        if let standin {
            try await post(standin.appending(path: "__reset"), "{}")
            arguments += ["-ACEOpenAIBase", standin.absoluteString]
        }
        let app = XCUIApplication()
        app.launchArguments = arguments
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 15))
        openSettings(app)
        if standin != nil {
            tapConnect(app)
            finishConnect(app)
        } else {
            XCTAssertTrue(app.buttons["settings.chatgpt.connect"].waitForExistence(timeout: 5))
        }
        try await Task.sleep(for: .seconds(1))
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: out))
    }

    // MARK: Voice mode

    private func openVoice(_ app: XCUIApplication) {
        let talk = app.buttons["thread.talk"]
        XCTAssertTrue(talk.waitForExistence(timeout: 10), "Talk is drawn with the fake engine")
        talk.tap()
        XCTAssertTrue(element(app, "voice.screen").waitForExistence(timeout: 5))
    }

    private func endVoice(_ app: XCUIApplication) {
        app.buttons["voice.end"].tap()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 5), "Thread is back")
    }

    /// Every sentence `voice.spoken` shows, in order, until `last` shows or the time is up. Looks ten times a second:
    /// a sentence stays only while ACE "speaks" it (0.3 s) and the next utterance is heard (about 1.8 s).
    private func spokenSentences(_ app: XCUIApplication, until last: String, timeout: TimeInterval) -> [String] {
        let spoken = app.staticTexts["voice.spoken"]
        XCTAssertTrue(spoken.waitForExistence(timeout: 15), "the silent speech output")
        var seen: [String] = []
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let label = spoken.exists ? spoken.label : ""
            if !label.isEmpty, seen.last != label { seen.append(label) }
            if label == last { break }
            Thread.sleep(forTimeInterval: 0.1)
        }
        return seen
    }

    private func assertDeviceLast(_ app: XCUIApplication, startsWith prefix: String,
                                  file: StaticString = #filePath, line: UInt = #line) {
        let last = element(app, "device.last")
        XCTAssertTrue(last.waitForExistence(timeout: 10), "device.last missing", file: file, line: line)
        XCTAssertTrue(wait(last, "label", "BEGINSWITH", prefix), "device.last is \"\(last.label)\"",
                      file: file, line: line)
    }

    // MARK: ChatGPT

    private func openSettings(_ app: XCUIApplication) {
        app.buttons["header.wordmark"].tap()
        XCTAssertTrue(element(app, "settings.screen").waitForExistence(timeout: 5))
    }

    private func closeSettings(_ app: XCUIApplication) {
        app.buttons["settings.done"].tap()
        XCTAssertTrue(app.buttons["header.wordmark"].waitForExistence(timeout: 5))
    }

    /// Settings, Continue with ChatGPT, the system prompt, the one-time notice, then back to Thread.
    private func connectChatGPT(_ app: XCUIApplication) {
        openSettings(app)
        tapConnect(app)
        finishConnect(app)
        closeSettings(app)
    }

    private func tapConnect(_ app: XCUIApplication) {
        let button = app.buttons["settings.chatgpt.connect"]
        XCTAssertTrue(button.waitForExistence(timeout: 5))
        button.tap()
    }

    private func finishConnect(_ app: XCUIApplication) {
        let ok = app.buttons["settings.chatgpt.welcome.ok"]
        XCTAssertTrue(waitForSheet(app, until: ok), "the one-time notice")
        ok.tap()
        let email = app.staticTexts["settings.chatgpt.email"]
        XCTAssertTrue(waitForSheet(app, until: email), "connected")
        XCTAssertEqual(email.label, "owner@example.com")
    }

    /// Answers the system's "Wants to Use … to Sign In" prompt (Continue) until `element` shows, 40 s at most.
    private func waitForSheet(_ app: XCUIApplication, until element: XCUIElement) -> Bool {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let deadline = Date().addingTimeInterval(40)
        while Date() < deadline {
            if element.exists { return true }
            for alert in springboard.alerts.allElementsBoundByIndex + app.alerts.allElementsBoundByIndex
            where alert.exists && alert.buttons["Continue"].exists {
                alert.buttons["Continue"].tap()
            }
            Thread.sleep(forTimeInterval: 0.4)
        }
        return element.exists
    }

    /// Leaves no ChatGPT record behind for the other test classes. The record is forgotten when the ChatGPT account is
    /// first read, which Thread does (its plan line), so the launch waits for Thread before it ends.
    private static func clearChatGPT() {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "thread", "-ACEChatGPTReset"]
        app.launch()
        _ = app.descendants(matching: .any)["screen.thread"].waitForExistence(timeout: 15)
        XCTAssertFalse(app.staticTexts["thread.plan"].exists, "the ChatGPT record was forgotten")
        app.terminate()
    }

    // MARK: Driving the app

    /// Loads the design seed (unless `reset` is false), then launches Thread against the local server with the
    /// scripted voice engine.
    private func launchLive(_ server: URL, script: String, _ extra: [String],
                            reset: Bool = true) async throws -> XCUIApplication {
        if reset { try await resetDesignSeed(server) }
        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", server.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                               "-ACEScreen", "thread", "-ACEVoiceMode", "fake", "-ACEVoiceScript", script] + extra
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 20))
        return app
    }

    /// Files whatever an earlier run left in the share inbox into the fixture (which keeps nothing).
    private func emptyInbox() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design"]
        app.launch()
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 20))
        XCTAssertTrue(wait(inbox, "label", "==", "0", timeout: 20), "inbox before: \(inbox.label)")
        app.terminate()
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    private func text(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    /// Waits until `element`'s `key` ("label" or "value") satisfies `op` with `argument`.
    private func wait(_ element: XCUIElement, _ key: String, _ op: String, _ argument: String,
                      timeout: TimeInterval = 10) -> Bool {
        let predicate = NSPredicate(format: "\(key) \(op) %@", argument)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    // MARK: The servers

    private func liveServer() async throws -> URL {
        guard let base = env["ACE_LIVE_URL"].flatMap({ $0.isEmpty ? nil : URL(string: $0) }) else {
            throw XCTSkip("Set TEST_RUNNER_ACE_LIVE_URL to the local server")
        }
        guard await answers(base.appending(path: "api/health")) else {
            throw XCTSkip("No local server at \(base.absoluteString) (start scripts/dev.sh)")
        }
        return base
    }

    private func openAIStandIn() async throws -> URL {
        guard let base = env["ACE_OPENAI_STANDIN"].flatMap({ $0.isEmpty ? nil : URL(string: $0) }) else {
            throw XCTSkip("Set TEST_RUNNER_ACE_OPENAI_STANDIN to the OpenAI stand-in")
        }
        guard await answers(base.appending(path: "__log")) else {
            throw XCTSkip("No OpenAI stand-in at \(base.absoluteString)")
        }
        return base
    }

    private func answers(_ url: URL) async -> Bool {
        var request = URLRequest(url: url)
        request.timeoutInterval = 3
        guard let (_, response) = try? await URLSession.shared.data(for: request) else { return false }
        return (response as? HTTPURLResponse)?.statusCode == 200
    }

    private func post(_ url: URL, _ body: String, bearer: String? = nil, now: String? = nil) async throws {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let bearer { request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization") }
        if let now { request.setValue(now, forHTTPHeaderField: "x-ace-now") }
        request.httpBody = Data(body.utf8)
        let (_, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue((200..<300).contains(status), "\(url.path()) answered \(status)")
    }

    private func resetDesignSeed(_ server: URL) async throws {
        try await post(server.appending(path: "api/dev/reset"), #"{"seed":"design"}"#, bearer: "dev", now: Self.now)
    }

    /// `later_count` of the server's state.
    private func laterCount(_ server: URL) async throws -> Int {
        var request = URLRequest(url: server.appending(path: "api/state"))
        request.timeoutInterval = 10
        request.setValue("Bearer dev", forHTTPHeaderField: "Authorization")
        request.setValue(Self.now, forHTTPHeaderField: "x-ace-now")
        let (data, _) = try await URLSession.shared.data(for: request)
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(json["later_count"] as? Int)
    }

    /// The stand-in's counts (it logs counts only, never a token).
    private func standinLog(_ standin: URL) async throws -> [String: Int] {
        let (data, _) = try await URLSession.shared.data(from: standin.appending(path: "__log"))
        return (try JSONSerialization.jsonObject(with: data) as? [String: Int]) ?? [:]
    }
}
