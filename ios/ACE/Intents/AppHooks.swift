import Foundation

/// Called once from `ACEApp` when the app starts, with the one model. Placeholder (T40): does nothing. T45 and T51
/// rewrite this file (App Intents, the widget's snapshot, the share inbox).
@MainActor
enum AppHooks {
    static func start(_ model: AppModel) {}
}
