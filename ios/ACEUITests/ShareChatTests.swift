import XCTest

/// Share to ACE reads a chat (T70, contract 4.24 and 4.26): a chat he let ACE read waits in the App Group's inbox and
/// becomes one assistant turn after the next load; once sent it is gone from the inbox, and a failed turn puts it
/// back once. The inbox is read through the Debug-only hidden element `hooks.inbox` (the number of lines waiting),
/// which `AppHooks` updates after each pass. `-ACEShareChatSeed <title>|<text>` appends the chat at launch, as the
/// share sheet's "Let ACE read it" does.
///
/// The live test needs the local server (`scripts/dev.sh`); its address is the runner's `ACE_LIVE_URL` (pass
/// `TEST_RUNNER_ACE_LIVE_URL=http://localhost:4170` to `xcodebuild`). Without it that test is skipped; it never falls
/// back to another port. Every test is skipped in a build without the App Group (`TEST_RUNNER_ACE_EXPECT_GROUP=off`).
@MainActor
final class ShareChatTests: XCTestCase {
    private static let now = "2026-12-07T02:30:00Z"
    /// The output of T62's vector: six messages of a WhatsApp chat with Ravi Kumar, as `formatted()` gives them.
    private static let chat = [
        "8 Dec 09:15 Ravi Kumar: Sir, the site photos are uploaded",
        "8 Dec 09:15 Ravi Kumar: Can you approve the slab pour for Thursday?",
        "8 Dec 09:20 Dev Owner: Will check / and confirm by evening",
        "8 Dec 09:21 Ravi Kumar: [media]",
        "8 Dec 09:22 +91 98123 45678: Invoice 0042 is still open",
        "8 Dec 21:23 Ravi Kumar: [media]",
    ].joined(separator: "\n")
    /// A launch argument loses its line breaks, so the seed writes them as the two characters `\n`.
    private static let seed = "Ravi Kumar|" + chat.replacingOccurrences(of: "\n", with: "\\n")
    private static let note = "[Shared: Ravi Kumar, 6 lines]"

    private var liveURL: URL? {
        ProcessInfo.processInfo.environment["ACE_LIVE_URL"].flatMap { $0.isEmpty ? nil : URL(string: $0) }
    }

    private var groupOff: Bool { ProcessInfo.processInfo.environment["ACE_EXPECT_GROUP"] == "off" }

    override func setUp() {
        continueAfterFailure = false
    }

    /// The seeded chat is read in one turn: Thread shows his message ending with the shared line and the reply
    /// "Filed.", Later grows by one ("Read: Ravi Kumar"), the inbox is empty afterwards, and a second launch sends
    /// nothing more.
    func testSharedChatIsReadOnce() async throws {
        let base = try await liveServer()
        try emptyInbox()
        try await resetDesignSeed(base)
        let laterBefore = try await laterCount(base)
        let sharedBefore = try await sharedMessages(base)

        let app = launchLive(base, ["-ACEShareChatSeed", Self.seed])
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 30), "the hooks ran after the load")
        XCTAssertTrue(wait(inbox, "==", "0"), "inbox: \(inbox.label)")

        let mine = app.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", Self.note)).firstMatch
        XCTAssertTrue(mine.waitForExistence(timeout: 20), "his message with the shared line is in Thread")
        XCTAssertTrue(mine.label.hasPrefix("Read this chat and file what needs me."), "his words: \(mine.label)")
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "98123")).firstMatch.exists,
                       "the chat itself is not shown")
        XCTAssertTrue(app.staticTexts["Filed."].waitForExistence(timeout: 10), "the reply \"Filed.\"")

        let stored = try await sharedMessages(base)
        XCTAssertEqual(stored.count, sharedBefore.count + 1, "one turn")
        XCTAssertEqual(stored.last, "Read this chat and file what needs me.\n" + Self.note)
        let laterAfter = try await laterCount(base)
        XCTAssertEqual(laterAfter, laterBefore + 1, "Later grows by one (Read: Ravi Kumar)")

        // A second launch sends nothing more.
        app.terminate()
        let again = launchLive(base, [])
        XCTAssertTrue(again.staticTexts["hooks.inbox"].waitForExistence(timeout: 30))
        XCTAssertTrue(wait(again.staticTexts["hooks.inbox"], "==", "0"))
        let storedAgain = try await sharedMessages(base)
        XCTAssertEqual(storedAgain.count, sharedBefore.count + 1, "read exactly once")
        let laterAgain = try await laterCount(base)
        XCTAssertEqual(laterAgain, laterBefore + 1, "filed exactly once")
    }

    /// A chat with a contact he has not saved: WhatsApp writes the number with no-break spaces inside direction
    /// marks. The assistant and the stored line see "[number]", never the digits (4.23's fold step, T72).
    func testChatFromAnUnsavedNumberHidesTheNumber() async throws {
        let base = try await liveServer()
        try emptyInbox()
        try await resetDesignSeed(base)
        let sharedBefore = try await sharedMessages(base)

        let number = "\u{202A}+91\u{00A0}98123\u{00A0}45678\u{202C}"
        let seed = number + "|8 Dec 09:22 " + number + ": Invoice 0042 is still open\\n8 Dec 09:23 Ravi: ok"
        let note = "[Shared: [number], 2 lines]"

        let app = launchLive(base, ["-ACEShareChatSeed", seed])
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 30), "the hooks ran after the load")
        XCTAssertTrue(wait(inbox, "==", "0"), "inbox: \(inbox.label)")

        let mine = app.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", note)).firstMatch
        XCTAssertTrue(mine.waitForExistence(timeout: 20), "his message ends with the shared line and no number")
        for digits in ["98123", "45678"] {
            XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", digits)).firstMatch.exists,
                           "the number is not on screen")
        }

        let stored = try await sharedMessages(base)
        XCTAssertEqual(stored.count, sharedBefore.count + 1, "one turn")
        XCTAssertEqual(stored.last, "Read this chat and file what needs me.\n" + note)
        XCTAssertFalse(stored.contains { $0.contains("98123") || $0.contains("45678") }, "no digits are stored")
    }

    /// A turn that fails puts the chat back once: one line waits after each failing launch, never two. The next
    /// launch whose turn goes through sends it and empties the inbox.
    func testFailedTurnKeepsTheChatOnce() throws {
        try XCTSkipIf(groupOff, "no App Group in this build")
        try emptyInbox()

        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEFixtureFail", "send", "-ACEScreen", "thread",
                               "-ACEShareChatSeed", Self.seed]
        app.launch()
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 30))
        XCTAssertTrue(wait(inbox, "==", "1"), "the chat was appended back: \(inbox.label)")
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", Self.note)).firstMatch.exists,
                       "a failed turn leaves no bubble")
        app.terminate()

        // Fails again: still one line, not two.
        let again = XCUIApplication()
        again.launchArguments = ["-ACEFixture", "design", "-ACEFixtureFail", "send"]
        again.launch()
        XCTAssertTrue(again.staticTexts["hooks.inbox"].waitForExistence(timeout: 30))
        XCTAssertTrue(wait(again.staticTexts["hooks.inbox"], "==", "1"), "inbox: \(again.staticTexts["hooks.inbox"].label)")
        again.terminate()

        // Goes through: sent in one turn, the inbox is empty.
        let ok = XCUIApplication()
        ok.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "thread"]
        ok.launch()
        XCTAssertTrue(ok.staticTexts["hooks.inbox"].waitForExistence(timeout: 30))
        XCTAssertTrue(wait(ok.staticTexts["hooks.inbox"], "==", "0"), "inbox: \(ok.staticTexts["hooks.inbox"].label)")
        let sent = ok.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", Self.note))
        XCTAssertTrue(sent.firstMatch.waitForExistence(timeout: 10), "sent once the turn goes through")
        XCTAssertEqual(sent.count, 1)
        ok.terminate()
    }

    /// A one-line item and a chat shared before the same open: the item is filed as before and the chat is read,
    /// one after the other.
    func testItemAndChatTogether() throws {
        try XCTSkipIf(groupOff, "no App Group in this build")
        try emptyInbox()
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design", "-ACEScreen", "thread",
                               "-ACEShareSeed", "Read the lease", "-ACEShareChatSeed", Self.seed]
        app.launch()
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 30))
        XCTAssertTrue(wait(inbox, "==", "0"), "inbox: \(inbox.label)")
        let sent = app.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", Self.note))
        XCTAssertTrue(sent.firstMatch.waitForExistence(timeout: 10))
        XCTAssertEqual(sent.count, 1)
        app.terminate()
    }

    // MARK: Helpers

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    private func wait(_ element: XCUIElement, _ format: String, _ argument: String, timeout: TimeInterval = 30) -> Bool {
        let predicate = NSPredicate(format: "label \(format) %@", argument)
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    private func launchLive(_ base: URL, _ extra: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-ACEBaseURL", base.absoluteString, "-ACENow", Self.now, "-ACENoCalendar",
                               "-ACEScreen", "thread"] + extra
        app.launch()
        XCTAssertTrue(element(app, "screen.thread").waitForExistence(timeout: 15))
        return app
    }

    /// Sends whatever an earlier run left in the inbox to the fixture (which keeps nothing), so a test starts from
    /// an empty inbox.
    private func emptyInbox() throws {
        try XCTSkipIf(groupOff, "no App Group in this build")
        let app = XCUIApplication()
        app.launchArguments = ["-ACEFixture", "design"]
        app.launch()
        let inbox = app.staticTexts["hooks.inbox"]
        XCTAssertTrue(inbox.waitForExistence(timeout: 30))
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

    private func get(_ base: URL, _ path: String, query: [URLQueryItem] = []) async throws -> [String: Any] {
        var url = base.appending(path: path)
        if !query.isEmpty { url.append(queryItems: query) }
        var request = URLRequest(url: url)
        request.timeoutInterval = 10
        request.setValue("Bearer dev", forHTTPHeaderField: "Authorization")
        request.setValue(Self.now, forHTTPHeaderField: "x-ace-now")
        let (data, _) = try await URLSession.shared.data(for: request)
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func laterCount(_ base: URL) async throws -> Int {
        let state = try await get(base, "api/state")
        return try XCTUnwrap(state["later_count"] as? Int)
    }

    /// The stored texts of his messages that carry the shared line, oldest first.
    private func sharedMessages(_ base: URL) async throws -> [String] {
        let page = try await get(base, "api/messages", query: [URLQueryItem(name: "limit", value: "100")])
        let messages = try XCTUnwrap(page["messages"] as? [[String: Any]])
        return messages.compactMap { message -> String? in
            guard message["role"] as? String == "user",
                  let blocks = message["blocks"] as? [[String: Any]] else { return nil }
            let text = blocks.compactMap { $0["text"] as? String }.joined(separator: "\n")
            return text.contains("[Shared: ") ? text : nil
        }
    }
}
