import SwiftUI

/// Colour tokens, exactly as in the design files' inline styles. Named by role; the hex is the source of truth.
enum ACEColor {
    /// #141413 page ground; ink on ivory buttons and the accent mic glyph.
    static let ground = Color(hex: 0x141413)
    /// #1A1918 card and composer fill.
    static let card = Color(hex: 0x1A1918)
    /// #30302E card border, dividers, user bubble fill, avatar fill.
    static let line = Color(hex: 0x30302E)
    /// #FAF9F5 primary ink and the ivory primary button.
    static let ivory = Color(hex: 0xFAF9F5)
    /// #B0AEA5 secondary text (summary, subtitle, composer placeholder).
    static let secondary = Color(hex: 0xB0AEA5)
    /// #9C9A92 small tracked labels, inactive nav, details.
    static let muted = Color(hex: 0x9C9A92)
    /// #87867F dim numerals (Today row numbers, zero counts).
    static let dim = Color(hex: 0x87867F)
    /// #D97757 the one accent.
    static let accent = Color(hex: 0xD97757)
    /// #73726C outline button border, open tick ring and glyph.
    static let outline = Color(hex: 0x73726C)
    /// #3D3D3A busy bar segments, composer border, user bubble border, expanded person card border.
    static let busy = Color(hex: 0x3D3D3A)
    /// #DEDCD1 day-card line text.
    static let lineText = Color(hex: 0xDEDCD1)
    /// #E8E6DC assistant message text.
    static let assistantText = Color(hex: 0xE8E6DC)
    /// #4D4C48 avatar ring.
    static let avatarRing = Color(hex: 0x4D4C48)
    /// #262624 border of a ticked (done) Today row.
    static let doneLine = Color(hex: 0x262624)

    /// rgba(0,0,0,0.35) card drop shadow.
    static let cardShadow = Color.black.opacity(0.35)

    /// The accent at an alpha, for glows (`rgba(217,119,87,a)` in the design).
    static func accentGlow(_ alpha: Double) -> Color { accent.opacity(alpha) }
}

extension Color {
    /// sRGB colour from 0xRRGGBB.
    init(hex: UInt32, opacity: Double = 1) {
        self.init(.sRGB,
                  red: Double((hex >> 16) & 0xFF) / 255,
                  green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255,
                  opacity: opacity)
    }
}
