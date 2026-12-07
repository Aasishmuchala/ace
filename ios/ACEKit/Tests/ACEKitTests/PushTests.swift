import Foundation
import Testing
@testable import ACEKit

@Suite("Push")
struct PushTests {
    /// A made-up provisioning profile: binary bytes around the XML property list, as in the real signed envelope.
    private func profile(aps: String?) -> Data {
        let entry = aps.map { "<key>aps-environment</key><string>\($0)</string>" } ?? ""
        let xml = """
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
        <plist version="1.0">
        <dict>
            <key>Name</key><string>ACE Test Profile</string>
            <key>Entitlements</key>
            <dict>
                <key>application-identifier</key><string>TEAMID.com.aasish.ace</string>
                \(entry)
            </dict>
        </dict>
        </plist>
        """
        return Data([0x30, 0x82, 0x1f, 0x00, 0x06, 0x09, 0x2a, 0x86]) + Data(xml.utf8)
            + Data([0xa0, 0x82, 0x0b, 0x00, 0x30, 0x82])
    }

    // MARK: Hex

    @Test func hexIsLowerCaseTwoPerByte() {
        #expect(Push.hex(Data([0x00, 0x01, 0xab, 0xff, 0x7e])) == "0001abff7e")
    }

    @Test func hexOfThirtyTwoBytes() {
        let token = Data((0..<32).map { UInt8($0 * 8) })
        let hex = Push.hex(token)
        #expect(hex.count == 64)
        #expect(hex.hasPrefix("00081018"))
        #expect(hex == hex.lowercased())
    }

    @Test func hexOfEmpty() {
        #expect(Push.hex(Data()) == "")
    }

    // MARK: Environment

    @Test func offWhenFlagNotYes() {
        #expect(Push.environment(infoFlag: "NO", isSimulator: true, provisioningProfile: nil) == nil)
        #expect(Push.environment(infoFlag: nil, isSimulator: false, provisioningProfile: nil) == nil)
        #expect(Push.environment(infoFlag: "yes", isSimulator: true, provisioningProfile: nil) == nil)
        #expect(Push.environment(infoFlag: "NO", isSimulator: false,
                                 provisioningProfile: profile(aps: "production")) == nil)
    }

    @Test func simulatorIsDevelopment() {
        #expect(Push.environment(infoFlag: "YES", isSimulator: true, provisioningProfile: nil) == .development)
    }

    @Test func profileDevelopment() {
        #expect(Push.environment(infoFlag: "YES", isSimulator: false,
                                 provisioningProfile: profile(aps: "development")) == .development)
    }

    @Test func profileProduction() {
        #expect(Push.environment(infoFlag: "YES", isSimulator: false,
                                 provisioningProfile: profile(aps: "production")) == .production)
    }

    @Test func profileWithoutKeyIsOff() {
        #expect(Push.environment(infoFlag: "YES", isSimulator: false, provisioningProfile: profile(aps: nil)) == nil)
    }

    @Test func profileWithUnknownValueIsOff() {
        #expect(Push.environment(infoFlag: "YES", isSimulator: false, provisioningProfile: profile(aps: "staging"))
                == nil)
    }

    @Test func unreadableProfileIsOff() {
        #expect(Push.environment(infoFlag: "YES", isSimulator: false, provisioningProfile: Data([0x30, 0x82, 0x00]))
                == nil)
        #expect(Push.apsEnvironment(inProvisioningProfile: Data("<?xml no end".utf8)) == nil)
    }

    @Test func noProfileOnDeviceIsProduction() {
        #expect(Push.environment(infoFlag: "YES", isSimulator: false, provisioningProfile: nil) == .production)
    }

    // MARK: Screen

    @Test func screenFieldNamesEachScreen() {
        for name in ["brief", "thread", "today", "people"] {
            #expect(Push.screen(["screen": name]).rawValue == name)
        }
    }

    @Test func serverPayloadOpensBrief() throws {
        let json = #"{"aps":{"alert":{"title":"ACE","body":"Three to decide."},"sound":"default"},"screen":"brief"}"#
        let info = try #require(try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [AnyHashable: Any])
        #expect(Push.screen(info) == .brief)
    }

    @Test func todayPayload() throws {
        let json = #"{"aps":{"alert":{"title":"ACE","body":"x"}},"screen":"today"}"#
        let info = try #require(try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [AnyHashable: Any])
        #expect(Push.screen(info) == .today)
    }

    @Test func missingScreenIsBrief() {
        #expect(Push.screen(["aps": ["alert": "hi"]]) == .brief)
        #expect(Push.screen([:]) == .brief)
    }

    @Test func unknownScreenIsBrief() {
        #expect(Push.screen(["screen": "settings"]) == .brief)
        #expect(Push.screen(["screen": "Today"]) == .brief)
        #expect(Push.screen(["screen": 3]) == .brief)
    }
}
