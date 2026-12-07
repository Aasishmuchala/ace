import ACEKit
import SwiftUI

/// Today (design/Today.dc.html). Placeholder from T8: header and nav only. T11 replaces this file.
struct TodayScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ScreenScaffold(.today, headerLabel: model.state?.header.dateLabel ?? "") {
            Color.clear
        }
    }
}
