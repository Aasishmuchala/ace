import XCTest

/// Push against a local stand-in server (T28), never the real server or Apple's push service. Skipped unless the test
/// runner's `ACE_PUSH_URL` names the stand-in (pass `TEST_RUNNER_ACE_PUSH_URL=http://localhost:4145` to
/// `xcodebuild`). The stand-in answers `/api/state`, `/api/messages` and `/api/devices`, records every request
/// (`GET /_record`, `POST /_reset`), and on `POST /_push?screen=…` runs `xcrun simctl push` for this simulator.
///
/// `ACE_PUSH_MODE` (`TEST_RUNNER_ACE_PUSH_MODE`) says which build is under test:
/// - `on` (a build with `ACE_PUSH=YES`): allow notifications at the system prompt, then exactly one
///   `POST /api/devices` with a lower-case hex token and `development`, none more on a second load; a notification
///   naming Today, tapped while the app is in the background, opens Today; sign-out sends `DELETE /api/devices`.
/// - `off` (the default build): the same launch shows no prompt and makes no `/api/devices` call.
///
/// The app runs with the dev session and `-ACEPushTest`, the one switch that lets the dev session register.
@MainActor
final class PushLocalTests: XCTestCase {
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    private var baseURL: URL {
        get throws {
            let raw = ProcessInfo.processInfo.environment["ACE_PUSH_URL"].flatMap { $0.isEmpty ? nil : $0 }
            guard let raw, let url = URL(string: raw) else { throw XCTSkip("ACE_PUSH_URL not set (push stand-in)") }
            return url
        }
    }

    private var mode: String { ProcessInfo.processInfo.environment["ACE_PUSH_MODE"] ?? "" }

    override func setUp() async throws {
        continueAfterFailure = false
        _ = try baseURL
    }

    private func launch() throws -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", try baseURL.absoluteString, "-ACENoCalendar", "-ACEPushTest",
                               "-ACEScreen", "brief"]
        app.launch()
        XCTAssertTrue(app.staticTexts["brief.greeting"].waitForExistence(timeout: 15), "brief loaded")
        return app
    }

    // MARK: Push on

    func test1RegistersOnceAfterAllowing() async throws {
        guard mode == "on" else { throw XCTSkip("ACE_PUSH_MODE is not on") }
        try await call("POST", "_reset")
        let app = try launch()

        // The system prompt (first install only): allow.
        let allow = springboard.alerts.buttons["Allow"]
        if allow.waitForExistence(timeout: 10) { allow.tap() }

        let posts = try await waitForDevices("POST", count: 1, timeout: 30)
        XCTAssertEqual(posts.count, 1)

        // A second loaded state (back to the foreground) sends nothing more.
        XCUIDevice.shared.press(.home)
        try await Task.sleep(for: .seconds(2))
        app.activate()
        XCTAssertTrue(app.staticTexts["brief.greeting"].waitForExistence(timeout: 10))
        try await Task.sleep(for: .seconds(4))
        let record = try await self.record()
        XCTAssertGreaterThanOrEqual(record.filter { $0.hasPrefix("GET /api/state") }.count, 2, "state loaded twice")
        let all = record.filter { $0.hasPrefix("POST /api/devices") }
        XCTAssertEqual(all.count, 1, "exactly one POST /api/devices: \(all.count)")

        let body = try XCTUnwrap(all.first?.split(separator: " ", maxSplits: 2).last.map(String.init))
        let json = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any])
        let token = try XCTUnwrap(json["apns_token"] as? String)
        XCTAssertGreaterThanOrEqual(token.count, 64)
        XCTAssertNotNil(token.range(of: "^[0-9a-f]+$", options: .regularExpression), "lower-case hex")
        XCTAssertEqual(json["env"] as? String, "development")
    }

    func test2TappedNotificationOpensItsScreen() async throws {
        guard mode == "on" else { throw XCTSkip("ACE_PUSH_MODE is not on") }
        let app = try launch()
        XCTAssertTrue(app.descendants(matching: .any)["screen.brief"].exists)
        XCUIDevice.shared.press(.home)
        try await Task.sleep(for: .seconds(2))

        try await call("POST", "_push?screen=today")
        let banner = springboard.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS[c] %@", "Push check")).firstMatch
        XCTAssertTrue(banner.waitForExistence(timeout: 20), "the notification banner")
        banner.tap()

        XCTAssertTrue(app.descendants(matching: .any)["screen.today"].waitForExistence(timeout: 15), "Today opened")
    }

    func test3SignOutRemovesTheToken() async throws {
        guard mode == "on" else { throw XCTSkip("ACE_PUSH_MODE is not on") }
        try await call("POST", "_reset")
        let app = try launch()
        _ = try await waitForDevices("POST", count: 1, timeout: 30)

        app.buttons["header.wordmark"].tap()
        XCTAssertTrue(app.descendants(matching: .any)["settings.screen"].waitForExistence(timeout: 5))
        let signOut = app.buttons["settings.signOut"]
        if !signOut.exists { app.swipeUp() }
        XCTAssertTrue(signOut.waitForExistence(timeout: 3))
        signOut.tap()

        let deletes = try await waitForDevices("DELETE", count: 1, timeout: 10)
        let post = try await record().first { $0.hasPrefix("POST /api/devices") }
        XCTAssertEqual(deletes.first?.split(separator: " ").last, post?.split(separator: " ").last,
                       "the DELETE carries the token that was sent")
        XCTAssertTrue(app.descendants(matching: .any)["signin.headline"].waitForExistence(timeout: 10), "signed out")
    }

    // MARK: Push off

    func testPushOffAsksNothingAndSendsNothing() async throws {
        guard mode == "off" else { throw XCTSkip("ACE_PUSH_MODE is not off") }
        try await call("POST", "_reset")
        let app = try launch()
        XCTAssertFalse(springboard.alerts.firstMatch.waitForExistence(timeout: 8), "no system prompt")
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "push-off"
        shot.lifetime = .keepAlways
        add(shot)
        let record = try await self.record()
        XCTAssertTrue(record.contains { $0.hasPrefix("GET /api/state") }, "the app loaded from the stand-in")
        XCTAssertFalse(record.contains { $0.contains("/api/devices") }, "no device call")
        app.terminate()
    }

    // MARK: The stand-in

    @discardableResult
    private func call(_ method: String, _ path: String) async throws -> Data {
        var request = URLRequest(url: URL(string: path, relativeTo: try baseURL)!)
        request.httpMethod = method
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, "\(method) \(path)")
        return data
    }

    private func record() async throws -> [String] {
        try JSONDecoder().decode([String].self, from: try await call("GET", "_record"))
    }

    private func waitForDevices(_ method: String, count: Int, timeout: TimeInterval) async throws -> [String] {
        let end = Date().addingTimeInterval(timeout)
        var lines: [String] = []
        while Date() < end {
            lines = try await record().filter { $0.hasPrefix("\(method) /api/devices") }
            if lines.count >= count { return lines }
            try await Task.sleep(for: .milliseconds(500))
        }
        XCTFail("waited \(timeout) s for \(count) \(method) /api/devices, saw \(lines.count)")
        return lines
    }
}
