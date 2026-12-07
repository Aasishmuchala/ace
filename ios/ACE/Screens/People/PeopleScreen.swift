import ACEKit
import SwiftUI

/// People (design/People.dc.html), from `state.people_screen`: the title, the counts line
/// ("5 owed to you · 4 you owe", numbers in ivory), one person expanded (the first by default) and the rest as
/// compact rows in the server's order. Tapping a compact row expands it and collapses the one that was open.
struct PeopleScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The expanded person; nil means the first.
    @State private var expandedID: String?

    private var page: PeoplePage? { model.state?.peopleScreen }

    /// The expanded person: the chosen one while it is still listed, else the first.
    private var openID: String? {
        guard let people = page?.people else { return nil }
        if let expandedID, people.contains(where: { $0.personID == expandedID }) { return expandedID }
        return people.first?.personID
    }

    var body: some View {
        ScreenScaffold(.people, headerLabel: model.state?.header.dateLabel ?? "") {
            ScrollView(.vertical) {
                content
                    .padding(.horizontal, ACEMetrics.screenSide)
            }
            // Full width so the expanded card's shadow is not clipped at the screen padding; the content keeps
            // the padding itself. It only scrolls when content overflows.
            .padding(.horizontal, -ACEMetrics.screenSide)
            .scrollBounceBehavior(.basedOnSize)
            .scrollIndicators(.hidden)
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: page?.title ?? " ")
                .textStyle(ACEType.title)
                .foregroundStyle(ACEColor.ivory)
                .fixedSize(horizontal: false, vertical: true)
                .peopleLineBox(ACEType.title)
                .padding(.top, PeopleLayout.titleTop)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("people.heading")

            counts
                .peopleLineBox(ACEType.body)
                .padding(.top, PeopleLayout.countsTop)

            people
                .padding(.top, PeopleLayout.cardTop)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// "<5> owed to you · <4> you owe": Inter 15, #B0AEA5, the numbers in ivory.
    @ViewBuilder private var counts: some View {
        if let page {
            let line = Text("\(Text(verbatim: String(page.owedToYou)).foregroundStyle(ACEColor.ivory)) owed to you · \(Text(verbatim: String(page.youOwe)).foregroundStyle(ACEColor.ivory)) you owe")
            line
                .textStyle(ACEType.body)
                .foregroundStyle(ACEColor.secondary)
                .accessibilityIdentifier("people.counts")
        } else {
            Text(verbatim: " ").textStyle(ACEType.body)
        }
    }

    @ViewBuilder private var people: some View {
        if let page {
            let open = openID
            VStack(spacing: 0) {
                ForEach(Array(page.people.enumerated()), id: \.element.personID) { index, person in
                    let isOpen = person.personID == open
                    let previousOpen = index > 0 && page.people[index - 1].personID == open
                    Group {
                        if isOpen {
                            PeopleCardView(person: person)
                                .transition(.opacity)
                        } else {
                            PeopleRowView(person: person) { expand(person.personID) }
                                .transition(.opacity)
                        }
                    }
                    .padding(.top, index == 0 ? 0
                             : (isOpen || previousOpen ? PeopleLayout.cardGap : PeopleLayout.rowGap))
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("people.person.\(person.personID)")
                }
            }
        }
    }

    private func expand(_ id: String) {
        if reduceMotion {
            expandedID = id
        } else {
            withAnimation(.spring(response: 0.38, dampingFraction: 0.86)) { expandedID = id }
        }
    }
}
