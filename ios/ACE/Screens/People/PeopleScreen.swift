import ACEKit
import SwiftUI

/// People (design/People.dc.html). Placeholder from T8: header and nav only. T11 replaces this file.
struct PeopleScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ScreenScaffold(.people, headerLabel: model.state?.header.dateLabel ?? "") {
            Color.clear
        }
    }
}
