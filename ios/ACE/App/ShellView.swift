import SwiftUI

/// The four screens. Brief, Today and People are the nav's three tabs; Thread opens from the Brief composer.
/// Each screen draws its own `ScreenScaffold` (glow, header, nav), so each screen file is self-contained.
struct ShellView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            switch model.screen {
            case .brief: BriefScreen()
            case .thread: ThreadScreen()
            case .today: TodayScreen()
            case .people: PeopleScreen()
            }
        }
        .sheet(isPresented: settingsPresented) {
            makeSettingsView()
                .environment(model)
                .preferredColorScheme(.dark)
        }
        .sheet(isPresented: mailReplyPresented) {
            if let action = model.mailReply {
                makeMailReplySheet(action: action)
                    .environment(model)
                    .preferredColorScheme(.dark)
            }
        }
        .fullScreenCover(isPresented: voicePresented) {
            makeVoiceModeScreen()
                .environment(model)
                .preferredColorScheme(.dark)
        }
    }

    // A plain Binding rather than a local `@Bindable` captured by the sheet's closure, which crashed on iOS 27.2.
    private var settingsPresented: Binding<Bool> {
        let model = model
        return Binding(get: { model.isSettingsPresented }, set: { model.isSettingsPresented = $0 })
    }

    /// The reply sheet is up while `AppModel.mailReply` is set; dismissing it clears it.
    private var mailReplyPresented: Binding<Bool> {
        let model = model
        return Binding(get: { model.mailReply != nil }, set: { if !$0 { model.closeMailReply() } })
    }

    private var voicePresented: Binding<Bool> {
        let model = model
        return Binding(get: { model.isVoicePresented }, set: { model.isVoicePresented = $0 })
    }
}
