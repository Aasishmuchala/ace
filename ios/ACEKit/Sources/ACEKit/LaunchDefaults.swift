import Foundation

/// The defaults a launch can carry. `UserDefaults` reads `-key value` launch arguments ahead of what the app stored,
/// in every build and through every instance: `-ace.shortcuts '("X")'` would put a Shortcut in his list for that run,
/// and `-ace.chatgpt.provider claude` would switch the assistant. A Release build drops them before its first read
/// (`LaunchOptions.current`), so it reads no launch argument at all.
public enum LaunchDefaults {
    /// Empties the launch-argument domain of this process. What the app stored and what it registered stay as they
    /// are. The domain is replaced, not removed: `removeVolatileDomain(forName:)` leaves its values readable.
    public static func dropArguments(from defaults: UserDefaults = .standard) {
        defaults.setVolatileDomain([:], forName: UserDefaults.argumentDomain)
    }
}
