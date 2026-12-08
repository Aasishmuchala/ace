import SwiftUI

/// Voice mode, shown full screen by `ShellView` while `AppModel.isVoicePresented`. Placeholder (T40): the slate
/// ground and an End button. T46 rewrites this file.
@MainActor @ViewBuilder
func makeVoiceModeScreen() -> some View {
    VoiceModeScreen()
}

struct VoiceModeScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ZStack {
            ACEColor.ground.ignoresSafeArea()
            Button("End") { model.isVoicePresented = false }
                .buttonStyle(ACEButtonStyle(kind: .outline))
                .accessibilityIdentifier("voice.end")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("voice.screen")
    }
}
