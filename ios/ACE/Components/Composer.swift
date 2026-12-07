import SwiftUI

/// The accent mic circle: #D97757 fill, 0 0 22px rgba(217,119,87,0.45) glow, ground-colour mic glyph.
/// 40 pt with an 18 pt glyph in the Brief composer.
struct MicCircle: View {
    var size: CGFloat = ACEMetrics.composerMic
    var glyphSize: CGFloat = 18
    var glowRadius: CGFloat = 11

    var body: some View {
        ZStack {
            Circle()
                .fill(ACEColor.accent)
                .shadow(color: ACEColor.accentGlow(0.45), radius: glowRadius)
            MicGlyph().glyph(size: glyphSize)
                .foregroundStyle(ACEColor.ground)
        }
        .frame(width: size, height: size)
    }
}

/// The resting composer bar from Main.dc.html: 56 high inside its 1 pt #3D3D3A border (CSS content-box, so 58
/// overall), radius 12, #1A1918 fill, padding 0 16 0 8, the mic circle then the placeholder "Tell ACE anything"
/// (Inter 15, #B0AEA5), 12 apart.
/// The whole bar is one button (Brief opens Thread with it; Thread's own composer may reuse the look).
struct ComposerBar: View {
    var placeholder = "Tell ACE anything"
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                MicCircle()
                Text(placeholder)
                    .textStyle(ACEType.composer)
                    .foregroundStyle(ACEColor.secondary)
                Spacer(minLength: 0)
            }
            .padding(.leading, 8)
            .padding(.trailing, 16)
            .frame(height: ACEMetrics.composerHeight)
            .frame(maxWidth: .infinity)
            .padding(ACEMetrics.composerBorder)
            .background {
                RoundedRectangle(cornerRadius: ACEMetrics.cardRadius, style: .continuous).fill(ACEColor.card)
            }
            .overlay {
                RoundedRectangle(cornerRadius: ACEMetrics.cardRadius, style: .continuous)
                    .strokeBorder(ACEColor.busy, lineWidth: ACEMetrics.composerBorder)
            }
            .contentShape(RoundedRectangle(cornerRadius: ACEMetrics.cardRadius, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("composer")
        .accessibilityLabel(placeholder)
        .accessibilityHint("Opens the thread")
    }
}
