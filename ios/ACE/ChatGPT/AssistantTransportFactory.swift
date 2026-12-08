import ACEKit
import Foundation

/// The transport `AppModel` sends with, made once: on a live server it reads the provider on every send, so the
/// switch in Settings takes effect at once. Fixtures always use the server's (fixture) assistant.
@MainActor
func makeAssistantTransport(api: any ACEAPI) -> any AssistantTransport {
    let server = ServerAssistantTransport(api: api)
    guard let relay = api as? any RelayServer else { return server }
    return SwitchingAssistantTransport(server: server, relay: relay, account: .shared)
}

/// "ChatGPT plan" when he is connected and chose it, else the server's own assistant (Decision 22).
///
/// The ChatGPT path is `RelayClient` over the server's relay routes, `OpenAITransport` and the session's tokens. No
/// relay post is ever repeated here: the server keeps no turn state, so a repeat would run the step again. A cut
/// stream or a failed post ends the turn.
struct SwitchingAssistantTransport: AssistantTransport {
    let server: ServerAssistantTransport
    let relay: any RelayServer
    let account: ChatGPTAccount

    func send(text: String, shortcuts: [String], shared: SharedText?) async throws -> AssistantReply {
        let plan: (session: ChatGPTSession, transport: OpenAITransport, model: String?)? = await MainActor.run {
            guard account.usesChatGPT else { return nil }
            return (account.session, OpenAITransport(config: account.config, http: account.http), account.model)
        }
        guard let plan else { return try await server.send(text: text, shortcuts: shortcuts, shared: shared) }

        let client = RelayClient(server: relay, transport: plan.transport,
                                 tokens: ChatGPTSendTokens(session: plan.session))
        do {
            let (response, relayError) = try await client.send(text: text, shortcuts: shortcuts, model: plan.model,
                                                               shared: shared)
            await account.turnEnded(relayError: relayError)
            return AssistantReply(response: response, relayError: relayError)
        } catch RelayError.notConnected {
            // No token before the server was called. When the sign-in is gone the message goes to the server's
            // assistant; when it is still there (the refresh did not go through) the message fails and can be sent
            // again.
            await account.refreshStatus()
            if await account.isConnected { throw ACEAPIError.network("Could not reach ChatGPT.") }
            return try await server.send(text: text, shortcuts: shortcuts, shared: shared)
        } catch {
            await account.refreshStatus()
            throw error
        }
    }
}
