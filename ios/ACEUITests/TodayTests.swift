import XCTest

/// Today: the design content, ticking (optimistic, reverted on failure), the closed banner, Day changed and the
/// tiles. Runs in fixture mode (no network).
@MainActor
final class TodayTests: XCTestCase {
    private let ids = ["item-final-cut", "item-client-contract", "item-bank-call"]

    override func setUp() {
        continueAfterFailure = false
    }

    private func launch(_ extra: [String] = []) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "today"] + extra
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["screen.today"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["today.heading"].waitForExistence(timeout: 10))
        return app
    }

    private func tick(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.buttons["today.tick.\(id)"]
    }

    private func progress(_ app: XCUIApplication) -> XCUIElement {
        app.staticTexts["today.progress"]
    }

    /// Waits until the element's label (or value) equals `expected`.
    private func waitFor(_ element: XCUIElement, label expected: String, timeout: TimeInterval = 5) -> Bool {
        let p = NSPredicate(format: "label == %@", expected)
        return XCTWaiter().wait(for: [expectation(for: p, evaluatedWith: element)], timeout: timeout) == .completed
    }

    private func waitFor(_ element: XCUIElement, value expected: String, timeout: TimeInterval = 5) -> Bool {
        let p = NSPredicate(format: "value == %@", expected)
        return XCTWaiter().wait(for: [expectation(for: p, evaluatedWith: element)], timeout: timeout) == .completed
    }

    private func attach(_ app: XCUIApplication, _ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testDesignContent() {
        let app = launch()
        XCTAssertEqual(app.staticTexts["today.heading"].label, "Three things.")
        XCTAssertEqual(progress(app).label, "0 of 3 done")
        XCTAssertEqual(app.staticTexts["today.label"].label.lowercased(), "your three")
        let titles = ["Approve the final cut", "Sign the client contract", "Bank call about the loan"]
        var lastY: CGFloat = -1
        for (id, title) in zip(ids, titles) {
            let text = app.staticTexts["today.title.\(id)"]
            XCTAssertTrue(text.exists, "\(id) title missing")
            XCTAssertEqual(text.label, title)
            XCTAssertGreaterThan(text.frame.minY, lastY, "rows in slot order")
            lastY = text.frame.minY
            let t = tick(app, id)
            XCTAssertTrue(t.isHittable)
            XCTAssertEqual(t.value as? String, "Open")
            XCTAssertGreaterThanOrEqual(t.frame.height, 43.99, "tick under 44 pt")
            XCTAssertGreaterThanOrEqual(t.frame.width, 43.99, "tick under 44 pt")
        }
        let decisions = app.buttons["today.tile.decisions"]
        let chase = app.buttons["today.tile.chase"]
        XCTAssertTrue(decisions.exists)
        XCTAssertTrue(decisions.label.contains("Oldest waits 3 days"), decisions.label)
        XCTAssertTrue(decisions.label.contains("2"), decisions.label)
        XCTAssertTrue(chase.label.contains("Ravi, today"), chase.label)
        XCTAssertTrue(app.buttons["today.dayChanged"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["today.closed"].exists)
    }

    func testTickUpdatesProgressAndUnticks() {
        let app = launch()
        tick(app, ids[0]).tap()
        XCTAssertTrue(waitFor(progress(app), label: "1 of 3 done"))
        XCTAssertEqual(tick(app, ids[0]).value as? String, "Done")
        attach(app, "today-one-ticked")
        tick(app, ids[0]).tap()
        XCTAssertTrue(waitFor(progress(app), label: "0 of 3 done"))
        XCTAssertEqual(tick(app, ids[0]).value as? String, "Open")
    }

    func testThreeTicksCloseTheDay() {
        let app = launch()
        for (n, id) in ids.enumerated() {
            tick(app, id).tap()
            XCTAssertTrue(waitFor(progress(app), label: "\(n + 1) of 3 done"))
        }
        let banner = app.descendants(matching: .any)["today.closed"]
        XCTAssertTrue(banner.waitForExistence(timeout: 5))
        XCTAssertEqual(banner.label, "All three done. The day is closed.")
        XCTAssertFalse(app.buttons["today.dayChanged"].exists, "the banner replaces Day changed")
        sleep(1)
        attach(app, "today-all-done")
    }

    func testFailedTickReturnsToOpen() {
        let app = launch(["-ACEFixtureFail", "complete", "-ACEFixtureDelay", "3"])
        let t = tick(app, ids[1])
        XCTAssertTrue(t.waitForExistence(timeout: 10))
        XCTAssertEqual(t.value as? String, "Open")
        t.tap()
        // Optimistic: done at once, while the call is still in flight.
        XCTAssertTrue(waitFor(t, value: "Done", timeout: 2))
        // The call fails: back to the open look.
        XCTAssertTrue(waitFor(t, value: "Open", timeout: 8))
        XCTAssertEqual(progress(app).label, "0 of 3 done")
        XCTAssertTrue(app.buttons["today.dayChanged"].exists)
    }

    func testDayChangedKeepLeavesThatRow() {
        let app = launch()
        app.buttons["today.dayChanged"].tap()
        XCTAssertTrue(waitFor(app.staticTexts["today.label"], label: "Keep which one?")
            || app.staticTexts["today.label"].label.lowercased() == "keep which one?")
        for id in ids {
            let keep = app.buttons["today.keep.\(id)"]
            XCTAssertTrue(keep.waitForExistence(timeout: 3), "Keep for \(id)")
            XCTAssertGreaterThanOrEqual(keep.frame.height, 43.99)
            XCTAssertFalse(tick(app, id).exists, "the tick gives way to Keep")
        }
        XCTAssertTrue(app.buttons["today.cancel"].exists)
        attach(app, "today-pick")
        app.buttons["today.keep.\(ids[1])"].tap()
        // Pick mode ends and the kept row is still on Today.
        XCTAssertTrue(app.buttons["today.dayChanged"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["today.cancel"].exists)
        XCTAssertEqual(app.staticTexts["today.title.\(ids[1])"].label, "Sign the client contract")
        XCTAssertTrue(tick(app, ids[1]).exists)
    }

    func testDayChangedCancel() {
        let app = launch()
        app.buttons["today.dayChanged"].tap()
        XCTAssertTrue(app.buttons["today.cancel"].waitForExistence(timeout: 3))
        app.buttons["today.cancel"].tap()
        XCTAssertTrue(app.buttons["today.dayChanged"].waitForExistence(timeout: 3))
        XCTAssertFalse(app.buttons["today.keep.\(ids[0])"].exists)
        XCTAssertTrue(tick(app, ids[0]).exists)
    }

    func testDoneRowHasNoKeep() {
        let app = launch()
        tick(app, ids[0]).tap()
        XCTAssertTrue(waitFor(progress(app), label: "1 of 3 done"))
        app.buttons["today.dayChanged"].tap()
        XCTAssertTrue(app.buttons["today.keep.\(ids[1])"].waitForExistence(timeout: 3))
        XCTAssertFalse(app.buttons["today.keep.\(ids[0])"].exists, "a done row cannot be kept")
    }

    func testTilesNavigate() {
        let app = launch()
        app.buttons["today.tile.decisions"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["screen.brief"].waitForExistence(timeout: 5))
        app.buttons["nav.today"].tap()
        XCTAssertTrue(app.buttons["today.tile.chase"].waitForExistence(timeout: 5))
        app.buttons["today.tile.chase"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["screen.people"].waitForExistence(timeout: 5))
    }
}
