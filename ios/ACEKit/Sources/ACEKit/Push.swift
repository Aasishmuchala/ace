import Foundation

/// The pure parts of push notifications: whether push is on and for which Apple environment, the device token as
/// text, and the screen a notification opens. The app's registrar (`ios/ACE/Push/`) does the system calls.
public enum Push {
    /// The environment to report with the device token, or nil when push is off.
    ///
    /// The server deletes a device row when Apple answers that the token is not for the environment it was sent to,
    /// so this must be the environment the build was really signed for (review finding O13), not the configuration:
    /// - `infoFlag` (Info.plist `ACEPush`) is not `YES`: off.
    /// - Simulator: `development`.
    /// - A device build with `embedded.mobileprovision`: the profile's `Entitlements` → `aps-environment`; off when
    ///   the profile has no such key (no push capability) or cannot be read.
    /// - A device build without one (App Store, TestFlight): `production`.
    public static func environment(infoFlag: String?, isSimulator: Bool, provisioningProfile: Data?)
        -> DeviceEnvironment? {
        guard infoFlag == "YES" else { return nil }
        if isSimulator { return .development }
        guard let provisioningProfile else { return .production }
        return apsEnvironment(inProvisioningProfile: provisioningProfile)
    }

    /// `Entitlements` → `aps-environment` from a provisioning profile. The file is a signed envelope (CMS) with the
    /// XML property list inside it in plain text: the bytes from `<?xml` to the end of `</plist>` are parsed.
    public static func apsEnvironment(inProvisioningProfile data: Data) -> DeviceEnvironment? {
        guard let start = data.range(of: Data("<?xml".utf8)),
              let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex) else { return nil }
        let xml = data.subdata(in: start.lowerBound..<end.upperBound)
        guard let plist = try? PropertyListSerialization.propertyList(from: xml, format: nil) as? [String: Any],
              let entitlements = plist["Entitlements"] as? [String: Any],
              let value = entitlements["aps-environment"] as? String else { return nil }
        return DeviceEnvironment(rawValue: value)
    }

    /// The device token as lower-case hex, two characters per byte (the form `POST /api/devices` takes).
    public static func hex(_ token: Data) -> String {
        let digits = Array("0123456789abcdef".utf8)
        var out = [UInt8]()
        out.reserveCapacity(token.count * 2)
        for byte in token {
            out.append(digits[Int(byte >> 4)])
            out.append(digits[Int(byte & 0x0f)])
        }
        return String(decoding: out, as: UTF8.self)
    }

    /// The screen a notification opens: its top-level `screen` field when that names one of the four screens,
    /// Brief otherwise (missing, unknown, or not text).
    public static func screen(_ userInfo: [AnyHashable: Any]) -> ScreenName {
        guard let raw = userInfo["screen"] as? String, let screen = ScreenName(rawValue: raw) else { return .brief }
        return screen
    }
}
