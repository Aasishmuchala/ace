import SwiftUI

/// People's layout values from design/People.dc.html that the shared tokens do not carry.
enum PeopleLayout {
    /// h1 margin-top below the header; counts line margin-top below the title.
    static let titleTop: CGFloat = 30
    static let countsTop: CGFloat = 8
    /// The expanded card's margin-top below the counts line, and the gap after it.
    static let cardTop: CGFloat = 22
    static let cardGap: CGFloat = 10
    /// Gap between compact rows.
    static let rowGap: CGFloat = 8

    /// Expanded card: padding 16, 10 between its parts, 12 in the header row, 2 between name and summary,
    /// 4 more above "You owe".
    static let cardPadding = EdgeInsets.all(16)
    static let cardInnerGap: CGFloat = 10
    static let headerGap: CGFloat = 12
    static let nameGap: CGFloat = 2
    static let youOweExtraTop: CGFloat = 4
    /// Avatars are 44 and 40 inside a 1 pt ring that CSS adds outside (content-box): 46 and 42 overall.
    static let avatarLarge: CGFloat = 46
    static let avatarSmall: CGFloat = 42
    /// The send square's glyph: 18 pt, stroke 2.
    static let sendGlyph: CGFloat = 18

    /// Compact row: padding 10 16, 12 between parts, 18 between the two counts, 2 under each count.
    static let rowPadding = EdgeInsets.vh(10, 16)
    static let rowInnerGap: CGFloat = 12
    static let countsGap: CGFloat = 18
    static let countCaptionGap: CGFloat = 2
}

extension View {
    /// Sizes a text's line box the way CSS does for an explicit `line-height`: the font's natural line height
    /// is grown or shrunk evenly above and below to `size × line-height` (half-leading).
    func peopleLineBox(_ style: TextStyle) -> some View {
        let natural = ACEFont.naturalLineHeight(style.family, size: style.size, weight: style.weight)
        let box = style.lineHeight.map { style.size * $0 } ?? natural
        return self.padding(.vertical, (box - natural) / 2)
    }
}
