import XCTest

/// Device actions (contract 4.15, 4.16) in fixture mode `device`: each of the eight card buttons with the Debug
/// recorders (`-ACEDeviceFake`), the refusal sentences (`-ACEDeviceDeny`), the Shortcuts list in Settings, and one
/// real "Add reminder" in the Simulator with the system's permission accepted.
@MainActor
final class DeviceTests: XCTestCase {
    private static let shortcutName = "Focus: Deep Work"

    override func setUp() {
        continueAfterFailure = false
    }

    // MARK: Helpers

    private func launch(_ extra: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "device", "-ACEScreen", "thread"] + extra
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["button.device:shortcut:0"].waitForExistence(timeout: 10))
        return app
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    /// Scrolls the thread until the button can be tapped, then taps it.
    private func tap(_ app: XCUIApplication, kind: String) {
        let button = app.buttons["button.device:\(kind):0"]
        XCTAssertTrue(button.waitForExistence(timeout: 5), "\(kind) button missing")
        let scroll = app.scrollViews.firstMatch
        for _ in 0..<10 where !button.isHittable {
            if button.frame.minY < scroll.frame.midY { scroll.swipeDown() } else { scroll.swipeUp() }
        }
        XCTAssertTrue(button.isHittable, "\(kind) button not reachable")
        button.tap()
    }

    private func note(_ app: XCUIApplication, kind: String) -> XCUIElement {
        element(app, "thread.device.note.device:\(kind):0")
    }

    private func assertNote(_ app: XCUIApplication, kind: String, _ sentence: String,
                            file: StaticString = #filePath, line: UInt = #line) {
        let note = note(app, kind: kind)
        XCTAssertTrue(note.waitForExistence(timeout: 5), "no note under the \(kind) card", file: file, line: line)
        XCTAssertEqual(note.label, sentence, file: file, line: line)
    }

    /// Waits until `device.last` reads `text`.
    private func assertLast(_ app: XCUIApplication, _ text: String, file: StaticString = #filePath, line: UInt = #line) {
        let last = element(app, "device.last")
        XCTAssertTrue(last.waitForExistence(timeout: 5), "device.last missing", file: file, line: line)
        let matches = NSPredicate(format: "label == %@", text)
        let result = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: matches, object: last)], timeout: 5)
        XCTAssertEqual(result, .completed, "device.last is \"\(last.label)\", expected \"\(text)\"",
                       file: file, line: line)
    }

    private func openSettings(_ app: XCUIApplication) {
        app.buttons["header.wordmark"].tap()
        XCTAssertTrue(element(app, "settings.screen").waitForExistence(timeout: 5))
        XCTAssertTrue(app.textFields["settings.shortcuts.field"].waitForExistence(timeout: 5))
    }

    private func closeSettings(_ app: XCUIApplication) {
        app.buttons["settings.done"].tap()
        XCTAssertTrue(app.buttons["header.wordmark"].waitForExistence(timeout: 5))
    }

    /// Removes every stored name through the screen (the list lives in `UserDefaults` across launches).
    private func clearShortcuts(_ app: XCUIApplication) {
        let first = app.buttons["settings.shortcuts.remove.0"]
        for _ in 0..<13 where first.exists { first.tap() }
        XCTAssertFalse(first.exists, "the list did not empty")
    }

    private func addShortcut(_ app: XCUIApplication, _ name: String) {
        let field = app.textFields["settings.shortcuts.field"]
        field.tap()
        field.typeText(name)
        app.buttons["settings.shortcuts.add"].tap()
    }

    /// Leaves exactly the fixture's Shortcut in the list.
    private func allowFixtureShortcut(_ app: XCUIApplication) {
        openSettings(app)
        clearShortcuts(app)
        addShortcut(app, Self.shortcutName)
        XCTAssertEqual(app.staticTexts["settings.shortcuts.name.0"].label, Self.shortcutName)
        closeSettings(app)
    }

    // MARK: Recorders

    func testReminderSavesWithFixtureValues() {
        let app = launch(["-ACEDeviceFake"])
        XCTAssertFalse(element(app, "device.last").exists, "nothing recorded before a tap")
        tap(app, kind: "reminder")
        assertNote(app, kind: "reminder", "Added to Reminders.")
        XCTAssertFalse(app.buttons["button.device:reminder:0"].isEnabled, "a card that added its reminder is off")
        assertLast(app, "reminder|Call the bank|2026-12-09|16:00")
    }

    func testCalendarBlockSavesWithFixtureValues() {
        let app = launch(["-ACEDeviceFake"])
        tap(app, kind: "calendar_block")
        assertNote(app, kind: "calendar_block", "Added to your calendar.")
        XCTAssertFalse(app.buttons["button.device:calendar_block:0"].isEnabled, "a card that added its block is off")
        assertLast(app, "calendar_block|Deck review|2026-12-08|10:30|45")
    }

    /// Mail, Messages, Phone and Maps open the other app (here the recorder) with everything filled in; opening has
    /// no sentence of its own (contract 4.16), so no note is drawn and the recorder holds the values.
    func testComposersAndLinksOpenWithFixtureValues() {
        let app = launch(["-ACEDeviceFake"])
        let cases = [
            ("mail", "mail|Render farm quote|Hi Arun, can you send the quote by Thursday?"),
            ("message", "message|+919812345678|Hi Ravi, the invoice is due today. Can you send it?"),
            ("call", "call|+919812345678"),
            ("map", "map|Banyan Residences, Whitefield"),
        ]
        for (kind, recorded) in cases {
            tap(app, kind: kind)
            assertLast(app, recorded)
            XCTAssertFalse(note(app, kind: kind).exists, "\(kind) drew a note")
        }
    }

    /// Apple Mail has no account (the fake composer cannot send) and the Gmail app takes the link: the recorder holds
    /// the Gmail compose with the same subject and body, and no sentence is drawn (contract 4.26).
    func testMailOpensGmailAppWhenComposerCannotSend() {
        let app = launch(["-ACEDeviceFake", "-ACEDeviceGmailApp"])
        tap(app, kind: "mail")
        assertLast(app, "gmail|Render farm quote|Hi Arun, can you send the quote by Thursday?")
        XCTAssertFalse(note(app, kind: "mail").exists, "an opened Gmail app drew a note")
    }

    /// Nothing opens (no composer, no Gmail app, no mailto): the sentence, and nothing recorded.
    func testMailSaysNotSetUpWhenNothingOpens() {
        let app = launch(["-ACEDeviceFake", "-ACEDeviceGmailApp", "-ACEDeviceDeny"])
        tap(app, kind: "mail")
        assertNote(app, kind: "mail", "Mail is not set up on this iPhone.")
        XCTAssertFalse(element(app, "device.last").exists, "a refused mail was recorded")
    }

    /// The Shortcut in his list runs with its input and comes back through `ace://x/shortcut/ok`; the sentence goes
    /// under its card. A Shortcut not in his list does not run.
    func testShortcutRunsOnlyFromHisList() {
        var app = launch(["-ACEDeviceFake"])
        openSettings(app)
        clearShortcuts(app)
        closeSettings(app)
        tap(app, kind: "shortcut")
        assertNote(app, kind: "shortcut", "That did not open.")
        XCTAssertFalse(element(app, "device.last").exists, "a Shortcut outside his list was opened")

        app = launch(["-ACEDeviceFake"])
        allowFixtureShortcut(app)
        tap(app, kind: "shortcut")
        assertLast(app, "shortcut|Focus: Deep Work|90 min")
        assertNote(app, kind: "shortcut", "Shortcut finished: Done")

        openSettings(app)
        clearShortcuts(app)
    }

    /// The WhatsApp card is not a device action: it goes through `open_url`, so the recorder never sees it.
    func testWhatsAppStillGoesThroughOpenURL() {
        let app = launch(["-ACEDeviceFake"])
        tap(app, kind: "call")
        assertLast(app, "call|+919812345678")
        tap(app, kind: "whatsapp")
        // The system takes WhatsApp's link (Safari in the Simulator); come back and check nothing was recorded.
        app.activate()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 10))
        assertLast(app, "call|+919812345678")
        XCTAssertFalse(note(app, kind: "whatsapp").exists)
    }

    // MARK: Refused

    func testDeniedAccessShowsEachSentence() {
        let app = launch(["-ACEDeviceFake", "-ACEDeviceDeny"])
        allowFixtureShortcut(app)
        let cases = [
            ("reminder", "Reminders is off for ACE. Turn it on in Settings."),
            ("calendar_block", "Calendar is off for ACE. Turn it on in Settings."),
            ("mail", "Mail is not set up on this iPhone."),
            ("message", "Messages is not available on this device."),
            ("call", "This device cannot place calls."),
            ("map", "That did not open."),
            ("shortcut", "That did not open."),
        ]
        for (kind, sentence) in cases {
            tap(app, kind: kind)
            assertNote(app, kind: kind, sentence)
        }
        XCTAssertFalse(element(app, "device.last").exists, "a refused action was recorded")
        openSettings(app)
        clearShortcuts(app)
    }

    // MARK: Settings

    func testShortcutsListAddRemoveAndLimit() {
        let app = launch([])
        openSettings(app)
        clearShortcuts(app)
        XCTAssertTrue(app.staticTexts["Names of your own Shortcuts that ACE may offer to run. It runs one only when you tap."]
            .exists)

        addShortcut(app, "Morning")
        addShortcut(app, "  Log water  ")
        XCTAssertEqual(app.staticTexts["settings.shortcuts.name.0"].label, "Morning")
        XCTAssertEqual(app.staticTexts["settings.shortcuts.name.1"].label, "Log water", "trimmed")

        // A name already there, in any case, is not added twice.
        addShortcut(app, "morning")
        XCTAssertFalse(app.staticTexts["settings.shortcuts.name.2"].exists)
        app.textFields["settings.shortcuts.field"].clearText()

        app.buttons["settings.shortcuts.remove.0"].tap()
        XCTAssertEqual(app.staticTexts["settings.shortcuts.name.0"].label, "Log water")
        XCTAssertFalse(app.staticTexts["settings.shortcuts.name.1"].exists)

        // Fill to twelve; the thirteenth is refused.
        for n in 2...12 { addShortcut(app, "Shortcut \(n)") }
        XCTAssertTrue(app.staticTexts["settings.shortcuts.name.11"].exists)
        XCTAssertTrue(element(app, "settings.shortcuts.limit").exists)
        XCTAssertEqual(element(app, "settings.shortcuts.limit").label, "Twelve is the limit.")
        addShortcut(app, "Shortcut 13")
        XCTAssertFalse(app.buttons["settings.shortcuts.add"].isEnabled)
        XCTAssertFalse(app.staticTexts["settings.shortcuts.name.12"].exists)

        // Kept across launches.
        let again = launch([])
        openSettings(again)
        XCTAssertEqual(again.staticTexts["settings.shortcuts.name.11"].label, "Shortcut 12")
        clearShortcuts(again)
    }

    // MARK: The real system

    /// No fake: the real Reminders in the Simulator. The permission is reset first, so the system asks every run;
    /// the test accepts it, and the reminder is saved.
    func testRealReminderWithPermissionAccepted() {
        let app = XCUIApplication()
        app.resetAuthorizationStatus(for: .reminders)
        app.launchArguments = ["-ACEFixture", "device", "-ACEScreen", "thread"]
        app.launch()
        XCTAssertTrue(app.buttons["button.device:reminder:0"].waitForExistence(timeout: 10))
        tap(app, kind: "reminder")

        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let alert = springboard.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout: 10), "the system did not ask for Reminders")
        let allow = alert.buttons.matching(NSPredicate(format: "label BEGINSWITH[c] 'Allow' OR label ==[c] 'OK'"))
            .firstMatch
        XCTAssertTrue(allow.exists, "no allow button in \(alert.buttons.allElementsBoundByIndex.map(\.label))")
        allow.tap()

        assertNote(app, kind: "reminder", "Added to Reminders.")
        XCTAssertFalse(element(app, "device.last").exists, "no recorder without -ACEDeviceFake")
    }
}

private extension XCUIElement {
    /// Deletes whatever the field holds.
    func clearText() {
        guard let current = value as? String, !current.isEmpty else { return }
        tap()
        typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: current.count))
    }
}
