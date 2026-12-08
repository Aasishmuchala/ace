import XCTest

/// Presses the button, accepts the system's sign-in prompt, and waits 20 seconds for `code:` in probe.result.
/// Every system alert seen is printed as a line starting "PROBE-PROMPT:" and the outcome as "PROBE-RESULT:".
/// TEST_RUNNER_PROBE_STANDIN, TEST_RUNNER_PROBE_MODE and TEST_RUNNER_PROBE_PORT pass through to the app.
final class LoopbackProbeUITests: XCTestCase {
    @MainActor
    func testCallbackReachesTheListener() {
        let env = ProcessInfo.processInfo.environment
        let app = XCUIApplication()
        app.launchEnvironment["PROBE_STANDIN"] = env["PROBE_STANDIN"] ?? "http://127.0.0.1:4190"
        app.launchEnvironment["PROBE_MODE"] = env["PROBE_MODE"] ?? "asweb"
        if let port = env["PROBE_PORT"] { app.launchEnvironment["PROBE_PORT"] = port }
        app.launch()

        app.buttons["probe.start"].tap()

        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let result = app.staticTexts["probe.result"]
        let deadline = Date().addingTimeInterval(20)
        var seen = Set<String>()
        while Date() < deadline {
            // A Safari view covers the screen; read the label only while it is there.
            if result.exists, result.label.hasPrefix("code:") || result.label.hasPrefix("error:") { break }
            for alert in springboard.alerts.allElementsBoundByIndex + app.alerts.allElementsBoundByIndex where alert.exists {
                let text = alert.label + " | " + alert.staticTexts.allElementsBoundByIndex.map(\.label).joined(separator: " / ")
                if seen.insert(text).inserted { print("PROBE-PROMPT: \(text)") }
                let buttons = alert.buttons.allElementsBoundByIndex.map(\.label)
                print("PROBE-PROMPT-BUTTONS: \(buttons.joined(separator: ", "))")
                if alert.buttons["Continue"].exists { alert.buttons["Continue"].tap() }
                else if alert.buttons["Allow"].exists { alert.buttons["Allow"].tap() }
            }
            Thread.sleep(forTimeInterval: 0.5)
        }
        _ = result.waitForExistence(timeout: 5)
        print("PROBE-RESULT: \(result.exists ? result.label : "hidden") | \(app.staticTexts["probe.detail"].exists ? app.staticTexts["probe.detail"].label : "")")
        XCTAssertTrue(result.exists && result.label.hasPrefix("code:"), "probe.result is \(result.exists ? result.label : "hidden")")
    }
}
