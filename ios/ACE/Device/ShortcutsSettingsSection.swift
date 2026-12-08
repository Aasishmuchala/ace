import SwiftUI

/// The Shortcuts section of Settings, between Calendar and the connector, with its own hairline above it: the names
/// of his own Shortcuts that ACE may offer to run (`ShortcutsStore`). A name goes in through the field and Add, and
/// leaves with Remove. At twelve the field stays but Add is off and the limit is named.
struct ShortcutsSettingsSection: View {
    @State private var names: [String] = []
    @State private var draft = ""
    @FocusState private var focused: Bool

    private var trimmed: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var isFull: Bool { names.count >= ShortcutsStore.limit }
    private var canAdd: Bool { ShortcutsStore.check(trimmed, against: names) == nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsSectionDivider()
            SettingsSection(title: "Shortcuts",
                            note: "Names of your own Shortcuts that ACE may offer to run. It runs one only when you tap.") {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 8) {
                        TextField("", text: $draft, prompt: Text("Shortcut name").foregroundStyle(ACEColor.dim))
                            .textInputAutocapitalization(.words)
                            .autocorrectionDisabled()
                            .submitLabel(.done)
                            .focused($focused)
                            .onSubmit { add() }
                            .fieldBox()
                            .accessibilityIdentifier("settings.shortcuts.field")
                        Button { add() } label: { Text("Add") }
                            .buttonStyle(ACEButtonStyle(kind: .outline, height: 52))
                            .fixedSize()
                            .disabled(!canAdd)
                            .accessibilityIdentifier("settings.shortcuts.add")
                    }

                    if !names.isEmpty {
                        VStack(spacing: 0) {
                            ForEach(Array(names.enumerated()), id: \.element) { index, name in
                                if index > 0 { CardDivider() }
                                ShortcutRow(name: name, index: index) { remove(at: index) }
                            }
                        }
                        .accessibilityElement(children: .contain)
                        .accessibilityIdentifier("settings.shortcuts.list")
                    }

                    if isFull {
                        Text("Twelve is the limit.")
                            .textStyle(ACEType.caption)
                            .foregroundStyle(ACEColor.muted)
                            .accessibilityIdentifier("settings.shortcuts.limit")
                    }
                }
            }
        }
        .onAppear { names = ShortcutsStore.names() }
        .onChange(of: draft) { _, value in
            if value.count > ShortcutsStore.maxLength { draft = String(value.prefix(ShortcutsStore.maxLength)) }
        }
    }

    private func add() {
        guard ShortcutsStore.add(trimmed) == nil else { return }
        names = ShortcutsStore.names()
        draft = ""
        focused = false
    }

    private func remove(at index: Int) {
        ShortcutsStore.remove(at: index)
        names = ShortcutsStore.names()
    }
}

/// One allowed name and its Remove control.
private struct ShortcutRow: View {
    let name: String
    let index: Int
    let onRemove: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Text(verbatim: name)
                .textStyle(ACEType.listRow)
                .foregroundStyle(ACEColor.ivory)
                .lineLimit(1)
                .accessibilityIdentifier("settings.shortcuts.name.\(index)")
            Spacer(minLength: 8)
            Button(action: onRemove) { Text("Remove") }
                .buttonStyle(ACEButtonStyle(kind: .outline))
                .fixedSize()
                .accessibilityIdentifier("settings.shortcuts.remove.\(index)")
                .accessibilityLabel("Remove \(name)")
        }
        .padding(.vertical, 12)
    }
}
