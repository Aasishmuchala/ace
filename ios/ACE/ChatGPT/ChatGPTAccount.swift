import ACEKit
import Foundation
import Observation

/// Where OpenAI is for this build: OpenAI's own two hosts, or in a Debug build the stand-in named by
/// `-ACEOpenAIBase <url>` (both addresses). A Release build has no code that reads the argument.
enum ChatGPTEnvironment {
    static let manageUsageURL = URL(string: "https://chatgpt.com/settings/usage")!

    static var config: ChatGPTConfig {
        #if DEBUG
        if let base = debugBase { return ChatGPTConfig(authBase: base, apiBase: base) }
        #endif
        return .production
    }

    #if DEBUG
    /// `-ACEOpenAIBase <url>`: the OpenAI stand-in (`scripts/openai-standin.mjs`). Debug only.
    private static var debugBase: URL? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let i = arguments.firstIndex(of: "-ACEOpenAIBase"), i + 1 < arguments.count,
              let url = URL(string: arguments[i + 1]), url.scheme == "http" || url.scheme == "https",
              url.host != nil else { return nil }
        return url
    }

    /// `-ACEChatGPTReset`: forget the Keychain record and the ChatGPT settings at launch (UI tests). Debug only.
    static var resetOnLaunch: Bool { ProcessInfo.processInfo.arguments.contains("-ACEChatGPTReset") }
    #endif
}

/// Which assistant answers his messages (Decision 22).
enum AssistantProvider: String, Sendable {
    case chatgpt
    case server
}

/// The app's ChatGPT connection as the screens see it (main actor). The tokens live in `ChatGPTSession`; this holds
/// what is drawn: connected or not, the email, the models, the chosen model and provider, the last sentence.
@MainActor
@Observable
final class ChatGPTAccount {
    static let shared = ChatGPTAccount()

    private enum Key {
        static let provider = "ace.chatgpt.provider"
        static let model = "ace.chatgpt.model"
        static let welcomed = "ace.chatgpt.welcomed"
    }

    let config: ChatGPTConfig
    let session: ChatGPTSession
    /// Ephemeral, no cache or cookies, redirects refused: every request to OpenAI goes through it.
    let http: URLSession

    private(set) var isConnected: Bool
    private(set) var email: String?
    private(set) var models: [ChatGPTModel] = []
    private(set) var isSigningIn = false
    private(set) var isDisconnecting = false
    /// The last sign-in or disconnect sentence.
    var note: String?
    /// The one-time "You're using your ChatGPT plan" sheet is due.
    var isWelcomeDue = false

    var provider: AssistantProvider {
        didSet { UserDefaults.standard.set(provider.rawValue, forKey: Key.provider) }
    }

    /// The slug he picked; nil until he picks (then the default applies).
    private(set) var pickedModel: String?

    /// The last attempt came back without plan use: the next one asks for consent again (plan revision 9).
    private var planWasRefused = false

    /// True when his messages go to ChatGPT (connected and chosen).
    var usesChatGPT: Bool { isConnected && provider == .chatgpt }

    /// The model sent with each turn: his pick when it is listed, else the first of `gpt-6.2-sol`, `gpt-6.1-sol` that
    /// is listed, else the first listed; before the list arrives, his pick (or the server's default).
    var model: String? {
        if models.isEmpty { return pickedModel }
        if let pickedModel, models.contains(where: { $0.slug == pickedModel }) { return pickedModel }
        for preferred in ["gpt-6.2-sol", "gpt-6.1-sol"] where models.contains(where: { $0.slug == preferred }) {
            return preferred
        }
        return models.first?.slug
    }

    private init() {
        #if DEBUG
        if ChatGPTEnvironment.resetOnLaunch {
            ChatGPTKeychain.delete()
            for key in [Key.provider, Key.model, Key.welcomed] { UserDefaults.standard.removeObject(forKey: key) }
        }
        #endif
        let config = ChatGPTEnvironment.config
        var stored = ChatGPTKeychain.read() ?? .fresh(issuer: config.issuer)
        if stored.issuer != config.issuer {
            // Made against another OpenAI (the stand-in, or production): keep only this phone's host id.
            stored = .fresh(issuer: config.issuer, hostID: stored.hostID)
        }
        self.config = config
        self.http = OpenAITransport.makeSession()
        self.session = ChatGPTSession(config: config, stored: stored, http: http)
        self.isConnected = stored.credential?.planUseEnabled == true
        self.email = stored.credential?.email
        self.provider = UserDefaults.standard.string(forKey: Key.provider).flatMap(AssistantProvider.init) ?? .chatgpt
        self.pickedModel = UserDefaults.standard.string(forKey: Key.model)
    }

    // MARK: Actions

    /// "Continue with ChatGPT".
    func connect() async {
        guard !isSigningIn else { return }
        isSigningIn = true
        note = nil
        defer { isSigningIn = false }
        let signIn = ChatGPTSignIn(config: config, session: session, http: http)
        let outcome = await signIn.run(consent: planWasRefused)
        planWasRefused = outcome == .noPlan
        note = outcome.sentence
        await refreshStatus()
        if outcome == .connected {
            provider = .chatgpt
            if !UserDefaults.standard.bool(forKey: Key.welcomed) {
                UserDefaults.standard.set(true, forKey: Key.welcomed)
                isWelcomeDue = true
            }
        }
    }

    func disconnect() async {
        guard !isDisconnecting else { return }
        isDisconnecting = true
        defer { isDisconnecting = false }
        let confirmed = await session.disconnect()
        models = []
        note = confirmed ? nil : "Disconnected on this iPhone. ChatGPT did not confirm it; remove ACE in ChatGPT settings."
        await refreshStatus()
    }

    func pick(model slug: String) {
        pickedModel = slug
        UserDefaults.standard.set(slug, forKey: Key.model)
    }

    /// Once per connection, and only while ChatGPT answers: with Server chosen nothing is sent to OpenAI.
    func loadModels() async {
        guard usesChatGPT, models.isEmpty else { return }
        let listed = await session.listedModels()
        if !listed.isEmpty { models = listed }
    }

    /// Reads the session again (after a turn, a refresh that failed for good, a disconnect).
    func refreshStatus() async {
        isConnected = await session.isConnected
        email = await session.email
        if !isConnected { models = [] }
    }

    /// After a relayed turn: `auth` means the sign-in no longer works, so the tokens go and Settings offers
    /// "Continue with ChatGPT" again.
    func turnEnded(relayError: String?) async {
        if relayError == "auth" { await session.clearTokens() }
        await refreshStatus()
    }
}
