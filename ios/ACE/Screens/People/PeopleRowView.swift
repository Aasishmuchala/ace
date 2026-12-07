import ACEKit
import SwiftUI

/// A collapsed person: avatar, name (Manrope 16), and the two counts (Manrope 300, 20) with their captions.
/// "Owes you" is ivory, dim when zero; "You owe" is accent above zero, dim when zero. Tapping expands it.
struct PeopleRowView: View {
    let person: PersonCard
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            CardContainer(padding: PeopleLayout.rowPadding, shadow: false) {
                HStack(alignment: .center, spacing: PeopleLayout.rowInnerGap) {
                    PeopleAvatar(initial: person.initial, size: PeopleLayout.avatarSmall,
                                 style: ACEType.initialSmall)
                    Text(verbatim: person.name)
                        .textStyle(ACEType.rowTitle)
                        .foregroundStyle(ACEColor.ivory)
                        .lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    HStack(spacing: PeopleLayout.countsGap) {
                        PeopleCountView(value: person.owesYouCount, caption: "Owes you",
                                        color: person.owesYouCount == 0 ? ACEColor.dim : ACEColor.ivory)
                        PeopleCountView(value: person.youOweCount, caption: "You owe",
                                        color: person.youOweCount == 0 ? ACEColor.dim : ACEColor.accent)
                    }
                    .fixedSize()
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PeoplePressStyle())
        .accessibilityIdentifier("people.row.\(person.personID)")
        .accessibilityLabel(person.name)
        .accessibilityValue(person.summary)
        .accessibilityHint("Shows what is owed")
    }
}

private struct PeopleCountView: View {
    let value: Int
    let caption: String
    let color: Color

    var body: some View {
        VStack(alignment: .trailing, spacing: PeopleLayout.countCaptionGap) {
            Text(verbatim: String(value))
                .textStyle(ACEType.personCount)
                .foregroundStyle(color)
                .peopleLineBox(ACEType.personCount)
            Text(caption)
                .textStyle(ACEType.labelNarrow)
                .foregroundStyle(ACEColor.muted)
                .lineLimit(1)
        }
    }
}
