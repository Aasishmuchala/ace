import ACEKit
import SwiftUI
import UIKit

// The thread's message renderer (design/Thread.dc.html): his words as bubbles on the right, ACE's replies on the
// left under the small "ACE" mark, with their blocks in order.

/// Places one view at the leading or trailing edge, offering it at most `fraction` of the row's width plus `extra`
/// (the design's `max-width: 78%` / `88%` / `92%`; CSS applies it to the content box, so a bubble's padding and
/// border come on top). The view keeps its own (hugging) size.
struct FractionRow: Layout {
    var fraction: CGFloat
    var trailing: Bool
    var extra: CGFloat = 0

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let size = child.sizeThatFits(childProposal(proposal.width))
        guard let width = proposal.width, width.isFinite else { return size }
        return CGSize(width: width, height: size.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard let child = subviews.first else { return }
        let size = child.sizeThatFits(childProposal(bounds.width))
        let x = trailing ? bounds.maxX - size.width : bounds.minX
        child.place(at: CGPoint(x: x, y: bounds.minY), anchor: .topLeading, proposal: ProposedViewSize(size))
    }

    private func childProposal(_ width: CGFloat?) -> ProposedViewSize {
        guard let width, width.isFinite else { return ProposedViewSize(width: width, height: nil) }
        return ProposedViewSize(width: min(width, (width * fraction).rounded(.down) + extra), height: nil)
    }
}

/// One message in the thread.
struct MessageView: View {
    let message: Message
    var failed = false
    var onRetry: () -> Void = {}

    var body: some View {
        Group {
            switch message.role {
            case .user: UserBubble(text: message.text ?? "", failed: failed, onRetry: onRetry)
            case .assistant: AssistantMessageView(message: message)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("thread.message.\(message.id)")
    }
}

/// His message: right, text at most 78% wide (plus padding and border), #30302E with a 1 pt #3D3D3A border, corners 12/12/2/12,
/// padding 10 14 inside the border (CSS content-box), Inter 15 line-height 1.4 (21 pt line boxes).
/// A failed one shows "Not sent. Tap to retry." under it.
struct UserBubble: View {
    let text: String
    var failed = false
    var onRetry: () -> Void = {}

    static let shape = UnevenRoundedRectangle(topLeadingRadius: 12, bottomLeadingRadius: 12,
                                              bottomTrailingRadius: 2, topTrailingRadius: 12, style: .continuous)

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            FractionRow(fraction: 0.78, trailing: true, extra: 2 * 14 + 2) {
                BubbleText(text: text)
                    .padding(.vertical, 10 + ACEType.message.halfLeading)
                    .padding(.horizontal, 14)
                    .padding(1)
                    .background { Self.shape.fill(ACEColor.line) }
                    .overlay { Self.shape.strokeBorder(ACEColor.busy, lineWidth: 1) }
                    .opacity(failed ? 0.6 : 1)
                    .gesture(failed ? TapGesture().onEnded(onRetry) : nil)
            }
            if failed {
                Button(action: onRetry) {
                    Text("Not sent. Tap to retry.")
                        .textStyle(ACEType.detail)
                        .foregroundStyle(ACEColor.accent)
                        // A 44 pt tap target without moving the layout.
                        .padding(.vertical, 14)
                        .contentShape(Rectangle())
                        .padding(.vertical, -14)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("thread.retry")
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }
}

/// His words, laid out by UIKit so the line-break strategy can be turned off. SwiftUI's `Text` avoids a one-word
/// last line and would wrap "Arun sends the render farm quote by Thursday." before "by"; the design's browser
/// layout (and this label) fills each line first. Inter 15, ivory, line-height 1.4; hugs its longest line.
struct BubbleText: UIViewRepresentable {
    let text: String
    var style: TextStyle = ACEType.message

    func makeUIView(context: Context) -> UILabel {
        let label = Label()
        label.numberOfLines = 0
        label.lineBreakMode = .byWordWrapping
        label.lineBreakStrategy = []
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return label
    }

    func updateUIView(_ label: UILabel, context: Context) {
        label.attributedText = attributed
    }

    /// Draws every line even when SwiftUI's frame is the exact (unrounded) text height, which is a fraction under
    /// what `UILabel` rounds up to; a plain label would drop the last line there.
    private final class Label: UILabel {
        override func drawText(in rect: CGRect) {
            let needed = textRect(forBounds: CGRect(x: rect.minX, y: rect.minY, width: rect.width,
                                                    height: .greatestFiniteMagnitude),
                                  limitedToNumberOfLines: 0)
            super.drawText(in: CGRect(x: rect.minX, y: rect.minY, width: rect.width,
                                      height: max(rect.height, needed.height)))
        }
    }

    private var attributed: NSAttributedString {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = style.lineSpacing
        paragraph.lineBreakMode = .byWordWrapping
        paragraph.lineBreakStrategy = []
        var attributes: [NSAttributedString.Key: Any] = [
            .font: ACEFont.ctFont(style.family, size: style.size, weight: style.weight) as UIFont,
            .foregroundColor: UIColor(ACEColor.ivory),
            .paragraphStyle: paragraph,
        ]
        // An explicit kern of 0 would switch off the font's pair kerning ("y." would gap); set it only when tracked.
        if style.tracking != 0 { attributes[.kern] = style.tracking }
        return NSAttributedString(string: text, attributes: attributes)
    }

    /// CSS shrink-to-fit: one line hugs its words; text that wraps takes the whole offered width, as the design's
    /// bubbles do (a wrapped bubble is exactly `max-width` wide). Heights are not rounded up, so a two-line bubble
    /// is the design's 64, not 65.
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UILabel, context: Context) -> CGSize? {
        let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? .greatestFiniteMagnitude
        let options: NSStringDrawingOptions = [.usesLineFragmentOrigin]
        let text = attributed
        let wrapped = text.boundingRect(with: CGSize(width: width, height: .greatestFiniteMagnitude),
                                        options: options, context: nil)
        let oneLine = text.boundingRect(with: CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude),
                                        options: options, context: nil)
        let fitted = oneLine.width > width ? width : min(oneLine.width.rounded(.up), width)
        return CGSize(width: fitted, height: wrapped.height)
    }
}

/// The small "ACE" over assistant messages: Manrope 500, 11, 0.4em, #9C9A92.
struct AssistantMark: View {
    var body: some View {
        Text(verbatim: "ACE")
            .textStyle(ACEType.assistantMark)
            .foregroundStyle(ACEColor.muted)
            .accessibilityLabel("ACE")
    }
}

/// The quiet pulsing "ACE" while a reply is on its way.
struct AwaitingMark: View {
    @State private var bright = false

    var body: some View {
        AssistantMark()
            .opacity(bright ? 1 : 0.3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .onAppear {
                withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) { bright = true }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("ACE is replying")
            .accessibilityIdentifier("thread.awaiting")
    }
}

/// ACE's message: left, the mark then the blocks, 6 apart. At most 92% wide when it carries buttons, else 88%.
struct AssistantMessageView: View {
    let message: Message

    /// The design's gap between the mark and the blocks, and between blocks.
    static let blockGap: CGFloat = 6
    /// Between two consecutive source lines.
    static let sourceLineGap: CGFloat = 2

    private var hasButtons: Bool {
        message.blocks.contains { if case .buttons = $0 { true } else { false } }
    }

    var body: some View {
        FractionRow(fraction: hasButtons ? 0.92 : 0.88, trailing: false) {
            VStack(alignment: .leading, spacing: Self.blockGap) {
                AssistantMark()
                ForEach(Array(message.blocks.enumerated()), id: \.offset) { index, block in
                    BlockView(block: block, key: "\(message.id)#\(index)", message: message.id)
                        // A second source line right after another (items, then desk) joins it as one two-line
                        // footnote: 2 apart instead of the 6 between blocks.
                        .padding(.top, index > 0 && block.isSource && message.blocks[index - 1].isSource
                                 ? Self.sourceLineGap - Self.blockGap : 0)
                }
            }
        }
    }
}

private extension Block {
    var isSource: Bool { if case .source = self { true } else { false } }
}

/// One block of an assistant message.
struct BlockView: View {
    let block: Block
    /// Identifies the block (message id and index), to remember that its buttons were used.
    let key: String
    /// The id of the message the block sits in, for its device cards.
    var message = ""

    var body: some View {
        switch block {
        case .text(let text):
            // Inter 15, line-height 1.4: 21 pt line boxes, as the design's divs.
            AccentTextView(text: text)
                .cssLineBox(ACEType.message)
        case .headline(let text):
            // Newsreader 26, 400, line-height 1.14, ivory; "\n" splits the two lines.
            Text(verbatim: text)
                .textStyle(ACEType.headline)
                .foregroundStyle(ACEColor.ivory)
                .fixedSize(horizontal: false, vertical: true)
                .cssLineBox(ACEType.headline)
                .accessibilityAddTraits(.isHeader)
        case .rows(let rows):
            BlockRowsView(rows: rows)
                .padding(.top, 4)
        case .buttons(let buttons):
            BlockButtonsView(buttons: buttons, key: key, message: message)
                .padding(.top, 4)
        case .source(let text):
            Text(verbatim: text)
                .textStyle(ACEType.labelWide)
                .foregroundStyle(ACEColor.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// A `rows` block (not drawn in the design): label left in the message colour, value right in #9C9A92 (accent
/// when flagged), Inter 15, 1 pt #30302E rules between rows, in the design's list rhythm.
struct BlockRowsView: View {
    let rows: [Block.Row]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                if index > 0 { CardDivider() }
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    // The same priority as the value: the stack then serves the less flexible of the two first, so a
                    // short label keeps its width and a long value is cut, and a long label still wraps beside a
                    // short value. With the value alone on priority 1 a long value squeezed "Says" to one letter a line.
                    Text(verbatim: row.label)
                        .textStyle(ACEType.listRow)
                        .foregroundStyle(ACEColor.assistantText)
                        .fixedSize(horizontal: false, vertical: true)
                        .layoutPriority(1)
                    Spacer(minLength: 0)
                    if let value = row.value {
                        Text(verbatim: value)
                            .textStyle(ACEType.detail)
                            .foregroundStyle(row.accent ? ACEColor.accent : ACEColor.muted)
                            .lineLimit(1)
                            .layoutPriority(1)
                    }
                }
                .padding(.vertical, 10)
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// Which thread blocks had a `reply` or `op` button pressed (their buttons then stay disabled).
@MainActor
@Observable
final class UsedBlocks {
    /// One per app run, so leaving Thread and coming back keeps used buttons disabled.
    static let shared = UsedBlocks()

    private(set) var keys: Set<String> = []
    func use(_ key: String) { keys.insert(key) }
    func release(_ key: String) { keys.remove(key) }
}

/// A `buttons` block: 44 high, 6 apart, each hugging its label with 14 pt sides; primary ivory or outline.
/// Every press goes through `AppModel.run`. A `reply` or `op` press disables the block's buttons at once;
/// a failed op enables them again (a failed reply keeps them: the retry lives on its bubble). A device button's
/// outcome sentence (`AppModel.deviceNotes`) is drawn under the block, for this message's card only; once it
/// added its reminder or calendar block the button is off. A mail reply card that was sent
/// (`MailSentStore`) has its button off and "Sent." under it.
struct BlockButtonsView: View {
    @Environment(AppModel.self) private var model
    @Environment(UsedBlocks.self) private var used

    let buttons: [ACEButton]
    let key: String
    /// The id of the message the buttons sit in (the same in Thread and in voice mode).
    var message = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            row
            ForEach(buttons) { button in
                if let note = note(for: button) {
                    Text(verbatim: note)
                        .textStyle(ACEType.detail)
                        .foregroundStyle(ACEColor.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("thread.device.note.\(button.id)")
                }
            }
        }
    }

    private var row: some View {
        HStack(spacing: 6) {
            ForEach(buttons) { button in
                Button {
                    press(button)
                } label: {
                    HStack(spacing: 8) {
                        if button.icon == .send { SendGlyph().glyph(size: 16) }
                        if !button.label.isEmpty { Text(verbatim: button.label) }
                    }
                }
                .buttonStyle(ACEButtonStyle(kind: .init(button.style),
                                            sidePadding: button.label.isEmpty ? 0 : ACEButtonStyle.labelSidePadding))
                .disabled(used.keys.contains(key) || model.busyButtonIDs.contains(button.id)
                          || isSentReply(button)
                          || model.deviceNotes.isWritten(message: message, button: button.id))
                .accessibilityIdentifier("button.\(button.id)")
                .accessibilityLabel(button.label.isEmpty ? "Send" : button.label)
            }
        }
    }

    /// True for a mail reply card whose reply went out.
    private func isSentReply(_ button: ACEButton) -> Bool {
        if case .mailReply = button.action { MailSentStore.isSent(button.id) } else { false }
    }

    /// The sentence under a button: "Sent." for a sent reply card, else the device note.
    private func note(for button: ACEButton) -> String? {
        isSentReply(button) ? "Sent." : model.deviceNotes.note(message: message, button: button.id)
    }

    private func press(_ button: ACEButton) {
        let locks: Bool
        let isOp: Bool
        switch button.action {
        case .reply: locks = true; isOp = false
        case .op: locks = true; isOp = true
        case .openURL, .navigate, .device, .mailReply: locks = false; isOp = false
        }
        if locks { used.use(key) }
        Task {
            let ok = await model.run(button, in: message)
            if !ok, isOp { used.release(key) }
        }
    }
}
