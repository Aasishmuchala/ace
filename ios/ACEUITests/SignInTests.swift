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

    /// A made-up address for the sign-up stub (`-ACESignUpStub`); no account is made anywhere.
    private let newEmail = "owner@ace.invalid"
    private let newPassword = "made-up-pass-10"

    private func launch(server401: Bool = false, signUp: String? = nil) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACESignInStub", "-ACENoCalendar"] + (server401 ? ["-ACEStubServer", "401"] : [])
            + (signUp.map { ["-ACESignUpStub", $0] } ?? [])
        app.launch()
        return app
    }

    /// Switches to create mode and fills the form; taps "Create account".
    private func create(_ app: XCUIApplication, email: String, password: String) {
        let mode = app.buttons["signin.mode"]
        XCTAssertTrue(mode.waitForExistence(timeout: 10))
        XCTAssertEqual(mode.label, "First time here? Create your account")
        mode.tap()
        XCTAssertTrue(app.buttons["signin.create"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts["signin.headline"].label, "Make it yours.")
        XCTAssertEqual(app.staticTexts["signin.note"].label, "Use at least 10 characters.")
        XCTAssertFalse(app.buttons["signin.submit"].exists, "one button per mode")
        type(email, into: app.textFields["signin.email"])
        type(password, into: app.secureTextFields["signin.password"])
        app.buttons["signin.create"].tap()
    }

    /// iOS offers "Save Password?" when the password field leaves the screen (the system's offer, not the app's;
    /// ACE keeps nothing). Answer "Not Now" so the waiting state can be tapped.
    private func dismissSavePassword(_ app: XCUIApplication) {
        // The sheet slides in a few seconds after the form leaves; tap only once it can take the tap.
        let notNow = app.buttons["Not Now"]
        let deadline = Date().addingTimeInterval(12)
        while Date() < deadline {
            if notNow.exists && notNow.isHittable {
                notNow.tap()
                Thread.sleep(forTimeInterval: 1)
                if !(notNow.exists && notNow.isHittable) { return }
            }
            Thread.sleep(forTimeInterval: 0.5)
        }
    }

    /// Taps the field until it holds the keyboard (a slow simulator can miss the first tap), then types.
    private func type(_ text: String, into field: XCUIElement) {
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        for _ in 0..<3 {
            field.tap()
            if (field.value(forKey: "hasKeyboardFocus") as? Bool) == true { break }
            _ = XCUIApplication().keyboards.firstMatch.waitForExistence(timeout: 2)
            if (field.value(forKey: "hasKeyboardFocus") as? Bool) == true { break }
        }
        field.typeText(text)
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

    // MARK: Making the account (-ACESignUpStub)

    func testCreateThenConfirmOpensTheApp() {
        let app = launch(signUp: "confirm")
        create(app, email: newEmail, password: newPassword)
        XCTAssertTrue(app.descendants(matching: .any)["signin.wait"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts["signin.headline"].label, "Check your mail.")
        XCTAssertEqual(app.staticTexts["signin.wait.line"].label,
                       "Tap the link sent to \(newEmail), then come back. The page it opens can be closed.")
        XCTAssertFalse(app.textFields["signin.email"].exists, "no fields while waiting")
        XCTAssertEqual(app.buttons["signin.mode"].label, "Back to sign in")
        // The keyboard goes down as the waiting state comes in; tap once the button has settled.
        dismissSavePassword(app)
        let confirmed = app.buttons["signin.confirmed"]
        let settled = expectation(for: NSPredicate(format: "hittable == true"), evaluatedWith: confirmed)
        wait(for: [settled], timeout: 10)
        confirmed.tap()
        XCTAssertTrue(app.descendants(matching: .any)["screen.brief"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.descendants(matching: .any)["signin.screen"].exists)
    }

    func testOwnedShowsItsSentence() {
        let app = launch(signUp: "owned")
        create(app, email: newEmail, password: newPassword)
        let error = app.staticTexts["signin.error"]
        XCTAssertTrue(error.waitForExistence(timeout: 5))
        XCTAssertEqual(error.label, "ACE already has its owner. Sign in instead.")
        XCTAssertFalse(app.descendants(matching: .any)["signin.wait"].exists)
        XCTAssertTrue(app.buttons["signin.create"].isEnabled, "the button comes back after the request")
    }

    func testShortPasswordIsRefusedBeforeAnyCall() {
        // `instant` would sign in at once, so staying on the form proves no sign-up was made.
        let app = launch(signUp: "instant")
        create(app, email: newEmail, password: "123456789")
        let error = app.staticTexts["signin.error"]
        XCTAssertTrue(error.waitForExistence(timeout: 2))
        XCTAssertEqual(error.label, "Use at least 10 characters.")
        XCTAssertFalse(app.descendants(matching: .any)["screen.brief"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.descendants(matching: .any)["signin.screen"].exists)
    }

    func testInstantSignUpOpensTheApp() {
        let app = launch(signUp: "instant")
        create(app, email: newEmail, password: newPassword)
        XCTAssertTrue(app.descendants(matching: .any)["screen.brief"].waitForExistence(timeout: 10))
    }

    func testBackToSignInKeepsEmailAndClearsPassword() {
        let app = launch(signUp: "confirm")
        create(app, email: newEmail, password: newPassword)
        XCTAssertTrue(app.descendants(matching: .any)["signin.wait"].waitForExistence(timeout: 5))
        // iOS's own "Save Password?" sheet can cover the button; answer it first, as the confirm test does.
        dismissSavePassword(app)
        let mode = app.buttons["signin.mode"]
        let settled = expectation(for: NSPredicate(format: "hittable == true"), evaluatedWith: mode)
        wait(for: [settled], timeout: 10)
        mode.tap()
        XCTAssertTrue(app.buttons["signin.submit"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.staticTexts["signin.headline"].label, "Your day, in one thread.")
        XCTAssertEqual(app.textFields["signin.email"].value as? String, newEmail, "email kept")
        let passwordValue = app.secureTextFields["signin.password"].value as? String ?? ""
        XCTAssertTrue(passwordValue.isEmpty || passwordValue == "Password", "password cleared: \(passwordValue)")
        XCTAssertFalse(app.buttons["signin.submit"].isEnabled, "no password, so no sign-in")
        XCTAssertFalse(app.descendants(matching: .any)["signin.wait"].exists)
    }
}
