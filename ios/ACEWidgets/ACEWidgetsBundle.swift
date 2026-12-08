import SwiftUI
import WidgetKit

/// The widget extension: "Today's three" and the Control Center control "Talk to ACE".
/// It holds no token, reads no stored secret and makes no network call: the widget reads `snapshot.json`, which the
/// app writes into the App Group after each load.
@main
struct ACEWidgetsBundle: WidgetBundle {
    var body: some Widget {
        TodayWidget()
        TalkToACEControl()
    }
}

/// "Talk to ACE": opens ACE listening (`AskACEIntent`, run by the system in the app).
struct TalkToACEControl: ControlWidget {
    static let kind = "com.aasish.ace.talk"

    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: Self.kind) {
            ControlWidgetButton(action: AskACEIntent()) {
                Label("Talk to ACE", systemImage: "waveform")
            }
        }
        .displayName("Talk to ACE")
        .description("Opens ACE listening.")
    }
}
