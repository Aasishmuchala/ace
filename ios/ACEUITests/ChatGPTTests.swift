import XCTest

/// "Continue with ChatGPT" and the relay, against the local server and the OpenAI stand-in. Nothing here reaches
/// OpenAI: the app is launched with `-ACEOpenAIBase` pointing at the stand-in.
///
/// Needs both, from the test runner's environment (pass them as `TEST_RUNNER_<name>=…` in front of `xcodebuild`):
/// - `ACE_LIVE_URL`: the local server (`ACE_PORT=4158 sh scripts/dev.sh`: memory store, stub assistant, bearer "dev").
/// - `ACE_OPENAI_STANDIN`: the stand-in (`PORT=4391 node scripts/openai-standin.mjs`), as `http://127.0.0.1:4391`.
/// Each test is skipped when either is missing or does not answer. There is no default address.
///
/// Every launch starts from no ChatGPT record (`-ACEChatGPTReset`, Debug only); the stand-in and the design seed are
/// reset before each test, and the record is cleared again after it.
@MainActor
final class ChatGPTTests: XCTestCase {
    private static let now = "2026-12-07T02:30:00Z"
    private static let disconnected = "ChatGPT is disconnected. Connect it again in Settings."

    private var server: URL!
    private var standin: URL!

    override func setUp() async throws {
        continueAfterFailure = false
        let env = ProcessInfo.processInfo.environment
        guard let s = env["ACE_LIVE_URL"].flatMap({ $0.isEmpty ? nil : URL(string: $0) }),
              let o = env["ACE_OPENAI_STANDIN"].flatMap({ $0.isEmpty ? nil : URL(string: $0) }) else {
            throw XCTSkip("Set ACE_LIVE_URL and ACE_OPENAI_STANDIN (TEST_RUNNER_…) to run against the stand-in")
        }
        server = s
        standin = o
        guard await answers(server.appending(path: "api/health")),
              await answers(standin.appending(path: "__log")) else {
            throw XCTSkip("The local server or the stand-in does not answer")
        }
        try await post(server.appending(path: "api/dev/reset"), #"{"seed":"design"}"#, bearer: "dev")
        try await post(standin.appending(path: "__reset"), "{}")
    }

    override func tearDown() {
        // Leave no ChatGPT record behind for the other test classes. The record is forgotten when the ChatGPT
        // account is first read, which Thread does (its plan line), so the launch waits for Thread before it ends.
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "thread", "-ACEChatGPTReset"]
        app.launch()
        _ = app.descendants(matching: .any)["screen.thread"].waitForExistence(timeout: 15)
        app.terminate()
    }

    // MARK: (1) Connect

    func testConnectShowsEmailAndPlanLine() async throws {
        let app = launch()
        connect(app)
        XCTAssertEqual(app.staticTexts["settings.chatgpt.status"].label, "Using ChatGPT plan")
        XCTAssertTrue(app.buttons["settings.chatgpt.usage"].exists)
        XCTAssertEqual(app.buttons["settings.chatgpt.usage"].label, "Manage usage")
        XCTAssertTrue(app.buttons["settings.chatgpt.provider.chatgpt"].isSelected, "ChatGPT plan is chosen")
        let model = element(app, "settings.chatgpt.model")
        XCTAssertTrue(wait(model, "value", "==", "GPT-6.2 Sol"), "default model: \(String(describing: model.value))")
        shot("chatgpt-settings")
        closeSettings(app)
        let plan = app.staticTexts["thread.plan"]
        XCTAssertTrue(plan.waitForExistence(timeout: 5))
        XCTAssertEqual(plan.label, "Using ChatGPT plan")
        shot("chatgpt-thread")

        let log = try await standinLog()
        XCTAssertEqual(log["authorize"], 1)
        XCTAssertEqual(log["token"], 1, "one code exchange")
        XCTAssertEqual(log["bad_requests"], 0)
        XCTAssertEqual(log["token_in_url"], 0)
        print("CHATGPT-LOG connect: \(log)")
    }

    // MARK: (2) A message goes through the relay

    func testMessageIsFiledThroughChatGPT() async throws {
        let app = launch()
        connect(app)
        closeSettings(app)
        let before = try await laterCount()
        let filed = count(app, "Filed.")
        send(app, "Call the bank")
        XCTAssertTrue(waitForCount(app, "Filed.", filed + 1, timeout: 30), "the relayed reply is \"Filed.\"")
        XCTAssertTrue(text(app, "Call the bank").exists)
        let after = try await laterCount()
        XCTAssertEqual(after, before + 1, "Today's Later count grows")

        let log = try await standinLog()
        XCTAssertEqual(log["responses"], 2, "a tool call, then the reply")
        XCTAssertEqual(log["bad_requests"], 0)
        XCTAssertEqual(log["token_in_url"], 0)
        XCTAssertEqual(log["refresh"], 0)
        print("CHATGPT-LOG message: \(log)")
    }

    // MARK: (3) An expired token is refreshed once, also for two messages at once

    func testExpiredTokenRefreshesOnce() async throws {
        let app = launch()
        connect(app)
        closeSettings(app)
        try await mode("expired")
        let filed = count(app, "Filed.")
        send(app, "Call the bank")
        send(app, "Pay the rent")
        XCTAssertTrue(waitForCount(app, "Filed.", filed + 2, timeout: 40), "both are filed")
        let log = try await standinLog()
        XCTAssertEqual(log["refresh"], 1, "one refresh for both")
        XCTAssertEqual(log["token_in_url"], 0)
        print("CHATGPT-LOG expired: \(log)")
    }

    // MARK: (4) Usage limit

    func testUsageLimitShowsManageUsage() async throws {
        let app = launch()
        connect(app)
        closeSettings(app)
        try await mode("limit")
        send(app, "Call the bank")
        let plan = app.staticTexts["thread.plan"]
        XCTAssertTrue(wait(plan, "label", "==", "Usage limit reached.", timeout: 30), "line: \(plan.label)")
        let reply = app.staticTexts.matching(NSPredicate(format: "label == %@ AND identifier != %@",
                                                         "Usage limit reached.", "thread.plan")).firstMatch
        XCTAssertTrue(reply.exists, "the stored reply")
        XCTAssertTrue(app.buttons["thread.plan.usage"].exists)
        XCTAssertEqual(app.buttons["thread.plan.usage"].label, "Manage usage")
    }

    // MARK: (5) A dead sign-in: the disconnected sentence, then Settings offers Continue again

    func testRevokedSignInAsksToConnectAgain() async throws {
        let app = launch()
        connect(app)
        closeSettings(app)
        // The stand-in forgets every token (as if he removed ACE in ChatGPT), and refuses every refresh.
        try await post(standin.appending(path: "__reset"), "{}")
        try await mode("revoked")
        let replies = count(app, Self.disconnected)
        send(app, "Call the bank")
        XCTAssertTrue(waitForCount(app, Self.disconnected, replies + 1, timeout: 30), "the disconnected sentence")
        XCTAssertTrue(wait(app.staticTexts["thread.plan"], "label", "==", "ChatGPT needs attention in Settings."))
        var log = try await standinLog()
        XCTAssertEqual(log["refresh"], 1)
        XCTAssertEqual(log["responses"], 1)

        openSettings(app)
        XCTAssertTrue(app.buttons["settings.chatgpt.connect"].waitForExistence(timeout: 5), "Continue again")
        closeSettings(app)

        // The next message goes to the server's own assistant and never reaches the stand-in.
        let filed = count(app, "Filed.")
        send(app, "Pay the rent")
        XCTAssertTrue(waitForCount(app, "Filed.", filed + 1, timeout: 20))
        log = try await standinLog()
        XCTAssertEqual(log["responses"], 1, "nothing more reached the stand-in")
        XCTAssertEqual(log["refresh"], 1)
    }

    // MARK: (6) He declines

    func testDeniedSaysCancelled() async throws {
        try await mode("denied")
        let app = launch()
        openSettings(app)
        tapConnect(app)
        let note = app.staticTexts["settings.chatgpt.note"]
        XCTAssertTrue(waitForSheet(app, until: note), "a sentence came back")
        XCTAssertEqual(note.label, "Sign-in was cancelled.")
        XCTAssertTrue(app.buttons["settings.chatgpt.connect"].exists)
        let log = try await standinLog()
        XCTAssertEqual(log["authorize"], 1)
        XCTAssertEqual(log["token"], 0, "no code exchange")
    }

    // MARK: Plan use not allowed, then allowed

    func testNoPlanSavesNothingThenConnects() async throws {
        try await mode("noplan")
        let app = launch()
        openSettings(app)
        tapConnect(app)
        let note = app.staticTexts["settings.chatgpt.note"]
        XCTAssertTrue(waitForSheet(app, until: note))
        XCTAssertEqual(note.label, "ChatGPT signed in, but plan use was not allowed. Try again and allow it.")
        XCTAssertTrue(app.buttons["settings.chatgpt.connect"].exists, "not connected")
        var log = try await standinLog()
        XCTAssertEqual(log["token"], 0, "nothing exchanged, nothing saved")

        try await mode("ok")
        tapConnect(app)
        finishConnect(app)
        log = try await standinLog()
        XCTAssertEqual(log["authorize"], 2)
        XCTAssertEqual(log["token"], 1)
        XCTAssertEqual(log["bad_requests"], 0, "the second sign-in used the issued client id")
    }

    // MARK: (7) Provider set to Server

    func testServerProviderNeverReachesTheStandIn() async throws {
        let app = launch()
        connect(app)
        let server = app.buttons["settings.chatgpt.provider.server"]
        XCTAssertTrue(server.exists)
        server.tap()
        XCTAssertTrue(wait(server, "selected", "==", "1"))
        let before = try await standinLog()
        closeSettings(app)
        XCTAssertFalse(app.staticTexts["thread.plan"].exists, "no plan line on Server")
        let filed = count(app, "Filed.")
        send(app, "Call the bank")
        XCTAssertTrue(waitForCount(app, "Filed.", filed + 1, timeout: 20), "the stub's reply")
        openSettings(app)
        XCTAssertTrue(app.buttons["settings.chatgpt.provider.server"].isSelected, "Server stays chosen")
        let after = try await standinLog()
        XCTAssertEqual(after["responses"], 0)
        XCTAssertEqual(after, before, "the stand-in saw no request at all")
    }

    // MARK: (8) Disconnect revokes, and the next connect still works

    func testDisconnectRevokesOnce() async throws {
        let app = launch()
        connect(app)
        app.buttons["settings.chatgpt.disconnect"].tap()
        XCTAssertTrue(app.buttons["settings.chatgpt.connect"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["settings.chatgpt.note"].exists, "the revoke was confirmed")
        var log = try await standinLog()
        XCTAssertEqual(log["revoke"], 1)

        tapConnect(app)
        finishConnect(app, welcome: false)
        log = try await standinLog()
        XCTAssertEqual(log["authorize"], 2)
        XCTAssertEqual(log["bad_requests"], 0)
        XCTAssertEqual(log["token_in_url"], 0)
    }

    // MARK: Driving the app

    /// With `ACE_SHOT_DIR` set, saves a screenshot there as `<name>.png` (design checks; nothing otherwise).
    private func shot(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["ACE_SHOT_DIR"], !dir.isEmpty else { return }
        let url = URL(fileURLWithPath: dir).appending(path: name + ".png")
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: url)
    }

    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", server.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                               "-ACEOpenAIBase", standin.absoluteString, "-ACEChatGPTReset", "-ACEScreen", "thread"]
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 20))
        XCTAssertTrue(composer(app).waitForExistence(timeout: 10))
        return app
    }

    private func openSettings(_ app: XCUIApplication) {
        app.buttons["header.wordmark"].tap()
        XCTAssertTrue(element(app, "settings.screen").waitForExistence(timeout: 5))
    }

    private func closeSettings(_ app: XCUIApplication) {
        app.buttons["settings.done"].tap()
        XCTAssertTrue(app.buttons["header.wordmark"].waitForExistence(timeout: 5))
    }

    /// Settings, Continue with ChatGPT, the system prompt, the one-time notice; Settings stays open.
    private func connect(_ app: XCUIApplication) {
        openSettings(app)
        tapConnect(app)
        finishConnect(app)
    }

    private func tapConnect(_ app: XCUIApplication) {
        let button = app.buttons["settings.chatgpt.connect"]
        XCTAssertTrue(button.waitForExistence(timeout: 5))
        XCTAssertEqual(button.label, "Continue with ChatGPT")
        button.tap()
    }

    private func finishConnect(_ app: XCUIApplication, welcome: Bool = true) {
        if welcome {
            let ok = app.buttons["settings.chatgpt.welcome.ok"]
            XCTAssertTrue(waitForSheet(app, until: ok), "the one-time notice")
            XCTAssertTrue(app.staticTexts["You're using your ChatGPT plan"].exists)
            XCTAssertEqual(ok.label, "Got it")
            ok.tap()
        }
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

    private func send(_ app: XCUIApplication, _ words: String) {
        let field = composer(app)
        field.tap()
        field.typeText(words)
        let send = app.buttons["thread.send"]
        XCTAssertTrue(send.waitForExistence(timeout: 5))
        send.tapWhenReady()
        XCTAssertTrue(text(app, words).waitForExistence(timeout: 5), "his bubble")
    }

    private func composer(_ app: XCUIApplication) -> XCUIElement {
        let view = app.textViews["composer"]
        return view.exists ? view : app.textFields["composer"]
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    private func text(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    /// Message texts with this label (the plan line excluded).
    private func count(_ app: XCUIApplication, _ label: String) -> Int {
        app.staticTexts.matching(NSPredicate(format: "label == %@ AND identifier != %@", label, "thread.plan")).count
    }

    private func waitForCount(_ app: XCUIApplication, _ label: String, _ target: Int, timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if count(app, label) >= target { return true }
            Thread.sleep(forTimeInterval: 0.4)
        }
        return count(app, label) >= target
    }

    private func wait(_ element: XCUIElement, _ key: String, _ op: String, _ value: String,
                      timeout: TimeInterval = 10) -> Bool {
        let format = key == "selected" ? "selected == true" : "\(key) \(op) %@"
        let predicate = key == "selected" ? NSPredicate(format: format) : NSPredicate(format: format, value)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    // MARK: The servers

    private func answers(_ url: URL) async -> Bool {
        var request = URLRequest(url: url)
        request.timeoutInterval = 3
        guard let (_, response) = try? await URLSession.shared.data(for: request) else { return false }
        return (response as? HTTPURLResponse)?.statusCode == 200
    }

    private func post(_ url: URL, _ body: String, bearer: String? = nil) async throws {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let bearer { request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization") }
        request.httpBody = Data(body.utf8)
        let (_, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue((200..<300).contains(status), "\(url.path()) answered \(status)")
    }

    private func mode(_ name: String) async throws {
        try await post(standin.appending(path: "__mode"), #"{"mode":"\#(name)"}"#)
    }

    /// The stand-in's counts (it logs counts only, never a token).
    private func standinLog() async throws -> [String: Int] {
        let (data, _) = try await URLSession.shared.data(from: standin.appending(path: "__log"))
        return (try JSONSerialization.jsonObject(with: data) as? [String: Int]) ?? [:]
    }

    /// `later_count` of the server's state.
    private func laterCount() async throws -> Int {
        var request = URLRequest(url: server.appending(path: "api/state"))
        request.setValue("Bearer dev", forHTTPHeaderField: "Authorization")
        request.setValue(Self.now, forHTTPHeaderField: "x-ace-now")
        let (data, _) = try await URLSession.shared.data(for: request)
        let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        return try XCTUnwrap(object?["later_count"] as? Int, "later_count in the state")
    }
}
