import SwiftUI

/// Spacing, radii and sizes from the design files.
enum ACEMetrics {
    /// Screen padding: 26 top, 22 sides, 18 bottom (measured from the safe area at the top;
    /// at the bottom from the screen edge, through the home-indicator inset, as in the design frame).
    static let screenTop: CGFloat = 26
    static let screenSide: CGFloat = 22
    static let screenBottom: CGFloat = 18

    /// Card corner radius.
    static let cardRadius: CGFloat = 12
    /// Button corner radius.
    static let buttonRadius: CGFloat = 8
    /// Minimum tap target.
    static let tapTarget: CGFloat = 44
    /// Standard card padding.
    static let cardPadding: CGFloat = 16
    /// Card drop shadow: 0 20px 50px rgba(0,0,0,0.35).
    static let cardShadowRadius: CGFloat = 25
    static let cardShadowY: CGFloat = 20

    /// Gap between the screen's last element and the nav (composer to nav in Brief and Thread).
    static let navTopGap: CGFloat = 10
    /// Nav: side padding 10, items 44 high and at least 76 wide, 7 between label and dot, 4 pt dot.
    static let navSidePadding: CGFloat = 10
    static let navItemMinWidth: CGFloat = 76
    static let navDotGap: CGFloat = 7
    static let navDot: CGFloat = 4

    /// Composer bar: 56 high, mic circle 40 (Brief resting); 60 high with a 44 circle while listening (Thread).
    /// Heights are inside the 1 pt border, which the design (CSS content-box) adds outside: 58 and 62 overall.
    static let composerHeight: CGFloat = 56
    static let composerListeningHeight: CGFloat = 60
    static let composerBorder: CGFloat = 1
    static let composerMic: CGFloat = 40
}
