import ACEKit
import SwiftUI

/// Brief (design/Main.dc.html), drawn only from `state.header` and `state.brief`.
///
/// Fixed at the top: the greeting, the big count with its two-line caption, and the summary. Below them one
/// scrolling region holds the "Your day" card, the choice rows, the close card and the Decide / Chase card
/// (pull down to refresh). The composer stays pinned above the nav and opens Thread.
/// Before the first load the same layout is drawn from a dim placeholder brief, never a spinner.
struct BriefScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let brief = model.state?.brief
        ScreenScaffold(.brief, headerLabel: model.state?.header.dateLabel ?? "") {
            VStack(spacing: 0) {
                Group {
                    if let brief {
                        BriefTopView(brief: brief)
                    } else {
                        BriefTopView(brief: .placeholder)
                            .briefPlaceholderLook()
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                ScrollView {
                    Group {
                        if let brief {
                            BriefCardsView(brief: brief)
                        } else {
                            BriefCardsView(brief: .placeholder)
                                .briefPlaceholderLook()
                        }
                    }
                    .padding(.top, 20)
                    .padding(.bottom, 16)
                    .padding(.horizontal, ACEMetrics.screenSide)
                }
                // Full width, so the cards' shadows are not cut at the sides; the content keeps the screen padding.
                .padding(.horizontal, -ACEMetrics.screenSide)
                .scrollIndicators(.hidden)
                .briefScrollFade()
                .refreshable { await model.load() }

                ComposerBar { model.openThread() }
            }
        }
    }
}

/// Greeting, the count with its caption, and the summary.
private struct BriefTopView: View {
    let brief: Brief

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SmallLabel(brief.greeting)
                .padding(.top, 30)
                .accessibilityIdentifier("brief.greeting")

            BriefCountView(count: brief.count, caption: brief.countCaption)
                .padding(.top, 6)

            Text(verbatim: brief.summary)
                .textStyle(ACEType.body)
                .foregroundStyle(ACEColor.secondary)
                .briefLineBox(ACEType.body)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 12)
                .accessibilityIdentifier("brief.summary")
        }
    }
}

/// The big count (Newsreader 104, 300, lining, line-height 0.86) with the caption beside it, 14 apart,
/// the caption's last line on the count's baseline, as the design's inline-block does.
private struct BriefCountView: View {
    let count: Int
    let caption: String

    var body: some View {
        HStack(alignment: .lastTextBaseline, spacing: 14) {
            Text(verbatim: "\(count)")
                .textStyle(ACEType.count)
                .foregroundStyle(count == 0 ? ACEColor.dim : ACEColor.ivory)
                .briefLineBox(ACEType.count)
                .accessibilityIdentifier("brief.count")
            Text(verbatim: caption)
                .textStyle(ACEType.countCaption)
                .foregroundStyle(ACEColor.ivory)
                .fixedSize()
                .accessibilityIdentifier("brief.countCaption")
        }
    }
}

/// The scrolling cards, 12 apart: day, choices, close, the Decide / Chase rows, then the desk card when the
/// state has one.
private struct BriefCardsView: View {
    let brief: Brief

    var body: some View {
        VStack(spacing: 12) {
            BriefDayCardView(day: brief.day)
            if !brief.choices.isEmpty {
                BriefChoicesCardView(choices: brief.choices)
            }
            if let close = brief.close {
                BriefCloseCardView(close: close)
            }
            if !brief.rows.isEmpty {
                BriefRowsCardView(rows: brief.rows)
            } else if brief.choices.isEmpty && brief.close == nil {
                BriefEmptyRowsView()
            }
            if let desk = brief.desk {
                DeskCardView(desk: desk)
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.22), value: brief.rows.map(\.itemID))
        .animation(.easeOut(duration: 0.22), value: brief.desk == nil)
    }
}
