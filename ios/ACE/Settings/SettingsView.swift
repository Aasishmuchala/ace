import ACEKit
import SwiftUI
import UIKit

/// Settings: one quiet list on the ground colour, no design file. Each section is a small tracked label over its
/// rows, sections divided by a hairline. Order: name, ChatGPT, Gmail, Calendar, Shortcuts, Connector, Sthyra Desk,
/// Sign out, version. A new section goes in `body` in its place. ChatGPT, Gmail and Shortcuts draw their own hairline
/// above them, so an empty one leaves no double line.
struct SettingsView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 0) {
            SettingsTopBar()
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    NameSection()
                    ChatGPTSettingsSection()
                    MailSettingsSection()
                    SettingsSectionDivider()
                    CalendarSection()
                    ShortcutsSettingsSection()
                    SettingsSectionDivider()
                    ConnectorSection()
                    SettingsSectionDivider()
                    DeskSettingsSection()
                    SettingsSectionDivider()
                    SignOutSection()
                    VersionLine()
                }
                .padding(.horizontal, ACEMetrics.screenSide)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
        }
        .background(ACEColor.ground.ignoresSafeArea())
        .presentationBackground(ACEColor.ground)
        .presentationDragIndicator(.visible)
        .foregroundStyle(ACEColor.ivory)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("settings.screen")
    }
}

// MARK: Frame

/// "Settings" on the left, "Done" on the right, the wordmark's 13 pt row height.
private struct SettingsTopBar: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        HStack {
            SmallLabel("Settings")
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button("Done") { model.isSettingsPresented = false }
                .buttonStyle(.plain)
                .textStyle(ACEType.button)
                .foregroundStyle(ACEColor.ivory)
                .frame(minWidth: ACEMetrics.tapTarget, minHeight: ACEMetrics.tapTarget, alignment: .trailing)
                .contentShape(Rectangle())
                .accessibilityIdentifier("settings.done")
        }
        .padding(.top, 22)
        .padding(.horizontal, ACEMetrics.screenSide)
        .padding(.bottom, 4)
    }
}

/// A section: the small label, an optional one-line note, then the rows.
struct SettingsSection<Content: View>: View {
    let title: String
    var note: String? = nil
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SmallLabel(title)
                .accessibilityAddTraits(.isHeader)
            if let note {
                Text(note)
                    .textStyle(ACEType.detail)
                    .foregroundStyle(ACEColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 8)
            }
            content
                .padding(.top, 14)
        }
        .padding(.vertical, 24)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct SettingsSectionDivider: View {
    var body: some View { CardDivider() }
}

// MARK: Name

/// The name in the greeting ("Good morning, Aasish"), saved with `set_display_name` (0 to 40 characters).
private struct NameSection: View {
    @Environment(AppModel.self) private var model
    @State private var name = ""
    @State private var saved = ""
    @State private var isSaving = false
    @State private var note: String?
    @FocusState private var focused: Bool

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var changed: Bool { trimmed != saved }

    var body: some View {
        SettingsSection(title: "Your name", note: "Used in the greeting on Brief.") {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    TextField("", text: $name, prompt: Text("Name").foregroundStyle(ACEColor.dim))
                        .textContentType(.givenName)
                        .textInputAutocapitalization(.words)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .focused($focused)
                        .onSubmit { Task { await save() } }
                        .fieldBox()
                        .accessibilityIdentifier("settings.name")
                    Button { Task { await save() } } label: { Text("Save") }
                        .buttonStyle(ACEButtonStyle(kind: .outline, height: 52))
                        .fixedSize()
                        .disabled(!changed || isSaving)
                        .accessibilityIdentifier("settings.name.save")
                }
                if let note {
                    Text(note)
                        .textStyle(ACEType.caption)
                        .foregroundStyle(ACEColor.muted)
                        .accessibilityIdentifier("settings.name.note")
                }
            }
        }
        .onAppear {
            let current = model.state?.profile.displayName ?? ""
            name = current
            saved = current
        }
        .onChange(of: name) { _, value in
            if value.count > 40 { name = String(value.prefix(40)) }
            note = nil
        }
    }

    private func save() async {
        guard changed, !isSaving else { return }
        let value = trimmed
        isSaving = true
        defer { isSaving = false }
        if await model.runOp("set_display_name", ["name": .string(value)]) {
            saved = value
            name = value
            focused = false
            note = "Saved."
        } else {
            note = "That did not go through. Try again."
        }
    }
}

// MARK: Calendar

/// Calendar access in words, with a way to the system settings when it was refused.
private struct CalendarSection: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var status: CalendarStatus = .unavailable

    var body: some View {
        SettingsSection(title: "Calendar") {
            VStack(alignment: .leading, spacing: 14) {
                Text(Self.words(for: status))
                    .textStyle(ACEType.line)
                    .foregroundStyle(ACEColor.lineText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("settings.calendar.status")
                if status == .denied {
                    Button("Open iPhone Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    }
                    .buttonStyle(ACEButtonStyle(kind: .outline))
                    .accessibilityIdentifier("settings.calendar.open")
                }
            }
        }
        .onAppear { status = model.calendarSource.status }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { status = model.calendarSource.status }
        }
    }

    static func words(for status: CalendarStatus) -> String {
        switch status {
        case .authorized: "On. ACE reads meeting times to show your free time, and adds a block only when you tap."
        case .denied: "Off. Allow full calendar access for ACE in iPhone Settings to see your free time."
        case .notDetermined: "Not asked yet. ACE asks the next time it loads your day."
        case .unavailable: "Not in use on this build."
        }
    }
}

// MARK: Sign out and version

private struct SignOutSection: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        SettingsSection(title: "Account") {
            Button {
                let model = model
                model.isSettingsPresented = false
                Task { await model.signOut() }
            } label: {
                Text("Sign out").frame(maxWidth: .infinity)
            }
            .buttonStyle(ACEButtonStyle(kind: .outline, sidePadding: 0))
            .accessibilityIdentifier("settings.signOut")
        }
    }
}

private struct VersionLine: View {
    var body: some View {
        Text("ACE \(AppConfig.version)")
            .textStyle(ACEType.caption)
            .foregroundStyle(ACEColor.dim)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 4)
            .accessibilityIdentifier("settings.version")
    }
}
