import SwiftUI

/// The design's card: #1A1918 fill, 1 pt border (#30302E by default; #3D3D3A for the expanded person card),
/// radius 12, and optionally the drop shadow 0 20px 50px rgba(0,0,0,0.35).
///
/// The design's cards are CSS content-box: the 1 pt border sits outside `padding`, so content starts
/// `padding + 1` in from the card's edge and the card is 2 pt larger than content plus padding. Pass the design's
/// padding as written.
struct CardContainer<Content: View>: View {
    var padding: EdgeInsets = EdgeInsets(top: 16, leading: 16, bottom: 16, trailing: 16)
    var fill: Color = ACEColor.card
    var border: Color = ACEColor.line
    var shadow = true
    @ViewBuilder var content: Content

    /// The border's width, added outside `padding`.
    static var borderWidth: CGFloat { 1 }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: ACEMetrics.cardRadius, style: .continuous)
        content
            .padding(padding)
            .padding(Self.borderWidth)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background {
                shape.fill(fill)
                    .shadow(color: shadow ? ACEColor.cardShadow : .clear,
                            radius: shadow ? ACEMetrics.cardShadowRadius : 0,
                            y: shadow ? ACEMetrics.cardShadowY : 0)
            }
            .overlay { shape.strokeBorder(border, lineWidth: Self.borderWidth) }
    }
}

extension EdgeInsets {
    /// Same inset on every side.
    static func all(_ v: CGFloat) -> EdgeInsets { EdgeInsets(top: v, leading: v, bottom: v, trailing: v) }
    /// Vertical and horizontal insets, as CSS `padding: v h`.
    static func vh(_ v: CGFloat, _ h: CGFloat) -> EdgeInsets { EdgeInsets(top: v, leading: h, bottom: v, trailing: h) }
}

/// The 1 pt #30302E divider between card rows.
struct CardDivider: View {
    var body: some View {
        Rectangle().fill(ACEColor.line).frame(height: 1)
    }
}
