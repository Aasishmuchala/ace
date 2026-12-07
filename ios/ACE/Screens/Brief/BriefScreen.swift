import ACEKit
import SwiftUI

/// Brief (design/Main.dc.html). Placeholder from T8: header and nav only. T9 replaces this file.
struct BriefScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ScreenScaffold(.brief, headerLabel: model.state?.header.dateLabel ?? "") {
            Color.clear
        }
    }
}
