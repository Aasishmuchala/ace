import Foundation
import Testing
@testable import ACEKit

@Suite("ActionRunner")
struct ActionRunnerTests {
    func button(_ action: ACEAction) -> ACEButton {
        ACEButton(id: "b", label: "B", style: .outline, action: action)
    }

    @Test("only https wa.me URLs are allowed")
    func allowList() {
        let allowed = ["https://wa.me/919812345678?text=Hi", "https://wa.me/?text=Hi", "HTTPS://WA.ME/1"]
        let refused = ["http://wa.me/1", "https://wa.me.evil.com/1", "https://evil.com/wa.me", "https://api.wa.me/1",
                       "https://user@wa.me/1", "https://wa.me:8443/1", "whatsapp://send?text=hi", "tel:123",
                       "https://evil.com/?u=https://wa.me/"]
        for s in allowed { #expect(ActionRunner.isAllowed(URL(string: s)!), "\(s)") }
        for s in refused { #expect(!ActionRunner.isAllowed(URL(string: s)!), "\(s)") }
    }

    @Test("steps follow the action type")
    func steps() {
        #expect(ActionRunner.step(for: button(.reply(text: "You pick"))) == .reply("You pick"))
        #expect(ActionRunner.step(for: button(.navigate(.today))) == .navigate(.today))
        #expect(ActionRunner.step(for: button(.op(OpCall(op: "drop", args: ["item_id": "x"]))))
            == .op(OpCall(op: "drop", args: ["item_id": "x"])))
        if case .refused = ActionRunner.step(for: button(.openURL(url: "https://evil.com/x", then: nil))) {} else {
            Issue.record("a foreign host must be refused")
        }
    }

    @Test("a refused URL is never opened and its then op never runs")
    func refusedNeverOpens() async throws {
        let opened = URLRecorder()
        let api = try FixtureAPI.load(name: "design", from: Fixtures.directory)
        let runner = ActionRunner(api: api) { url in await opened.add(url); return true }
        let outcome = try await runner.run(button(.openURL(url: "https://evil.com/x",
                                                           then: OpCall(op: "log_chase", args: ["item_id": "i"]))))
        guard case .refused = outcome else { Issue.record("expected refused"); return }
        #expect(await opened.urls.isEmpty)
    }

    @Test("an allowed URL opens and then runs its op")
    func openThen() async throws {
        let opened = URLRecorder()
        let api = try FixtureAPI.load(name: "design", from: Fixtures.directory)
        let runner = ActionRunner(api: api) { url in await opened.add(url); return true }
        let chase = try Fixtures.designState().brief.rows[2].buttons[0]
        let outcome = try await runner.run(chase)
        guard case .opened(let url, let response) = outcome else { Issue.record("expected opened"); return }
        #expect(url.host == "wa.me")
        #expect(response != nil)
        #expect(await opened.urls.count == 1)
    }

    @Test("ops, replies and navigation reach the API or the app")
    func runKinds() async throws {
        let api = try FixtureAPI.load(name: "design", from: Fixtures.directory)
        let runner = ActionRunner(api: api) { _ in false }
        let yes = try Fixtures.designState().brief.rows[0].buttons[0]
        guard case .op(let response) = try await runner.run(yes) else { Issue.record("expected op"); return }
        #expect(response.state.brief.count == 2)
        guard case .reply(let reply) = try await runner.run(button(.reply(text: "You pick"))) else {
            Issue.record("expected reply"); return
        }
        #expect(reply.userMessage.text == "You pick")
        guard case .navigate(.people) = try await runner.run(button(.navigate(.people))) else {
            Issue.record("expected navigate"); return
        }
        let chase = try Fixtures.designState().brief.rows[2].buttons[0]
        guard case .notOpened = try await runner.run(chase) else { Issue.record("expected notOpened"); return }
    }

    // MARK: Device actions

    static let reminder = DeviceAction.reminder(title: "Call the bank", notes: nil, date: "2026-12-09", time: "16:00")
    static let chaseThen = OpCall(op: "log_chase", args: ["item_id": "item-client-invoice"])

    @Test("a device button is a device step, carrying its then op")
    func deviceStep() {
        let step = ActionRunner.step(for: button(.device(Self.reminder, then: Self.chaseThen)))
        #expect(step == .device(Self.reminder, then: Self.chaseThen))
    }

    @Test("the default performer does nothing and says Not available yet.")
    func defaultPerformer() async throws {
        let api = try FixtureAPI.load(name: "design", from: Fixtures.directory)
        let runner = ActionRunner(api: api) { _ in true }
        guard case .device(let outcome, let response) = try await runner.run(button(.device(Self.reminder, then: nil)))
        else { Issue.record("expected device"); return }
        #expect(outcome == DeviceOutcome(done: false, note: "Not available yet."))
        #expect(response == nil)
    }

    @Test("the performer gets the action; then runs when it is done")
    func performThen() async throws {
        let seen = ActionRecorder()
        let api = try FixtureAPI.load(name: "design", from: Fixtures.directory)
        let runner = ActionRunner(api: api, openURL: { _ in false }) { action in
            await seen.add(action)
            return DeviceOutcome(done: true, note: "Added to Reminders.")
        }
        let call = DeviceAction.call(phone: "919812345678")
        guard case .device(let outcome, let response) = try await runner.run(button(.device(call, then: Self.chaseThen)))
        else { Issue.record("expected device"); return }
        #expect(outcome.done)
        #expect(outcome.note == "Added to Reminders.")
        #expect(response != nil)
        #expect(await seen.actions == [call])
    }

    @Test("then does not run when the device action was not done")
    func notDoneSkipsThen() async throws {
        // A failing then op would throw if it ran.
        let api = try FixtureAPI.load(name: "design", from: Fixtures.directory, failing: ["log_chase"])
        let runner = ActionRunner(api: api, openURL: { _ in true }) { _ in
            DeviceOutcome(done: false, note: "This device cannot place calls.")
        }
        let outcome = try await runner.run(button(.device(.call(phone: "919812345678"), then: Self.chaseThen)))
        guard case .device(let result, nil) = outcome else { Issue.record("expected device without then"); return }
        #expect(result.note == "This device cannot place calls.")
    }

    @Test("a done device action with no then makes no call")
    func doneWithoutThen() async throws {
        let api = try FixtureAPI.load(name: "design", from: Fixtures.directory, failing: Set(["log_chase", "send"]))
        let runner = ActionRunner(api: api, openURL: { _ in true }) { _ in DeviceOutcome(done: true) }
        guard case .device(let outcome, nil) = try await runner.run(button(.device(.map(query: "Whitefield"), then: nil)))
        else { Issue.record("expected device"); return }
        #expect(outcome == DeviceOutcome(done: true, note: nil))
    }

    @Test("the device performer never opens a URL itself; the wa.me rule for open_url is unchanged")
    func waRuleUnchanged() async throws {
        let opened = URLRecorder()
        let api = try FixtureAPI.load(name: "design", from: Fixtures.directory)
        let runner = ActionRunner(api: api, openURL: { url in await opened.add(url); return true }) { _ in
            DeviceOutcome(done: true)
        }
        _ = try await runner.run(button(.device(.map(query: "Whitefield"), then: nil)))
        #expect(await opened.urls.isEmpty)
        if case .refused = ActionRunner.step(for: button(.openURL(url: "maps://?q=x", then: nil))) {} else {
            Issue.record("a maps link must still be refused as open_url")
        }
    }

    // MARK: Mail replies

    static let mailReply = MailReplyAction(threadID: "19b0c1d2e3f40001", toName: "Arun Mehta",
                                           subject: "Re: Render farm quote",
                                           body: "Thanks Arun. Confirmed for 40 nodes.\nWill sign today.", others: 0,
                                           send: true)

    @Test("a mail reply button is a mail reply step carrying its action")
    func mailReplyStep() {
        #expect(ActionRunner.step(for: button(.mailReply(Self.mailReply))) == .mailReply(Self.mailReply))
    }

    @Test("running a mail reply hands the action back and calls nothing, opens nothing, performs nothing")
    func mailReplyMakesNoCall() async throws {
        let opened = URLRecorder()
        let performed = ActionRecorder()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        config.httpAdditionalHeaders = ["x-test-key": "runner-mail"]
        StubProtocol.register("runner-mail", .init(status: 200, body: Data("{}".utf8)))
        let api = LiveAPI(baseURL: URL(string: "http://localhost:4127")!, session: URLSession(configuration: config),
                          mailToken: { "ya29.test-token-0123456789" }, token: { "dev" })
        let runner = ActionRunner(api: api, openURL: { url in await opened.add(url); return true }) { action in
            await performed.add(action)
            return DeviceOutcome(done: true)
        }
        guard case .mailReply(let action) = try await runner.run(button(.mailReply(Self.mailReply))) else {
            Issue.record("expected mailReply"); return
        }
        #expect(action == Self.mailReply)
        #expect(StubProtocol.requests("runner-mail").isEmpty)
        #expect(await opened.urls.isEmpty)
        #expect(await performed.actions.isEmpty)
    }

    @Test("a mail reply is never triggered by voice, whatever it holds")
    func mailReplyNoVoice() {
        var noSend = Self.mailReply
        noSend.send = false
        noSend.others = 3
        #expect(ACEAction.mailReply(Self.mailReply).allowsVoice == false)
        #expect(ACEAction.mailReply(noSend).allowsVoice == false)
    }
}


actor URLRecorder {
    var urls: [URL] = []
    func add(_ url: URL) { urls.append(url) }
}

actor ActionRecorder {
    var actions: [DeviceAction] = []
    func add(_ action: DeviceAction) { actions.append(action) }
}
