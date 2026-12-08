import Foundation
import Testing
@testable import ACEKit

/// Records what each fake saw.
actor Log {
    var startCalls: [(text: String, shortcuts: [String], model: String?)] = []
    var nextCalls: [(turn: String, body: String, result: RelayResult)] = []
    var runs: [(body: String, token: String)] = []
    var tokenCalls = 0
    var refreshCalls = 0

    func start(_ t: String, _ s: [String], _ m: String?) { startCalls.append((t, s, m)) }
    func next(_ t: String, _ b: String, _ r: RelayResult) { nextCalls.append((t, b, r)) }
    func run(_ b: String, _ t: String) { runs.append((b, t)) }
    func token() { tokenCalls += 1 }

    struct Snap: Sendable {
        var startCalls: [(text: String, shortcuts: [String], model: String?)]
        var nextCalls: [(turn: String, body: String, result: RelayResult)]
        var runs: [(body: String, token: String)]
        var tokenCalls: Int
        var refreshCalls: Int
    }

    func snap() -> Snap {
        Snap(startCalls: startCalls, nextCalls: nextCalls, runs: runs, tokenCalls: tokenCalls, refreshCalls: refreshCalls)
    }
    func refresh() { refreshCalls += 1 }
}

struct FakeServer: RelayServer {
    let log: Log
    let first: RelayStep
    /// The steps handed back to successive `next` calls; the last repeats.
    let following: [RelayStep]
    func start(text: String, shortcuts: [String], model: String?, shared: SharedText?) async throws -> RelayStep {
        await log.start(text, shortcuts, model)
        return first
    }
    func next(turn: String, requestBody: String, result: RelayResult) async throws -> RelayStep {
        await log.next(turn, requestBody, result)
        let n = await log.nextCalls.count
        return following[min(n - 1, following.count - 1)]
    }
}

struct FakeTransport: ModelTransport {
    let log: Log
    /// Answers in order; the last repeats.
    let answers: [ModelRun]
    func run(body: String, token: String) async -> ModelRun {
        await log.run(body, token)
        let n = await log.runs.count
        return answers[min(n - 1, answers.count - 1)]
    }
}

struct FakeTokens: PlanTokens {
    let log: Log
    var tokens: [String] = ["tok1", "tok2", "tok3"]
    var failFirst = false
    var failRefresh = false
    func token() async throws -> String {
        await log.token()
        if failFirst { throw RelayError.tooManySteps }
        return await log.refreshCalls > 0 ? "fresh" : tokens[0]
    }
    func refreshed() async throws -> String {
        await log.refresh()
        if failRefresh { throw RelayError.tooManySteps }
        return "fresh"
    }
}

@Suite("ChatGPT relay client")
struct ChatGPTRelayTests {
    func response() throws -> AssistantResponse {
        let messages = try Fixtures.designMessages()
        return AssistantResponse(userMessage: messages[0], assistantMessage: messages[1], state: try Fixtures.designState())
    }

    func done(_ error: String? = nil) throws -> RelayStep { .done(try response(), relayError: error) }
    func request(_ n: Int, body: String? = nil) -> RelayStep { .request(turn: "turn\(n)", body: body ?? "{\"n\":\(n)}") }

    func client(_ log: Log, first: RelayStep, following: [RelayStep], answers: [ModelRun],
                tokens: FakeTokens? = nil) -> RelayClient {
        RelayClient(server: FakeServer(log: log, first: first, following: following),
                    transport: FakeTransport(log: log, answers: answers), tokens: tokens ?? FakeTokens(log: log))
    }

    @Test func oneRequestThenDone() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [try done()], answers: [.event("{\"type\":\"response.completed\"}")])
        let (r, err) = try await c.send(text: "hi", shortcuts: ["A"], model: "gpt-6.2-sol")
        #expect(err == nil)
        #expect(r == (try response()))
        let s = await log.snap()
        #expect(s.startCalls.count == 1)
        #expect(s.startCalls[0].text == "hi" && s.startCalls[0].shortcuts == ["A"] && s.startCalls[0].model == "gpt-6.2-sol")
        #expect(s.nextCalls[0].turn == "turn1")
        #expect(s.nextCalls[0].body == "{\"n\":1}")
        #expect(s.nextCalls[0].result == .event("{\"type\":\"response.completed\"}"))
    }

    @Test func doneAtOnceNeverRunsTheModel() async throws {
        let log = Log()
        let c = client(log, first: try done("usage_limit"), following: [try done()], answers: [.cut])
        let (_, err) = try await c.send(text: "hi")
        #expect(err == "usage_limit")
        let s = await log.snap()
        #expect(s.runs.isEmpty)
        #expect(s.nextCalls.isEmpty)
    }

    @Test func relayErrorIsPassedOn() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [try done("auth")], answers: [.cut])
        #expect(try await c.send(text: "x").relayError == "auth")
    }

    @Test func notConnectedStopsBeforeTheServer() async throws {
        let log = Log()
        let c = client(log, first: try done(), following: [try done()], answers: [.cut], tokens: FakeTokens(log: log, failFirst: true))
        await #expect(throws: RelayError.notConnected) { try await c.send(text: "hi") }
        let s = await log.snap()
        #expect(s.startCalls.isEmpty)
        #expect(s.runs.isEmpty)
    }

    @Test func tokenGoesToTheTransportOnly() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [try done()], answers: [.event("{}")])
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.runs[0].token == "tok1")
        let startText = s.startCalls.map { $0.text + $0.shortcuts.joined() + ($0.model ?? "") }.joined()
        let nextText = s.nextCalls.map { "\($0.turn)\($0.body)\($0.result)" }.joined()
        #expect(!startText.contains("tok1") && !nextText.contains("tok1"))
    }

    @Test func bodyIsPassedOnByteForByte() async throws {
        let log = Log()
        let body = "{ \"b\" : 1,\n \"a\":\"\\u00e9 é \\/\" ,  \"big\":12345678901234567890.0 }  "
        let c = client(log, first: request(1, body: body), following: [try done()], answers: [.event("{}")])
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.runs[0].body == body)
        #expect(s.nextCalls[0].body == body)
        #expect(Array(s.runs[0].body.utf8) == Array(body.utf8))
    }

    @Test func fourStepTurn() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [request(2), request(3), request(4), try done()], answers: [.event("{\"e\":1}")])
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.runs.map(\.body) == ["{\"n\":1}", "{\"n\":2}", "{\"n\":3}", "{\"n\":4}"])
        #expect(s.nextCalls.map(\.turn) == ["turn1", "turn2", "turn3", "turn4"])
    }

    @Test func a401RefreshesOnceAndRunsTheSameBodyAgain() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [try done()],
                       answers: [.http(status: 401, body: #"{"detail":"no"}"#), .event("{\"ok\":true}")])
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.refreshCalls == 1)
        #expect(s.runs.count == 2)
        #expect(s.runs[0].body == s.runs[1].body)
        #expect(s.runs[0].token == "tok1")
        #expect(s.runs[1].token == "fresh")
        #expect(s.nextCalls[0].result == .event("{\"ok\":true}"))
    }

    @Test func aSecond401ReportsAuth() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [try done("auth")], answers: [.http(status: 401, body: "")])
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.refreshCalls == 1)
        #expect(s.runs.count == 2)
        #expect(s.nextCalls[0].result == .transport(httpStatus: 401, code: "auth"))
    }

    @Test func aFailedRefreshReportsAuthWithoutRerunning() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [try done("auth")], answers: [.http(status: 401, body: "")],
                       tokens: FakeTokens(log: log, failRefresh: true))
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.runs.count == 1)
        #expect(s.nextCalls[0].result == .transport(httpStatus: 401, code: "auth"))
    }

    @Test func refreshAfter401ThenAnotherStatusIsReportedAsThatStatus() async throws {
        let log = Log()
        let body = #"{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}"#
        let c = client(log, first: request(1), following: [try done()], answers: [.http(status: 401, body: ""), .http(status: 429, body: body)])
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.nextCalls[0].result == .transport(httpStatus: 429, code: "subscription_sharing_usage_limit_exceeded"))
    }

    @Test func refreshIsOncePerRequestNotPerTurn() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [request(2), try done()],
                       answers: [.http(status: 401, body: ""), .event("{}"), .http(status: 401, body: ""), .event("{}")])
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.refreshCalls == 2)
        #expect(s.runs.count == 4)
    }

    @Test func otherStatusesReportTheCodeFromTheErrorObject() async throws {
        let cases: [(Int, String, String?)] = [
            (429, #"{"error":{"code":"subscription_sharing_usage_limit_exceeded","message":"x"}}"#, "subscription_sharing_usage_limit_exceeded"),
            (403, #"{"error":{"code":"subscription_sharing_user_not_eligible"}}"#, "subscription_sharing_user_not_eligible"),
            (503, #"{"detail":"Direct routing is unavailable."}"#, nil),
            (500, "<html>oops</html>", nil),
            (400, #"{"error":{"code":"Bad Code!"}}"#, nil),
            (400, #"{"error":{"message":"no code"}}"#, nil),
            (502, "", nil),
        ]
        for (status, body, code) in cases {
            let log = Log()
            let c = client(log, first: request(1), following: [try done()], answers: [.http(status: status, body: body)])
            _ = try await c.send(text: "hi")
            let s = await log.snap()
            #expect(s.nextCalls[0].result == .transport(httpStatus: status, code: code))
            #expect(s.refreshCalls == 0)
            #expect(s.runs.count == 1)
        }
    }

    @Test func aCutStreamReportsStreamCut() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [try done()], answers: [.cut])
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.nextCalls[0].result == .transport(httpStatus: nil, code: "stream_cut"))
    }

    @Test func sixRunsWithoutDoneThrows() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [request(2)], answers: [.event("{}")])
        await #expect(throws: RelayError.tooManySteps) { try await c.send(text: "hi") }
        let s = await log.snap()
        #expect(s.runs.count == 6)
        #expect(s.nextCalls.count == 6)
    }

    @Test func sixRunsThenDoneIsFine() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [request(2), request(3), request(4), request(5), request(6), try done()],
                       answers: [.event("{}")])
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.runs.count == 6)
    }

    @Test func laterRunsAskForTheCurrentToken() async throws {
        let log = Log()
        let c = client(log, first: request(1), following: [request(2), try done()], answers: [.event("{}")])
        _ = try await c.send(text: "hi")
        let s = await log.snap()
        #expect(s.tokenCalls == 2)
    }

    @Test func serverErrorsPropagate() async throws {
        struct Boom: Error {}
        struct Failing: RelayServer {
            func start(text: String, shortcuts: [String], model: String?, shared: SharedText?) async throws
                -> RelayStep { throw Boom() }
            func next(turn: String, requestBody: String, result: RelayResult) async throws -> RelayStep { throw Boom() }
        }
        let log = Log()
        let c = RelayClient(server: Failing(), transport: FakeTransport(log: log, answers: [.cut]), tokens: FakeTokens(log: log))
        await #expect(throws: Boom.self) { try await c.send(text: "hi") }
    }

    @Test func liveAPIIsARelayServer() {
        let s: (any RelayServer)? = LiveAPI(baseURL: URL(string: "http://localhost:1")!, token: { "t" })
        #expect(s != nil)
    }
}
