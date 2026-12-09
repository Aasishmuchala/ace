import Foundation
import ACEKit

/// The device cards that added a reminder or calendar block, kept between app runs (UserDefaults
/// `ace.device.written`, JSON of the last 200), so an old card stays off after a restart. One owner per phone, so
/// sign-out leaves the list alone. Fixture runs keep nothing: fixture message ids repeat on every launch.
@MainActor
enum DeviceWrittenStore {
    private static let key = "ace.device.written"

    static func load() -> [DeviceCardNotes.WrittenCard] {
        guard !LaunchOptions.current.isFixture else { return [] }
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-ACEDeviceWrittenReset") {
            UserDefaults.standard.removeObject(forKey: key)
        }
        #endif
        guard let data = UserDefaults.standard.data(forKey: key),
              let cards = try? JSONDecoder().decode([DeviceCardNotes.WrittenCard].self, from: data) else { return [] }
        return cards
    }

    static func save(_ cards: [DeviceCardNotes.WrittenCard]) {
        guard !LaunchOptions.current.isFixture, let data = try? JSONEncoder().encode(cards) else { return }
        UserDefaults.standard.set(data, forKey: key)
    }
}
