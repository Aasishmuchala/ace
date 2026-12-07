import ACEKit
import SwiftUI

/// One of the three Today rows: the dim number, title and detail, and the 44 pt round tick.
/// Done look (the design script's `look(true)`): transparent card, #262624 border, title struck through in
/// #9C9A92, the tick filled accent with a dark glyph and an accent glow.
/// In pick mode (Day changed) an open row shows a "Keep" outline button in place of its tick.
struct TodayRowView: View {
    let item: TodayItem
    var picking = false
    var keepDisabled = false
    let onTick: () -> Void
    let onKeep: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var done: Bool { item.done }

    var body: some View {
        CardContainer(padding: TodayLayout.rowPadding,
                      fill: done ? .clear : ACEColor.card,
                      border: done ? ACEColor.doneLine : ACEColor.line,
                      shadow: false) {
            HStack(alignment: .center, spacing: TodayLayout.rowGapInner) {
                Text(verbatim: item.numberLabel)
                    .textStyle(ACEType.rowNumber)
                    .foregroundStyle(ACEColor.dim)
                    .todayLineBox(ACEType.rowNumber)
                    .frame(width: TodayLayout.numberWidth, alignment: .leading)
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: TodayLayout.titleDetailGap) {
                    TodayStrikeText(text: item.title, struck: done)
                        .accessibilityIdentifier("today.title.\(item.itemID)")
                    if !item.detail.isEmpty {
                        Text(verbatim: item.detail)
                            .textStyle(ACEType.detail)
                            .foregroundStyle(ACEColor.muted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                trailing
            }
            .frame(minHeight: ACEMetrics.tapTarget)
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.24), value: done)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("today.row.\(item.itemID)")
    }

    @ViewBuilder private var trailing: some View {
        if picking && !done {
            Button(action: onKeep) {
                // The shared style draws the frame only; hug the label with 14 pt sides, as `ActionButton` does.
                Text("Keep").padding(.horizontal, 14)
            }
                .buttonStyle(ACEButtonStyle(kind: .outline))
                .fixedSize()
                .disabled(keepDisabled)
                .accessibilityIdentifier("today.keep.\(item.itemID)")
                .accessibilityLabel("Keep \(item.title)")
                .transition(.opacity.combined(with: .scale(scale: 0.92)))
        } else {
            TodayTickButton(done: done, title: item.title, action: onTick)
                .disabled(picking)
                .accessibilityIdentifier("today.tick.\(item.itemID)")
                .transition(.opacity)
        }
    }
}

/// The round tick. Open: transparent with a #73726C ring and glyph. Done: accent fill and ring, ground-colour
/// glyph, `0 0 18px` accent glow. Becoming done pops the circle and draws the glyph in.
struct TodayTickButton: View {
    let done: Bool
    let title: String
    let action: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: action) {
            ZStack {
                Circle()
                    .fill(done ? ACEColor.accent : .clear)
                    .shadow(color: done ? ACEColor.accentGlow(TodayLayout.tickGlowAlpha) : .clear,
                            radius: TodayLayout.tickGlowRadius)
                Circle()
                    .strokeBorder(done ? ACEColor.accent : ACEColor.outline, lineWidth: 1)
                TodayTickGlyph(done: done)
            }
            .frame(width: ACEMetrics.tapTarget, height: ACEMetrics.tapTarget)
            .contentShape(Circle())
            .keyframeAnimator(initialValue: 1.0, trigger: done) { content, scale in
                content.scaleEffect(scale)
            } keyframes: { _ in
                // Ticking pops (squeeze, overshoot, settle); un-ticking and Reduce Motion stay still.
                let pop = done && !reduceMotion
                KeyframeTrack {
                    CubicKeyframe(pop ? 0.86 : 1, duration: 0.08)
                    SpringKeyframe(pop ? 1.08 : 1, duration: 0.16, spring: .snappy)
                    SpringKeyframe(1.0, duration: 0.3, spring: .bouncy)
                }
            }
        }
        .buttonStyle(TodayTickPressStyle())
        .animation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.7), value: done)
        .accessibilityLabel(done ? "Reopen \(title)" : "Tick off \(title)")
        .accessibilityValue(done ? "Done" : "Open")
        .accessibilityAddTraits(done ? .isSelected : [])
    }
}

/// The tick glyph: drawn in from its short stroke when the row is ticked.
private struct TodayTickGlyph: View {
    let done: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var drawn: CGFloat = 1

    var body: some View {
        TickGlyph()
            .trim(from: 0, to: drawn)
            .stroke(style: StrokeStyle(lineWidth: TodayLayout.tickStroke * TodayLayout.tickGlyph / 24,
                                       lineCap: .round, lineJoin: .round))
            .frame(width: TodayLayout.tickGlyph, height: TodayLayout.tickGlyph)
            .foregroundStyle(done ? ACEColor.ground : ACEColor.outline)
            .onChange(of: done) { _, nowDone in
                guard nowDone, !reduceMotion else { return }
                drawn = 0
                withAnimation(.easeOut(duration: 0.26).delay(0.06)) { drawn = 1 }
            }
    }
}

/// Presses shrink the tick a little, so the tap is felt before the state flips.
private struct TodayTickPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.92 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// The row title (Manrope 16, -0.01em). When struck, the colour dims to #9C9A92 and a line-through in the same
/// colour is drawn across from the leading edge.
private struct TodayStrikeText: View {
    let text: String
    let struck: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Text(verbatim: text)
            .textStyle(ACEType.rowTitle)
            .foregroundStyle(struck ? ACEColor.muted : ACEColor.ivory)
            .fixedSize(horizontal: false, vertical: true)
            .overlay(alignment: .leading) {
                Text(verbatim: text)
                    .textStyle(ACEType.rowTitle)
                    .foregroundStyle(.clear)
                    .strikethrough(true, color: ACEColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .mask(alignment: .leading) {
                        Rectangle().scaleEffect(x: struck ? 1 : 0, y: 1, anchor: .leading)
                    }
            }
            .animation(reduceMotion ? nil : .easeOut(duration: 0.3), value: struck)
            // One element for both copies of the text.
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(verbatim: text))
            .accessibilityAddTraits(.isStaticText)
    }
}

/// A missing slot: a dim row "Empty. Say it in the thread." that opens the thread.
struct TodayEmptyRowView: View {
    let numberLabel: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            CardContainer(padding: TodayLayout.rowPadding, fill: .clear, border: ACEColor.doneLine, shadow: false) {
                HStack(alignment: .center, spacing: TodayLayout.rowGapInner) {
                    Text(verbatim: numberLabel)
                        .textStyle(ACEType.rowNumber)
                        .foregroundStyle(ACEColor.dim.opacity(0.5))
                        .todayLineBox(ACEType.rowNumber)
                        .frame(width: TodayLayout.numberWidth, alignment: .leading)
                    Text("Empty. Say it in the thread.")
                        .textStyle(ACEType.rowTitle)
                        .foregroundStyle(ACEColor.dim)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(minHeight: ACEMetrics.tapTarget)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Empty. Say it in the thread.")
        .accessibilityIdentifier("today.empty.\(numberLabel)")
    }
}

/// Before the first load: the row shell with its number and nothing else.
struct TodayPlaceholderRowView: View {
    let numberLabel: String

    var body: some View {
        CardContainer(padding: TodayLayout.rowPadding, shadow: false) {
            HStack(spacing: TodayLayout.rowGapInner) {
                Text(verbatim: numberLabel)
                    .textStyle(ACEType.rowNumber)
                    .foregroundStyle(ACEColor.dim.opacity(0.5))
                    .todayLineBox(ACEType.rowNumber)
                    .frame(width: TodayLayout.numberWidth, alignment: .leading)
                Spacer(minLength: 0)
            }
            .frame(minHeight: ACEMetrics.tapTarget)
        }
        .accessibilityHidden(true)
    }
}
