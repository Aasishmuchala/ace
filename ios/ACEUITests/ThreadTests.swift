import XCTest

/// Thread: the six design messages, the headline, buttons and source line, sending, a failed send and its retry
/// line, and the composer's listening state (with the Thread-only fake voice engine). Runs in fixture mode.
@MainActor
final class ThreadTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    private func launch(_ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "thread"] + extra
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["screen.thread"].waitForExistence(timeout: 10))
        return app
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    /// The composer's text field (a vertical-axis field is a text view).
    private func composer(_ app: XCUIApplication) -> XCUIElement {
        let view = app.textViews["composer"]
        return view.exists ? view : app.textFields["composer"]
    }

    private func text(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label ==[c] %@", label)).firstMatch
    }

    func testDesignMessagesInOrder() {
        let app = launch()
        let ids = (1...6).map { String(format: "thread.message.msg-thread-%02d", $0) }
        XCTAssertTrue(element(app, ids[0]).waitForExistence(timeout: 10))
        var lastY = -CGFloat.infinity
        for id in ids {
            let message = element(app, id)
            XCTAssertTrue(message.exists, "\(id) missing")
            XCTAssertGreaterThan(message.frame.minY, lastY, "\(id) out of order")
            lastY = message.frame.minY
        }

        let texts = [
            "Arun sends the render farm quote by Thursday.",
            "Filed. I'll raise it Thursday.",
            "Add the investor deck and the site visit to today.",
            "That makes five.\nYou finish three.",
            "Which two move to tomorrow?",
            "What does Ravi owe me?",
            "Two things. Client invoice, today. Site photos, Thursday.",
            "Your messages · 3 and 5 Dec",
        ]
        lastY = -CGFloat.infinity
        for label in texts {
            let t = text(app, label)
            XCTAssertTrue(t.exists, "text \"\(label)\" missing")
            XCTAssertGreaterThan(t.frame.minY, lastY, "\"\(label)\" out of order")
            lastY = t.frame.minY
        }

        // His bubbles sit right, ACE's messages left.
        let screen = element(app, "screen.thread").frame
        let user = text(app, "What does Ravi owe me?").frame
        let reply = text(app, "Which two move to tomorrow?").frame
        XCTAssertGreaterThan(user.midX, screen.midX, "user bubble not on the right")
        XCTAssertLessThan(reply.minX, screen.midX, "assistant message not on the left")

        // The source label: Inter 11 capitals, so the shown label is the server text.
        XCTAssertTrue(text(app, "Your messages · 3 and 5 Dec").exists)
        XCTAssertEqual(app.staticTexts["header.label"].label.lowercased(), "mon · 08:00", "header shows the fixture's time_label")
    }

    func testHeadlineAndButtons() {
        let app = launch()
        let headline = text(app, "That makes five.\nYou finish three.")
        XCTAssertTrue(headline.waitForExistence(timeout: 10))
        var lastX = -CGFloat.infinity
        for (id, label) in [("reply:bank-call", "Bank call"), ("reply:site-visit", "Site visit"),
                            ("reply:you-pick", "You pick")] {
            let button = app.buttons["button.\(id)"]
            XCTAssertTrue(button.exists, "\(label) missing")
            XCTAssertEqual(button.label, label)
            XCTAssertTrue(button.isEnabled)
            XCTAssertGreaterThanOrEqual(button.frame.height, 44, "\(label) under 44 pt")
            XCTAssertGreaterThan(button.frame.minX, lastX, "\(label) out of order")
            XCTAssertGreaterThan(button.frame.minY, headline.frame.maxY, "\(label) above the headline")
            lastX = button.frame.minX
        }
        XCTAssertTrue(app.buttons["nav.brief"].isSelected, "Thread shows Brief active")
    }

    func testReplyButtonSendsAndDisablesItsBlock() {
        let app = launch()
        let you = app.buttons["button.reply:you-pick"]
        XCTAssertTrue(you.waitForExistence(timeout: 10))
        you.tap()
        XCTAssertTrue(text(app, "You pick").waitForExistence(timeout: 5), "reply text sent as his bubble")
        XCTAssertTrue(text(app, "Filed.").waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["button.reply:bank-call"].isEnabled, "block buttons disable after a reply")
        XCTAssertFalse(app.buttons["button.reply:you-pick"].isEnabled)
    }

    func testTypingAndSendingAppendsBubbleAndReply() {
        let app = launch()
        let field = composer(app)
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["thread.send"].exists, "no send button while empty")
        field.tap()
        field.typeText("Call the bank")
        let send = app.buttons["thread.send"]
        XCTAssertTrue(send.waitForExistence(timeout: 5))
        send.tapWhenReady()

        let bubble = text(app, "Call the bank")
        XCTAssertTrue(bubble.waitForExistence(timeout: 5), "user bubble appended")
        let filed = text(app, "Filed.")
        XCTAssertTrue(filed.waitForExistence(timeout: 5), "assistant \"Filed.\" appended")
        XCTAssertGreaterThan(filed.frame.minY, bubble.frame.maxY, "reply below his bubble")
        let last = text(app, "Your messages · 3 and 5 Dec")
        XCTAssertGreaterThan(bubble.frame.minY, last.frame.minY, "new bubble after the design messages")
        XCTAssertGreaterThan(bubble.frame.midX, element(app, "screen.thread").frame.midX, "bubble on the right")
        // The thread scrolls to a new message with a short animation: wait for it rather than look at once.
        let scrolled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isHittable == true"), object: filed)
        XCTAssertEqual(XCTWaiter().wait(for: [scrolled], timeout: 3), .completed, "scrolled to the newest message")
        XCTAssertFalse(app.buttons["thread.send"].exists, "field cleared after sending")
    }

    func testFailedSendShowsRetry() {
        let app = launch(["-ACEFixtureFail", "send"])
        let field = composer(app)
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText("Call the bank")
        app.buttons["thread.send"].tapWhenReady()
        XCTAssertTrue(text(app, "Call the bank").waitForExistence(timeout: 5), "bubble shows at once")
        let retry = app.buttons["thread.retry"]
        XCTAssertTrue(retry.waitForExistence(timeout: 5))
        XCTAssertEqual(retry.label, "Not sent. Tap to retry.")
        XCTAssertFalse(text(app, "Filed.").exists)
        // Retrying while send still fails keeps the bubble and the note.
        retry.tap()
        XCTAssertTrue(app.buttons["thread.retry"].waitForExistence(timeout: 5))
        XCTAssertTrue(text(app, "Call the bank").exists)
    }

    /// The reply is held back 8 seconds (`-ACEFixtureDelay`, which also holds the first load), so a loaded Mac has
    /// room: the bubble and the pulsing mark must each show while "Filed." is still absent, then "Filed." arrives and
    /// the mark goes.
    func testPendingShowsPulsingMark() {
        let app = launch(["-ACEFixtureDelay", "8"])
        let field = composer(app)
        XCTAssertTrue(field.waitForExistence(timeout: 30))
        XCTAssertTrue(element(app, "thread.message.msg-thread-06").waitForExistence(timeout: 30))
        field.tap()
        field.typeText("Call the bank")
        app.buttons["thread.send"].tapWhenReady()
        XCTAssertTrue(text(app, "Call the bank").waitForExistence(timeout: 5), "bubble shows at once")
        XCTAssertFalse(text(app, "Filed.").exists, "the bubble came before the reply")
        XCTAssertTrue(element(app, "thread.awaiting").waitForExistence(timeout: 5), "pulsing ACE while waiting")
        XCTAssertFalse(text(app, "Filed.").exists, "the mark pulsed while the reply was still on its way")
        XCTAssertTrue(text(app, "Filed.").waitForExistence(timeout: 30))
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element(app, "thread.awaiting"))
        wait(for: [gone], timeout: 10)
    }

    func testMicWithoutVoiceOpensKeyboard() {
        let app = launch()
        let mic = app.buttons["thread.mic"]
        XCTAssertTrue(mic.waitForExistence(timeout: 10))
        mic.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "mic opens the keyboard")
        XCTAssertFalse(element(app, "thread.listening").exists)
    }

    func testListeningState() {
        let app = launch(["-ACEThreadVoice", "fake"])
        let mic = app.buttons["thread.mic"]
        XCTAssertTrue(mic.waitForExistence(timeout: 10))
        mic.tap()
        let label = element(app, "thread.listening")
        XCTAssertTrue(label.waitForExistence(timeout: 5))
        XCTAssertEqual(label.label, "Listening")
        let stop = app.buttons["thread.stop"]
        XCTAssertTrue(stop.exists)
        XCTAssertEqual(stop.label, "Stop listening")
        XCTAssertGreaterThanOrEqual(stop.frame.height, 44)
        stop.tap()
        XCTAssertTrue(app.buttons["thread.send"].waitForExistence(timeout: 5), "words land in the field")
        XCTAssertEqual(composer(app).value as? String, "Call the bank")
        app.buttons["thread.send"].tapWhenReady()
        XCTAssertTrue(text(app, "Filed.").waitForExistence(timeout: 5))
    }

    /// `-ACEFixture device`: the eight device cards of contract 4.15 are drawn; a tap on Add reminder runs the
    /// performer (with the Debug recorders, so no system prompt), whose sentence shows under the card.
    func testDeviceCardsDraw() {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "device", "-ACEScreen", "thread", "-ACEDeviceFake"]
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 10))

        let cards = [("reminder", "Add reminder"), ("calendar_block", "Add to calendar"), ("mail", "Open Mail"),
                     ("message", "Open Messages"), ("whatsapp", "WhatsApp"), ("call", "Call Ravi"),
                     ("map", "Open Maps"), ("shortcut", "Run shortcut")]
        XCTAssertTrue(app.buttons["button.device:shortcut:0"].waitForExistence(timeout: 10))
        for (kind, label) in cards {
            let button = app.buttons["button.device:\(kind):0"]
            XCTAssertTrue(button.exists, "\(kind) card missing")
            XCTAssertEqual(button.label, label)
            XCTAssertTrue(element(app, "thread.message.dev-a\(cards.firstIndex { $0.0 == kind }! + 1)").exists)
        }

        let add = app.buttons["button.device:reminder:0"]
        for _ in 0..<8 where !add.isHittable { app.scrollViews.firstMatch.swipeDown() }
        XCTAssertTrue(add.isHittable, "Add reminder not reachable")
        add.tap()
        let note = element(app, "thread.device.note.device:reminder:0")
        XCTAssertTrue(note.waitForExistence(timeout: 5), "no note under the reminder card")
        XCTAssertEqual(note.label, "Added to Reminders.")
        XCTAssertFalse(element(app, "thread.device.note.device:call:0").exists)
    }

    /// `-ACEFixture mail`: the three replies of the mail thread draw (the list, the read, the reply card); "Review
    /// reply" opens the reply sheet, which calls nothing, and its close button closes it. The card is not sent, so
    /// its button stays on and no "Sent." is drawn.
    func testMailCardDraws() {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "mail", "-ACEScreen", "thread"]
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 10))

        let review = app.buttons["button.mail:reply:19b0c1d2e3f40001:c1a3d819"]
        XCTAssertTrue(review.waitForExistence(timeout: 10), "no Review reply button")
        XCTAssertEqual(review.label, "Review reply")
        for id in ["mail-a1", "mail-a2", "mail-a3"] {
            XCTAssertTrue(element(app, "thread.message.\(id)").exists, "\(id) missing")
        }
        XCTAssertTrue(text(app, "Arun Mehta · Render farm quote").exists)
        XCTAssertTrue(text(app, "Ready. Review it, then send.").exists)
        XCTAssertFalse(element(app, "thread.device.note.mail:reply:19b0c1d2e3f40001:c1a3d819").exists)

        for _ in 0..<8 where !review.isHittable { app.scrollViews.firstMatch.swipeUp() }
        XCTAssertTrue(review.isHittable, "Review reply not reachable")
        XCTAssertTrue(review.isEnabled)
        review.tap()
        let sheet = element(app, "mail.reply.sheet")
        XCTAssertTrue(sheet.waitForExistence(timeout: 5), "the reply sheet did not open")
        let close = app.buttons["mail.reply.close"]
        XCTAssertTrue(close.waitForExistence(timeout: 5))
        close.tap()
        XCTAssertTrue(sheet.waitForNonExistence(timeout: 5), "the reply sheet did not close")
        XCTAssertTrue(review.waitForExistence(timeout: 5), "the card is gone after the sheet closed")
    }
}
