import XCTest

/// Brief against the local server (`scripts/dev.sh`: memory store, stub assistant, bearer "dev"), compared with the
/// same screen on the bundled design fixture: the count, the summary, the day line and every text in the rows card.
///
/// The server address is the test runner's `ACE_LIVE_URL` (pass `TEST_RUNNER_ACE_LIVE_URL=http://localhost:4135` to
/// `xcodebuild`); there is no default address, so the owner's demo server is never called. The test resets the design
/// seed first and launches the app with `-ACENow 2026-12-07T02:30:00Z` (the sample day's 08:00 IST) and
/// `-ACENoCalendar` (otherwise the simulator's empty calendar would replace the sample day's meetings). Skipped when
/// the variable is missing or empty, or when the server does not answer.
@MainActor
final class LiveLocalTests: XCTestCase {
    private static let now = "2026-12-07T02:30:00Z"

    private var baseURL: URL!

    override func setUp() async throws {
        continueAfterFailure = false
        guard let base = ProcessInfo.processInfo.environment["ACE_LIVE_URL"]
            .flatMap({ $0.isEmpty ? nil : URL(string: $0) }) else {
            throw XCTSkip("Set TEST_RUNNER_ACE_LIVE_URL to the local server")
        }
        baseURL = base
        guard await serverAnswers() else {
            throw XCTSkip("No local server at \(baseURL.absoluteString) (start scripts/dev.sh)")
        }
        try await resetDesignSeed()
    }

    func testBriefMatchesFixture() throws {
        let fixture = try briefContent(["-ACEFixture", "design", "-ACEScreen", "brief"])
        let live = try briefContent(["-ACEBaseURL", baseURL.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                                     "-ACEScreen", "brief"])

        XCTAssertEqual(fixture.count, "3", "fixture count")
        XCTAssertFalse(fixture.rowTexts.isEmpty, "fixture rows")
        XCTAssertEqual(live.count, fixture.count, "count")
        XCTAssertEqual(live.summary, fixture.summary, "summary")
        XCTAssertEqual(live.dayLine, fixture.dayLine, "day line")
        XCTAssertEqual(live.rowTexts, fixture.rowTexts, "rows card")
    }

    // MARK: Reading the screen

    private struct BriefContent {
        let count: String
        let summary: String
        let dayLine: String
        /// Every static text in the Decide / Chase card, top to bottom (labels, details and titles).
        let rowTexts: [String]
    }

    private func briefContent(_ arguments: [String]) throws -> BriefContent {
        let app = XCUIApplication()
        app.launchArguments = arguments
        app.launch()
        defer { app.terminate() }
        XCTAssertTrue(app.descendants(matching: .any)["screen.brief"].waitForExistence(timeout: 15))

        // The count is drawn from the first state; before it arrives the screen shows a dim placeholder without it.
        let count = app.staticTexts["brief.count"]
        XCTAssertTrue(count.waitForExistence(timeout: 15), "no count for \(arguments)")
        let rows = app.descendants(matching: .any)["brief.rows"]
        XCTAssertTrue(rows.waitForExistence(timeout: 15), "no rows card for \(arguments)")
        let summary = app.staticTexts["brief.summary"]
        let dayLine = app.descendants(matching: .any)["brief.dayLine"]
        XCTAssertTrue(summary.exists && dayLine.exists)

        let texts = rows.staticTexts.allElementsBoundByIndex
            .sorted { ($0.frame.minY, $0.frame.minX) < ($1.frame.minY, $1.frame.minX) }
            .map(\.label)
        return BriefContent(count: count.label, summary: summary.label, dayLine: dayLine.label, rowTexts: texts)
    }

    // MARK: The server

    private func serverAnswers() async -> Bool {
        var request = URLRequest(url: baseURL.appending(path: "api/health"))
        request.timeoutInterval = 3
        guard let (_, response) = try? await URLSession.shared.data(for: request) else { return false }
        return (response as? HTTPURLResponse)?.statusCode == 200
    }

    private func resetDesignSeed() async throws {
        var request = URLRequest(url: baseURL.appending(path: "api/dev/reset"))
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("Bearer dev", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(#"{"seed":"design"}"#.utf8)
        let (_, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        XCTAssertTrue((200..<300).contains(status), "design seed reset answered \(status)")
    }
}
