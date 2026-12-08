import SwiftUI

/// The way into voice mode, in Thread's composer row left of the mic: a waveform glyph in a 40 pt ring (the mic
/// circle's size, its 18 pt glyph; #73726C ring and ivory glyph, so the accent mic stays the first thing seen).
/// Drawn only when voice mode can listen here (`voiceModeOffered`); otherwise the row is as before.
struct VoiceEntryButton: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if voiceModeOffered(dictation: model.voiceEngine) {
            Button {
                model.isVoicePresented = true
            } label: {
                ZStack {
                    Circle().strokeBorder(ACEColor.outline, lineWidth: 1)
                    WaveGlyph().glyph(size: 18)
                        .foregroundStyle(ACEColor.ivory)
                }
                .frame(width: ACEMetrics.composerMic, height: ACEMetrics.composerMic)
                .frame(height: ACEMetrics.composerHeight)
                .contentShape(Rectangle().inset(by: -(ACEMetrics.tapTarget - ACEMetrics.composerMic) / 2))
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("thread.talk")
            .accessibilityLabel("Talk")
            .accessibilityHint("Opens voice mode")
        }
    }
}

/// Five vertical strokes of a voice level, in the 24 x 24 glyph box: x 4, 8, 12, 16, 20; half-heights 2, 5, 8, 5, 2.
struct WaveGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 24
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * s, y: rect.minY + y * s) }
        var path = Path()
        for (x, half) in [(4.0, 2.0), (8, 5), (12, 8), (16, 5), (20, 2)] as [(CGFloat, CGFloat)] {
            path.move(to: p(x, 12 - half))
            path.addLine(to: p(x, 12 + half))
        }
        return path
    }
}
