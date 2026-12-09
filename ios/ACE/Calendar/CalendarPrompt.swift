import UIKit

/// The one line ACE says before the system asks for calendar access.
enum CalendarPrompt {
    static let line = "ACE reads meeting times to show your free time. It adds a block only when you tap."

    /// A plain alert with one "Continue" button from the key window. Returns when it is dismissed, or at once
    /// if there is no window to show it in.
    @MainActor
    static func showLine() async {
        guard let top = topViewController() else { return }
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            let alert = UIAlertController(title: nil, message: line, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Continue", style: .default) { _ in done.resume() })
            top.present(alert, animated: true)
        }
    }

    @MainActor
    private static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        let window = scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first
        var top = window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }
}
