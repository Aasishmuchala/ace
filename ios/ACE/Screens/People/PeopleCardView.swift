import ACEKit
import SwiftUI

/// The expanded person: avatar, name (Manrope 20) and summary, the ivory send square running `chase_button`,
/// a divider, then the "Owes you" and "You owe" lists with their due labels (accent when flagged).
/// #3D3D3A border and the card drop shadow.
struct PeopleCardView: View {
    let person: PersonCard

    var body: some View {
        CardContainer(padding: PeopleLayout.cardPadding, border: ACEColor.busy, shadow: true) {
            VStack(alignment: .leading, spacing: PeopleLayout.cardInnerGap) {
                header
                CardDivider()
                if !person.owesYou.isEmpty {
                    PeopleListView(label: "Owes you", entries: person.owesYou)
                }
                if !person.youOwe.isEmpty {
                    PeopleListView(label: "You owe", entries: person.youOwe)
                        .padding(.top, person.owesYou.isEmpty ? 0 : PeopleLayout.youOweExtraTop)
                }
            }
        }
    }

    private var header: some View {
        HStack(alignment: .center, spacing: PeopleLayout.headerGap) {
            PeopleAvatar(initial: person.initial, size: PeopleLayout.avatarLarge, style: ACEType.initialLarge)
            VStack(alignment: .leading, spacing: PeopleLayout.nameGap) {
                Text(verbatim: person.name)
                    .textStyle(ACEType.personName)
                    .foregroundStyle(ACEColor.ivory)
                    .lineLimit(1)
                    .accessibilityIdentifier("people.name.\(person.personID)")
                Text(verbatim: person.summary)
                    .textStyle(ACEType.detail)
                    .foregroundStyle(ACEColor.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
                    .accessibilityIdentifier("people.summary.\(person.personID)")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let chase = person.chaseButton {
                PeopleSendButton(button: chase, name: person.name)
            }
        }
    }
}

/// One list in the expanded card: the small label, then a row per entry (Inter 15 title, due label in tracked
/// capitals on the same baseline, accent when flagged, #9C9A92 otherwise).
private struct PeopleListView: View {
    let label: String
    let entries: [PersonCard.Entry]

    var body: some View {
        VStack(alignment: .leading, spacing: PeopleLayout.cardInnerGap) {
            SmallLabel(label)
                .accessibilityAddTraits(.isHeader)
            ForEach(entries) { entry in
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(verbatim: entry.title)
                        .textStyle(ACEType.listRow)
                        .foregroundStyle(ACEColor.ivory)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("people.entry.\(entry.itemID)")
                    if !entry.dueLabel.isEmpty {
                        SmallLabel(entry.dueLabel, color: entry.dueAccent ? ACEColor.accent : ACEColor.muted)
                            .accessibilityLabel(entry.dueLabel)
                            .accessibilityIdentifier("people.due.\(entry.itemID)")
                    }
                }
            }
        }
    }
}

/// The 44 × 44 ivory square with the 18 pt send glyph. Runs the server's `chase_button` (WhatsApp, then
/// `log_chase`) through `AppModel.run`.
private struct PeopleSendButton: View {
    @Environment(AppModel.self) private var model
    let button: ACEButton
    let name: String

    var body: some View {
        Button {
            Task { await model.run(button) }
        } label: {
            SendGlyph()
                .glyph(size: PeopleLayout.sendGlyph)
                .foregroundStyle(ACEColor.ground)
                .frame(width: ACEMetrics.tapTarget, height: ACEMetrics.tapTarget)
                .background {
                    RoundedRectangle(cornerRadius: ACEMetrics.buttonRadius, style: .continuous)
                        .fill(ACEColor.ivory)
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(PeoplePressStyle())
        .disabled(model.busyButtonIDs.contains(button.id))
        .accessibilityIdentifier("button.\(button.id)")
        .accessibilityLabel("Open a WhatsApp reminder to \(name)")
    }
}

/// Avatar: #30302E disc, 1 pt #4D4C48 ring, the initial in Manrope 500.
struct PeopleAvatar: View {
    let initial: String
    let size: CGFloat
    let style: TextStyle

    var body: some View {
        Text(verbatim: initial)
            .textStyle(style)
            .foregroundStyle(ACEColor.ivory)
            .frame(width: size, height: size)
            .background(Circle().fill(ACEColor.line))
            .overlay(Circle().strokeBorder(ACEColor.avatarRing, lineWidth: 1))
            .accessibilityHidden(true)
    }
}

/// Pressed buttons dim, enabled or not like the shared buttons.
struct PeoplePressStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(isEnabled ? (configuration.isPressed ? 0.72 : 1) : 0.4)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
