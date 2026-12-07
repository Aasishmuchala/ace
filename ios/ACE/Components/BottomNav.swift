import ACEKit
import SwiftUI

/// The bottom nav: Brief, Today, People, spread with 10 pt side padding. Each item is 44 high and at least
/// 76 wide: the label (Inter 11, 0.24em, capitals) over a 4 pt dot 7 pt below. Active: ivory label and an accent
/// dot with a 10 pt glow; inactive: #9C9A92 and no dot. Thread shows Brief active.
struct BottomNav: View {
    @Environment(AppModel.self) private var model

    static let tabs: [(ScreenName, String)] = [(.brief, "Brief"), (.today, "Today"), (.people, "People")]

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Array(Self.tabs.enumerated()), id: \.offset) { index, tab in
                if index > 0 { Spacer(minLength: 0) }
                item(tab.0, tab.1)
            }
        }
        .padding(.horizontal, ACEMetrics.navSidePadding)
    }

    private func item(_ screen: ScreenName, _ title: String) -> some View {
        let active = model.activeTab == screen
        return Button {
            model.navigate(to: screen)
        } label: {
            VStack(spacing: ACEMetrics.navDotGap) {
                Text(title)
                    .textStyle(ACEType.nav)
                    .foregroundStyle(active ? ACEColor.ivory : ACEColor.muted)
                Circle()
                    .fill(active ? ACEColor.accent : .clear)
                    .frame(width: ACEMetrics.navDot, height: ACEMetrics.navDot)
                    .shadow(color: active ? ACEColor.accentGlow(0.6) : .clear, radius: 5)
            }
            .frame(minWidth: ACEMetrics.navItemMinWidth, minHeight: ACEMetrics.tapTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("nav.\(screen.rawValue)")
        .accessibilityLabel(title)
        .accessibilityAddTraits(active ? .isSelected : [])
    }
}
