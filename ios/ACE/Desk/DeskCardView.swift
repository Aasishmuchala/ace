import ACEKit
import SwiftUI
import UIKit

/// The "Your desk" card on Brief (`state.brief.desk`, 4.12). No design file draws it: the head is the "Your day"
/// card's (padding 16, 12 between parts: the small tracked label, the two-part line with the accent part first),
/// then the four stats in one row (the number in Newsreader as Today's row numbers, the People count caption
/// under it, accent when flagged; spread edge to edge), the deadline rows (label dim on the left, value on the right, accent when
/// flagged), `more_label` dim, and the connect button beside the server's buttons as the day card's button row.
/// Suggestions follow as rows of the Decide / Chase card (label with accent detail over the title, `sub` dim,
/// Add / Skip 52 wide on the right), then `source` in the thread's source-line capitals.
///
/// The connect button belongs to the card (it opens the connect sheet); every server button goes through
/// `AppModel.run`.
struct DeskCardView: View {
    let desk: DeskCard

    @State private var isConnectPresented = false

    var body: some View {
        CardContainer(padding: .all(0)) {
            VStack(alignment: .leading, spacing: 0) {
                head
                    .padding(ACEMetrics.cardPadding)

                ForEach(desk.suggestions) { suggestion in
                    CardDivider().padding(.horizontal, ACEMetrics.cardPadding)
                    DeskSuggestionRow(suggestion: suggestion)
                        .transition(.opacity)
                }

                if let source = desk.source, !desk.suggestions.isEmpty {
                    CardDivider().padding(.horizontal, ACEMetrics.cardPadding)
                    sourceLine(source)
                        .padding(.vertical, 14)
                        .padding(.horizontal, ACEMetrics.cardPadding)
                }
            }
        }
        .animation(.easeOut(duration: 0.22), value: desk.suggestions.map(\.ref))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("brief.desk")
        .sheet(isPresented: $isConnectPresented) {
            DeskConnectSheet()
        }
    }

    private var head: some View {
        VStack(alignment: .leading, spacing: 12) {
            SmallLabel(desk.label)
                .accessibilityIdentifier("brief.desk.label")

            if !desk.lineAccent.isEmpty || !desk.lineRest.isEmpty {
                SplitLine(accent: desk.lineAccent, rest: desk.lineRest)
                    .briefLineBox(ACEType.line)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(desk.lineAccent.isEmpty ? desk.lineRest
                        : desk.lineRest.isEmpty ? desk.lineAccent : desk.lineAccent + " " + desk.lineRest)
                    .accessibilityIdentifier("brief.desk.line")
            }

            if !desk.stats.isEmpty {
                DeskStatsRow(stats: desk.stats)
                    .padding(.top, 2)
            }

            if !desk.rows.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(desk.rows.enumerated()), id: \.offset) { _, row in
                        DeskDeadlineRow(row: row)
                    }
                }
            }

            if let more = desk.moreLabel {
                Text(verbatim: more)
                    .textStyle(ACEType.detail)
                    .foregroundStyle(ACEColor.dim)
                    .accessibilityIdentifier("brief.desk.more")
            }

            if desk.connectLabel != nil || !desk.buttons.isEmpty {
                HStack(spacing: 8) {
                    if let connect = desk.connectLabel {
                        Button { isConnectPresented = true } label: {
                            Text(verbatim: connect).frame(maxWidth: .infinity)
                        }
                        .buttonStyle(ACEButtonStyle(kind: .primary, sidePadding: 0))
                        .accessibilityIdentifier("brief.desk.connect")
                    }
                    ActionButtonRow(buttons: desk.buttons, width: .fill, spacing: 8)
                }
            }

            if let source = desk.source, desk.suggestions.isEmpty {
                sourceLine(source)
            }
        }
    }

    private func sourceLine(_ text: String) -> some View {
        Text(verbatim: text)
            .textStyle(ACEType.labelWide)
            .foregroundStyle(ACEColor.muted)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("brief.desk.source")
    }
}

/// The four stats in one row, spread edge to edge as the day card's tick labels: each column just wide enough
/// for its caption on two lines at most ("Changes / open", "Invoices / to chase"), the space left shared between
/// the columns. The number sits over its caption.
private struct DeskStatsRow: View {
    let stats: [DeskCard.Stat]

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(Array(stats.enumerated()), id: \.offset) { index, stat in
                if index > 0 { Spacer(minLength: 12) }
                VStack(alignment: .leading, spacing: 6) {
                    Text(verbatim: stat.value)
                        .textStyle(ACEType.rowNumber)
                        .foregroundStyle(stat.accent ? ACEColor.accent : ACEColor.ivory)
                        .cssLineBox(ACEType.rowNumber)
                        .lineLimit(1)
                        .fixedSize()
                    Text(verbatim: stat.label)
                        .textStyle(ACEType.labelNarrow)
                        .foregroundStyle(ACEColor.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(width: Self.columnWidth(stat), alignment: .leading)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(stat.value + " " + stat.label)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("brief.desk.stats")
    }

    /// The narrowest width that holds the caption (in capitals, with the style's tracking) on two lines at most,
    /// breaking between words, plus two points for rounding.
    static func columnWidth(_ stat: DeskCard.Stat) -> CGFloat {
        let style = ACEType.labelNarrow
        let font = ACEFont.ctFont(style.family, size: style.size, weight: style.weight) as UIFont
        func width(_ words: ArraySlice<Substring>) -> CGFloat {
            NSAttributedString(string: words.joined(separator: " "),
                               attributes: [.font: font, .kern: style.tracking]).size().width
        }
        let words = stat.label.uppercased().split(separator: " ")
        var best = width(words[...])
        for cut in words.indices.dropFirst() {
            best = min(best, max(width(words[..<cut]), width(words[cut...])))
        }
        return ceil(max(best, 24)) + 2
    }
}

/// A deadline: the project dim on the left, "what · when" on the right (accent when late).
private struct DeskDeadlineRow: View {
    let row: DeskCard.Row

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(verbatim: row.label)
                .textStyle(ACEType.detail)
                .foregroundStyle(ACEColor.dim)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Text(verbatim: row.value)
                .textStyle(ACEType.detail)
                .foregroundStyle(row.accent ? ACEColor.accent : ACEColor.lineText)
                .multilineTextAlignment(.trailing)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// A suggestion, drawn as a row of the Decide / Chase card, with `sub` dim under the title.
private struct DeskSuggestionRow: View {
    let suggestion: DeskSuggestion

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                LabelWithDetail(label: suggestion.label, detail: suggestion.labelDetail,
                                accent: suggestion.detailAccent)
                BriefRowTitle(text: suggestion.title)
                if !suggestion.sub.isEmpty {
                    Text(verbatim: suggestion.sub)
                        .textStyle(ACEType.detail)
                        .foregroundStyle(ACEColor.dim)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            ActionButtonRow(buttons: suggestion.buttons, width: .fixed(52), spacing: 6)
                .fixedSize()
        }
        .frame(minHeight: ACEMetrics.tapTarget)
        .padding(.vertical, 14)
        .padding(.horizontal, ACEMetrics.cardPadding)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("brief.desk.suggestion.\(suggestion.ref)")
    }
}
