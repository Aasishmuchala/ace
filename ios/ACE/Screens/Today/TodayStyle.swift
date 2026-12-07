import SwiftUI

/// Today's layout values from design/Today.dc.html that the shared tokens do not carry.
enum TodayLayout {
    /// The design adds each card's 1 pt border outside its padding (CSS content-box); the shared
    /// `CardContainer` draws it inside. Added to every card padding here so content starts where the design's
    /// does. The design pass can set this to 0 in one place if `CardContainer` changes.
    static let cardBorderOutsidePadding: CGFloat = 1

    /// h1 margin-top below the header.
    static let titleTop: CGFloat = 30
    /// Subtitle margin-top below the title.
    static let subtitleTop: CGFloat = 8
    /// "Your three" label row margin-top.
    static let labelTop: CGFloat = 24
    /// Rows: margin-top below the label, gap between rows.
    static let rowsTop: CGFloat = 10
    static let rowGap: CGFloat = 10
    /// Row padding 14 14 14 16, inner gap 10, number column 40 wide, 4 between title and detail.
    static let rowPadding = EdgeInsets(top: 14 + cardBorderOutsidePadding, leading: 16 + cardBorderOutsidePadding,
                                       bottom: 14 + cardBorderOutsidePadding, trailing: 14 + cardBorderOutsidePadding)
    static let rowGapInner: CGFloat = 10
    static let numberWidth: CGFloat = 40
    static let titleDetailGap: CGFloat = 4
    /// Round tick: 44 circle, 18 pt glyph, stroke 2.4 (viewBox units).
    static let tickGlyph: CGFloat = 18
    static let tickStroke: CGFloat = 2.4
    /// Done glow: `0 0 18px rgba(217,119,87,0.45)` (a CSS blur is about twice a SwiftUI shadow radius).
    static let tickGlowRadius: CGFloat = 9
    static let tickGlowAlpha = 0.45

    /// Tiles: margin-top 14, gap 10, padding 14 16, inner gap 4.
    static let tilesTop: CGFloat = 14
    static let tileGap: CGFloat = 10
    static let tilePadding = EdgeInsets(top: 14 + cardBorderOutsidePadding, leading: 16 + cardBorderOutsidePadding,
                                        bottom: 14 + cardBorderOutsidePadding, trailing: 16 + cardBorderOutsidePadding)
    static let tileInnerGap: CGFloat = 4

    /// Day changed row (a border-box button: 52 high) and the closed banner (a content-box div: 52 + 2 border).
    static let footerTop: CGFloat = 12
    static let dayChangedHeight: CGFloat = 52
    static let bannerHeight: CGFloat = 52 + 2 * cardBorderOutsidePadding
    static let footerSidePadding: CGFloat = 16
    /// Banner: fill accent 0.14, border accent 0.6, glow `0 0 32px` accent 0.2.
    static let bannerFillAlpha = 0.14
    static let bannerBorderAlpha = 0.6
    static let bannerGlowAlpha = 0.2
    static let bannerGlowRadius: CGFloat = 16
}

/// Type styles only Today uses, built from the design's inline CSS.
enum TodayType {
    /// "Day changed": Inter 15.
    static let footer = TextStyle(.inter, 15)
}

extension View {
    /// Sizes a text's line box the way CSS does for an explicit `line-height`: the font's natural line height
    /// is grown or shrunk evenly above and below to `size × line-height` (half-leading).
    func todayLineBox(_ style: TextStyle) -> some View {
        let natural = ACEFont.naturalLineHeight(style.family, size: style.size, weight: style.weight)
        let box = style.lineHeight.map { style.size * $0 } ?? natural
        return self.padding(.vertical, (box - natural) / 2)
    }
}
