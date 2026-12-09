import CryptoKit
import XCTest

/// The reply sheet (contract 4.21, 4.26) against the local server and the Google stand-in. Nothing here reaches
/// Google: the server's Gmail base is the stand-in (`ACE_GMAIL_BASE`), and the app lends a stand-in token with
/// `-ACEMailAccessToken`, fetched from the stand-in's own sign-in after its reset (a reset kills older tokens).
///
/// Needs, from the test runner's environment (pass them as `TEST_RUNNER_<name>=…` in front of `xcodebuild`):
/// - `ACE_LIVE_URL`: the local server (`ACE_GMAIL_BASE=http://127.0.0.1:4396 ACE_PORT=4169 sh scripts/dev.sh`).
/// - `ACE_GOOGLE_URL`: the Google stand-in (`PORT=4396 node scripts/google-standin.mjs`), as `http://127.0.0.1:4396`.
/// The live tests are skipped when either is missing or does not answer; the two fixture tests need neither.
///
/// Every launch starts with no sent or unsure replies remembered (`-ACEMailSentReset`, Debug only), and the store is
/// cleared again after each test, so the fixture card of `ThreadTests` never reads as sent or opens with a caution.
/// The one launch without the switch is the second launch of (4d), which is about what the first one stored.
@MainActor
final class MailReplyTests: XCTestCase {
    private static let now = "2026-12-08T04:30:00Z"
    private static let t1 = "19b0c1d2e3f40001"
    private static let t2 = "19b0c1d2e3f40002"
    private static let arun = "Arun Mehta <arun@renderfarm.example>"
    private static let unreachable = "Gmail did not answer. Try again."
    private static let gone = "That draft is gone. If it was sent, it is in Sent in Gmail."
    private static let unsure = "Not sure it went. Check Sent in Gmail before trying again."
    private static let notThere = "That mail is no longer there."
    private static let apiOff = "The Gmail API is off in your Google project. Turn it on, then try again."
    private static let maybeSent = "An earlier try may have gone out. Check Sent in Gmail before sending again."

    /// The sign-in values of the stand-in's own check (`scripts/google-standin-check.mjs`).
    private static let client = "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com"
    private static let redirect = "com.googleusercontent.apps.123456789012-abcdefghijklmnopqrstuvwxyz012345:/oauth2redirect"
    private static let scope = "openid email https://www.googleapis.com/auth/gmail.readonly "
        + "https://www.googleapis.com/auth/gmail.compose"

    private var server: URL!
    private var google: URL!
    /// The stand-in token lent at the last live launch, for a second launch in the same test. Never printed.
    private var lent: String?

    override func setUp() {
        continueAfterFailure = false
    }

    override func tearDown() {
        // Leave no sent or unsure reply remembered for the other test classes.
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEMailSentReset"]
        app.launch()
        app.terminate()
    }

    // MARK: (1) Send: the real recipient, one mail, the card turns to "Sent."

    func testSendGoesOnceAndTheCardShowsSent() async throws {
        let words = "Thanks Arun. Confirmed for 40 nodes."
        let app = try await launchLive()
        let review = askForReply(app, "reply to the first mail: \(words)", thread: Self.t1, text: words)
        review.tap()
        waitForThread(app, to: Self.arun)
        XCTAssertEqual(app.staticTexts["mail.reply.subject"].label, "Re: Render farm quote")
        XCTAssertEqual(body(app).value as? String, words)
        XCTAssertFalse(app.switches["mail.reply.all"].exists, "thread t1 has no others")
        XCTAssertEqual(app.buttons["mail.reply.draft"].label, "Save as draft")
        shot("mailreply-ready")

        let send = app.buttons["mail.reply.send"]
        XCTAssertEqual(send.label, "Send")
        send.tap()
        XCTAssertTrue(waitForNote(app, "Sent.", timeout: 30), "note: \(noteText(app))")
        XCTAssertFalse(app.buttons["mail.reply.send"].exists)
        XCTAssertFalse(app.buttons["mail.reply.draft"].exists)
        shot("mailreply-sent")

        let log = try await googleLog()
        XCTAssertEqual(count(log, "sent"), 1, "one mail went out")
        XCTAssertEqual(count(log, "sends"), 1)
        XCTAssertEqual(count(log, "drafts"), 1)
        XCTAssertEqual(count(log, "direct_sends"), 0)
        XCTAssertEqual(count(log, "forbidden_calls"), 0)
        XCTAssertEqual(count(log, "token_in_url"), 0)
        XCTAssertEqual(lastDraft(log)?["body_sha256"] as? String, sha256(words))

        app.buttons["mail.reply.done"].tap()
        XCTAssertTrue(element(app, "mail.reply.sheet").waitForNonExistence(timeout: 5))
        let note = app.staticTexts["thread.device.note.\(cardID(Self.t1, words))"]
        XCTAssertTrue(note.waitForExistence(timeout: 5), "the card shows Sent.")
        XCTAssertEqual(note.label, "Sent.")
        XCTAssertFalse(review.isEnabled, "the sent card's button is off")
    }

    // MARK: (2) What is on screen is what is sent

    func testEditedTextIsWhatIsSent() async throws {
        let words = "Thanks Arun."
        let app = try await launchLive()
        askForReply(app, "reply to the first mail: \(words)", thread: Self.t1, text: words).tap()
        waitForThread(app, to: Self.arun)

        let editor = body(app)
        editor.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.9)).tap()
        editor.typeText(" Will sign today")
        let edited = try XCTUnwrap(editor.value as? String)
        XCTAssertNotEqual(edited, words)
        XCTAssertTrue(edited.contains("sign today"), "edited: \(edited)")

        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, "Sent.", timeout: 30), "note: \(noteText(app))")
        XCTAssertEqual(body(app).value as? String, edited, "the text is locked as it was sent")
        XCTAssertFalse(body(app).isEnabled, "the editor is locked")

        let log = try await googleLog()
        XCTAssertEqual(count(log, "sent"), 1)
        let sentBody = edited.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\n", with: "\r\n")
        XCTAssertEqual(lastDraft(log)?["body_sha256"] as? String, sha256(sentBody), "the edited text went out")
    }

    // MARK: (3) Save as draft: one draft, nothing sent

    func testSaveAsDraftSendsNothing() async throws {
        let words = "Thanks Arun. Will look today."
        let app = try await launchLive()
        askForReply(app, "reply to the first mail: \(words)", thread: Self.t1, text: words).tap()
        waitForThread(app, to: Self.arun)

        app.buttons["mail.reply.draft"].tap()
        XCTAssertTrue(waitForNote(app, "Saved in Gmail drafts.", timeout: 30), "note: \(noteText(app))")
        XCTAssertTrue(app.buttons["mail.reply.open"].exists, "Open Gmail")
        XCTAssertEqual(app.buttons["mail.reply.open"].label, "Open Gmail")
        XCTAssertFalse(app.buttons["mail.reply.send"].exists)
        XCTAssertTrue(app.buttons["mail.reply.done"].exists)
        XCTAssertFalse(body(app).isEnabled, "the editor is locked")
        shot("mailreply-saved")

        let log = try await googleLog()
        XCTAssertEqual(count(log, "drafts"), 1)
        XCTAssertEqual(count(log, "sends"), 0)
        XCTAssertEqual(count(log, "sent"), 0)

        app.buttons["mail.reply.done"].tap()
        XCTAssertTrue(element(app, "mail.reply.sheet").waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["thread.device.note.\(cardID(Self.t1, words))"].exists, "saved is not sent")
    }

    // MARK: (4) No answer from Gmail, then "Try again" repeats the same draft

    func testTryAgainRepeatsTheSameDraft() async throws {
        let words = "Thanks Arun. Confirmed."
        let app = try await launchLive()
        let review = askForReply(app, "reply to the first mail: \(words)", thread: Self.t1, text: words)
        review.tap()
        waitForThread(app, to: Self.arun)

        try await mode("slowsend")
        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, Self.unreachable, timeout: 40), "note: \(noteText(app))")
        let again = app.buttons["mail.reply.send"]
        XCTAssertEqual(again.label, "Try again")
        XCTAssertFalse(app.buttons["mail.reply.draft"].exists, "no second draft can be asked for")
        XCTAssertFalse(body(app).isEnabled, "the editor is locked")
        shot("mailreply-tryagain")

        try await mode("ok")
        again.tap()
        XCTAssertTrue(waitForNote(app, Self.gone, timeout: 30), "note: \(noteText(app))")
        XCTAssertFalse(app.buttons["mail.reply.send"].exists, "mail_gone ends the sheet's work")
        XCTAssertTrue(app.buttons["mail.reply.done"].exists)

        let log = try await googleLog()
        XCTAssertEqual(count(log, "sent"), 1, "exactly one mail")
        XCTAssertEqual(count(log, "sends"), 2)
        XCTAssertEqual(count(log, "drafts"), 1, "the same draft both times")
        XCTAssertEqual(count(log, "direct_sends"), 0)

        // mail_gone after an unknown outcome means the mail went out: the card is recorded as sent.
        app.buttons["mail.reply.done"].tap()
        XCTAssertTrue(element(app, "mail.reply.sheet").waitForNonExistence(timeout: 5))
        let note = app.staticTexts["thread.device.note.\(cardID(Self.t1, words))"]
        XCTAssertTrue(note.waitForExistence(timeout: 5), "the card shows Sent.")
        XCTAssertEqual(note.label, "Sent.")
        XCTAssertFalse(review.isEnabled, "the card's button is off")
        let after = try await googleLog()
        XCTAssertEqual(count(after, "sent"), 1)
        XCTAssertEqual(count(after, "sends"), 2)
        XCTAssertEqual(count(after, "drafts"), 1)
    }

    // MARK: (4b) An ended sheet lets go of its card, and his text survives

    func testEndedSheetReopensFreshWithHisText() async throws {
        let words = "Thanks Arun."
        let app = try await launchLive()
        let review = askForReply(app, "reply to the first mail: \(words)", thread: Self.t1, text: words)
        review.tap()
        waitForThread(app, to: Self.arun)

        let editor = body(app)
        editor.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.9)).tap()
        editor.typeText(" Will sign today")
        let edited = try XCTUnwrap(editor.value as? String)
        XCTAssertTrue(edited.contains("sign today"), "edited: \(edited)")

        try await mode("empty")
        app.buttons["mail.reply.draft"].tap()
        XCTAssertTrue(waitForNote(app, Self.notThere, timeout: 30), "note: \(noteText(app))")
        XCTAssertTrue(app.buttons["mail.reply.done"].exists)
        XCTAssertFalse(app.buttons["mail.reply.send"].exists)
        XCTAssertFalse(app.buttons["mail.reply.draft"].exists)
        XCTAssertFalse(app.buttons["mail.reply.open"].exists)
        app.buttons["mail.reply.done"].tap()
        XCTAssertTrue(element(app, "mail.reply.sheet").waitForNonExistence(timeout: 5))

        try await mode("ok")
        reach(app, review).tap()
        waitForThread(app, to: Self.arun)
        XCTAssertTrue(app.buttons["mail.reply.send"].isEnabled, "a fresh sheet, ready")
        XCTAssertFalse(app.staticTexts["mail.reply.note"].exists, "no sentence carried over")
        XCTAssertEqual(body(app).value as? String, edited, "his text survived")
        let before = try await googleLog()
        XCTAssertEqual(count(before, "drafts"), 0)

        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, "Sent.", timeout: 30), "note: \(noteText(app))")
        let log = try await googleLog()
        XCTAssertEqual(count(log, "sent"), 1)
        XCTAssertEqual(count(log, "drafts"), 1)
        let sentBody = edited.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\n", with: "\r\n")
        XCTAssertEqual(lastDraft(log)?["body_sha256"] as? String, sha256(sentBody))
    }

    // MARK: (4c) A refusal after an unanswered send warns before a second mail can leave

    func testRefusalAfterNoAnswerWarnsBeforeASecondSend() async throws {
        let words = "Thanks Arun. Agreed."
        let app = try await launchLive()
        let review = askForReply(app, "reply to the first mail: \(words)", thread: Self.t1, text: words)
        review.tap()
        waitForThread(app, to: Self.arun)

        // The mail goes out, but the answer comes too late: nobody on the phone knows.
        try await mode("slowsend")
        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, Self.unreachable, timeout: 40), "note: \(noteText(app))")

        // Try again is refused for another reason. That does not settle whether the first try went out.
        try await mode("apioff")
        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, "\(Self.apiOff) \(Self.maybeSent)", timeout: 30), "note: \(noteText(app))")
        XCTAssertFalse(app.buttons["mail.reply.send"].exists)
        XCTAssertFalse(app.buttons["mail.reply.draft"].exists)
        XCTAssertTrue(app.buttons["mail.reply.open"].exists, "Open Gmail is offered so he can look in Sent")
        let log = try await googleLog()
        XCTAssertEqual(count(log, "sent"), 1)
        XCTAssertEqual(count(log, "drafts"), 1)
        app.buttons["mail.reply.done"].tap()
        XCTAssertTrue(element(app, "mail.reply.sheet").waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["thread.device.note.\(cardID(Self.t1, words))"].exists, "not recorded as sent")

        // The card's next sheet opens with the caution above its buttons, and makes nothing by itself. The thread's
        // last message is now his own reply (it did go out), so the sheet shows that mail's recipient.
        try await mode("ok")
        reach(app, review).tap()
        waitForThread(app, to: "arun@renderfarm.example")
        XCTAssertTrue(waitForNote(app, Self.maybeSent, timeout: 5), "note: \(noteText(app))")
        XCTAssertTrue(app.buttons["mail.reply.send"].isEnabled)
        let after = try await googleLog()
        XCTAssertEqual(count(after, "sent"), 1)
        XCTAssertEqual(count(after, "drafts"), 1, "opening the sheet again makes no draft")
    }

    // MARK: (4d) The caution survives ACE being closed

    /// A send whose outcome nobody knows, then ACE closed and opened again: the card's sheet opens with the caution
    /// and makes nothing by being opened. The second launch keeps what the first one stored: no `-ACEMailSentReset`,
    /// and neither the server nor the stand-in is reset.
    func testCautionSurvivesClosingACE() async throws {
        let words = "Thanks Arun. Noted."
        let app = try await launchLive()
        let review = askForReply(app, "reply to the first mail: \(words)", thread: Self.t1, text: words)
        review.tap()
        waitForThread(app, to: Self.arun)

        // The mail goes out, but the answer comes too late: nobody on the phone knows.
        try await mode("slowsend")
        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, Self.unreachable, timeout: 40), "note: \(noteText(app))")
        let before = try await googleLog()
        XCTAssertEqual(count(before, "drafts"), 1)
        XCTAssertEqual(count(before, "sends"), 1)
        XCTAssertEqual(count(before, "sent"), 1, "the mail did go out")

        // ACE is closed with that send unsettled, and opened again.
        app.terminate()
        try await mode("ok")
        let again = try relaunchLive()

        // The card is still live (nothing told ACE the mail went out), and its sheet opens with the caution above
        // its buttons. The thread's last message is now his own reply, so the sheet shows that mail's recipient.
        let card = again.buttons["button.\(cardID(Self.t1, words))"]
        XCTAssertTrue(card.waitForExistence(timeout: 30), "the card is in the thread after the restart")
        XCTAssertFalse(again.staticTexts["thread.device.note.\(cardID(Self.t1, words))"].exists, "not recorded as sent")
        reach(again, card).tap()
        waitForThread(again, to: "arun@renderfarm.example")
        XCTAssertTrue(waitForNote(again, Self.maybeSent, timeout: 5), "note: \(noteText(again))")
        XCTAssertTrue(again.buttons["mail.reply.send"].isEnabled)
        shot("mailreply-caution-after-restart")

        let after = try await googleLog()
        XCTAssertEqual(count(after, "drafts"), count(before, "drafts"), "opening the sheet again makes no draft")
        XCTAssertEqual(count(after, "sends"), count(before, "sends"), "and asks for no send")
        XCTAssertEqual(count(after, "sent"), count(before, "sent"))
        XCTAssertEqual(count(after, "direct_sends"), 0)
    }

    // MARK: (5) Also to the others

    func testReplyAllCarriesTheOthers() async throws {
        let app = try await launchLive()
        let review = askForReply(app, "reply to the second mail", thread: Self.t2,
                                 text: "Thanks. Will confirm today.")
        review.tap()
        waitForThread(app, to: "accounts@banyan.example")
        let all = app.switches["mail.reply.all"]
        XCTAssertTrue(all.waitForExistence(timeout: 5))
        XCTAssertTrue(all.label.contains("Also to the 2 others"), "label: \(all.label)")
        XCTAssertEqual(all.value as? String, "0", "off by default")
        XCTAssertFalse(app.staticTexts["mail.reply.others"].exists)
        flip(all)
        XCTAssertTrue(wait(all, "value", "==", "1"))
        let others = app.staticTexts["mail.reply.others"]
        XCTAssertTrue(others.waitForExistence(timeout: 5))
        XCTAssertTrue(others.label.contains("priya@banyan.example"), "others: \(others.label)")
        XCTAssertTrue(others.label.contains("finance@banyan.example"), "others: \(others.label)")
        shot("mailreply-all")

        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, "Sent.", timeout: 30), "note: \(noteText(app))")
        XCTAssertFalse(all.isEnabled, "the toggle is locked")
        let log = try await googleLog()
        XCTAssertEqual(count(log, "sent"), 1)
        XCTAssertEqual(lastDraft(log)?["to"] as? String, "accounts@banyan.example")
        XCTAssertEqual(lastDraft(log)?["cc"] as? String, "priya@banyan.example, finance@banyan.example")
    }

    func testReplyWithoutAllHasNoCc() async throws {
        let app = try await launchLive()
        askForReply(app, "reply to the second mail", thread: Self.t2, text: "Thanks. Will confirm today.").tap()
        waitForThread(app, to: "accounts@banyan.example")
        XCTAssertEqual(app.switches["mail.reply.all"].value as? String, "0")

        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, "Sent.", timeout: 30), "note: \(noteText(app))")
        let log = try await googleLog()
        XCTAssertEqual(count(log, "sent"), 1)
        let draft = try XCTUnwrap(lastDraft(log))
        XCTAssertEqual(draft["to"] as? String, "accounts@banyan.example")
        XCTAssertTrue(draft["cc"] is NSNull, "cc: \(String(describing: draft["cc"]))")
    }

    // MARK: (6) Two fast taps send once

    func testTwoFastTapsSendOnce() async throws {
        let words = "Thanks Arun. Noted."
        let app = try await launchLive()
        askForReply(app, "reply to the first mail: \(words)", thread: Self.t1, text: words).tap()
        waitForThread(app, to: Self.arun)

        app.buttons["mail.reply.send"].doubleTap()
        XCTAssertTrue(waitForNote(app, "Sent.", timeout: 30), "note: \(noteText(app))")
        let log = try await googleLog()
        XCTAssertEqual(count(log, "sent"), 1)
        XCTAssertEqual(count(log, "sends"), 1)
        XCTAssertEqual(count(log, "drafts"), 1)
    }

    // MARK: (6b) A tap while the send is in flight does nothing

    /// The double tap above can land after a fast send has finished, so it does not show the guard by itself. Here
    /// the stand-in holds the send, and the server gives up after four seconds: a second tap at the Send button's
    /// place lands while `mailSend` is in flight. XCUITest sends a tap to a point whether or not the button there
    /// is on, so the tap reaches whatever would take it.
    func testTapWhileSendingDoesNothing() async throws {
        let words = "Thanks Arun. On it."
        let app = try await launchLive()
        askForReply(app, "reply to the first mail: \(words)", thread: Self.t1, text: words).tap()
        waitForThread(app, to: Self.arun)

        try await mode("slowsend")
        let send = app.buttons["mail.reply.send"]
        let place = send.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        send.tap()
        // Let the draft be made and the send go out; it is then held for four seconds.
        try await Task.sleep(for: .milliseconds(900))
        let before = try await googleLog()
        XCTAssertEqual(count(before, "sends"), 1, "the send is in flight")
        place.tap()
        XCTAssertNotEqual(noteText(app), Self.unreachable,
                          "the second tap came after the server's answer, so this run shows nothing: run it again")
        XCTAssertTrue(waitForNote(app, Self.unreachable, timeout: 40), "note: \(noteText(app))")

        // Nothing at all reached Gmail for the second tap. Once the first send is with Gmail the server refuses a
        // second draft for the card (`mail_moved`) after reading the thread, so that read is what would show.
        let log = try await googleLog()
        XCTAssertEqual(count(log, "gets"), count(before, "gets"), "no Gmail call for a tap during a send")
        XCTAssertEqual(count(log, "drafts"), 1, "one draft, whatever was tapped during the send")
        XCTAssertEqual(count(log, "sends"), 1, "one send")
        XCTAssertEqual(count(log, "direct_sends"), 0)
    }

    // MARK: (7) Fixture mode: the sheet works with no server

    func testFixtureSheetSends() {
        let app = launchFixture()
        let review = app.buttons["button.mail:reply:\(Self.t1):c1a3d819"]
        reach(app, review).tap()
        waitForThread(app, to: Self.arun)
        XCTAssertEqual(app.staticTexts["mail.reply.subject"].label, "Re: Render farm quote")
        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, "Sent.", timeout: 10), "note: \(noteText(app))")
        app.buttons["mail.reply.done"].tap()
        XCTAssertTrue(element(app, "mail.reply.sheet").waitForNonExistence(timeout: 5))
        let note = app.staticTexts["thread.device.note.mail:reply:\(Self.t1):c1a3d819"]
        XCTAssertTrue(note.waitForExistence(timeout: 5))
        XCTAssertEqual(note.label, "Sent.")
        XCTAssertFalse(review.isEnabled)
    }

    /// A send with no usable answer: the unsure sentence and "Try again" (the same draft); the card is not sent.
    func testFixtureSendWithNoAnswerIsUnsure() {
        let app = launchFixture(["-ACEFixtureFail", "mail_send"])
        let review = app.buttons["button.mail:reply:\(Self.t1):c1a3d819"]
        reach(app, review).tap()
        waitForThread(app, to: Self.arun)
        app.buttons["mail.reply.send"].tap()
        XCTAssertTrue(waitForNote(app, Self.unsure, timeout: 10), "note: \(noteText(app))")
        let again = app.buttons["mail.reply.send"]
        XCTAssertEqual(again.label, "Try again")
        XCTAssertFalse(app.buttons["mail.reply.draft"].exists)
        again.tap()
        XCTAssertTrue(waitForNote(app, Self.unsure, timeout: 10))
        app.buttons["mail.reply.close"].tap()
        XCTAssertTrue(element(app, "mail.reply.sheet").waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["thread.device.note.mail:reply:\(Self.t1):c1a3d819"].exists)

        // The card reopens on the same draft: still unsure, still no Save as draft.
        reach(app, review).tap()
        XCTAssertTrue(waitForNote(app, Self.unsure, timeout: 5), "note: \(noteText(app))")
        XCTAssertEqual(app.buttons["mail.reply.send"].label, "Try again")
        XCTAssertFalse(app.buttons["mail.reply.draft"].exists)
    }

    // MARK: Launching

    /// Resets the server's seed and the stand-in, fetches a fresh stand-in token, and opens Thread on the server.
    private func launchLive() async throws -> XCUIApplication {
        let env = ProcessInfo.processInfo.environment
        guard let s = env["ACE_LIVE_URL"].flatMap({ $0.isEmpty ? nil : URL(string: $0) }),
              let g = env["ACE_GOOGLE_URL"].flatMap({ $0.isEmpty ? nil : URL(string: $0) }) else {
            throw XCTSkip("Set ACE_LIVE_URL and ACE_GOOGLE_URL (TEST_RUNNER_…) to run against the stand-in")
        }
        server = s
        google = g
        guard await answers(server.appending(path: "api/health")), await answers(google.appending(path: "__log")) else {
            throw XCTSkip("The local server or the Google stand-in does not answer")
        }
        try await post(server.appending(path: "api/dev/reset"), #"{"seed":"design"}"#, bearer: "dev")
        try await post(google.appending(path: "__reset"), "{}")
        let token = try await standinToken()
        lent = token

        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", server.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                               "-ACEMailAccessToken", token, "-ACEMailSentReset", "-ACEScreen", "thread"]
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 20))
        XCTAssertTrue(composer(app).waitForExistence(timeout: 10))
        return app
    }

    /// A second launch in the same test: Thread on the server again with the token of the first launch. Nothing is
    /// reset (not the server's seed, not the stand-in, and there is no `-ACEMailSentReset`), so the thread, the
    /// stand-in's log and what the app stored on the device are as the first launch left them.
    private func relaunchLive() throws -> XCUIApplication {
        let token = try XCTUnwrap(lent, "no live launch before this one")
        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", server.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                               "-ACEMailAccessToken", token, "-ACEScreen", "thread"]
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 20))
        return app
    }

    private func launchFixture(_ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "mail", "-ACEScreen", "thread", "-ACEMailSentReset"] + extra
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 10))
        return app
    }

    // MARK: The screen

    /// Asks the stub for a reply card and returns its "Review reply" button, scrolled into reach.
    @discardableResult
    private func askForReply(_ app: XCUIApplication, _ words: String, thread: String, text: String) -> XCUIElement {
        let field = composer(app)
        field.tap()
        field.typeText(words)
        let send = app.buttons["thread.send"]
        XCTAssertTrue(send.waitForExistence(timeout: 5))
        send.tapWhenReady()
        let review = app.buttons["button.\(cardID(thread, text))"]
        XCTAssertTrue(review.waitForExistence(timeout: 30), "no Review reply card for \(thread)")
        XCTAssertEqual(review.label, "Review reply")
        return reach(app, review)
    }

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

    private func body(_ app: XCUIApplication) -> XCUIElement { app.textViews["mail.reply.body"] }

    private func noteText(_ app: XCUIApplication) -> String {
        let note = app.staticTexts["mail.reply.note"]
        return note.exists ? note.label : "(none)"
    }

    private func waitForNote(_ app: XCUIApplication, _ sentence: String, timeout: TimeInterval) -> Bool {
        let note = app.staticTexts["mail.reply.note"]
        guard note.waitForExistence(timeout: timeout) else { return false }
        return wait(note, "label", "==", sentence, timeout: timeout)
    }

    /// Taps the switch itself (the right end of the toggle row). A tap that lands while the sheet is still settling
    /// is lost on a busy machine, so a tap that changed nothing within three seconds is made once more.
    private func flip(_ toggle: XCUIElement) {
        let before = toggle.value as? String ?? ""
        let place = toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5))
        place.tap()
        if !wait(toggle, "value", "!=", before, timeout: 3) { place.tap() }
    }

    private func composer(_ app: XCUIApplication) -> XCUIElement {
        let view = app.textViews["composer"]
        return view.exists ? view : app.textFields["composer"]
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    private func wait(_ element: XCUIElement, _ key: String, _ op: String, _ value: String,
                      timeout: TimeInterval = 10) -> Bool {
        let predicate = key == "enabled"
            ? NSPredicate(format: "enabled == %@", NSNumber(value: value == "1"))
            : NSPredicate(format: "\(key) \(op) %@", value)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    /// With `ACE_SHOT_DIR` set, saves a screenshot there as `<name>.png` (design checks; nothing otherwise).
    private func shot(_ name: String) {
        guard let dir = ProcessInfo.processInfo.environment["ACE_SHOT_DIR"], !dir.isEmpty else { return }
        let url = URL(fileURLWithPath: dir).appending(path: name + ".png")
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: url)
    }

    // MARK: Values

    /// The card's button id: `mail:reply:{thread_id}:{first 8 hex of SHA-256 of the text}` (4.21).
    private func cardID(_ thread: String, _ text: String) -> String {
        "mail:reply:\(thread):\(sha256(text).prefix(8))"
    }

    private func sha256(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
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
        try await post(google.appending(path: "__mode"), #"{"mode":"\#(name)"}"#)
    }

    /// The stand-in's log (counts and the last draft's headers; it holds no token).
    private func googleLog() async throws -> [String: Any] {
        let (data, _) = try await URLSession.shared.data(from: google.appending(path: "__log"))
        return (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }

    private func count(_ log: [String: Any], _ key: String) -> Int? { log[key] as? Int }

    private func lastDraft(_ log: [String: Any]) -> [String: Any]? { log["last_draft"] as? [String: Any] }

    /// One fresh access token from the stand-in's sign-in (authorize, then the code exchange with PKCE), as
    /// `google-standin-check.mjs --token` gets it. The token goes only into the launch arguments; it is never printed.
    private func standinToken() async throws -> String {
        let verifier = Data((0..<32).map { _ in UInt8.random(in: 0...255) }).base64URL
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
        var authorize = URLComponents(url: google.appending(path: "o/oauth2/v2/auth"), resolvingAgainstBaseURL: false)!
        authorize.queryItems = [
            .init(name: "client_id", value: Self.client), .init(name: "redirect_uri", value: Self.redirect),
            .init(name: "response_type", value: "code"), .init(name: "scope", value: Self.scope),
            .init(name: "state", value: "mail-reply-tests"), .init(name: "code_challenge", value: challenge),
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
