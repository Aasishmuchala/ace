import SwiftUI

// T20 replaces this with the settings sheet (name, calendar, connector keys, sign out, version).

/// The sheet the header wordmark opens. Placeholder showing the version.
@MainActor @ViewBuilder
func makeSettingsView() -> some View {
    VStack(spacing: 10) {
        SmallLabel("Settings")
        Text("ACE \(AppConfig.version)")
            .textStyle(ACEType.body)
            .foregroundStyle(ACEColor.secondary)
            .accessibilityIdentifier("settings.version")
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(ACEColor.ground)
}
