import ACEKit
import Observation
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Share to ACE. Takes one text or one web link from another app, shows the line `ShareText.title` makes, and on
/// "Add to ACE" appends it to `inbox.jsonl` in the App Group; the app files it on its next open. It makes no
/// network call, reads no stored secret and holds no token. Without the App Group it says it is off.
final class ShareViewController: UIViewController {
    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0x14 / 255, green: 0x14 / 255, blue: 0x13 / 255, alpha: 1)
        model.close = { [weak self] done in
            guard let context = self?.extensionContext else { return }
            if done {
                context.completeRequest(returningItems: nil)
            } else {
                context.cancelRequest(withError: CocoaError(.userCancelled))
            }
        }
        let host = UIHostingController(rootView: ShareSheet(model: model))
        host.view.backgroundColor = .clear
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)

        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        Task { await model.load(items) }
    }
}

@MainActor
@Observable
final class ShareModel {
    enum Phase: Equatable {
        case loading
        case ready(String)
        case nothing
        case saved
        case failed
        case off
    }

    private(set) var phase: Phase = .loading
    @ObservationIgnored var close: (Bool) -> Void = { _ in }
    @ObservationIgnored private let inbox = ShareInbox.shared

    func load(_ items: [NSExtensionItem]) async {
        guard inbox != nil else {
            phase = .off
            return
        }
        var text: String?
        var url: URL?
        for item in items {
            for provider in item.attachments ?? [] {
                if url == nil, provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                    if let found = await Self.loadURL(provider), ["http", "https"].contains(found.scheme?.lowercased()) {
                        url = found
                    }
                } else if text == nil, provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    text = await Self.loadText(provider)
                }
            }
            if text == nil, let content = item.attributedContentText?.string, !content.isEmpty { text = content }
        }
        if let title = ShareText.title(text: text, url: url) {
            phase = .ready(title)
        } else {
            phase = .nothing
        }
    }

    func add() {
        guard case .ready(let title) = phase, let inbox else { return }
        do {
            try inbox.append(title: title, now: Date())
            phase = .saved
        } catch {
            phase = .failed
        }
    }

    private static func loadURL(_ provider: NSItemProvider) async -> URL? {
        await withCheckedContinuation { continuation in
            _ = provider.loadObject(ofClass: URL.self) { url, _ in continuation.resume(returning: url) }
        }
    }

    private static func loadText(_ provider: NSItemProvider) async -> String? {
        await withCheckedContinuation { continuation in
            _ = provider.loadObject(ofClass: String.self) { text, _ in continuation.resume(returning: text) }
        }
    }
}

/// The sheet: slate ground, one card with the line to file, "Add to ACE" and "Cancel".
struct ShareSheet: View {
    let model: ShareModel

    var body: some View {
        ZStack {
            ACEColor.ground.ignoresSafeArea()
            RadialGradient(colors: [ACEColor.accentGlow(0.14), .clear], center: .top, startRadius: 0, endRadius: 320)
                .ignoresSafeArea()
            VStack(alignment: .leading, spacing: 18) {
                Text("ACE")
                    .textStyle(ACEType.wordmark)
                    .foregroundStyle(ACEColor.muted)
                card
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 22)
            .padding(.top, 26)
        }
        .preferredColorScheme(.dark)
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Share to ACE")
                .textStyle(ACEType.label)
                .foregroundStyle(ACEColor.accent)
            switch model.phase {
            case .loading:
                Text("Reading…")
                    .textStyle(ACEType.body)
                    .foregroundStyle(ACEColor.secondary)
            case .ready(let title):
                Text(title)
                    .textStyle(ShareStyle.title)
                    .foregroundStyle(ACEColor.ivory)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("share.title")
                Text("ACE puts it in Later.")
                    .textStyle(ACEType.detail)
                    .foregroundStyle(ACEColor.muted)
                HStack(spacing: 10) {
                    Button("Add to ACE") { model.add() }
                        .buttonStyle(SharePrimaryStyle())
                        .accessibilityIdentifier("share.add")
                    Button("Cancel") { model.close(false) }
                        .buttonStyle(ShareOutlineStyle())
                        .accessibilityIdentifier("share.cancel")
                }
            case .saved:
                note("Saved. ACE files it the next time you open it.")
                Button("Done") { model.close(true) }
                    .buttonStyle(SharePrimaryStyle())
                    .accessibilityIdentifier("share.done")
            case .nothing:
                note("Nothing to add here. Share some text or a link.")
                closeButton
            case .failed:
                note("That did not save. Try again.")
                closeButton
            case .off:
                note("Share to ACE is off in this build.")
                closeButton
            }
        }
        .padding(17)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(ACEColor.card)
                .shadow(color: ACEColor.cardShadow, radius: 25, y: 20)
        }
        .overlay {
            RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(ACEColor.line, lineWidth: 1)
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .textStyle(ShareStyle.title)
            .foregroundStyle(ACEColor.ivory)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("share.note")
    }

    private var closeButton: some View {
        Button("Close") { model.close(false) }
            .buttonStyle(ShareOutlineStyle())
            .accessibilityIdentifier("share.cancel")
    }
}

private enum ShareStyle {
    static let title = TextStyle(.newsreader, 22, weight: 400, lineHeight: 1.2)
}

/// The app's primary button: ivory fill, ground ink, Inter 14 500, 44 high, radius 8.
private struct SharePrimaryStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .textStyle(ACEType.buttonPrimary)
            .foregroundStyle(ACEColor.ground)
            .padding(.horizontal, 16)
            .frame(minWidth: 44, minHeight: 44)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(ACEColor.ivory))
            .opacity(configuration.isPressed ? 0.72 : 1)
    }
}

/// The app's outline button: 1 pt #73726C border, ivory ink, Inter 14, 44 high, radius 8.
private struct ShareOutlineStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .textStyle(ACEType.button)
            .foregroundStyle(ACEColor.ivory)
            .padding(.horizontal, 16)
            .frame(minWidth: 44, minHeight: 44)
            .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(ACEColor.outline, lineWidth: 1))
            .opacity(configuration.isPressed ? 0.72 : 1)
    }
}
