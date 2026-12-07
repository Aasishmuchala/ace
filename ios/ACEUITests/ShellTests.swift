import XCTest

/// The shell: wordmark, the three nav items, navigation between screens and the settings sheet.
/// Runs in fixture mode (no network).
@MainActor
final class ShellTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    /// Launches ACE on the bundled fixture `fixture`, showing `screen` first.
    private func launch(screen: String = "brief", fixture: String = "design") -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", fixture, "-ACEScreen", screen]
        app.launch()
        return app
    }

    func testWordmarkAndNavExist() {
        let app = launch()
        let wordmark = app.buttons["header.wordmark"]
        XCTAssertTrue(wordmark.waitForExistence(timeout: 10))
        XCTAssertEqual(wordmark.label, "ACE")
        for (id, label) in [("nav.brief", "Brief"), ("nav.today", "Today"), ("nav.people", "People")] {
            let item = app.buttons[id]
            XCTAssertTrue(item.exists, "\(id) missing")
            XCTAssertEqual(item.label, label)
            XCTAssertTrue(item.isHittable, "\(id) not tappable")
            XCTAssertGreaterThanOrEqual(item.frame.height, 44, "\(id) under 44 pt")
        }
        let date = app.staticTexts["header.label"]
        XCTAssertTrue(date.waitForExistence(timeout: 5))
        XCTAssertEqual(date.label.lowercased(), "mon · 7 dec", "header date label from the fixture")
    }

    func testNavSwitchesScreens() {
        let app = launch()
        XCTAssertTrue(app.otherElements["screen.brief"].waitForExistence(timeout: 10)
            || app.descendants(matching: .any)["screen.brief"].exists)
        app.buttons["nav.today"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["screen.today"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["nav.today"].isSelected)
        app.buttons["nav.people"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["screen.people"].waitForExistence(timeout: 5))
        app.buttons["nav.brief"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["screen.brief"].waitForExistence(timeout: 5))
    }

    func testLaunchScreenArgument() {
        let app = launch(screen: "thread")
        XCTAssertTrue(app.descendants(matching: .any)["screen.thread"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["nav.brief"].isSelected, "Thread shows Brief active")
    }

    func testWordmarkOpensSettings() {
        let app = launch(fixture: "empty")
        let wordmark = app.buttons["header.wordmark"]
        XCTAssertTrue(wordmark.waitForExistence(timeout: 10))
        wordmark.tap()
        XCTAssertTrue(app.descendants(matching: .any)["settings.version"].waitForExistence(timeout: 5))
    }
}
