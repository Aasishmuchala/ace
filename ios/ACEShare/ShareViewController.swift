import ACEKit
import Observation
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Share to ACE. Takes one text, one web link or one file from another app and asks `ShareOffer.decide` what to offer:
/// a short text or a link becomes one line for Later ("Add to ACE"); a WhatsApp chat (its exported zip, a `.txt` or
/// the pasted messages) or a long text can be handed to the assistant ("Let ACE read it"). Either way it appends one
/// line to `inbox.jsonl` in the App Group and the app takes it on its next open. It makes no network call, reads no
/// stored secret and holds no token. Without the App Group it says it is off.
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
        /// One line for Later.
        case ready(String)
        /// A chat: whose (the title), how many messages, the last day, and how many lines ACE would read.
        case chat(title: String, text: String, count: Int, lastDay: String, lines: Int)
        /// A long text: one line for Later, or the whole text for the assistant.
        case longText(title: String, text: String)
        case unreadable
        case nothing
        case saved
        case savedForReading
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
        var files: [NSItemProvider] = []
        for item in items {
            for provider in item.attachments ?? [] {
                if Self.isFile(provider) {
                    files.append(provider)
                } else if url == nil, provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                    if let found = await Self.loadURL(provider) {
                        if ["http", "https"].contains(found.scheme?.lowercased()) {
                            url = found
                        } else if found.isFileURL {
                            files.append(provider)
                        }
                    }
                } else if text == nil, provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                    text = await Self.loadText(provider)
                }
            }
            if text == nil, let content = item.attributedContentText?.string, !content.isEmpty { text = content }
        }
        if let file = files.first {
            show(await Self.decideFile(file, text: text))
        } else if url != nil {
            // A link (with or without words) is one line for Later, as before.
            if let title = ShareText.title(text: text, url: url) {
                phase = .ready(title)
            } else {
                phase = .nothing
            }
        } else if text != nil {
            show(ShareOffer.decide(text: text, fileName: nil, fileData: nil))
        } else {
            phase = .nothing
        }
    }

    private func show(_ offer: ShareOffer) {
        switch offer {
        case .chat(let title, let text, let count, let lastDay):
            let lines = text.split(whereSeparator: \.isNewline).count
            phase = .chat(title: title, text: text, count: count, lastDay: Self.dayLabel(lastDay), lines: lines)
        case .longText(let title, let text):
            phase = .longText(title: title, text: text)
        case .item(let title):
            phase = .ready(title)
        case .unreadable:
            phase = .unreadable
        }
    }

    /// "Add to ACE": one line for Later.
    func add() {
        let title: String
        switch phase {
        case .ready(let t), .longText(let t, _): title = t
        default: return
        }
        guard let inbox else { return }
        do {
            try inbox.append(title: title, now: Date())
            phase = .saved
        } catch {
            phase = .failed
        }
    }

    /// "Let ACE read it": the chat or text waits in the inbox until the app sends it in one assistant turn.
    func read() {
        guard let inbox else { return }
        do {
            switch phase {
            case .chat(let title, let text, _, _, _):
                try inbox.append(chat: title, text: text, from: .whatsapp, now: Date())
            case .longText(let title, let text):
                try inbox.append(chat: title, text: text, from: .text, now: Date())
            default:
                return
            }
            phase = .savedForReading
        } catch {
            phase = .failed
        }
    }

    /// "8 Dec 2026".
    static func dayLabel(_ day: WhatsAppExport.Day) -> String {
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        let month = (1...12).contains(day.month) ? months[day.month - 1] : "?"
        return "\(day.day) \(month) \(day.year)"
    }

    /// A shared file (a zip, a `.txt`, or anything else), as opposed to text or a web link.
    private static func isFile(_ provider: NSItemProvider) -> Bool {
        if provider.hasItemConformingToTypeIdentifier(UTType.zip.identifier) { return true }
        if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) { return true }
        if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            return provider.suggestedName?.lowercased().hasSuffix(".txt") == true
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) { return false }
        return provider.hasItemConformingToTypeIdentifier(UTType.data.identifier)
    }

    /// Reads the file the system hands over and decides on it while the copy still exists. The file is mapped, not
    /// loaded, so a large export with media does not fill the extension's memory; only `_chat.txt` is unpacked.
    /// A file that is neither a zip nor text is not read at all: it is unreadable, unless words came with it.
    private static func decideFile(_ provider: NSItemProvider, text: String?) async -> ShareOffer {
        let suggested = provider.suggestedName
        guard let type = [UTType.zip, UTType.plainText]
            .first(where: { provider.hasItemConformingToTypeIdentifier($0.identifier) }) else {
            return ShareOffer.decide(text: text, fileName: suggested, fileData: Data([0]))
        }
        return await withCheckedContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                var name = suggested
                var data = Data()
                if let url {
                    if name?.isEmpty ?? true { name = url.lastPathComponent }
                    // A file that cannot be read stays empty: decide falls back to the words that came with it.
                    data = (try? Data(contentsOf: url, options: .alwaysMapped)) ?? Data()
                }
                // A text file is read as text only under a `.txt` name (ShareOffer); give it one when it has none.
                if type == .plainText, !(name?.lowercased().hasSuffix(".txt") ?? false) {
                    name = (name ?? "Shared chat") + ".txt"
                }
                continuation.resume(returning: ShareOffer.decide(text: text, fileName: name, fileData: data))
            }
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

/// The sheet: slate ground, one card with what was found and its buttons: "Add to ACE" for a line, "Let ACE read it"
/// for a chat or a long text (contract 4.26), "Cancel".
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
            case .chat(let title, _, let count, let lastDay, let lines):
                Text(title)
                    .textStyle(ShareStyle.title)
                    .foregroundStyle(ACEColor.ivory)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("share.title")
                Text("\(count) messages, last on \(lastDay)")
                    .textStyle(ACEType.body)
                    .foregroundStyle(ACEColor.secondary)
                    .accessibilityIdentifier("share.count")
                Text("ACE reads the last \(lines) messages and files what needs you. Numbers, emails and links are hidden from the assistant.")
                    .textStyle(ACEType.detail)
                    .foregroundStyle(ACEColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("share.detail")
                HStack(spacing: 10) {
                    Button("Let ACE read it") { model.read() }
                        .buttonStyle(SharePrimaryStyle())
                        .accessibilityIdentifier("share.read")
                    Button("Cancel") { model.close(false) }
                        .buttonStyle(ShareOutlineStyle())
                        .accessibilityIdentifier("share.cancel")
                }
            case .longText(let title, _):
                Text(title)
                    .textStyle(ShareStyle.title)
                    .foregroundStyle(ACEColor.ivory)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("share.title")
                Text("Add puts this line in Later. ACE can also read all of it and file what needs you. Numbers, emails and links are hidden from the assistant.")
                    .textStyle(ACEType.detail)
                    .foregroundStyle(ACEColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("share.detail")
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 10) {
                        Button("Let ACE read it") { model.read() }
                            .buttonStyle(SharePrimaryStyle())
                            .accessibilityIdentifier("share.read")
                        Button("Add to ACE") { model.add() }
                            .buttonStyle(ShareOutlineStyle())
                            .accessibilityIdentifier("share.add")
                    }
                    Button("Cancel") { model.close(false) }
                        .buttonStyle(ShareOutlineStyle())
                        .accessibilityIdentifier("share.cancel")
                }
            case .saved:
                note("Saved. ACE files it the next time you open it.")
                doneButton
            case .savedForReading:
                note("Saved. ACE reads it the next time you open it.")
                doneButton
            case .unreadable:
                note("ACE could not read that file.")
                closeButton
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

    private var doneButton: some View {
        Button("Done") { model.close(true) }
            .buttonStyle(SharePrimaryStyle())
            .accessibilityIdentifier("share.done")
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
