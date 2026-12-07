import XCTest

/// The settings sheet in fixture mode (no network; `FixtureAPI` keeps connector keys in memory).
@MainActor
final class SettingsTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    private func openSettings(fixture: String = "design") -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", fixture, "-ACEScreen", "brief"]
        app.launch()
        // Wait for the fixture state, so the name field starts from it.
        XCTAssertTrue(app.staticTexts["brief.greeting"].waitForExistence(timeout: 10))
        app.buttons["header.wordmark"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["settings.screen"].waitForExistence(timeout: 5))
        return app
    }

    func testSheetShowsNameConnectorSignOutAndVersion() {
        let app = openSettings()
        let name = app.textFields["settings.name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        XCTAssertEqual(name.value as? String, "Aasish", "the fixture's display_name")
        XCTAssertTrue(app.staticTexts["Connector"].exists || app.staticTexts["CONNECTOR"].exists)
        XCTAssertTrue(app.textFields["settings.connector.label"].exists)
        XCTAssertTrue(app.staticTexts["settings.calendar.status"].exists)
        let signOut = app.buttons["settings.signOut"]
        if !signOut.exists { app.swipeUp() }
        XCTAssertTrue(signOut.waitForExistence(timeout: 3))
        XCTAssertEqual(signOut.label, "Sign out")
        XCTAssertTrue(app.descendants(matching: .any)["settings.version"].exists)
    }

    func testCreateShowKeyOnceThenRevoke() {
        let app = openSettings()
        let label = app.textFields["settings.connector.label"]
        XCTAssertTrue(label.waitForExistence(timeout: 5))
        label.tap()
        label.typeText("Claude")
        app.buttons["settings.connector.create"].tap()

        let key = app.staticTexts["settings.connector.newKey"]
        XCTAssertTrue(key.waitForExistence(timeout: 5))
        XCTAssertTrue(key.label.hasPrefix("ace_"), "the new key is shown")
        XCTAssertTrue(app.buttons["settings.connector.copy"].exists)
        XCTAssertTrue(app.buttons["settings.connector.share"].exists)

        // Listed with its label and "Not used yet".
        let revoke = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'settings.connector.revoke.'"))
            .firstMatch
        if !revoke.exists { app.swipeUp() }
        XCTAssertTrue(revoke.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Not used yet"].exists)

        // Closing and reopening the sheet: the key is not shown again.
        app.buttons["settings.done"].tap()
        XCTAssertTrue(app.buttons["header.wordmark"].waitForExistence(timeout: 5))
        app.buttons["header.wordmark"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["settings.screen"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["settings.connector.newKey"].waitForExistence(timeout: 1))

        // Revoke with a confirm: the key leaves the list.
        let again = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'settings.connector.revoke.'"))
            .firstMatch
        if !again.exists { app.swipeUp() }
        XCTAssertTrue(again.waitForExistence(timeout: 5))
        again.tap()
        let confirm = app.buttons["Revoke key"]
        XCTAssertTrue(confirm.waitForExistence(timeout: 5))
        confirm.tap()
        let gone = NSPredicate(format: "exists == false")
        expectation(for: gone, evaluatedWith: again)
        waitForExpectations(timeout: 5)
    }

    func testSignOutShowsSignIn() {
        let app = openSettings()
        let signOut = app.buttons["settings.signOut"]
        if !signOut.exists { app.swipeUp() }
        XCTAssertTrue(signOut.waitForExistence(timeout: 3))
        signOut.tap()
        XCTAssertTrue(app.descendants(matching: .any)["signin.screen"].waitForExistence(timeout: 5))
    }

    /// Writes the sheet to the PNG named by `ACE_SHOT_OUT` (set by `scripts/shots.sh settings` through
    /// `TEST_RUNNER_ACE_SHOT_OUT`); skipped otherwise.
    func testScreenshot() throws {
        guard let out = ProcessInfo.processInfo.environment["ACE_SHOT_OUT"], !out.isEmpty else {
            throw XCTSkip("Only for scripts/shots.sh settings")
        }
        let app = openSettings()
        XCTAssertTrue(app.textFields["settings.name"].waitForExistence(timeout: 5))
        Thread.sleep(forTimeInterval: 1)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: out))
    }
}
