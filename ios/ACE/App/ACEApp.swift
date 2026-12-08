import ACEKit
import SwiftUI

@main
struct ACEApp: App {
    @UIApplicationDelegateAdaptor(PushAppDelegate.self) private var appDelegate
    @State private var model: AppModel

    init() {
        let model = AppModel.makeDefault()
        _model = State(initialValue: model)
        AppHooks.start(model)
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .preferredColorScheme(.dark)
                // `ace://` links (contract 4.16); anything else is ignored.
                .onOpenURL { url in
                    if let link = DeepLink.parse(url) { model.route(link) }
                }
        }
    }
}
