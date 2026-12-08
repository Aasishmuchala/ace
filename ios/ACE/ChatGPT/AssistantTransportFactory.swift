import ACEKit
import Foundation

/// The transport `AppModel` sends with. Placeholder (T40): always the server's assistant. T48 rewrites this file to
/// pick the ChatGPT plan relay when he has connected ChatGPT.
@MainActor
func makeAssistantTransport(api: any ACEAPI) -> any AssistantTransport {
    ServerAssistantTransport(api: api)
}
