import CryptoKit
import XCTest

/// Stage 8 across its features (T71): Gmail read on the ChatGPT plan through the relay, a reply sent from the sheet
/// after the relay drew its card, the reply card in voice mode, a shared chat while Gmail is connected, and Gmail
/// disconnected. Nothing here reaches Google or OpenAI: the server's Gmail base is the Google stand-in
/// (`ACE_GMAIL_BASE`), the app signs in to that stand-in (`-ACEGoogleBaseURL`, `-ACEGoogleClientID`) or lends one of
/// its tokens (`-ACEMailAccessToken`, fetched after the stand-in's reset and never printed), and the ChatGPT plan is
/// the OpenAI stand-in (`-ACEOpenAIBase`).
///
/// Needs, from the test runner's environment (pass them as `TEST_RUNNER_<name>=…` in front of `xcodebuild`):
/// - `ACE_LIVE_URL`: the local server (`ACE_GMAIL_BASE=http://127.0.0.1:4397 ACE_PORT=4171 sh scripts/dev.sh`).
/// - `ACE_GOOGLE_URL`: the Google stand-in (`PORT=4397 node scripts/google-standin.mjs`), as `http://127.0.0.1:4397`.
/// - `ACE_OPENAI_STANDIN`: the OpenAI stand-in (`PORT=4394 node scripts/openai-standin.mjs`), as
///   `http://127.0.0.1:4394`. Only the two ChatGPT tests need it.
/// A test is skipped when a server it needs is not named or does not answer; there is no default address.
///
/// Every launch starts with no Gmail record, no ChatGPT record and no sent reply remembered, and `tearDown` clears all
/// three again for the other classes.
@MainActor
final class StageEightTests: XCTestCase {
    private static let now = "2026-12-08T04:30:00Z"
    private static let t1 = "19b0c1d2e3f40001"
    private static let arun = "Arun Mehta <arun@renderfarm.example>"
    private static let question = "What mail is waiting?"
    private static let notConnected = "Gmail is not connected. Connect it in Settings."
    private static let source = "Gmail · just now"
    /// The text both stand-in models give a reply to the first mail (the stub's and the OpenAI stand-in's).
    private static let replyText = "Thanks. Will confirm today."

    /// The sign-in values of the stand-in's own check (`scripts/google-standin-check.mjs`, contract 4.26's vector).
    private static let client = "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com"
    private static let redirect = "com.googleusercontent.apps.123456789012-abcdefghijklmnopqrstuvwxyz012345:/oauth2redirect"
    private static let scope = "openid email https://www.googleapis.com/auth/gmail.readonly "
        + "https://www.googleapis.com/auth/gmail.compose"

    /// The output of T62's vector, as `ShareChatTests` seeds it (the seed writes line breaks as the two characters `\n`).
    private static let chat = [
        "8 Dec 09:15 Ravi Kumar: Sir, the site photos are uploaded",
        "8 Dec 09:15 Ravi Kumar: Can you approve the slab pour for Thursday?",
        "8 Dec 09:20 Dev Owner: Will check / and confirm by evening",
        "8 Dec 09:21 Ravi Kumar: [media]",
        "8 Dec 09:22 +91 98123 45678: Invoice 0042 is still open",
        "8 Dec 21:23 Ravi Kumar: [media]",
    ].joined(separator: "\\n")
    private static let sharedNote = "[Shared: Ravi Kumar, 6 lines]"

    private var env: [String: String] { ProcessInfo.processInfo.environment }
    private var groupOff: Bool { env["ACE_EXPECT_GROUP"] == "off" }

    override func setUp() {
        continueAfterFailure = false
    }

    override func tearDown() {
        // No Gmail record, no ChatGPT record, no sent reply for the other classes. The ChatGPT record is forgotten when
        // Thread reads it (its plan line), the Gmail record when Settings draws the Gmail section.
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "thread", "-ACEChatGPTReset", "-ACEMailSentReset",
                               "-ACEGoogleKeychainReset", "-ACEGoogleClientID", Self.client]
        app.launch()
        if app.buttons["header.wordmark"].waitForExistence(timeout: 15) {
            app.buttons["header.wordmark"].tap()
            _ = app.descendants(matching: .any)["settings.screen"].waitForExistence(timeout: 5)
        }
        app.terminate()
    }

    // MARK: (1) Gmail connected and the ChatGPT plan connected: the waiting list through the relay

    func testWaitingMailOnChatGPTPlan() async throws {
        let (server, google) = try await servers()
        let openai = try await openAIStandIn()
        try await post(openai.appending(path: "__reset"), "{}")

        let app = try await launch(server, ["-ACEGoogleBaseURL", google.absoluteString, "-ACEGoogleClientID", Self.client,
                                  "-ACEOpenAIBase", openai.absoluteString])
        openSettings(app)
        connectChatGPT(app)
        connectGmail(app)
        closeSettings(app)
        let plan = app.staticTexts["thread.plan"]
        XCTAssertTrue(plan.waitForExistence(timeout: 10), "the plan line")
        XCTAssertEqual(plan.label, "Using ChatGPT plan")

        send(app, Self.question)
        XCTAssertTrue(text(app, "Stand-in. Mail read.").waitForExistence(timeout: 40), "the relay's answer")
        XCTAssertTrue(text(app, Self.source).waitForExistence(timeout: 5), "the source block")

        let model = try await counts(openai)
        XCTAssertEqual(model["responses"], 2, "a mail_inbox call, then the answer: \(model)")
        XCTAssertEqual(model["bad_requests"], 0, "\(model)")
        XCTAssertEqual(model["addresses_seen"], 0, "no address reached the model: \(model)")
        XCTAssertEqual(model["google_tokens_seen"], 0, "no Google token reached the model: \(model)")
        XCTAssertEqual(model["token_in_url"], 0, "\(model)")
        let gmail = try await counts(google)
        XCTAssertEqual(gmail["token"], 1, "one sign-in")
        XCTAssertGreaterThan(gmail["lists"] ?? 0, 0, "the server read the list with the lent token")
        XCTAssertEqual(gmail["bad_requests"], 0, "\(gmail)")
        XCTAssertEqual(gmail["token_in_url"], 0, "\(gmail)")
        XCTAssertEqual(gmail["forbidden_calls"], 0, "\(gmail)")
    }

    // MARK: (2) Through the relay: the reply card, Review reply, Send, one mail

    func testReplyThroughRelaySendsOnce() async throws {
        let (server, google) = try await servers()
        let openai = try await openAIStandIn()
        try await post(openai.appending(path: "__reset"), "{}")
        let token = try await standinToken(google)

        let app = try await launch(server, ["-ACEMailAccessToken", token, "-ACEOpenAIBase", openai.absoluteString])
        openSettings(app)
        connectChatGPT(app)
        closeSettings(app)
        XCTAssertTrue(app.staticTexts["thread.plan"].waitForExistence(timeout: 10), "the plan line")

        send(app, "reply to the first mail")
        let review = app.buttons["button.\(cardID(Self.t1, Self.replyText))"]
        XCTAssertTrue(review.waitForExistence(timeout: 40), "the relay drew the reply card")
        XCTAssertEqual(review.label, "Review reply")
        XCTAssertTrue(text(app, "Ready. Review it, then send.").exists)
        reach(app, review).tap()
        waitForThread(app, to: Self.arun)
        XCTAssertEqual(app.textViews["mail.reply.body"].value as? String, Self.replyText)
        let before = try await counts(google)
        XCTAssertEqual(before["drafts"], 0, "the card and the sheet made nothing by themselves")
        XCTAssertEqual(before["sends"], 0)

        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, "Sent.", timeout: 30), "note: \(noteText(app))")
        let gmail = try await counts(google)
        XCTAssertEqual(gmail["sent"], 1, "one mail went out")
        XCTAssertEqual(gmail["sends"], 1)
        XCTAssertEqual(gmail["drafts"], 1)
        XCTAssertEqual(gmail["direct_sends"], 0)
        XCTAssertEqual(gmail["forbidden_calls"], 0)
        XCTAssertEqual(gmail["token_in_url"], 0)
        let model = try await counts(openai)
        XCTAssertEqual(model["addresses_seen"], 0, "\(model)")
        XCTAssertEqual(model["google_tokens_seen"], 0, "\(model)")
        XCTAssertEqual(model["bad_requests"], 0, "\(model)")

        app.buttons["mail.reply.done"].tap()
        XCTAssertTrue(element(app, "mail.reply.sheet").waitForNonExistence(timeout: 5))
        let note = app.staticTexts["thread.device.note.\(cardID(Self.t1, Self.replyText))"]
        XCTAssertTrue(note.waitForExistence(timeout: 5), "the card shows Sent.")
        XCTAssertFalse(review.isEnabled, "the sent card's button is off")
    }

    // MARK: (3) Voice: the list is spoken, and "Review reply" opens nothing

    func testVoiceReadsTheListAndReviewReplyOpensNothing() async throws {
        let (server, google) = try await servers()
        let token = try await standinToken(google)
        let app = try await launch(server, ["-ACEMailAccessToken", token, "-ACEVoiceMode", "fake",
                                  "-ACEVoiceScript", "\(Self.question)|Review reply"])
        openVoice(app)

        let seen = spokenSentences(app, until: "Filed.", timeout: 40)
        XCTAssertTrue(seen.first?.hasPrefix("Arun Mehta, Render farm quote.") == true, "spoken: \(seen)")
        XCTAssertTrue(seen.first?.contains("Meera Rao") == true, "the whole list is spoken: \(seen)")
        XCTAssertFalse(seen.joined().contains("@"), "no address is spoken: \(seen)")
        // The list has no reply card, so the words go to the assistant as a sentence of their own (the stub files it).
        XCTAssertEqual(seen.last, "Filed.", "spoken: \(seen)")
        XCTAssertFalse(element(app, "mail.reply.sheet").exists, "no reply sheet")
        endVoice(app)
        XCTAssertFalse(element(app, "mail.reply.sheet").exists, "no reply sheet")

        let gmail = try await counts(google)
        XCTAssertGreaterThan(gmail["lists"] ?? 0, 0, "the list was read")
        XCTAssertEqual(gmail["drafts"], 0, "\(gmail)")
        XCTAssertEqual(gmail["sends"], 0, "\(gmail)")
        XCTAssertEqual(gmail["sent"], 0, "\(gmail)")
    }

    /// The same rule with a reply card on screen: the card is spoken with its button counted as one on the screen,
    /// never offered aloud, and saying its label opens nothing (contract 4.16, 4.26).
    func testVoiceNeverTriggersTheReplyCard() async throws {
        let (server, google) = try await servers()
        let token = try await standinToken(google)
        let app = try await launch(server, ["-ACEMailAccessToken", token, "-ACEVoiceMode", "fake",
                                  "-ACEVoiceScript", "reply to the first mail|Review reply"])
        openVoice(app)

        let seen = spokenSentences(app, until: "Filed.", timeout: 40)
        let card = seen.first ?? ""
        XCTAssertTrue(card.hasPrefix("Ready. Review it, then send."), "spoken: \(seen)")
        XCTAssertTrue(card.contains("Reply to: Arun Mehta."), "spoken: \(seen)")
        XCTAssertTrue(card.hasSuffix("One button is on the screen."), "spoken: \(seen)")
        XCTAssertFalse(card.contains("Say Review reply"), "the button is not offered aloud: \(seen)")
        XCTAssertEqual(seen.last, "Filed.", "the words went to the assistant as a sentence: \(seen)")
        XCTAssertFalse(element(app, "mail.reply.sheet").exists, "no reply sheet")
        endVoice(app)
        XCTAssertFalse(element(app, "mail.reply.sheet").exists, "no reply sheet")
        let review = app.buttons["button.\(cardID(Self.t1, Self.replyText))"]
        XCTAssertTrue(review.waitForExistence(timeout: 10), "the card is in Thread")
        XCTAssertTrue(review.isEnabled, "and still waits for his tap")

        let gmail = try await counts(google)
        XCTAssertEqual(gmail["drafts"], 0, "\(gmail)")
        XCTAssertEqual(gmail["sends"], 0, "\(gmail)")
        XCTAssertEqual(gmail["sent"], 0, "\(gmail)")
    }

    // MARK: (4) A shared chat with Gmail connected: filed, and Gmail is not read in that turn

    func testSharedChatWithGmailConnected() async throws {
        let (server, google) = try await servers()
        try XCTSkipIf(groupOff, "no App Group in this build")
        try emptyInbox()
        try await resetDesignSeed(server)
        let laterBefore = try await laterCount(server)
        let token = try await standinToken(google)
        let before = try await counts(google)

        let app = try await launch(server, ["-ACEMailAccessToken", token, "-ACEShareChatSeed", "Ravi Kumar|\(Self.chat)"],
                         reset: false)
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 30), "the hooks ran after the load")
        XCTAssertTrue(wait(inbox, "label", "==", "0", timeout: 30), "inbox: \(inbox.label)")
        let mine = app.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", Self.sharedNote)).firstMatch
        XCTAssertTrue(mine.waitForExistence(timeout: 20), "his message with the shared line")
        XCTAssertTrue(mine.label.hasPrefix("Read this chat and file what needs me."), "his words: \(mine.label)")
        XCTAssertTrue(text(app, "Filed.").waitForExistence(timeout: 20), "the reply")
        XCTAssertFalse(text(app, Self.source).exists, "no Gmail source block")

        let laterAfter = try await laterCount(server)
        XCTAssertEqual(laterAfter, laterBefore + 1, "the item was filed (Read: Ravi Kumar)")
        let gmail = try await counts(google)
        XCTAssertEqual(gmail["lists"], before["lists"], "Gmail's list was not read in that turn")
        XCTAssertEqual(gmail["gets"], before["gets"], "nothing of Gmail was read in that turn")
        XCTAssertEqual(gmail["drafts"], 0)
    }

    // MARK: (5) Gmail disconnected: the same question gets the not-connected sentence

    func testDisconnectedGmailSaysNotConnected() async throws {
        let (server, google) = try await servers()
        let app = try await launch(server, ["-ACEGoogleBaseURL", google.absoluteString, "-ACEGoogleClientID", Self.client])
        openSettings(app)
        connectGmail(app)
        let disconnect = app.buttons["settings.mail.disconnect"]
        reachInSettings(app, disconnect).tap()
        XCTAssertTrue(app.buttons["settings.mail.connect"].waitForExistence(timeout: 10), "Connect is back")
        closeSettings(app)

        send(app, Self.question)
        XCTAssertTrue(text(app, Self.notConnected).waitForExistence(timeout: 30), "no token was lent")
        let gmail = try await counts(google)
        XCTAssertEqual(gmail["revoke"], 1, "Disconnect revoked the sign-in")
        XCTAssertEqual(gmail["lists"], 0, "Gmail was not read")
        XCTAssertEqual(gmail["gets"], 0)
        XCTAssertEqual(gmail["token_in_url"], 0)
    }

    // MARK: Screenshots for scripts/shots.sh mail and mailreply

    /// Settings scrolled to the Gmail section, on the design fixture with the stand-in's client id (`ACE_SHOT_OUT` is
    /// the PNG path). With `ACE_GOOGLE_URL` set (a running Google stand-in) it connects first and shows the account;
    /// otherwise the face with "Connect Gmail".
    func testScreenshotMail() async throws {
        guard let out = env["ACE_SHOT_OUT"], !out.isEmpty else { throw XCTSkip("Only for scripts/shots.sh mail") }
        var arguments = ["-ACEFixture", "design", "-ACEScreen", "thread", "-ACEGoogleKeychainReset",
                         "-ACEGoogleClientID", Self.client]
        var google: URL?
        if let g = url("ACE_GOOGLE_URL"), await answers(g.appending(path: "__log")) {
            try await post(g.appending(path: "__reset"), "{}")
            try await post(g.appending(path: "__mode"), #"{"mode":"ok"}"#)
            arguments += ["-ACEGoogleBaseURL", g.absoluteString]
            google = g
        }
        let app = XCUIApplication()
        app.launchArguments = arguments
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 15))
        openSettings(app)
        if google != nil {
            connectGmail(app)
            reachInSettings(app, app.buttons["settings.mail.disconnect"])
        } else {
            reachInSettings(app, app.buttons["settings.mail.connect"])
        }
        try await Task.sleep(for: .seconds(1))
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: out))
    }

    /// The reply sheet on the mail fixture, ready to send (`ACE_SHOT_OUT` is the PNG path).
    func testScreenshotMailReply() async throws {
        guard let out = env["ACE_SHOT_OUT"], !out.isEmpty else { throw XCTSkip("Only for scripts/shots.sh mailreply") }
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "mail", "-ACEScreen", "thread", "-ACEMailSentReset"]
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 15))
        reach(app, app.buttons["button.mail:reply:\(Self.t1):c1a3d819"]).tap()
        waitForThread(app, to: Self.arun)
        try await Task.sleep(for: .seconds(1))
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: out))
    }

    // MARK: Driving the app

    /// Resets the design seed (unless `reset` is false), then opens Thread against the local server with no Gmail
    /// record, no ChatGPT record and no sent reply remembered.
    private func launch(_ server: URL, _ extra: [String], reset: Bool = true) async throws -> XCUIApplication {
        if reset { try await resetDesignSeed(server) }
        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", server.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                               "-ACEGoogleKeychainReset", "-ACEChatGPTReset", "-ACEMailSentReset",
                               "-ACEScreen", "thread"] + extra
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 20))
        XCTAssertTrue(composer(app).waitForExistence(timeout: 10))
        return app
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

    /// Files whatever an earlier run left in the share inbox into the fixture (which keeps nothing).
    private func emptyInbox() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design"]
        app.launch()
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 30))
        XCTAssertTrue(wait(inbox, "label", "==", "0", timeout: 30), "inbox before: \(inbox.label)")
        app.terminate()
    }

    // MARK: Settings: ChatGPT and Gmail

    private func openSettings(_ app: XCUIApplication) {
        app.buttons["header.wordmark"].tap()
        XCTAssertTrue(element(app, "settings.screen").waitForExistence(timeout: 5))
    }

    private func closeSettings(_ app: XCUIApplication) {
        app.buttons["settings.done"].tap()
        XCTAssertTrue(app.buttons["header.wordmark"].waitForExistence(timeout: 5))
    }

    /// Continue with ChatGPT, the system prompt, the one-time notice; Settings stays open.
    private func connectChatGPT(_ app: XCUIApplication) {
        let button = app.buttons["settings.chatgpt.connect"]
        XCTAssertTrue(button.waitForExistence(timeout: 5))
        button.tap()
        let ok = app.buttons["settings.chatgpt.welcome.ok"]
        XCTAssertTrue(waitForSheet(app, until: ok), "the one-time notice")
        ok.tap()
        let email = app.staticTexts["settings.chatgpt.email"]
        XCTAssertTrue(waitForSheet(app, until: email), "ChatGPT connected")
        XCTAssertEqual(email.label, "owner@example.com")
    }

    /// Connect Gmail (the Google stand-in's sign-in), the system prompt; Settings stays open with the account shown.
    private func connectGmail(_ app: XCUIApplication) {
        let button = app.buttons["settings.mail.connect"]
        XCTAssertTrue(button.waitForExistence(timeout: 5))
        XCTAssertEqual(button.label, "Connect Gmail")
        reachInSettings(app, button).tap()
        let account = app.staticTexts["settings.mail.account"]
        XCTAssertTrue(waitForSheet(app, until: account), "Gmail connected")
        XCTAssertEqual(account.label, "owner@example.com")
    }

    /// Scrolls Settings until `element` can be tapped.
    @discardableResult
    private func reachInSettings(_ app: XCUIApplication, _ element: XCUIElement) -> XCUIElement {
        XCTAssertTrue(element.waitForExistence(timeout: 10), "no \(element)")
        for _ in 0..<8 where !element.isHittable { self.element(app, "settings.screen").swipeUp() }
        XCTAssertTrue(element.isHittable, "\(element) not reachable")
        return element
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

    // MARK: The reply sheet

    @discardableResult
    private func reach(_ app: XCUIApplication, _ button: XCUIElement) -> XCUIElement {
        XCTAssertTrue(button.waitForExistence(timeout: 10), "no \(button)")
        for _ in 0..<8 where !button.isHittable { app.scrollViews.firstMatch.swipeUp() }
        XCTAssertTrue(button.isHittable, "\(button) not reachable")
        return button
    }

    /// Waits for the sheet to show the server's recipient; Send and Save are on from then.
    private func waitForThread(_ app: XCUIApplication, to recipient: String) {
        XCTAssertTrue(element(app, "mail.reply.sheet").waitForExistence(timeout: 5), "the reply sheet did not open")
        let to = app.staticTexts["mail.reply.to"]
        XCTAssertTrue(to.waitForExistence(timeout: 5))
        XCTAssertTrue(wait(to, "label", "==", recipient, timeout: 20), "to: \(to.label)")
        XCTAssertTrue(wait(app.buttons["mail.reply.draft"], "enabled", "==", "1", timeout: 5), "Save is on")
    }

    private func noteText(_ app: XCUIApplication) -> String {
        let note = app.staticTexts["mail.reply.note"]
        return note.exists ? note.label : "(none)"
    }

    private func waitForNote(_ app: XCUIApplication, _ sentence: String, timeout: TimeInterval) -> Bool {
        let note = app.staticTexts["mail.reply.note"]
        guard note.waitForExistence(timeout: timeout) else { return false }
        return wait(note, "label", "==", sentence, timeout: timeout)
    }

    /// The card's button id: `mail:reply:{thread_id}:{first 8 hex of SHA-256 of the text}` (4.21).
    private func cardID(_ thread: String, _ text: String) -> String {
        let hash = SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
        return "mail:reply:\(thread):\(hash.prefix(8))"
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
    /// a sentence stays only while ACE "speaks" it and the next utterance is heard.
    private func spokenSentences(_ app: XCUIApplication, until last: String, timeout: TimeInterval) -> [String] {
        let spoken = app.staticTexts["voice.spoken"]
        XCTAssertTrue(spoken.waitForExistence(timeout: 20), "the silent speech output")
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

    // MARK: Elements

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    /// The newest text with this label (any case: the source line is drawn in capitals).
    private func text(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label ==[c] %@", label)).firstMatch
    }

    private func wait(_ element: XCUIElement, _ key: String, _ op: String, _ value: String,
                      timeout: TimeInterval = 10) -> Bool {
        let predicate = key == "enabled"
            ? NSPredicate(format: "enabled == %@", NSNumber(value: value == "1"))
            : NSPredicate(format: "\(key) \(op) %@", value)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    // MARK: The servers

    private func url(_ name: String) -> URL? {
        env[name].flatMap { $0.isEmpty ? nil : URL(string: $0) }
    }

    /// The local server and the Google stand-in, both answering; the stand-in reset and in mode `ok`.
    private func servers() async throws -> (URL, URL) {
        guard let server = url("ACE_LIVE_URL"), let google = url("ACE_GOOGLE_URL") else {
            throw XCTSkip("Set TEST_RUNNER_ACE_LIVE_URL and TEST_RUNNER_ACE_GOOGLE_URL to run against the stand-in")
        }
        guard await answers(server.appending(path: "api/health")), await answers(google.appending(path: "__log")) else {
            throw XCTSkip("The local server or the Google stand-in does not answer")
        }
        try await post(google.appending(path: "__reset"), "{}")
        try await post(google.appending(path: "__mode"), #"{"mode":"ok"}"#)
        return (server, google)
    }

    private func openAIStandIn() async throws -> URL {
        guard let base = url("ACE_OPENAI_STANDIN") else {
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

    /// A stand-in's counts (both log counts only, never a token; the Google stand-in's `last_draft` is left out).
    private func counts(_ standin: URL) async throws -> [String: Int] {
        let (data, _) = try await URLSession.shared.data(from: standin.appending(path: "__log"))
        let object = (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        return object.compactMapValues { $0 as? Int }
    }

    /// One fresh access token from the Google stand-in's sign-in (authorize, then the code exchange with PKCE), as
    /// `google-standin-check.mjs --token` gets it. Fetched after the stand-in's reset (a reset kills older tokens).
    /// The token goes only into the launch arguments; it is never printed.
    private func standinToken(_ google: URL) async throws -> String {
        let verifier = Data((0..<32).map { _ in UInt8.random(in: 0...255) }).base64URL
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
        var authorize = URLComponents(url: google.appending(path: "o/oauth2/v2/auth"), resolvingAgainstBaseURL: false)!
        authorize.queryItems = [
            .init(name: "client_id", value: Self.client), .init(name: "redirect_uri", value: Self.redirect),
            .init(name: "response_type", value: "code"), .init(name: "scope", value: Self.scope),
            .init(name: "state", value: "stage-eight-tests"), .init(name: "code_challenge", value: challenge),
            .init(name: "code_challenge_method", value: "S256"),
        ]
        let (_, response) = try await URLSession.shared.data(for: URLRequest(url: authorize.url!), delegate: NoRedirect())
        let location = try XCTUnwrap((response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Location"),
                                     "the stand-in's authorize gave no redirect")
        let code = try XCTUnwrap(URLComponents(string: location)?.queryItems?.first { $0.name == "code" }?.value)

        var exchange = URLRequest(url: google.appending(path: "token"))
        exchange.httpMethod = "POST"
        exchange.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let fields = [("client_id", Self.client), ("code", code), ("code_verifier", verifier),
                      ("grant_type", "authorization_code"), ("redirect_uri", Self.redirect)]
        exchange.httpBody = Data(fields.map { "\($0.0)=\(formEncode($0.1))" }.joined(separator: "&").utf8)
        let (data, answer) = try await URLSession.shared.data(for: exchange)
        XCTAssertEqual((answer as? HTTPURLResponse)?.statusCode, 200, "the stand-in's token exchange")
        let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        return try XCTUnwrap(object?["access_token"] as? String, "no access token from the stand-in")
    }

    private func formEncode(_ value: String) -> String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
    }
}

/// Keeps the stand-in's 302 to the app's callback scheme from being followed.
private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? {
        nil
    }
}

private extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
