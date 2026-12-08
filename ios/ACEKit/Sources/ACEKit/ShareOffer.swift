import Foundation

/// What Share to ACE offers for what the Share sheet handed over. Pure: no I/O.
public enum ShareOffer: Sendable, Hashable {
    /// A WhatsApp chat (zip, `.txt` or pasted text): the last messages, formatted, ready to hand to the assistant.
    case chat(title: String, text: String, count: Int, lastDay: WhatsAppExport.Day)
    /// Plain text longer than `ShareOffer.longTextLimit` characters.
    case longText(title: String, text: String)
    /// Short text: one line to file, as before.
    case item(title: String)
    /// A file (or nothing) that is none of these.
    case unreadable

    public static let longTextLimit = 280
    public static let maxText = 12000
    public static let maxTitle = 80
    /// A file bigger than this is not read as text.
    static let maxTextFile = ZipEntryReader.maxUnpacked

    public static func decide(text: String?, fileName: String?, fileData: Data?) -> ShareOffer {
        if let data = fileData {
            if let offer = fromFile(data, fileName: fileName) { return offer }
            // A file that is none of these; the text that came with it may still be usable.
            return fromText(text, fileName: fileName) ?? .unreadable
        }
        return fromText(text, fileName: fileName) ?? .unreadable
    }

    private static func fromFile(_ data: Data, fileName: String?) -> ShareOffer? {
        guard !data.isEmpty else { return nil }
        let lower = fileName?.lowercased() ?? ""
        let isZip = data.starts(with: [0x50, 0x4B]) && (lower.hasSuffix(".zip") || data.starts(with: [0x50, 0x4B, 0x03, 0x04]))
        let content: String?
        if isZip {
            content = ZipEntryReader.text(in: data)
        } else if lower.hasSuffix(".txt"), data.count <= maxTextFile {
            content = String(data: data, encoding: .utf8)
        } else {
            content = nil
        }
        guard let content else { return nil }
        if let chat = WhatsAppExport.parse(content) { return offer(chat, fileName: fileName) }
        // A text file that is not a chat is plain text.
        if !isZip { return plain(content, fileOnly: true) }
        return nil
    }

    private static func fromText(_ text: String?, fileName: String?) -> ShareOffer? {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        if let chat = WhatsAppExport.parse(text) { return offer(chat, fileName: fileName) }
        return plain(text)
    }

    /// `fileOnly`: a short text file is not a thing to file as one line, so it gives nil.
    private static func plain(_ text: String, fileOnly: Bool = false) -> ShareOffer? {
        guard let title = ShareText.title(text: text, url: nil) else { return nil }
        if text.count > longTextLimit {
            return .longText(title: title, text: String(text.prefix(maxText)))
        }
        return fileOnly ? nil : .item(title: title)
    }

    private static func offer(_ chat: WhatsAppExport.Chat, fileName: String?) -> ShareOffer {
        .chat(title: chatTitle(fileName), text: chat.formatted(), count: chat.count, lastDay: chat.lastDay)
    }

    /// The file name without "WhatsApp Chat - " and its ending, cut to 80; else "Shared chat".
    static func chatTitle(_ fileName: String?) -> String {
        let fallback = "Shared chat"
        guard var name = fileName?.trimmingCharacters(in: .whitespacesAndNewlines) else { return fallback }
        if let slash = name.lastIndex(of: "/") { name = String(name[name.index(after: slash)...]) }
        for ending in [".zip", ".txt"] where name.lowercased().hasSuffix(ending) {
            name = String(name.dropLast(ending.count))
            break
        }
        if name.hasPrefix("WhatsApp Chat - ") { name = String(name.dropFirst("WhatsApp Chat - ".count)) }
        name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if name.isEmpty || name == "_chat" { return fallback }
        return ShareText.clip(name, maxTitle)
    }
}
