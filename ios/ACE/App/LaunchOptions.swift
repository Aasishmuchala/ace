import ACEKit
import Foundation

/// Launch arguments, read once. Used by UI tests and `scripts/shots.sh`. Debug builds only: a Release build reads
/// none, so no argument can point it at another server or switch it to the dev session, and none reaches
/// `UserDefaults` either (`LaunchDefaults`).
///
/// - `-ACEFixture <name>`: no network; serve the bundled `fixtures/state.<name>.json` (any name that is bundled)
///   with `messages.design.json`.
/// - `-ACEScreen brief|thread|today|people`: the screen shown first.
/// - `-ACEFixtureFail <op,op,...>`: in fixture mode those ops (or `send`) fail, to test revert paths.
/// - `-ACEFixtureDelay <seconds>`: in fixture mode every call waits this long.
/// - `-ACEBaseURL <url>`: overrides the build's server address (live mode).
/// - `-ACENow <ISO>`: sent as `x-ace-now` (the local memory server only; production ignores it).
/// - `-ACESpecimen`: show the type and token proof sheet instead of the app (`scripts/shots.sh specimen`).
/// - `-ACEPushTest`: with the dev session (a server on this Mac), register for push as a real session would, when
///   the build has `ACE_PUSH = YES` (`PushLocalTests`). Otherwise the dev session never asks or registers.
/// - `-ACEOpenURL <url>`: routes that `ace://` link once, after the first load, as if it had been opened.
/// - `-ACEMailAccessToken <token>`: lends this Gmail access token with no sign-in (contract 4.26; a stand-in token in
///   tests). Read only in Debug builds: the parse itself is compiled out of Release, so the name is not in its binary.
struct LaunchOptions: Sendable {
    var fixture: String?
    var screen: ScreenName?
    var fixtureFailing: Set<String> = []
    var fixtureDelay: Duration = .zero
    var baseURL: URL?
    var now: String?
    var specimen = false
    var pushTest = false
    var openURL: URL?
    /// `-ACEMailAccessToken`; always nil in Release builds.
    var mailAccessToken: String?

    #if DEBUG
    static let current = LaunchOptions(arguments: ProcessInfo.processInfo.arguments)
    #else
    /// The first app code a launch runs (`ACEApp.init`), so the `-key value` arguments `UserDefaults` would read
    /// (`-ace.shortcuts`, `-ace.chatgpt.provider`) are dropped before anything asks for a stored value.
    static let current: LaunchOptions = {
        LaunchDefaults.dropArguments()
        return LaunchOptions(arguments: [])
    }()
    #endif

    init(arguments: [String]) {
        func value(_ flag: String) -> String? {
            guard let i = arguments.firstIndex(of: flag), i + 1 < arguments.count else { return nil }
            let v = arguments[i + 1]
            return v.hasPrefix("-") ? nil : v
        }
        fixture = value("-ACEFixture")
        screen = value("-ACEScreen").flatMap(ScreenName.init(rawValue:))
        if let fail = value("-ACEFixtureFail") {
            fixtureFailing = Set(fail.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) })
        }
        if let delay = value("-ACEFixtureDelay").flatMap(Double.init) {
            fixtureDelay = .milliseconds(Int(delay * 1000))
        }
        baseURL = value("-ACEBaseURL").flatMap(URL.init(string:))
        now = value("-ACENow")
        specimen = arguments.contains("-ACESpecimen")
        pushTest = arguments.contains("-ACEPushTest")
        openURL = value("-ACEOpenURL").flatMap(URL.init(string:))
        #if DEBUG
        mailAccessToken = value("-ACEMailAccessToken")
        #endif
    }

    var isFixture: Bool { fixture != nil }
}

/// Values the build puts in Info.plist (from the xcconfig files).
enum AppConfig {
    /// `ACEBaseURL`: `http://localhost:4127` for simulator debug builds, the production server otherwise.
    static var baseURL: URL {
        let raw = Bundle.main.object(forInfoDictionaryKey: "ACEBaseURL") as? String ?? ""
        return URL(string: raw) ?? URL(string: "http://localhost:4127")!
    }

    static var supabaseURL: String { Bundle.main.object(forInfoDictionaryKey: "ACESupabaseURL") as? String ?? "" }

    static var supabasePublishableKey: String {
        Bundle.main.object(forInfoDictionaryKey: "ACESupabasePublishableKey") as? String ?? ""
    }

    /// "0.1.0 (1)"
    static var version: String {
        let short = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
        return "\(short) (\(build))"
    }

    /// True when the server is this Mac (simulator debug builds), where the dev session applies.
    static var isLocalServer: Bool {
        let host = (LaunchOptions.current.baseURL ?? baseURL).host ?? ""
        return host == "localhost" || host == "127.0.0.1"
    }

    /// The bundled contract fixtures folder.
    static var fixturesDirectory: URL? {
        Bundle.main.url(forResource: "fixtures", withExtension: nil)
    }
}
