import XCTest

/// A device card's sentence and its lock belong to that one card (T53). Two replies each carry a reminder card with
/// the same button id (`device:reminder:0`: ids start again in every reply); a tap on the first notes under the first
/// only and turns only its button off, and the second card still adds its own reminder.
///
/// Needs the local server (`scripts/dev.sh`: memory store, stub assistant, bearer "dev"); its address is the runner's
/// `ACE_LIVE_URL` (pass `TEST_RUNNER_ACE_LIVE_URL=http://localhost:<port>` to `xcodebuild`). Without it the test is
/// skipped; it never falls back to another port. `-ACEDeviceFake`: nothing reaches the real Reminders.
@MainActor
final class DeviceNoteTests: XCTestCase {
    private static let now = "2026-12-07T02:30:00Z"
    private static let button = "button.device:reminder:0"
    private static let note = "thread.device.note.device:reminder:0"

    private var liveURL: URL? {
        ProcessInfo.processInfo.environment["ACE_LIVE_URL"].flatMap { $0.isEmpty ? nil : URL(string: $0) }
    }

    override func setUp() {
        continueAfterFailure = false
    }

    func testNoteAndLockStayWithTheTappedCard() async throws {
        let base = try await liveServer()
        try await resetDesignSeed(base)
        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", base.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                               "-ACEScreen", "thread", "-ACEDeviceFake"]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["screen.thread"].waitForExistence(timeout: 15))

        let cards = app.buttons.matching(identifier: Self.button)
        let notes = app.staticTexts.matching(identifier: Self.note)
        XCTAssertEqual(cards.count, 0, "the design seed has no reminder card")
        send(app, "Remind me to call the bank")
        XCTAssertTrue(wait(cards, count: 1), "the first reminder card")
        send(app, "Remind me to send the deck")
        XCTAssertTrue(wait(cards, count: 2), "the second reminder card, with the same button id")
        XCTAssertEqual(notes.count, 0, "no sentence before a tap")
        XCTAssertFalse(app.descendants(matching: .any)["device.last"].exists, "nothing recorded before a tap")

        // The first card: its reminder is added, the sentence is under it, its button is off.
        tap(app, card(cards, 0))
        assertLast(app, "reminder|Call the bank||")
        XCTAssertTrue(wait(notes, count: 1), "one sentence, not one under each card with that id")
        XCTAssertEqual(notes.firstMatch.label, "Added to Reminders.")
        let first = card(cards, 0), second = card(cards, 1)
        XCTAssertGreaterThan(notes.firstMatch.frame.minY, first.frame.minY, "the sentence is under the first card")
        XCTAssertLessThan(notes.firstMatch.frame.minY, second.frame.minY, "and above the second card")
        XCTAssertFalse(first.isEnabled, "a card that added its reminder cannot add it twice")
        XCTAssertTrue(second.isEnabled, "the card he did not tap is still live")

        // The second card still adds its own reminder and then locks too.
        tap(app, second)
        assertLast(app, "reminder|Send the deck||")
        XCTAssertTrue(wait(notes, count: 2), "the second card has its own sentence")
        XCTAssertFalse(card(cards, 1).isEnabled)
    }

    // MARK: The screen

    private func composer(_ app: XCUIApplication) -> XCUIElement {
        let view = app.textViews["composer"]
        return view.exists ? view : app.textFields["composer"]
    }

    private func send(_ app: XCUIApplication, _ words: String) {
        let field = composer(app)
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText(words)
        let send = app.buttons["thread.send"]
        XCTAssertTrue(send.waitForExistence(timeout: 5))
        send.tap()
        let bubble = app.staticTexts.matching(NSPredicate(format: "label ==[c] %@", words)).firstMatch
        XCTAssertTrue(bubble.waitForExistence(timeout: 5), "his bubble")
    }

    /// The `index`-th card from the top of the thread.
    private func card(_ cards: XCUIElementQuery, _ index: Int) -> XCUIElement {
        cards.allElementsBoundByIndex.sorted { $0.frame.minY < $1.frame.minY }[index]
    }

    private func wait(_ query: XCUIElementQuery, count: Int) -> Bool {
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "count == %d", count), object: query)
        return XCTWaiter().wait(for: [expectation], timeout: 15) == .completed
    }

    /// Scrolls the thread until the button can be tapped, then taps it.
    private func tap(_ app: XCUIApplication, _ button: XCUIElement) {
        let scroll = app.scrollViews.firstMatch
        for _ in 0..<10 where !button.isHittable {
            if button.frame.minY < scroll.frame.midY { scroll.swipeDown() } else { scroll.swipeUp() }
        }
        XCTAssertTrue(button.isHittable, "the card is not reachable")
        button.tap()
    }

    /// Waits until `device.last` reads `text`.
    private func assertLast(_ app: XCUIApplication, _ text: String, file: StaticString = #filePath, line: UInt = #line) {
        let last = app.descendants(matching: .any)["device.last"]
        XCTAssertTrue(last.waitForExistence(timeout: 5), "device.last missing", file: file, line: line)
        let matches = NSPredicate(format: "label == %@", text)
        let result = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: matches, object: last)], timeout: 5)
        XCTAssertEqual(result, .completed, "device.last is \"\(last.label)\", expected \"\(text)\"",
                       file: file, line: line)
    }

    // MARK: The server

    private func liveServer() async throws -> URL {
        guard let base = liveURL else { throw XCTSkip("Set TEST_RUNNER_ACE_LIVE_URL to the local server") }
        var request = URLRequest(url: base.appending(path: "api/health"))
        request.timeoutInterval = 3
        guard let (_, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200 else {
            throw XCTSkip("No local server at \(base.absoluteString) (start scripts/dev.sh)")
        }
        return base
    }

    private func resetDesignSeed(_ base: URL) async throws {
        var request = URLRequest(url: base.appending(path: "api/dev/reset"))
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("Bearer dev", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(Self.now, forHTTPHeaderField: "x-ace-now")
        request.httpBody = Data(#"{"seed":"design"}"#.utf8)
        let (_, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue((200..<300).contains(status), "design seed reset answered \(status)")
    }
}
