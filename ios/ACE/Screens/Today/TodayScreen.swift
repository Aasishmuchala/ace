import ACEKit
import SwiftUI

/// Today (design/Today.dc.html), from `state.today_screen`: the title, "Your three" with the progress label,
/// up to three rows by slot (a missing slot shows the dim empty row), the two tiles, and either the
/// "Day changed" row or, when all three are done, the closed banner.
///
/// Ticks call `complete` / `reopen` through `AppModel.runOp`, which flips the row at once and flips it back if
/// the call fails. "Day changed" puts the open rows into pick mode; "Keep" on one calls `day_changed`.
struct TodayScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Pick mode after "Day changed".
    @State private var picking = false
    /// The row whose Keep is in flight.
    @State private var keepingID: String?
    /// Bumped on every tick, for the light haptic.
    @State private var tickCount = 0

    private var page: TodayPage? { model.state?.todayScreen }

    var body: some View {
        ScreenScaffold(.today, headerLabel: model.state?.header.dateLabel ?? "") {
            ScrollView(.vertical) {
                content
                    .padding(.horizontal, ACEMetrics.screenSide)
            }
            // The scroll view spans the full width so the tick and banner glows are not clipped at the
            // screen padding; the content keeps the padding itself. It only scrolls when content overflows.
            .padding(.horizontal, -ACEMetrics.screenSide)
            .scrollBounceBehavior(.basedOnSize)
            .scrollIndicators(.hidden)
        }
        .sensoryFeedback(.impact(weight: .light), trigger: tickCount)
        .onChange(of: page?.canDayChange) { _, can in
            if can != true { picking = false }
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: page?.title ?? " ")
                .textStyle(ACEType.title)
                .foregroundStyle(ACEColor.ivory)
                .fixedSize(horizontal: false, vertical: true)
                .todayLineBox(ACEType.title)
                .padding(.top, TodayLayout.titleTop)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("today.heading")

            Text(verbatim: page?.subtitle ?? " ")
                .textStyle(ACEType.body)
                .foregroundStyle(ACEColor.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .todayLineBox(ACEType.body)
                .padding(.top, TodayLayout.subtitleTop)

            labelRow
                .padding(.top, TodayLayout.labelTop)

            rows
                .padding(.top, TodayLayout.rowsTop)

            TodayTilesView(tiles: page?.tiles,
                           onDecisions: { model.navigate(to: .brief) },
                           onChase: { model.navigate(to: .people) })
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, TodayLayout.tilesTop)

            footer
                .padding(.top, TodayLayout.footerTop)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.25), value: picking)
        .animation(reduceMotion ? nil : .spring(response: 0.45, dampingFraction: 0.8), value: page?.allDone)
    }

    // MARK: Parts

    private var labelRow: some View {
        HStack(alignment: .firstTextBaseline) {
            SmallLabel(picking ? "Keep which one?" : "Your three")
                .accessibilityIdentifier("today.label")
                .contentTransition(.opacity)
            Spacer(minLength: 12)
            if let page {
                SmallLabel(page.progressLabel, color: ACEColor.accent)
                    .contentTransition(.numericText())
                    .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: page.progressLabel)
                    .accessibilityLabel(page.progressLabel)
                    .accessibilityIdentifier("today.progress")
            }
        }
    }

    private var rows: some View {
        VStack(spacing: TodayLayout.rowGap) {
            ForEach(1...3, id: \.self) { slot in
                let label = String(format: "%02d", slot)
                if let page {
                    if let item = page.items.first(where: { $0.slot == slot }) {
                        TodayRowView(item: item,
                                     picking: picking,
                                     keepDisabled: keepingID != nil,
                                     onTick: { tick(item) },
                                     onKeep: { keep(item) })
                    } else {
                        TodayEmptyRowView(numberLabel: label) { model.openThread() }
                    }
                } else {
                    TodayPlaceholderRowView(numberLabel: label)
                }
            }
        }
    }

    @ViewBuilder private var footer: some View {
        if let page {
            if page.allDone {
                TodayClosedBanner(text: page.closedLabel)
                    .transition(.opacity.combined(with: .scale(scale: 0.96)))
            } else if picking {
                TodayCancelRow { picking = false }
                    .disabled(keepingID != nil)
                    .transition(.opacity)
            } else if page.canDayChange {
                TodayDayChangedRow { picking = true }
                    .transition(.opacity)
            }
        }
    }

    // MARK: Actions

    private func tick(_ item: TodayItem) {
        let id = item.itemID
        // One call per row at a time: a second tap while the first is in flight is ignored.
        guard !model.busyButtonIDs.contains("local:complete:\(id)"),
              !model.busyButtonIDs.contains("local:reopen:\(id)") else { return }
        tickCount += 1
        Task { await model.runOp(item.done ? "reopen" : "complete", ["item_id": .string(id)]) }
    }

    private func keep(_ item: TodayItem) {
        guard keepingID == nil else { return }
        keepingID = item.itemID
        Task {
            let ok = await model.runOp("day_changed", ["keep_item_id": .string(item.itemID)])
            keepingID = nil
            if ok { picking = false }
        }
    }
}
