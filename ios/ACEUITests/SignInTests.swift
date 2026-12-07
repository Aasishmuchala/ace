import XCTest

/// Sign-in against the Debug-only stub session (`-ACESignInStub`, see `ACE/Auth/SignInStub.swift`): a made-up
/// pair, and every HTTP request answered inside the app, so nothing reaches the network or the real project.
@MainActor
final class SignInTests: XCTestCase {
    /// The stub's one accepted pair (made up; not an account anywhere).
    private let email = "stub@ace.invalid"
    private let password = "stub-pass-4127"

    override func setUp() {
        continueAfterFailure = false
    }

    private func launch(server401: Bool = false) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACESignInStub", "-ACENoCalendar"] + (server401 ? ["-ACEStubServer", "401"] : [])
        app.launch()
        return app
    }

    private func signIn(_ app: XCUIApplication, email: String, password: String) {
        let emailField = app.textFields["signin.email"]
        XCTAssertTrue(emailField.waitForExistence(timeout: 10))
        emailField.tap()
        emailField.typeText(email)
        let passwordField = app.secureTextFields["signin.password"]
        passwordField.tap()
        passwordField.typeText(password)
        app.buttons["signin.submit"].tap()
    }

    func testSignInScreenShowsHeadlineAndDisabledButton() {
        let app = launch()
        XCTAssertTrue(app.descendants(matching: .any)["signin.screen"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.staticTexts["signin.headline"].label, "Your day, in one thread.")
        XCTAssertTrue(app.secureTextFields["signin.password"].exists, "password field is secure")
        let button = app.buttons["signin.submit"]
        XCTAssertEqual(button.label, "Sign in")
        XCTAssertFalse(button.isEnabled, "disabled until both fields are filled")
        XCTAssertFalse(app.buttons["header.wordmark"].exists, "no shell while signed out")
    }

    func testWrongPasswordShowsInlineError() {
        let app = launch()
        signIn(app, email: email, password: "not-the-password")
        let error = app.staticTexts["signin.error"]
        XCTAssertTrue(error.waitForExistence(timeout: 5))
        XCTAssertEqual(error.label, "That did not match. Try again.")
        XCTAssertFalse(app.descendants(matching: .any)["screen.brief"].exists)
        XCTAssertTrue(app.buttons["signin.submit"].isEnabled, "the button comes back after the request")
    }

    func testSuccessShowsBrief() {
        let app = launch()
        signIn(app, email: email, password: password)
        XCTAssertTrue(app.descendants(matching: .any)["screen.brief"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.descendants(matching: .any)["signin.screen"].exists)
        // The stub server serves the design fixture, so the greeting is the real one.
        let greeting = app.staticTexts["brief.greeting"]
        XCTAssertTrue(greeting.waitForExistence(timeout: 5))
        XCTAssertTrue(greeting.label.lowercased().contains("aasish"), greeting.label)
    }

    func testUnauthorizedReturnsToSignIn() {
        let app = launch(server401: true)
        signIn(app, email: email, password: password)
        XCTAssertTrue(app.descendants(matching: .any)["screen.brief"].waitForExistence(timeout: 10),
                      "signed in first")
        // The server answers 401 a second later: the app signs out and shows sign-in again, fields cleared.
        XCTAssertTrue(app.descendants(matching: .any)["signin.screen"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.descendants(matching: .any)["screen.brief"].exists)
        XCTAssertFalse(app.staticTexts["signin.error"].exists)
        XCTAssertFalse(app.buttons["signin.submit"].isEnabled, "a fresh, empty form")
    }
}
