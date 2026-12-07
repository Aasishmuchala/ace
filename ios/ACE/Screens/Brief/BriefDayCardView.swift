import ACEKit
import SwiftUI

/// The "Your day" card: label and free figure on one baseline, the proportional bar, the four tick labels,
/// the two-part line, and the server's buttons (none or two, sharing the row). Padding 16, 12 between parts.
struct BriefDayCardView: View {
    let day: DayCard

    var body: some View {
        CardContainer(padding: .all(ACEMetrics.cardPadding + BriefCard.border)) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    SmallLabel("Your day")
                    Spacer(minLength: 0)
                    freeFigure
                }

                BriefDayBar(segments: day.segments)
                    .frame(height: 10)
                    .accessibilityHidden(true)

                HStack(spacing: 0) {
                    ForEach(Array(day.tickLabels.enumerated()), id: \.offset) { index, tick in
                        if index > 0 { Spacer(minLength: 0) }
                        Text(verbatim: tick)
                            .textStyle(ACEType.tick)
                            .foregroundStyle(ACEColor.muted)
                    }
                }
                .accessibilityHidden(true)

                SplitLine(accent: day.lineAccent, rest: day.lineRest)
                    .briefLineBox(ACEType.line)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(day.lineAccent.isEmpty ? day.lineRest : day.lineAccent + " " + day.lineRest)
                    .accessibilityIdentifier("brief.dayLine")

                if !day.buttons.isEmpty {
                    ActionButtonRow(buttons: day.buttons, width: .fill, spacing: 8)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("brief.day")
    }

    /// "1 h 40 m" (Manrope 300, 20, -0.02em) then " free" (Inter 12, #B0AEA5).
    private var freeFigure: some View {
        Text("\(Text(verbatim: day.freeLabel).styled(ACEType.figure))\(Text(verbatim: " free").styled(ACEType.caption).foregroundStyle(ACEColor.secondary))")
            .foregroundStyle(ACEColor.ivory)
            .lineLimit(1)
            .fixedSize()
            .accessibilityLabel(day.freeLabel + " free")
            .accessibilityIdentifier("brief.free")
    }
}

/// The day as one row of segments in proportion to their minutes, 3 apart, radius 2: busy #3D3D3A,
/// free accent with a 12 px glow (rgba(217,119,87,0.5)). Empty segments are left out.
struct BriefDayBar: View {
    let segments: [DayCard.Segment]
    var gap: CGFloat = 3

    var body: some View {
        let parts = segments.filter { $0.minutes > 0 }
        let total = CGFloat(parts.reduce(0) { $0 + $1.minutes })
        GeometryReader { proxy in
            let available = max(0, proxy.size.width - gap * CGFloat(max(parts.count - 1, 0)))
            HStack(spacing: gap) {
                ForEach(Array(parts.enumerated()), id: \.offset) { _, segment in
                    let shape = RoundedRectangle(cornerRadius: 2, style: .continuous)
                    shape
                        .fill(segment.free ? ACEColor.accent : ACEColor.busy)
                        .shadow(color: segment.free ? ACEColor.accentGlow(0.5) : .clear, radius: 6)
                        .frame(width: total > 0 ? available * CGFloat(segment.minutes) / total : 0)
                }
            }
            .frame(width: proxy.size.width, height: proxy.size.height, alignment: .leading)
        }
    }
}
