import ACEKit
import SwiftUI

/// Thread (design/Thread.dc.html). Placeholder from T8: header and nav only. T10 replaces this file.
struct ThreadScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ScreenScaffold(.thread, headerLabel: model.state?.header.timeLabel ?? "") {
            Color.clear
        }
    }
}
