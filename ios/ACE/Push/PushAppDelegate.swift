import ACEKit
import UIKit
import UserNotifications

/// The app delegate (through `@UIApplicationDelegateAdaptor` in `ACEApp`): hands the device token to
/// `PushRegistrar` and handles notifications. Notifications only arrive in a build with `ACE_PUSH = YES`.
final class PushAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        // Set before launch finishes, so a tap that launched the app is delivered.
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushRegistrar.shared.didRegister(deviceToken: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        PushRegistrar.shared.didFailToRegister(error)
    }

    // MARK: UNUserNotificationCenterDelegate

    /// While the app is open: no banner, no sound; reload state.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            willPresent notification: UNNotification)
        async -> UNNotificationPresentationOptions {
        await PushRegistrar.shared.receivedInForeground()
        return []
    }

    /// Tapped: open the screen its `screen` field names (Brief otherwise) and reload state.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            didReceive response: UNNotificationResponse) async {
        let screen = Push.screen(response.notification.request.content.userInfo)
        await PushRegistrar.shared.open(screen)
    }
}
