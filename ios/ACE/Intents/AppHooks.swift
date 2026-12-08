import ACEKit
import Foundation
import Observation
import UIKit
import WidgetKit

/// Called once from `ACEApp` when the app starts, with the one model. Keeps the App Group in step with the app
/// (Decision 25, contract 4.16):
/// - after every state load (`ACEDidLoadState`): writes `snapshot.json` for the widget and reloads its timelines;
///   then drains `inbox.jsonl` (Share to ACE) and files each entry as `add_item {kind:"do", title}`; an entry whose
///   call fails is appended back for the next load;
/// - when the session ends: deletes `snapshot.json`.
/// The group is reached only through `ShareInbox.shared` (nil when the build has no App Group): then nothing is
/// written and the widget and Share to ACE show their "off" faces. No token, key or session is ever written there.
@MainActor
enum AppHooks {
    /// The running app's model, for the intents.
    private(set) static weak var model: AppModel?
    private static var observer: (any NSObjectProtocol)?
    private static var isDraining = false

    static func start(_ model: AppModel) {
        self.model = model
        #if DEBUG
        seedShareInbox()
        #endif
        observer = NotificationCenter.default.addObserver(forName: .aceDidLoadState, object: model, queue: .main) { _ in
            Task { @MainActor in await AppHooks.afterLoad() }
        }
        watchSession()
    }

    /// Follows an `ace://` link for an intent, as `onOpenURL` does.
    static func route(_ link: DeepLink) {
        model?.route(link)
    }

    // MARK: After a load

    private static func afterLoad() async {
        guard let model, model.session.isSignedIn, let state = model.state else { return }
        writeSnapshot(state)
        await drainInbox(model)
        #if DEBUG
        HooksProbe.update()
        #endif
    }

    private static func writeSnapshot(_ state: ACEState) {
        guard let directory = ShareInbox.shared?.directory else { return }
        try? WidgetSnapshot.from(state, now: Date()).write(to: directory)
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// Files what Share to ACE left. One drain at a time; a later load picks up anything shared meanwhile.
    private static func drainInbox(_ model: AppModel) async {
        guard !isDraining, let inbox = ShareInbox.shared else { return }
        isDraining = true
        defer { isDraining = false }
        guard let entries = try? inbox.drain(), !entries.isEmpty else { return }
        var filed = false
        for entry in entries {
            let title = String(entry.title.trimmingCharacters(in: .whitespacesAndNewlines)
                .prefix(AddToACEIntent.maxTitle))
            guard !title.isEmpty else { continue }
            do {
                let response = try await model.api.action(
                    OpCall(op: "add_item", args: ["kind": .string("do"), "title": .string(title)]))
                model.apply(response.state)
                filed = true
            } catch {
                try? inbox.append(title: entry.title, now: entry.createdAt)
            }
        }
        if filed, model.session.isSignedIn, let state = model.state { writeSnapshot(state) }
    }

    // MARK: Sign-out

    /// Watches `isSignedIn`; whenever it is false the widget's file goes.
    private static func watchSession() {
        guard let model else { return }
        let signedIn = withObservationTracking {
            model.session.isSignedIn
        } onChange: {
            Task { @MainActor in AppHooks.watchSession() }
        }
        if !signedIn { removeSnapshot() }
    }

    private static func removeSnapshot() {
        if let directory = ShareInbox.shared?.directory {
            try? FileManager.default.removeItem(at: directory.appendingPathComponent(WidgetSnapshot.fileName))
            WidgetCenter.shared.reloadAllTimelines()
        }
        #if DEBUG
        HooksProbe.update()
        #endif
    }

    // MARK: Debug

    #if DEBUG
    /// `-ACEShareSeed <text>`: one inbox entry at launch, as if shared from another app (the drain test).
    private static func seedShareInbox() {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-ACEShareSeed"), i + 1 < args.count, let inbox = ShareInbox.shared
        else { return }
        try? inbox.append(title: args[i + 1], now: Date())
    }
    #endif
}

#if DEBUG
/// Debug builds only: two hidden one-point labels on the key window, updated after each pass of the hooks.
/// `hooks.snapshot`: "off" (no App Group), "none" (no file), or "<items> items|<today>" read back from
/// `snapshot.json`. `hooks.inbox`: "off", or the number of lines waiting in `inbox.jsonl`.
@MainActor
enum HooksProbe {
    private static var labels: [String: UILabel] = [:]

    static func update() {
        let directory = ShareInbox.shared?.directory
        let snapshot: String
        let inbox: String
        if let directory {
            snapshot = WidgetSnapshot.read(from: directory).map { "\($0.items.count) items|\($0.today)" } ?? "none"
            let data = (try? Data(contentsOf: directory.appendingPathComponent(ShareInbox.fileName))) ?? Data()
            inbox = String(data.split(separator: 0x0A).count)
        } else {
            snapshot = "off"
            inbox = "off"
        }
        show("hooks.snapshot", snapshot, y: 0)
        show("hooks.inbox", inbox, y: 1)
    }

    private static func show(_ id: String, _ text: String, y: CGFloat) {
        let probe: UILabel
        if let label = labels[id], label.window != nil {
            probe = label
        } else {
            let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
            guard let window = windows.first(where: \.isKeyWindow) ?? windows.first else { return }
            probe = UILabel(frame: CGRect(x: 0, y: y, width: 1, height: 1))
            probe.textColor = .clear
            probe.isUserInteractionEnabled = false
            probe.isAccessibilityElement = true
            probe.accessibilityIdentifier = id
            window.addSubview(probe)
            labels[id] = probe
        }
        probe.text = text
        probe.accessibilityLabel = text
        probe.superview?.bringSubviewToFront(probe)
    }
}
#endif
