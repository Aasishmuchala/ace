import Foundation

// The relay loop (contract 4.14): the server builds each model request, the phone sends it to OpenAI with its own
// token and hands back what came. The token goes only to the transport, never to the server; the request body is
// passed on byte for byte.

public protocol RelayServer: Sendable {
    func start(text: String, shortcuts: [String], model: String?, shared: SharedText?) async throws -> RelayStep
    func next(turn: String, requestBody: String, result: RelayResult) async throws -> RelayStep
}

/// Sends one request to OpenAI's responses address with the bearer token and reports how it ended.
public protocol ModelTransport: Sendable {
    func run(body: String, token: String) async -> ModelRun
}

/// The token store: the current access token (refreshed when it is near its end) and a forced refresh after a 401.
public protocol PlanTokens: Sendable {
    func token() async throws -> String
    func refreshed() async throws -> String
}

public enum RelayError: Error, Sendable, Hashable {
    /// No usable ChatGPT sign-in; the server was not called.
    case notConnected
    /// More than 6 model runs without the turn ending.
    case tooManySteps
}

extension LiveAPI: RelayServer {
    public func start(text: String, shortcuts: [String], model: String?, shared: SharedText?) async throws
        -> RelayStep {
        try await relayStart(text: text, shortcuts: shortcuts, model: model, shared: shared)
    }

    public func next(turn: String, requestBody: String, result: RelayResult) async throws -> RelayStep {
        try await relayNext(turn: turn, requestBody: requestBody, result: result)
    }
}

public struct RelayClient: Sendable {
    /// Model runs allowed in one send.
    public static let maxRuns = 6

    private let server: any RelayServer
    private let transport: any ModelTransport
    private let tokens: any PlanTokens

    public init(server: any RelayServer, transport: any ModelTransport, tokens: any PlanTokens) {
        self.server = server
        self.transport = transport
        self.tokens = tokens
    }

    public func send(text: String, shortcuts: [String] = [], model: String? = nil, shared: SharedText? = nil)
        async throws
        -> (AssistantResponse, relayError: String?) {
        var token: String
        do {
            token = try await tokens.token()
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw RelayError.notConnected
        }
        var step = try await server.start(text: text, shortcuts: shortcuts, model: model, shared: shared)
        var runs = 0
        while true {
            switch step {
            case .done(let response, let relayError):
                return (response, relayError)
            case .request(let turn, let body):
                guard runs < Self.maxRuns else { throw RelayError.tooManySteps }
                if runs > 0 {
                    do {
                        token = try await tokens.token()
                    } catch is CancellationError {
                        throw CancellationError()
                    } catch {
                        step = try await server.next(turn: turn, requestBody: body,
                                                     result: .transport(httpStatus: 401, code: "auth"))
                        runs += 1
                        continue
                    }
                }
                runs += 1
                let result = await execute(body: body, token: token)
                step = try await server.next(turn: turn, requestBody: body, result: result)
            }
        }
    }

    /// One request: a 401 asks for one refresh and runs the same body again.
    private func execute(body: String, token: String) async -> RelayResult {
        var run = await transport.run(body: body, token: token)
        if case .http(401, _) = run {
            let fresh: String
            do {
                fresh = try await tokens.refreshed()
            } catch {
                return .transport(httpStatus: 401, code: "auth")
            }
            run = await transport.run(body: body, token: fresh)
            if case .http(401, _) = run { return .transport(httpStatus: 401, code: "auth") }
        }
        switch run {
        case .event(let text): return .event(text)
        case .cut: return .transport(httpStatus: nil, code: "stream_cut")
        case .http(let status, let responseBody):
            return .transport(httpStatus: status, code: ChatGPTErrors.code(in: responseBody))
        }
    }
}
