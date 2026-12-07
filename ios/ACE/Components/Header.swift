import SwiftUI

/// The header on every screen: the "ACE" wordmark (a button that opens settings) and a small label on the right
/// (`header.date_label` on Brief, Today and People; `header.time_label` on Thread).
struct ACEHeader: View {
    @Environment(AppModel.self) private var model
    let label: String

    var body: some View {
        HStack(alignment: .center) {
            Button {
                model.openSettings()
            } label: {
                Text("ACE")
                    .textStyle(ACEType.wordmark)
                    .foregroundStyle(ACEColor.ivory)
                    // A 44 pt tap target without moving the layout.
                    .padding(.vertical, 14)
                    .padding(.trailing, 14)
                    .contentShape(Rectangle())
                    .padding(.vertical, -14)
                    .padding(.trailing, -14)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("header.wordmark")
            .accessibilityLabel("ACE")
            .accessibilityHint("Opens settings")

            Spacer(minLength: 12)

            SmallLabel(label)
                .accessibilityIdentifier("header.label")
        }
    }
}
