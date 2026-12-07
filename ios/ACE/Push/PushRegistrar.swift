import ACEKit
import Foundation
import OSLog
import UIKit
import UserNotifications

/// Registers this phone for push notifications and tells the server its device token (T28).
///
/// Off unless the build says `ACEPush` `YES` (build setting `ACE_PUSH`, see `Config/Shared.xcconfig`), and always
/// off in fixture mode, with the sign-in stub and with the dev session, so UI tests never meet the system prompt.
/// `-ACEPushTest` (Debug builds only) turns it on with the dev session, for the one local push check.
///
/// On the first `ACEDidLoadState` after each launch and after each sign-in: ask with the system prompt when he has
/// not been asked, and register when notifications are allowed. The token goes to `POST /api/devices` once per
/// sign-in and again when it changes; a failed call is tried again on the next loaded state. `AppModel.signOut()`
/// calls `signOut()` first, which sends `DELETE /api/devices` (best effort, three seconds at most).
@MainActor
final class PushRegistrar {
    static let shared = PushRegistrar()

    /// The environment reported with the token (O13: the one the build was signed for); nil when push is off.
    private(set) var environment: DeviceEnvironment?

    private weak var model: AppModel?
    private var observer: (any NSObjectProtocol)?
    /// Ask and register on the next loaded state (set at launch and after every sign-out).
    private var armed = true
    /// The newest token from the system, lower-case hex.
    private var currentToken: String?
    /// The token the server accepted during this sign-in.
    private var sentToken: String?
    private var isSending = false

    private init() {}

    /// Connects the registrar to the app's model. `enabled` is false in fixture mode, with the stub and the dev
    /// session; the build's `ACEPush` and signing decide the rest.
    func attach(_ model: AppModel, enabled: Bool) {
        self.model = model
        environment = enabled ? Self.buildEnvironment() : nil
        guard environment != nil else { return }
        log("on, \(environment?.rawValue ?? "")")
        observer = NotificationCenter.default.addObserver(forName: .aceDidLoadState, object: nil, queue: .main) {
            [weak self] _ in
            MainActor.assumeIsolated { self?.didLoadState() }
        }
        watchSession()
    }

    /// `ACEPush`, the simulator, and the `aps-environment` of the embedded provisioning profile.
    private static func buildEnvironment() -> DeviceEnvironment? {
        #if targetEnvironment(simulator)
        let isSimulator = true
        #else
        let isSimulator = false
        #endif
        let profile = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision")
            .flatMap { try? Data(contentsOf: $0) }
        return Push.environment(infoFlag: Bundle.main.object(forInfoDictionaryKey: "ACEPush") as? String,
                                isSimulator: isSimulator, provisioningProfile: profile)
    }

    // MARK: Registering

    private func didLoadState() {
        guard environment != nil else { return }
        if armed {
            armed = false
            Task { await askAndRegister() }
        } else if let currentToken, currentToken != sentToken {
            Task { await send(currentToken) }
        }
    }

    /// Asks once (alert and sound) when he has not decided; registers when allowed; never asks again after a no.
    private func askAndRegister() async {
        let center = UNUserNotificationCenter.current()
        var status = await center.notificationSettings().authorizationStatus
        if status == .notDetermined {
            let granted = (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
            status = granted ? .authorized : .denied
        }
        switch status {
        case .authorized, .provisional, .ephemeral:
            log("registering")
            UIApplication.shared.registerForRemoteNotifications()
        default:
            log("not allowed")
        }
    }

    /// From the app delegate.
    func didRegister(deviceToken: Data) {
        guard environment != nil else { return }
        let token = Push.hex(deviceToken)
        currentToken = token
        log("token received")
        if token != sentToken { Task { await send(token) } }
    }

    /// From the app delegate. Nothing is shown to him.
    func didFailToRegister(_ error: any Error) {
        log("registration failed: \(String(describing: error))")
    }

    private func send(_ token: String) async {
        guard let environment, let api = model?.api, !isSending else { return }
        isSending = true
        defer { isSending = false }
        do {
            try await api.registerDevice(apnsToken: token, env: environment)
            sentToken = token
            log("token sent")
        } catch {
            log("sending the token failed; trying again on the next load")
        }
    }

    // MARK: Signing out

    /// Before the session is dropped: removes this phone's token from the server. Best effort, three seconds at most.
    func signOut() async {
        defer { reset() }
        guard let environment, let token = sentToken, let api = model?.api else { return }
        await withTaskGroup(of: Void.self) { group in
            group.addTask { try? await api.unregisterDevice(apnsToken: token, env: environment) }
            group.addTask { try? await Task.sleep(for: .seconds(3)) }
            await group.next()
            group.cancelAll()
        }
        log("token removed (or timed out)")
    }

    /// Any way the session ends (sign-out, a 401, the session library) arms the next sign-in.
    private func watchSession() {
        withObservationTracking {
            _ = model?.session.isSignedIn
        } onChange: { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                if self.model?.session.isSignedIn != true { self.reset() }
                self.watchSession()
            }
        }
    }

    private func reset() {
        armed = true
        sentToken = nil
    }

    // MARK: Notifications

    /// A tapped notification: open its screen (Brief when it names none of the four) and reload.
    func open(_ screen: ScreenName) {
        guard let model else { return }
        model.isSettingsPresented = false
        model.navigate(to: screen)
        NotificationCenter.default.post(name: .aceNeedsReload, object: nil)
    }

    /// A notification while the app is open: no banner, no sound; reload.
    func receivedInForeground() {
        NotificationCenter.default.post(name: .aceNeedsReload, object: nil)
    }

    /// Debug builds only. Never the token.
    private func log(_ line: String) {
        #if DEBUG
        Logger(subsystem: "com.aasish.ace", category: "push").notice("\(line, privacy: .public)")
        #endif
    }
}
