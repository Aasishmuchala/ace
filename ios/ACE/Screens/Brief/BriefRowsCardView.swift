import ACEKit
import SwiftUI

/// The Decide / Chase card: one card, rows 14 / 16 padded, divided by an inset 1 pt line. Each row is the label
/// with its accent detail over the title (5 apart), and the buttons on the right: Yes / No 52 wide and 6 apart,
/// or the WhatsApp button hugging its label with the send icon.
struct BriefRowsCardView: View {
    let rows: [BriefRow]

    var body: some View {
        CardContainer(padding: .all(BriefCard.border)) {
            VStack(spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                    if index > 0 {
                        CardDivider().padding(.horizontal, ACEMetrics.cardPadding)
                    }
                    BriefRowView(row: row)
                        .transition(.opacity)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("brief.rows")
    }
}

private struct BriefRowView: View {
    let row: BriefRow

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                LabelWithDetail(label: row.label, detail: row.labelDetail, accent: row.detailAccent)
                BriefRowTitle(text: row.title)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            ActionButtonRow(buttons: row.buttons, width: row.kind == .decide ? .fixed(52) : .hug, spacing: 6)
                .fixedSize()
        }
        .frame(minHeight: ACEMetrics.tapTarget)
        .padding(.vertical, 14)
        .padding(.horizontal, ACEMetrics.cardPadding)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("brief.row.\(row.itemID)")
    }
}

/// Items that slipped three times. No design file draws them: built from the rows card's parts (label over title),
/// with the three buttons sharing a row under the title, since they do not fit beside it.
struct BriefChoicesCardView: View {
    let choices: [ChoiceRow]

    var body: some View {
        CardContainer(padding: .all(BriefCard.border)) {
            VStack(spacing: 0) {
                ForEach(Array(choices.enumerated()), id: \.element.id) { index, choice in
                    if index > 0 {
                        CardDivider().padding(.horizontal, ACEMetrics.cardPadding)
                    }
                    VStack(alignment: .leading, spacing: 12) {
                        VStack(alignment: .leading, spacing: 5) {
                            LabelWithDetail(label: choice.label, detail: "", accent: false)
                            BriefRowTitle(text: choice.title)
                        }
                        ActionButtonRow(buttons: choice.buttons, width: .fill, spacing: 8)
                    }
                    .padding(.vertical, 14)
                    .padding(.horizontal, ACEMetrics.cardPadding)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("brief.choice.\(choice.itemID)")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("brief.choices")
    }
}

/// The evening close card. No design file draws it: the day card's head (small label, then the line in the
/// day-card line style) over rows like the Decide / Chase card, each title with its buttons on the right.
struct BriefCloseCardView: View {
    let close: CloseCard

    var body: some View {
        CardContainer(padding: .all(BriefCard.border)) {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 12) {
                    SmallLabel(close.label)
                    Text(verbatim: close.line)
                        .textStyle(ACEType.line)
                        .foregroundStyle(ACEColor.lineText)
                        .briefLineBox(ACEType.line)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.top, ACEMetrics.cardPadding)
                .padding(.bottom, 2)
                .padding(.horizontal, ACEMetrics.cardPadding)

                ForEach(Array(close.rows.enumerated()), id: \.element.id) { index, row in
                    if index > 0 {
                        CardDivider().padding(.horizontal, ACEMetrics.cardPadding)
                    }
                    HStack(alignment: .center, spacing: 12) {
                        BriefRowTitle(text: row.title)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        ActionButtonRow(buttons: row.buttons, width: .hug, spacing: 6)
                            .fixedSize()
                    }
                    .padding(.vertical, 14)
                    .padding(.horizontal, ACEMetrics.cardPadding)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("brief.close.\(row.itemID)")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("brief.close")
    }
}

/// Nothing to decide, chase or choose: the rows card's place keeps a quiet, borderless-looking card
/// (transparent, #262624 border, no shadow) with one dim line, so the screen keeps its shape.
struct BriefEmptyRowsView: View {
    var body: some View {
        CardContainer(padding: .vh(14 + BriefCard.border, ACEMetrics.cardPadding + BriefCard.border), fill: .clear, border: ACEColor.doneLine,
                      shadow: false) {
            Text(verbatim: "Nothing to decide or chase.")
                .textStyle(ACEType.rowTitle)
                .foregroundStyle(ACEColor.dim)
                .frame(minHeight: ACEMetrics.tapTarget)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("brief.rows.empty")
    }
}

/// Row title: Manrope 16, -0.01em, ivory; wraps to two lines at most.
struct BriefRowTitle: View {
    let text: String

    var body: some View {
        Text(verbatim: text)
            .textStyle(ACEType.rowTitle)
            .foregroundStyle(ACEColor.ivory)
            .lineLimit(2)
            .fixedSize(horizontal: false, vertical: true)
    }
}
