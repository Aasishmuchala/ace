import ACEKit
import SwiftUI

/// The frame every screen shares: the glow background, the header, the screen's content, and the bottom nav.
/// Padding is the design's 26 top, 22 sides, 18 bottom; the top is measured from the safe area (below the
/// status bar), the bottom from the screen edge, as in the 390 x 844 design frame: the nav's 44 pt items reach into
/// the home-indicator inset the way a system tab bar's do. The keyboard never moves the frame (Thread lifts its
/// composer itself).
///
/// `content` gets all the height between the header and the nav (`maxHeight: .infinity`, top-aligned).
/// The nav sits `ACEMetrics.navTopGap` (10) below the content, as in Brief and Thread where the composer
/// is the content's last element; on Today and People the content simply ends higher.
///
/// The whole screen is one accessibility container identified `screen.<name>` (e.g. `screen.today`), so UI tests
/// can wait for it. Do not put `.accessibilityIdentifier` on a plain container yourself: SwiftUI copies it onto
/// every child element and hides the children's own identifiers.
struct ScreenScaffold<Content: View>: View {
    let screen: ScreenName
    let headerLabel: String
    let content: Content

    init(_ screen: ScreenName, headerLabel: String, @ViewBuilder content: () -> Content) {
        self.screen = screen
        self.headerLabel = headerLabel
        self.content = content()
    }

    private var glow: ScreenGlow {
        switch screen {
        case .brief: .brief
        case .thread: .thread
        case .today: .today
        case .people: .people
        }
    }

    var body: some View {
        GeometryReader { proxy in
            VStack(spacing: 0) {
                ACEHeader(label: headerLabel)
                content
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                BottomNav()
                    .padding(.top, ACEMetrics.navTopGap)
            }
            .padding(.top, ACEMetrics.screenTop)
            .padding(.horizontal, ACEMetrics.screenSide)
            .padding(.bottom, ACEMetrics.screenBottom - proxy.safeAreaInsets.bottom)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .ignoresSafeArea(.keyboard)
        .background { GlowBackground(glow: glow) }
        .foregroundStyle(ACEColor.ivory)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("screen.\(screen.rawValue)")
    }
}
