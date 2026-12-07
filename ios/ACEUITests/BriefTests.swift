import XCTest

/// Brief on the design fixture: the texts, the server buttons, deciding a row, and the composer opening Thread.
/// Runs in fixture mode (no network).
@MainActor
final class BriefTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    private func launch(fixture: String = "design") -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", fixture, "-ACEScreen", "brief"]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["screen.brief"].waitForExistence(timeout: 10))
        return app
    }

    /// A static text whose label is exactly `text`.
    private func text(_ app: XCUIApplication, _ text: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label == %@", text)).firstMatch
    }

    /// A static text whose label contains `text` (lines drawn as one run, e.g. "Three need 3 h. Move the bank call?").
    private func text(_ app: XCUIApplication, containing text: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    func testDesignTexts() {
        let app = launch()
        let count = app.staticTexts["brief.count"]
        XCTAssertTrue(count.waitForExistence(timeout: 10))
        XCTAssertEqual(count.label, "3")
        XCTAssertTrue(text(app, "Two wait on your yes. One to chase.").exists)
        XCTAssertTrue(text(app, containing: "1 h 40 m").exists)
        XCTAssertTrue(text(app, containing: "Three need 3 h.").exists)
        XCTAssertTrue(text(app, containing: "Move the bank call?").exists)
        XCTAssertTrue(text(app, "Hire a second editor").exists)
        XCTAssertTrue(text(app, "Ravi · client invoice").exists)
    }

    func testDesignButtons() {
        let app = launch()
        let expected = [
            ("button.day:move:item-bank-call", "Move it"),
            ("button.day:keep", "Keep"),
            ("button.decide:yes:item-hire-editor", "Yes"),
            ("button.decide:no:item-hire-editor", "No"),
            ("button.chase:item-client-invoice", "WhatsApp"),
        ]
        for (id, label) in expected {
            let button = app.buttons[id]
            XCTAssertTrue(button.waitForExistence(timeout: 10), "\(id) missing")
            XCTAssertEqual(button.label, label)
            XCTAssertGreaterThanOrEqual(button.frame.height, 43.99, "\(id) under 44 pt")
        }
        let composer = app.buttons["composer"]
        XCTAssertTrue(composer.exists)
        XCTAssertEqual(composer.label, "Tell ACE anything")
    }

    func testYesRemovesRow() {
        let app = launch()
        let yes = app.buttons["button.decide:yes:item-hire-editor"]
        XCTAssertTrue(yes.waitForExistence(timeout: 10))
        XCTAssertTrue(text(app, "Hire a second editor").exists)
        yes.tap()
        let gone = NSPredicate(format: "exists == false")
        expectation(for: gone, evaluatedWith: text(app, "Hire a second editor"))
        expectation(for: gone, evaluatedWith: app.buttons["button.decide:yes:item-hire-editor"])
        waitForExpectations(timeout: 5)
        XCTAssertTrue(text(app, "Approve the January budget").exists, "the other decide row stays")
        XCTAssertTrue(text(app, "Ravi · client invoice").exists, "the chase row stays")
        XCTAssertEqual(app.staticTexts["brief.count"].label, "2")
    }

    func testComposerOpensThread() {
        let app = launch()
        let composer = app.buttons["composer"]
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        composer.tap()
        XCTAssertTrue(app.descendants(matching: .any)["screen.thread"].waitForExistence(timeout: 5))
    }

    func testEmptyFixture() {
        let app = launch(fixture: "empty")
        XCTAssertTrue(app.staticTexts["brief.count"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.staticTexts["brief.count"].label, "0")
        XCTAssertTrue(text(app, "Nothing waits on you.").exists)
        XCTAssertTrue(text(app, containing: "Nothing set for today.").exists)
        XCTAssertTrue(app.buttons["composer"].exists)
    }
}
