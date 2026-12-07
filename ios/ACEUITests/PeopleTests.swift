import XCTest

/// People: the title, the counts line, the first person expanded with both lists and due labels, the compact
/// rows in server order, and expanding another person. Runs in fixture mode (no network).
@MainActor
final class PeopleTests: XCTestCase {
    private let order = ["person-ravi", "person-priya", "person-arun", "person-meera"]

    override func setUp() {
        continueAfterFailure = false
    }

    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "people"]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["screen.people"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["people.heading"].waitForExistence(timeout: 10))
        return app
    }

    private func person(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)["people.person.\(id)"]
    }

    func testDesignContent() {
        let app = launch()
        XCTAssertEqual(app.staticTexts["people.heading"].label, "Who owes what.")
        XCTAssertEqual(app.staticTexts["people.counts"].label, "5 owed to you · 4 you owe")

        // Ravi expanded: name, summary, send square, both lists with their due labels.
        XCTAssertEqual(app.staticTexts["people.name.person-ravi"].label, "Ravi")
        XCTAssertEqual(app.staticTexts["people.summary.person-ravi"].label, "Owes you 2 · you owe 1")
        let send = app.buttons["button.chase:item-client-invoice"]
        XCTAssertTrue(send.exists)
        XCTAssertTrue(send.isHittable)
        XCTAssertGreaterThanOrEqual(send.frame.height, 43.99)
        XCTAssertGreaterThanOrEqual(send.frame.width, 43.99)
        XCTAssertEqual(app.staticTexts["people.entry.item-client-invoice"].label, "Client invoice")
        XCTAssertEqual(app.staticTexts["people.entry.item-site-photos"].label, "Site photos")
        XCTAssertEqual(app.staticTexts["people.entry.item-reel-feedback"].label, "Feedback on the reel")
        XCTAssertEqual(app.staticTexts["people.due.item-client-invoice"].label, "Today")
        XCTAssertEqual(app.staticTexts["people.due.item-site-photos"].label, "Thu")
        XCTAssertEqual(app.staticTexts["people.due.item-reel-feedback"].label, "Fri")
        XCTAssertTrue(app.staticTexts["people.entry.item-site-photos"].frame.minY
            < app.staticTexts["people.entry.item-reel-feedback"].frame.minY, "Owes you above You owe")

        // The others compact, in the server's order.
        XCTAssertFalse(app.buttons["people.row.person-ravi"].exists)
        for id in order.dropFirst() {
            let row = app.buttons["people.row.\(id)"]
            XCTAssertTrue(row.exists, "\(id) compact row")
            XCTAssertGreaterThanOrEqual(row.frame.height, 43.99)
        }
        XCTAssertEqual(app.buttons["people.row.person-priya"].label, "Priya")
        XCTAssertEqual(app.buttons["people.row.person-priya"].value as? String, "Owes you 1 · you owe 2")
        var lastY: CGFloat = -1
        for id in order {
            let el = person(app, id)
            XCTAssertTrue(el.exists, "\(id) missing")
            XCTAssertGreaterThan(el.frame.minY, lastY, "\(id) out of order")
            lastY = el.frame.minY
        }
    }

    func testTappingACompactRowExpandsItAndCollapsesTheFirst() {
        let app = launch()
        app.buttons["people.row.person-priya"].tap()
        XCTAssertTrue(app.staticTexts["people.name.person-priya"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts["people.summary.person-priya"].label, "Owes you 1 · you owe 2")
        XCTAssertEqual(app.staticTexts["people.due.item-reel-captions"].label, "Wed")
        XCTAssertTrue(app.buttons["button.chase:item-reel-captions"].exists)
        XCTAssertTrue(app.buttons["people.row.person-ravi"].waitForExistence(timeout: 5), "Ravi collapsed")
        XCTAssertFalse(app.staticTexts["people.name.person-ravi"].exists)
        XCTAssertFalse(app.buttons["people.row.person-priya"].exists)
        // Order is unchanged.
        var lastY: CGFloat = -1
        for id in order {
            let el = person(app, id)
            XCTAssertGreaterThan(el.frame.minY, lastY, "\(id) out of order")
            lastY = el.frame.minY
        }
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "people-priya"
        shot.lifetime = .keepAlways
        add(shot)

        // Meera owes nothing: only her "You owe" list, and no send square.
        app.buttons["people.row.person-meera"].tap()
        XCTAssertTrue(app.staticTexts["people.name.person-meera"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts["people.due.item-reference-letter"].label, "Sat")
        XCTAssertTrue(app.buttons["people.row.person-priya"].waitForExistence(timeout: 5))
    }
}
