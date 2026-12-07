import ACEKit
import SwiftUI

/// The design's two button looks. Primary: ivory fill, ground-colour ink, Inter 14 weight 500.
/// Outline: transparent, 1 pt #73726C border, ivory ink, Inter 14. Both 44 high, radius 8, and at least 44 wide.
/// The label gets the design's `padding: 0 14px`, so a plain `Button("Keep")` hugs its word; a label that fills
/// (`.frame(maxWidth: .infinity)`) or a fixed-width button (Yes / No, 52) passes `sidePadding: 0`. An outline
/// button's 1 pt border comes on top of the padding, as the browser draws it (a hugging outline button is
/// 2 pt wider than a primary one with the same word).
struct ACEButtonStyle: ButtonStyle {
    enum Kind { case primary, outline }

    var kind: Kind
    var height: CGFloat = ACEMetrics.tapTarget
    var sidePadding: CGFloat = ACEButtonStyle.labelSidePadding

    /// The design's button side padding.
    static let labelSidePadding: CGFloat = 14

    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: ACEMetrics.buttonRadius, style: .continuous)
        configuration.label
            .textStyle(kind == .primary ? ACEType.buttonPrimary : ACEType.button)
            .lineLimit(1)
            .foregroundStyle(kind == .primary ? ACEColor.ground : ACEColor.ivory)
            .padding(.horizontal, sidePadding > 0 && kind == .outline ? sidePadding + 1 : sidePadding)
            .frame(minWidth: ACEMetrics.tapTarget, minHeight: height)
            .background {
                if kind == .primary { shape.fill(ACEColor.ivory) }
            }
            .overlay {
                if kind == .outline { shape.strokeBorder(ACEColor.outline, lineWidth: 1) }
            }
            .contentShape(shape)
            .opacity(isEnabled ? (configuration.isPressed ? 0.72 : 1) : 0.4)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

extension ACEButtonStyle.Kind {
    init(_ style: ACEButton.Style) {
        self = style == .primary ? .primary : .outline
    }
}

/// How wide an `ActionButton` is: share the row (`flex: 1`), a fixed width (Yes / No are 52),
/// or hug its label with 14 pt side padding.
enum ButtonWidth: Sendable, Hashable {
    case fill
    case fixed(CGFloat)
    case hug
}

/// Draws a server `Button` and runs it through `AppModel.run`. Disabled while its call is in flight.
/// A button with an empty label and the send icon draws as the 44 x 44 icon square (People's chase button).
struct ActionButton: View {
    @Environment(AppModel.self) private var model

    let button: ACEButton
    var width: ButtonWidth = .hug
    /// The send glyph's size: 16 beside a label (Brief's WhatsApp), 18 alone in the square (People).
    var iconSize: CGFloat = 16
    /// What VoiceOver says when the server's label is empty (an icon-only button); the screen knows whom it is for.
    var iconOnlyLabel: String? = nil
    /// Extra disabling by the screen (e.g. a thread block whose buttons were used).
    var disabled = false
    /// Called after the action finished, with whether it went through.
    var onFinish: (@MainActor (Bool) -> Void)? = nil

    var body: some View {
        Button {
            Task {
                let ok = await model.run(button)
                onFinish?(ok)
            }
        } label: {
            label
        }
        .buttonStyle(ACEButtonStyle(kind: .init(button.style), sidePadding: width == .hug && !iconOnly ? ACEButtonStyle.labelSidePadding : 0))
        .disabled(disabled || model.busyButtonIDs.contains(button.id))
        .accessibilityIdentifier("button.\(button.id)")
        .accessibilityLabel(accessibilityText)
    }

    private var iconOnly: Bool { button.label.isEmpty && button.icon != nil }

    @ViewBuilder private var label: some View {
        HStack(spacing: 8) {
            if button.icon == .send {
                SendGlyph().glyph(size: iconSize)
            }
            if !button.label.isEmpty {
                Text(verbatim: button.label)
            }
        }
        .frame(width: iconOnly ? ACEMetrics.tapTarget : fixedWidth)
        .frame(maxWidth: width == .fill ? .infinity : nil)
    }

    private var fixedWidth: CGFloat? {
        if case .fixed(let w) = width { return w }
        return nil
    }

    private var accessibilityText: Text {
        if !button.label.isEmpty { return Text(verbatim: button.label) }
        if let iconOnlyLabel { return Text(verbatim: iconOnlyLabel) }
        if case .openURL = button.action { return Text("Open a WhatsApp reminder") }
        return Text("Send")
    }
}

/// A row of server buttons with the design's gap (8 between `fill` buttons in a card, 6 elsewhere).
struct ActionButtonRow: View {
    let buttons: [ACEButton]
    var width: ButtonWidth = .hug
    var spacing: CGFloat = 8
    var disabled = false
    var onFinish: (@MainActor (Bool) -> Void)? = nil

    var body: some View {
        HStack(spacing: spacing) {
            ForEach(buttons) { b in
                ActionButton(button: b, width: width, disabled: disabled, onFinish: onFinish)
            }
        }
    }
}
