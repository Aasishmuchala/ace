import ACEKit
import SwiftUI

/// The design's two button looks. Primary: ivory fill, ground-colour ink, Inter 14 weight 500.
/// Outline: transparent, 1 pt #73726C border, ivory ink, Inter 14. Both 44 high, radius 8.
struct ACEButtonStyle: ButtonStyle {
    enum Kind { case primary, outline }

    var kind: Kind
    var height: CGFloat = ACEMetrics.tapTarget

    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: ACEMetrics.buttonRadius, style: .continuous)
        configuration.label
            .textStyle(kind == .primary ? ACEType.buttonPrimary : ACEType.button)
            .lineLimit(1)
            .foregroundStyle(kind == .primary ? ACEColor.ground : ACEColor.ivory)
            .frame(minHeight: height)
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
        .buttonStyle(ACEButtonStyle(kind: .init(button.style)))
        .disabled(disabled || model.busyButtonIDs.contains(button.id))
        .accessibilityIdentifier("button.\(button.id)")
        .accessibilityLabel(accessibilityText)
    }

    @ViewBuilder private var label: some View {
        let iconOnly = button.label.isEmpty && button.icon != nil
        HStack(spacing: 8) {
            if button.icon == .send {
                SendGlyph().glyph(size: 16)
            }
            if !button.label.isEmpty {
                Text(button.label)
            }
        }
        .padding(.horizontal, iconOnly ? 0 : (width == .hug ? 14 : 0))
        .frame(width: iconOnly ? ACEMetrics.tapTarget : fixedWidth)
        .frame(maxWidth: width == .fill ? .infinity : nil)
    }

    private var fixedWidth: CGFloat? {
        if case .fixed(let w) = width { return w }
        return nil
    }

    private var accessibilityText: Text {
        if !button.label.isEmpty { return Text(button.label) }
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
