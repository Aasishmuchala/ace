import XCTest

/// "Connect Gmail", against the local server and the Google stand-in. Nothing here reaches Google: the app is launched
/// with `-ACEGoogleBaseURL` pointing at the stand-in and `-ACEGoogleClientID` set to the stand-in's vector id.
///
/// Needs both, from the test runner's environment (pass them as `TEST_RUNNER_<name>=…` in front of `xcodebuild`):
/// - `ACE_LIVE_URL`: the local server with the Gmail base set
///   (`ACE_GMAIL_BASE=http://127.0.0.1:4395 ACE_PORT=4168 sh scripts/dev.sh`: memory store, stub assistant, bearer "dev").
/// - `ACE_GOOGLE_URL`: the stand-in (`PORT=4395 node scripts/google-standin.mjs`), as `http://127.0.0.1:4395`.
/// Each test is skipped when either is missing or does not answer. There is no default address.
///
/// Every launch starts from no Gmail record (`-ACEGoogleKeychainReset`, Debug only); the stand-in and the design seed
/// are reset before each test, and the record is cleared again after it.
@MainActor
final class MailConnectTests: XCTestCase {
    private static let now = "2026-12-08T04:30:00Z"
    private static let client = "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com"
    private static let question = "What mail is waiting?"
    private static let listed = "Arun Mehta · Render farm quote"
    private static let disconnected = "Gmail is disconnected. Connect it again in Settings."
    private static let notConnected = "Gmail is not connected. Connect it in Settings."

    private var server: URL!
    private var standin: URL!

    override func setUp() async throws {
        continueAfterFailure = false
        let env = ProcessInfo.processInfo.environment
        guard let s = env["ACE_LIVE_URL"].flatMap({ $0.isEmpty ? nil : URL(string: $0) }),
              let g = env["ACE_GOOGLE_URL"].flatMap({ $0.isEmpty ? nil : URL(string: $0) }) else {
            throw XCTSkip("Set ACE_LIVE_URL and ACE_GOOGLE_URL (TEST_RUNNER_…) to run against the stand-in")
        }
        server = s
        standin = g
        guard await answers(server.appending(path: "api/health")),
              await answers(standin.appending(path: "__log")) else {
            throw XCTSkip("The local server or the stand-in does not answer")
        }
        try await post(server.appending(path: "api/dev/reset"), #"{"seed":"design"}"#, bearer: "dev")
        try await post(standin.appending(path: "__reset"), "{}")
        try await mode("ok")
    }

    override func tearDown() {
        // Leave no Gmail record behind for the other test classes: the record is read (and so reset) when Settings
        // first draws the section.
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEGoogleKeychainReset", "-ACEGoogleClientID", Self.client,
                               "-ACEScreen", "thread"]
        app.launch()
        if app.buttons["header.wordmark"].waitForExistence(timeout: 10) {
            app.buttons["header.wordmark"].tap()
            _ = app.descendants(matching: .any)["settings.screen"].waitForExistence(timeout: 5)
        }
        app.terminate()
    }

    // MARK: (1) Connect

    func testConnectShowsAccount() async throws {
        let app = launch()
        connect(app)
        XCTAssertTrue(app.buttons["settings.mail.disconnect"].exists)
        XCTAssertEqual(app.buttons["settings.mail.disconnect"].label, "Disconnect")
        XCTAssertFalse(app.buttons["settings.mail.connect"].exists)
        XCTAssertFalse(app.staticTexts["settings.mail.note"].exists, "no sentence after a good sign-in")
        shot("mail-settings-connected")

        let log = try await standinLog()
        XCTAssertEqual(log["authorize"], 1)
        XCTAssertEqual(log["token"], 1, "one code exchange")
        XCTAssertEqual(log["revoke"], 0)
        XCTAssertEqual(log["bad_requests"], 0)
        XCTAssertEqual(log["token_in_url"], 0)
    }

    // MARK: (2) The lent token reads the waiting list

    func testWaitingMailListsAfterConnect() async throws {
        let app = launch()
        connect(app)
        closeSettings(app)
        send(app, Self.question)
        XCTAssertTrue(text(app, Self.listed).waitForExistence(timeout: 30), "the waiting list")
        let log = try await standinLog()
        XCTAssertGreaterThan(log["lists"] ?? 0, 0, "the server read the list with the lent token")
        XCTAssertEqual(log["refresh"], 0)
        XCTAssertEqual(log["bad_requests"], 0)
        XCTAssertEqual(log["token_in_url"], 0)
        XCTAssertEqual(log["forbidden_calls"], 0)
    }

    // MARK: (3) A box left unticked: revoked at once, nothing kept

    func testPartialGrantRevokesAndKeepsNothing() async throws {
        try await mode("partial")
        let app = launch()
        openSettings(app)
        tapConnect(app)
        let note = app.staticTexts["settings.mail.note"]
        XCTAssertTrue(waitForSheet(app, until: note), "a sentence came back")
        XCTAssertEqual(note.label, "Gmail signed in, but a box was left unticked. Try again and allow both.")
        XCTAssertTrue(app.buttons["settings.mail.connect"].exists, "not connected")
        XCTAssertFalse(app.staticTexts["settings.mail.account"].exists)
        let log = try await standinLog()
        XCTAssertEqual(log["token"], 1)
        XCTAssertEqual(log["revoke"], 1, "the token was revoked at once")
        XCTAssertEqual(log["token_in_url"], 0)
    }

    // MARK: (4) He declines

    func testDeniedSaysCancelled() async throws {
        try await mode("denied")
        let app = launch()
        openSettings(app)
        tapConnect(app)
        let note = app.staticTexts["settings.mail.note"]
        XCTAssertTrue(waitForSheet(app, until: note), "a sentence came back")
        XCTAssertEqual(note.label, "Sign-in was cancelled.")
        XCTAssertTrue(app.buttons["settings.mail.connect"].exists)
        let log = try await standinLog()
        XCTAssertEqual(log["authorize"], 1)
        XCTAssertEqual(log["token"], 0, "no code exchange")
    }

    // MARK: (5) A refused token: the sentence, one refresh, the account kept, the next question answered

    func testExpiredTokenRefreshesOnceAndKeepsAccount() async throws {
        let app = launch()
        connect(app)
        closeSettings(app)
        try await mode("expired")
        send(app, Self.question)
        XCTAssertTrue(text(app, Self.disconnected).waitForExistence(timeout: 30), "the first answer")
        let reachedRefresh = await waitForLog("refresh", 1)
        XCTAssertTrue(reachedRefresh, "one refresh after mail_error auth")

        openSettings(app)
        let account = app.staticTexts["settings.mail.account"]
        XCTAssertTrue(account.waitForExistence(timeout: 5), "Settings still shows the account")
        XCTAssertEqual(account.label, "owner@example.com")
        XCTAssertFalse(app.buttons["settings.mail.connect"].exists, "no reconnect offered")
        closeSettings(app)

        send(app, Self.question)
        XCTAssertTrue(text(app, Self.listed).waitForExistence(timeout: 30), "the same question gets the list")
        let log = try await standinLog()
        XCTAssertEqual(log["refresh"], 1)
        XCTAssertEqual(log["token_in_url"], 0)
    }

    // MARK: (6) A dead sign-in: the sentence, then Connect again, and no token lent

    func testRevokedSignInAsksToConnectAgain() async throws {
        let app = launch()
        connect(app)
        closeSettings(app)
        try await mode("revoked")
        send(app, Self.question)
        XCTAssertTrue(text(app, Self.disconnected).waitForExistence(timeout: 30), "the first answer")
        let reachedRefresh = await waitForLog("refresh", 1)
        XCTAssertTrue(reachedRefresh, "one refresh, refused")

        openSettings(app)
        XCTAssertTrue(app.buttons["settings.mail.connect"].waitForExistence(timeout: 10), "Connect again")
        XCTAssertFalse(app.staticTexts["settings.mail.account"].exists)
        closeSettings(app)

        send(app, Self.question)
        XCTAssertTrue(text(app, Self.notConnected).waitForExistence(timeout: 30), "no token was lent")
        let log = try await standinLog()
        XCTAssertEqual(log["refresh"], 1, "nothing more was refreshed")
        XCTAssertEqual(log["token_in_url"], 0)
    }

    // MARK: (7) Disconnect revokes, and Connect is back

    func testDisconnectRevokes() async throws {
        let app = launch()
        connect(app)
        app.buttons["settings.mail.disconnect"].tap()
        XCTAssertTrue(app.buttons["settings.mail.connect"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.buttons["settings.mail.connect"].label, "Connect Gmail")
        XCTAssertFalse(app.staticTexts["settings.mail.account"].exists)
        let reachedRevoke = await waitForLog("revoke", 1)
        XCTAssertTrue(reachedRevoke)
        let log = try await standinLog()
        XCTAssertEqual(log["token_in_url"], 0)
    }

    // MARK: (8) No client id in the build

    func testNoClientIDIsNotSetUp() async throws {
        let app = launch(clientID: "none")
        openSettings(app)
        let note = app.staticTexts["settings.mail.note"]
        XCTAssertTrue(note.waitForExistence(timeout: 5))
        XCTAssertEqual(note.label, "Gmail is not set up in this build.")
        XCTAssertFalse(app.buttons["settings.mail.connect"].exists, "no button")
        XCTAssertFalse(app.buttons["settings.mail.disconnect"].exists)
        XCTAssertTrue(app.staticTexts[
            "ACE reads the mail that waits on you and writes replies. Nothing is sent until you tap Send."].exists)
        let log = try await standinLog()
        XCTAssertEqual(log["authorize"], 0)
    }

    // MARK: Signing out of ACE disconnects Gmail

    func testSignOutDisconnects() async throws {
        let app = launch()
        connect(app)
        let signOut = app.buttons["settings.signOut"]
        XCTAssertTrue(signOut.waitForExistence(timeout: 5))
        signOut.tap()
        let reachedRevoke = await waitForLog("revoke", 1)
        XCTAssertTrue(reachedRevoke, "the sign-out revoked the Gmail sign-in")
    }

    // MARK: Driving the app

    /// With `ACE_SHOT_DIR` set, saves a screenshot there as `<name>.png` (design checks; nothing otherwise).
    private func shot(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["ACE_SHOT_DIR"], !dir.isEmpty else { return }
        let url = URL(fileURLWithPath: dir).appending(path: name + ".png")
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: url)
    }

    private func launch(clientID: String = MailConnectTests.client) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", server.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                               "-ACEGoogleBaseURL", standin.absoluteString, "-ACEGoogleClientID", clientID,
                               "-ACEGoogleKeychainReset", "-ACEChatGPTReset", "-ACEScreen", "thread"]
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

    /// Settings, Connect Gmail, the system prompt; Settings stays open with the account shown.
    private func connect(_ app: XCUIApplication) {
        openSettings(app)
        tapConnect(app)
        let account = app.staticTexts["settings.mail.account"]
        XCTAssertTrue(waitForSheet(app, until: account), "connected")
        XCTAssertEqual(account.label, "owner@example.com")
    }

    private func tapConnect(_ app: XCUIApplication) {
        let button = app.buttons["settings.mail.connect"]
        XCTAssertTrue(button.waitForExistence(timeout: 5))
        XCTAssertEqual(button.label, "Connect Gmail")
        button.tap()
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
    }

    private func composer(_ app: XCUIApplication) -> XCUIElement {
        let view = app.textViews["composer"]
        return view.exists ? view : app.textFields["composer"]
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    /// The newest text with this label.
    private func text(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label == %@", label)).firstMatch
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

    /// The stand-in's counts (it logs counts only, never a token; `last_draft` is left out).
    private func standinLog() async throws -> [String: Int] {
        let (data, _) = try await URLSession.shared.data(from: standin.appending(path: "__log"))
        let object = (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        return object.compactMapValues { $0 as? Int }
    }

    /// Waits until the stand-in's count `key` reaches `target`, 15 s at most.
    private func waitForLog(_ key: String, _ target: Int) async -> Bool {
        let deadline = Date().addingTimeInterval(15)
        while Date() < deadline {
            if let log = try? await standinLog(), (log[key] ?? 0) >= target { return (log[key] ?? 0) == target }
            try? await Task.sleep(for: .milliseconds(300))
        }
        return false
    }
}
