import XCTest

/// The "Your desk" card, the connect sheet's paste path and the Settings section, in fixture mode (no network).
/// The simulator has no camera, so the sheet shows only the paste path. The key typed here is the plan's made-up
/// test key.
@MainActor
final class DeskTests: XCTestCase {
    static let key = "desk_0123456789abcdefghijABCDEFGHIJ-_01234567"

    override func setUp() {
        continueAfterFailure = false
    }

    private func launch(fixture: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", fixture, "-ACEScreen", "brief"]
        app.launch()
        XCTAssertTrue(app.staticTexts["brief.greeting"].waitForExistence(timeout: 10))
        return app
    }

    /// A static text whose label is `text`, ignoring case (small tracked labels are drawn in capitals).
    private func text(_ app: XCUIApplication, _ text: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label ==[c] %@", text)).firstMatch
    }

    /// A static text whose label contains `text` (the two-part line is one run).
    private func text(_ app: XCUIApplication, containing text: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    /// Scrolls the Brief's cards until the element is on screen.
    private func reveal(_ app: XCUIApplication, _ element: XCUIElement, timeout: TimeInterval = 10) {
        XCTAssertTrue(element.waitForExistence(timeout: timeout), "\(element) missing")
        var tries = 0
        while !element.isHittable && tries < 4 {
            app.scrollViews.firstMatch.swipeUp()
            tries += 1
        }
    }

    private func openSheet(_ app: XCUIApplication) -> XCUIElement {
        let connect = app.buttons["brief.desk.connect"]
        reveal(app, connect)
        XCTAssertEqual(connect.label, "Connect")
        connect.tap()
        XCTAssertTrue(app.descendants(matching: .any)["desk.sheet"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Connect your desk."].exists)
        let field = app.secureTextFields["desk.sheet.field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5), "the paste path shows (no camera in the simulator)")
        return field
    }

    private func type(_ app: XCUIApplication, _ field: XCUIElement, _ value: String) {
        field.tap()
        field.typeText(value)
        app.buttons["desk.sheet.connect"].tap()
    }

    func testDesignHasNoDeskCard() {
        let app = launch(fixture: "design")
        XCTAssertTrue(app.staticTexts["Hire a second editor"].waitForExistence(timeout: 10))
        XCTAssertFalse(text(app, "Your desk").exists)
        XCTAssertFalse(app.descendants(matching: .any)["brief.desk"].exists)
    }

    func testEmptyShowsConnectCard() {
        let app = launch(fixture: "empty")
        let label = text(app, "Your desk")
        reveal(app, label)
        XCTAssertTrue(text(app, containing: "Scan the desk's code once.").exists)
        let connect = app.buttons["brief.desk.connect"]
        XCTAssertTrue(connect.exists)
        XCTAssertEqual(connect.label, "Connect")
        XCTAssertGreaterThanOrEqual(connect.frame.height, 43.99)
        let notNow = app.buttons["button.desk:dismiss"]
        XCTAssertTrue(notNow.exists)
        XCTAssertEqual(notNow.label, "Not now")
    }

    func testPastedKeyConnects() {
        let app = launch(fixture: "empty")
        let field = openSheet(app)
        type(app, field, Self.key)

        let sheet = app.descendants(matching: .any)["desk.sheet"]
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: sheet)
        waitForExpectations(timeout: 10)

        let line = text(app, containing: "One project late.")
        reveal(app, line)
        XCTAssertTrue(line.label.contains("Two wait on a client."))
        XCTAssertTrue(text(app, "Still renders · In 4 days").exists)
        XCTAssertTrue(text(app, "The Banyan Residences").exists)
        XCTAssertTrue(text(app, "Sthyra Desk · just now").exists)
        XCTAssertFalse(app.buttons["brief.desk.connect"].exists, "no connect button once connected")
        XCTAssertFalse(app.buttons["button.desk:dismiss"].exists)
    }

    func testWordsAreNotACode() {
        let app = launch(fixture: "empty")
        let field = openSheet(app)
        type(app, field, "hello")
        let message = app.staticTexts["desk.sheet.message"]
        XCTAssertTrue(message.waitForExistence(timeout: 5))
        XCTAssertEqual(message.label, "That is not a desk code.")
        // An empty field reports its placeholder as its value.
        let left = field.value as? String ?? ""
        XCTAssertTrue(left.isEmpty || left == "Paste the key or the code", "the field is emptied after the attempt")
        XCTAssertTrue(app.descendants(matching: .any)["desk.sheet"].exists, "the sheet stays open")
    }

    func testForeignAddressIsRefused() {
        let app = launch(fixture: "empty")
        let field = openSheet(app)
        let code = #"{"app":"sthyra-desk","v":1,"address":"https://evil.example/api/v1","key":"\#(Self.key)"}"#
        type(app, field, code)
        let message = app.staticTexts["desk.sheet.message"]
        XCTAssertTrue(message.waitForExistence(timeout: 10))
        XCTAssertEqual(message.label, "That code points somewhere else. Not connected.")
        app.buttons["desk.sheet.cancel"].tap()
        XCTAssertTrue(app.buttons["brief.desk.connect"].waitForExistence(timeout: 5), "still not connected")
    }

    func testNotNowRemovesCard() {
        let app = launch(fixture: "empty")
        let notNow = app.buttons["button.desk:dismiss"]
        reveal(app, notNow)
        notNow.tap()
        let gone = NSPredicate(format: "exists == false")
        expectation(for: gone, evaluatedWith: app.descendants(matching: .any)["brief.desk"])
        expectation(for: gone, evaluatedWith: text(app, "Your desk"))
        waitForExpectations(timeout: 5)
    }

    func testSettingsConnectThenDisconnect() {
        let app = launch(fixture: "empty")
        app.buttons["header.wordmark"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["settings.screen"].waitForExistence(timeout: 5))
        let connect = app.buttons["settings.desk.connect"]
        for _ in 0..<4 where !connect.isHittable { app.swipeUp() }
        XCTAssertTrue(connect.waitForExistence(timeout: 5))
        XCTAssertEqual(connect.label, "Connect")
        connect.tap()

        let field = app.secureTextFields["desk.sheet.field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        type(app, field, Self.key)
        XCTAssertTrue(app.staticTexts["settings.desk.name"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["desk_01234…"].exists, "the key shows as its prefix only")
        XCTAssertTrue(app.staticTexts["sthyra-desk.vercel.app"].exists)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Connected '")).firstMatch.exists)
        XCTAssertTrue(app.staticTexts["Last answer just now"].exists)
        XCTAssertTrue(app.buttons["settings.desk.refresh"].exists)
        XCTAssertTrue(app.buttons["settings.desk.scan"].exists)

        let disconnect = app.buttons["settings.desk.disconnect"]
        for _ in 0..<4 where !disconnect.isHittable { app.swipeUp() }
        disconnect.tap()
        XCTAssertTrue(app.staticTexts["ACE forgets the key. Switch it off in the desk's Settings too."]
            .waitForExistence(timeout: 5))
        app.buttons.matching(NSPredicate(format: "label == 'Disconnect' AND identifier != 'settings.desk.disconnect'"))
            .firstMatch.tap()
        XCTAssertTrue(app.buttons["settings.desk.connect"].waitForExistence(timeout: 5))
    }

    /// For `scripts/shots.sh brief desk`: Brief on the desk fixture, scrolled so the desk card shows under the
    /// rows card.
    func testScreenshot() throws {
        guard let out = ProcessInfo.processInfo.environment["ACE_SHOT_OUT"], !out.isEmpty else {
            throw XCTSkip("Only for scripts/shots.sh brief desk")
        }
        let app = launch(fixture: "desk")
        let source = app.staticTexts["brief.desk.source"]
        XCTAssertTrue(source.waitForExistence(timeout: 10))
        for _ in 0..<4 { app.scrollViews.firstMatch.swipeUp() }
        Thread.sleep(forTimeInterval: 1.5)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: out))
    }
}
