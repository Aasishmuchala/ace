import ACEKit
import Foundation
import Observation
import UIKit
import WidgetKit

/// Called once from `ACEApp` when the app starts, with the one model. Keeps the App Group in step with the app
/// (Decision 25, contract 4.16):
/// - after every state load (`ACEDidLoadState`): writes `snapshot.json` for the widget and reloads its timelines;
///   then drains `inbox.jsonl` (Share to ACE): an `item` entry is filed as `add_item {kind:"do", title}`; a
///   `whatsapp` or `text` entry (a chat or long text he let ACE read) becomes one assistant turn through
///   `AppModel.sendShared`, one at a time, once the load has finished (contract 4.24, 4.26). An entry whose call or
///   turn fails is appended back once, for the next load; a sent chat is gone from the file;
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
            switch entry.kind {
            case .item:
                if await fileItem(entry, model: model, inbox: inbox) { filed = true }
            case .whatsapp, .text:
                await readShared(entry, model: model, inbox: inbox)
            }
        }
        if filed, model.session.isSignedIn, let state = model.state { writeSnapshot(state) }
    }

    /// One line from the share sheet, filed in Later. Appended back when the call fails.
    private static func fileItem(_ entry: ShareInbox.Entry, model: AppModel, inbox: ShareInbox) async -> Bool {
        let title = String(entry.title.trimmingCharacters(in: .whitespacesAndNewlines)
            .prefix(AddToACEIntent.maxTitle))
        guard !title.isEmpty else { return false }
        do {
            let response = try await model.api.action(
                OpCall(op: "add_item", args: ["kind": .string("do"), "title": .string(title)]))
            model.apply(response.state)
            return true
        } catch {
            try? inbox.append(title: entry.title, now: entry.createdAt)
            return false
        }
    }

    /// The turn's words for a shared chat or text (contract 4.26).
    static func sharedPrompt(_ from: SharedText.From) -> String {
        switch from {
        case .whatsapp: "Read this chat and file what needs me."
        case .text: "Read this and file what needs me."
        }
    }

    /// A chat or long text he let ACE read: one assistant turn, after the load in progress has finished. When the
    /// turn fails the entry goes back into the inbox once (its own time kept, so the 7-day limit still counts from
    /// the day he shared it). An entry the server could never take (no text) is dropped.
    private static func readShared(_ entry: ShareInbox.Entry, model: AppModel, inbox: ShareInbox) async {
        let from: SharedText.From = entry.kind == .text ? .text : .whatsapp
        guard let shared = sharedText(entry, from: from) else { return }
        await waitForLoad(model)
        guard model.session.isSignedIn else {
            try? inbox.append(chat: entry.title, text: entry.text ?? "", from: entry.kind, now: entry.createdAt)
            return
        }
        if await model.sendShared(shared, text: sharedPrompt(from)) { return }
        try? inbox.append(chat: entry.title, text: entry.text ?? "", from: entry.kind, now: entry.createdAt)
    }

    /// The entry as the server takes it (contract 4.24): a title of 1 to 80 UTF-16 units ("Shared chat" when blank)
    /// and a text of 1 to 12000, keeping the newest lines when it is longer. Nil when there is no text.
    static func sharedText(_ entry: ShareInbox.Entry, from: SharedText.From) -> SharedText? {
        var title = entry.title.trimmingCharacters(in: .whitespacesAndNewlines)
        if title.isEmpty { title = from == .whatsapp ? "Shared chat" : "Shared text" }
        while title.utf16.count > SharedText.titleLimit { title.removeLast() }
        var text = (entry.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        while text.utf16.count > SharedText.textLimit {
            if let cut = text.firstIndex(where: \.isNewline) {
                text = String(text[text.index(after: cut)...])
            } else {
                // One line longer than the limit: keep its end, starting on a whole character.
                let excess = text.utf16.count - SharedText.textLimit
                let i = text.utf16.index(text.utf16.startIndex, offsetBy: excess)
                let around = text.rangeOfComposedCharacterSequence(at: i)
                text = String(text[(around.lowerBound == i ? i : around.upperBound)...])
            }
        }
        let shared = SharedText(from: from, title: title, text: text)
        return shared.isValid ? shared : nil
    }

    /// Returns once no load is running, so a shared turn never races the thread's own refresh.
    private static func waitForLoad(_ model: AppModel) async {
        while model.isLoading {
            await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
                withObservationTracking {
                    _ = model.isLoading
                } onChange: {
                    done.resume()
                }
            }
        }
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
    /// `-ACEShareChatSeed <title>|<text>`: one `whatsapp` entry, as if "Let ACE read it" had been tapped on a chat.
    /// A launch argument does not keep its line breaks, so the two characters `\n` in the text stand for one.
    private static func seedShareInbox() {
        let args = ProcessInfo.processInfo.arguments
        guard let inbox = ShareInbox.shared else { return }
        if let i = args.firstIndex(of: "-ACEShareSeed"), i + 1 < args.count {
            try? inbox.append(title: args[i + 1], now: Date())
        }
        if let i = args.firstIndex(of: "-ACEShareChatSeed"), i + 1 < args.count,
           let bar = args[i + 1].firstIndex(of: "|") {
            let value = args[i + 1]
            let text = String(value[value.index(after: bar)...]).replacingOccurrences(of: "\\n", with: "\n")
            try? inbox.append(chat: String(value[..<bar]), text: text, from: .whatsapp, now: Date())
        }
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
