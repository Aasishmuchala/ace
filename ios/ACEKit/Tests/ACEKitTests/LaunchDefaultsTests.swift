import Foundation
import Testing
@testable import ACEKit

/// The launch-argument domain belongs to the whole process, so each test puts back what it found.
@Suite("Launch-argument defaults", .serialized)
struct LaunchDefaultsTests {
    private let defaults = UserDefaults.standard

    /// Runs `body` with `values` added to the launch-argument domain, as `-key value` arguments would be.
    private func withArguments(_ values: [String: Any], _ body: () -> Void) {
        let found = defaults.volatileDomain(forName: UserDefaults.argumentDomain)
        defer { defaults.setVolatileDomain(found, forName: UserDefaults.argumentDomain) }
        defaults.setVolatileDomain(found.merging(values) { _, new in new }, forName: UserDefaults.argumentDomain)
        body()
    }

    @Test("a value given as a launch argument is read before the drop and not after")
    func dropped() {
        let key = "ace.test.launch.\(UUID().uuidString)"
        withArguments([key: ["Not his shortcut"]]) {
            #expect(defaults.stringArray(forKey: key) == ["Not his shortcut"])
            LaunchDefaults.dropArguments(from: defaults)
            #expect(defaults.stringArray(forKey: key) == nil)
            #expect(defaults.volatileDomain(forName: UserDefaults.argumentDomain).isEmpty)
        }
    }

    @Test("the app's own value, hidden by a launch argument, is read again after the drop")
    func ownValueStays() {
        let key = "ace.test.launch.\(UUID().uuidString)"
        defaults.register(defaults: [key: "chatgpt"])
        withArguments([key: "claude"]) {
            #expect(defaults.string(forKey: key) == "claude")
            LaunchDefaults.dropArguments(from: defaults)
            #expect(defaults.string(forKey: key) == "chatgpt")
        }
    }

    @Test("another instance reads the same domain, so one drop covers every reader")
    func everyInstance() {
        let key = "ace.test.launch.\(UUID().uuidString)"
        let other = UserDefaults()
        withArguments([key: true]) {
            #expect(other.bool(forKey: key))
            LaunchDefaults.dropArguments()
            #expect(!other.bool(forKey: key))
        }
    }
}
