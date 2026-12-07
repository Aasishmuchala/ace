import ACEKit
import SwiftUI

/// Small tracked capitals (Inter 11, 0.22em, #9C9A92): "Your day", "Owes you", the header's right label.
struct SmallLabel: View {
    let text: String
    var color: Color = ACEColor.muted
    var style: TextStyle = ACEType.label

    init(_ text: String, color: Color = ACEColor.muted, style: TextStyle = ACEType.label) {
        self.text = text
        self.color = color
        self.style = style
    }

    var body: some View {
        Text(text)
            .textStyle(style)
            .foregroundStyle(color)
            .lineLimit(1)
    }
}

/// "Decide · 3 days": a small label with a detail after " · ", the detail in accent when flagged.
struct LabelWithDetail: View {
    let label: String
    let detail: String
    var accent: Bool

    var body: some View {
        let parts = detail.isEmpty
            ? Text(verbatim: label)
            : Text("\(Text(verbatim: label + " · "))\(Text(verbatim: detail).foregroundStyle(accent ? ACEColor.accent : ACEColor.muted))")
        parts
            .textStyle(ACEType.label)
            .foregroundStyle(ACEColor.muted)
            .lineLimit(1)
    }
}

/// Server text with `==word==` accent markers, drawn as one `Text` (wraps naturally).
struct AccentTextView: View {
    let text: String
    var style: TextStyle = ACEType.message
    var color: Color = ACEColor.assistantText

    var body: some View {
        AccentTextView.text(text, color: color)
            .textStyle(style)
            .foregroundStyle(color)
            .fixedSize(horizontal: false, vertical: true)
    }

    static func text(_ text: String, color: Color) -> Text {
        AccentText.runs(text).reduce(Text(verbatim: "")) { result, run in
            Text("\(result)\(Text(verbatim: run.text).foregroundStyle(run.accent ? ACEColor.accent : color))")
        }
    }
}

/// Two-part line: the accent part first, then the rest ("Three need 3 h. Move the bank call?").
struct SplitLine: View {
    let accent: String
    let rest: String
    var style: TextStyle = ACEType.line
    var color: Color = ACEColor.lineText

    var body: some View {
        let joined: Text = accent.isEmpty
            ? Text(verbatim: rest)
            : Text("\(Text(verbatim: accent).foregroundStyle(ACEColor.accent))\(Text(verbatim: rest.isEmpty ? "" : " " + rest))")
        joined
            .textStyle(style)
            .foregroundStyle(color)
            .fixedSize(horizontal: false, vertical: true)
    }
}
