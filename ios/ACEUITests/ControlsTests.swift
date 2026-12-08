import XCTest

/// iPhone controls (T51): links into the app, Share to ACE's inbox and the widget's snapshot, read through the
/// Debug-only hidden elements `hooks.snapshot` ("off", "none" or "<items> items|<today>") and `hooks.inbox` ("off" or
/// the number of lines waiting in `inbox.jsonl`), which `AppHooks` updates after each load.
///
/// The live tests need the local server (`scripts/dev.sh`); its address is the runner's `ACE_LIVE_URL` (pass
/// `TEST_RUNNER_ACE_LIVE_URL=http://localhost:4161` to `xcodebuild`). Without it they are skipped; they never fall back
/// to another port. `testGroupOffShowsOff` runs only with `TEST_RUNNER_ACE_EXPECT_GROUP=off` against a build made
/// with `ACE_APP_GROUP=NO`; the others are skipped in that build.
@MainActor
final class ControlsTests: XCTestCase {
    private static let now = "2026-12-07T02:30:00Z"
    private static let today = "2026-12-07"

    private var liveURL: URL? {
        ProcessInfo.processInfo.environment["ACE_LIVE_URL"].flatMap { $0.isEmpty ? nil : URL(string: $0) }
    }

    private var groupOff: Bool { ProcessInfo.processInfo.environment["ACE_EXPECT_GROUP"] == "off" }

    override func setUp() {
        continueAfterFailure = false
    }

    // MARK: Links

    func testOpenURLOpensPeople() {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "brief", "-ACEOpenURL", "ace://open/people"]
        app.launch()
        XCTAssertTrue(element(app, "screen.people").waitForExistence(timeout: 15), "People opens from the link")
    }

    // MARK: Share to ACE's inbox

    /// An entry shared before launch is filed once: Later grows by one and the inbox is empty afterwards.
    func testSharedEntryIsFiledOnce() async throws {
        let base = try await liveServer()
        try emptyInbox()
        try await resetDesignSeed(base)
        let before = try await laterCount(base)

        let app = launchLive(base, ["-ACEShareSeed", "Read the lease"])
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 20), "the hooks ran after the load")
        XCTAssertTrue(wait(inbox, "==", "0"), "inbox: \(inbox.label)")
        let after = try await laterCount(base)
        XCTAssertEqual(after, before + 1, "Later grows by one")

        // A second load files nothing more.
        app.terminate()
        let again = launchLive(base, [])
        XCTAssertTrue(again.staticTexts["hooks.inbox"].waitForExistence(timeout: 20))
        XCTAssertTrue(wait(again.staticTexts["hooks.inbox"], "==", "0"))
        let afterAgain = try await laterCount(base)
        XCTAssertEqual(afterAgain, before + 1, "filed exactly once")
    }

    /// An entry whose call fails stays in the inbox for the next load.
    func testFailedEntryIsKept() throws {
        try XCTSkipIf(groupOff, "no App Group in this build")
        try emptyInbox()
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEFixtureFail", "add_item",
                               "-ACEShareSeed", "Read the lease"]
        app.launch()
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 20))
        XCTAssertTrue(wait(inbox, "==", "1"), "the entry was appended back: \(inbox.label)")
        app.terminate()
        try emptyInbox()
    }

    // MARK: The widget's snapshot

    /// After a load the snapshot file exists and holds today's three items.
    func testSnapshotWrittenAfterLoad() async throws {
        let base = try await liveServer()
        try await resetDesignSeed(base)
        let app = launchLive(base, [])
        let snapshot = app.staticTexts["hooks.snapshot"]
        XCTAssertTrue(snapshot.waitForExistence(timeout: 20))
        XCTAssertTrue(wait(snapshot, "==", "3 items|\(Self.today)"), "snapshot: \(snapshot.label)")
    }

    /// Signing out deletes the snapshot.
    func testSignOutRemovesSnapshot() async throws {
        let base = try await liveServer()
        try await resetDesignSeed(base)
        let app = launchLive(base, [])
        let snapshot = app.staticTexts["hooks.snapshot"]
        XCTAssertTrue(snapshot.waitForExistence(timeout: 20))
        XCTAssertTrue(wait(snapshot, "==", "3 items|\(Self.today)"), "snapshot: \(snapshot.label)")

        app.buttons["header.wordmark"].tap()
        let signOut = app.buttons["settings.signOut"]
        if !signOut.waitForExistence(timeout: 5) { app.swipeUp() }
        XCTAssertTrue(signOut.waitForExistence(timeout: 5))
        signOut.tap()
        XCTAssertTrue(wait(app.staticTexts["hooks.snapshot"], "==", "none"), "snapshot after sign-out")
    }

    /// A build with `ACE_APP_GROUP=NO` launches, and the hooks report the group as off.
    func testGroupOffShowsOff() throws {
        try XCTSkipUnless(groupOff, "runs only with TEST_RUNNER_ACE_EXPECT_GROUP=off and ACE_APP_GROUP=NO")
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEShareSeed", "Read the lease"]
        app.launch()
        XCTAssertTrue(element(app, "screen.brief").waitForExistence(timeout: 15))
        let snapshot = app.staticTexts["hooks.snapshot"]
        XCTAssertTrue(snapshot.waitForExistence(timeout: 20))
        XCTAssertEqual(snapshot.label, "off")
        XCTAssertEqual(app.staticTexts["hooks.inbox"].label, "off")
    }

    // MARK: Helpers

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    private func wait(_ element: XCUIElement, _ format: String, _ argument: String, timeout: TimeInterval = 20) -> Bool {
        let predicate = NSPredicate(format: "label \(format) %@", argument)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    private func launchLive(_ base: URL, _ extra: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", base.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                               "-ACEScreen", "brief"] + extra
        app.launch()
        XCTAssertTrue(element(app, "screen.brief").waitForExistence(timeout: 15))
        return app
    }

    /// Files whatever an earlier run left in the inbox into the fixture (which keeps nothing), so a live test starts
    /// from an empty inbox.
    private func emptyInbox() throws {
        try XCTSkipIf(groupOff, "no App Group in this build")
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design"]
        app.launch()
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 20))
        XCTAssertTrue(wait(inbox, "==", "0"), "inbox before: \(inbox.label)")
        app.terminate()
    }

    // MARK: The server

    private func liveServer() async throws -> URL {
        try XCTSkipIf(groupOff, "no App Group in this build")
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

    private func laterCount(_ base: URL) async throws -> Int {
        var request = URLRequest(url: base.appending(path: "api/state"))
        request.timeoutInterval = 10
        request.setValue("Bearer dev", forHTTPHeaderField: "Authorization")
        request.setValue(Self.now, forHTTPHeaderField: "x-ace-now")
        let (data, _) = try await URLSession.shared.data(for: request)
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        return try XCTUnwrap(json["later_count"] as? Int)
    }
}
