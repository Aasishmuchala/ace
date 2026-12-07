import SwiftUI

/// Sign-in when there is no session, the shell otherwise. Reloads whenever the scene becomes active
/// and whenever `ACENeedsReload` is posted.
struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            ACEColor.ground.ignoresSafeArea()
            if LaunchOptions.current.specimen {
                TypeSpecimen()
            } else if model.session.isSignedIn {
                ShellView()
                    .task { await model.load() }
            } else {
                makeSignInView()
            }
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active, model.session.isSignedIn, model.hasLoaded else { return }
            Task { await model.load() }
        }
        .onReceive(NotificationCenter.default.publisher(for: .aceNeedsReload)) { _ in
            guard model.session.isSignedIn else { return }
            Task { await model.load() }
        }
    }
}
