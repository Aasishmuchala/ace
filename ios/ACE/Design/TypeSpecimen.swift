import CoreText
import SwiftUI

/// A proof sheet for the tokens: Newsreader at weights 300, 350 and 400 (with the `wght` and `opsz` values
/// CoreText actually applied), the type styles, colours and the shared components.
/// Shown instead of the shell when launched with `-ACESpecimen` (`scripts/shots.sh specimen`).
struct TypeSpecimen: View {
    private let swatches: [(String, Color)] = [
        ("141413", ACEColor.ground), ("1A1918", ACEColor.card), ("30302E", ACEColor.line),
        ("FAF9F5", ACEColor.ivory), ("B0AEA5", ACEColor.secondary), ("9C9A92", ACEColor.muted),
        ("87867F", ACEColor.dim), ("D97757", ACEColor.accent), ("73726C", ACEColor.outline),
        ("3D3D3A", ACEColor.busy), ("DEDCD1", ACEColor.lineText), ("E8E6DC", ACEColor.assistantText),
        ("4D4C48", ACEColor.avatarRing), ("262624", ACEColor.doneLine),
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                SmallLabel("Newsreader wght 300 / 350 / 400")
                ForEach([CGFloat(300), 350, 400], id: \.self) { weight in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("Three 37")
                            .font(ACEFont.newsreader(42, weight: weight, lining: true))
                        Text(axes(weight: weight))
                            .textStyle(ACEType.detail)
                            .foregroundStyle(ACEColor.muted)
                    }
                    .accessibilityIdentifier("specimen.newsreader.\(Int(weight))")
                }
                HStack(alignment: .firstTextBaseline, spacing: 14) {
                    Text("3").textStyle(ACEType.count)
                    Text("need you\ntoday").textStyle(ACEType.countCaption)
                }
                Text("Three things.").textStyle(ACEType.title)
                SmallLabel("Manrope 300 / 400 / 500")
                HStack(spacing: 14) {
                    Text("1 h 40 m").font(ACEFont.manrope(20, weight: 300))
                    Text("1 h 40 m").font(ACEFont.manrope(20, weight: 400))
                    Text("1 h 40 m").font(ACEFont.manrope(20, weight: 500))
                }
                SmallLabel("Inter 400 / 500")
                HStack(spacing: 14) {
                    Text("Two wait on your yes.").font(ACEFont.inter(15, weight: 400))
                    Text("Move it").font(ACEFont.inter(15, weight: 500))
                }
                LabelWithDetail(label: "Decide", detail: "3 days", accent: true)
                SplitLine(accent: "Three need 3 h.", rest: "Move the bank call?")
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 7), spacing: 6) {
                    ForEach(swatches, id: \.0) { name, color in
                        VStack(spacing: 2) {
                            RoundedRectangle(cornerRadius: 4).fill(color).frame(height: 22)
                                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(ACEColor.line))
                            Text(name).font(ACEFont.inter(8)).foregroundStyle(ACEColor.muted)
                        }
                    }
                }
                HStack(spacing: 8) {
                    Button {} label: { Text("Move it").frame(maxWidth: .infinity) }
                        .buttonStyle(ACEButtonStyle(kind: .primary, sidePadding: 0))
                    Button {} label: { Text("Keep").frame(maxWidth: .infinity) }
                        .buttonStyle(ACEButtonStyle(kind: .outline, sidePadding: 0))
                }
                ComposerBar {}
            }
            .padding(.horizontal, ACEMetrics.screenSide)
            .padding(.top, ACEMetrics.screenTop)
            .foregroundStyle(ACEColor.ivory)
        }
        .background { GlowBackground(glow: .brief) }
    }

    private func axes(weight: CGFloat) -> String {
        let font = ACEFont.ctFont(.newsreader, size: 42, weight: weight, lining: true)
        let w = ACEFont.appliedAxis(font, .wght).map { String(Int($0)) } ?? "?"
        let o = ACEFont.appliedAxis(font, .opsz).map { String(Int($0)) } ?? "?"
        return "wght \(w) · opsz \(o)"
    }
}
