import ACEKit
import SwiftUI

/// The two tiles under the rows: Decisions (opens Brief) and To chase (opens People).
/// Count in Newsreader 44 / 300, label in tracked capitals, note in accent when flagged (else #B0AEA5).
struct TodayTilesView: View {
    let tiles: TodayPage.Tiles?
    let onDecisions: () -> Void
    let onChase: () -> Void

    var body: some View {
        HStack(spacing: TodayLayout.tileGap) {
            TodayTileView(tile: tiles?.decisions, label: "Decisions", action: onDecisions)
                .accessibilityIdentifier("today.tile.decisions")
            TodayTileView(tile: tiles?.chase, label: "To chase", action: onChase)
                .accessibilityIdentifier("today.tile.chase")
        }
    }
}

private struct TodayTileView: View {
    let tile: TodayPage.Tile?
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            CardContainer(padding: TodayLayout.tilePadding, shadow: false) {
                VStack(alignment: .leading, spacing: TodayLayout.tileInnerGap) {
                    Text(verbatim: tile.map { String($0.count) } ?? " ")
                        .textStyle(ACEType.tileCount)
                        .foregroundStyle(ACEColor.ivory)
                        .todayLineBox(ACEType.tileCount)
                    Text(label)
                        .textStyle(ACEType.labelWide)
                        .foregroundStyle(ACEColor.muted)
                        .lineLimit(1)
                    Text(verbatim: tile?.note ?? " ")
                        .textStyle(ACEType.detail)
                        .foregroundStyle(tile?.noteAccent == true ? ACEColor.accent : ACEColor.secondary)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxHeight: .infinity, alignment: .top)
            .contentShape(Rectangle())
        }
        .buttonStyle(TodayCardPressStyle())
        .accessibilityLabel(tile.map { "\(label), \($0.count). \($0.note)" } ?? label)
    }
}

/// "Day changed" with "Keep one, move the rest": a 52 pt transparent row with the #73726C border.
struct TodayDayChangedRow: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack {
                Text("Day changed")
                    .textStyle(TodayType.footer)
                    .foregroundStyle(ACEColor.ivory)
                Spacer(minLength: 12)
                Text("Keep one, move the rest")
                    .textStyle(ACEType.detail)
                    .foregroundStyle(ACEColor.muted)
            }
            .lineLimit(1)
            .padding(.horizontal, TodayLayout.footerSidePadding)
            .frame(maxWidth: .infinity)
            .frame(height: TodayLayout.dayChangedHeight)
            .overlay {
                RoundedRectangle(cornerRadius: ACEMetrics.cardRadius, style: .continuous)
                    .strokeBorder(ACEColor.outline, lineWidth: 1)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(TodayCardPressStyle())
        .accessibilityIdentifier("today.dayChanged")
        .accessibilityLabel("Day changed")
        .accessibilityHint("Keep one, move the rest")
    }
}

/// Pick mode's "Cancel": the Day changed row's frame, centred label.
struct TodayCancelRow: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text("Cancel")
                .textStyle(TodayType.footer)
                .foregroundStyle(ACEColor.ivory)
                .frame(maxWidth: .infinity)
                .frame(height: TodayLayout.dayChangedHeight)
                .overlay {
                    RoundedRectangle(cornerRadius: ACEMetrics.cardRadius, style: .continuous)
                        .strokeBorder(ACEColor.outline, lineWidth: 1)
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(TodayCardPressStyle())
        .accessibilityIdentifier("today.cancel")
        .accessibilityLabel("Cancel")
    }
}

/// The closed banner: "All three done. The day is closed." in Newsreader 18 on a faint accent fill,
/// accent border at 0.6 and a soft accent glow.
struct TodayClosedBanner: View {
    let text: String

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: ACEMetrics.cardRadius, style: .continuous)
        Text(verbatim: text)
            .textStyle(ACEType.banner)
            .foregroundStyle(ACEColor.ivory)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, TodayLayout.footerSidePadding)
            .frame(maxWidth: .infinity)
            .frame(height: TodayLayout.bannerHeight)
            .background {
                // CSS draws an outer box-shadow only outside the box, so the translucent fill does not pick it
                // up: draw the glow from an opaque copy, then cut the box out of it.
                ZStack {
                    shape.fill(Color.black)
                        .shadow(color: ACEColor.accentGlow(TodayLayout.bannerGlowAlpha),
                                radius: TodayLayout.bannerGlowRadius)
                    shape.fill(Color.black).blendMode(.destinationOut)
                }
                .compositingGroup()
                shape.fill(ACEColor.accentGlow(TodayLayout.bannerFillAlpha))
            }
            .overlay { shape.strokeBorder(ACEColor.accentGlow(TodayLayout.bannerBorderAlpha), lineWidth: 1) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(text)
            .accessibilityIdentifier("today.closed")
    }
}

/// A quiet press for card-sized buttons.
struct TodayCardPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.72 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
