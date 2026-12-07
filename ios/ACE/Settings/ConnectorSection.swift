import ACEKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Connector keys (contract 4.4): create one with a label, see it once, list the active ones with when each was
/// last used, revoke with a confirm.
///
/// The new key is a secret. It lives only in this view's state, so it is gone when the sheet closes; it is never
/// logged or stored, and it reaches the pasteboard only when he taps Copy.
struct ConnectorSection: View {
    @Environment(AppModel.self) private var model

    @State private var label = ""
    @State private var keys: [ConnectorTokenInfo] = []
    @State private var newKey: NewKey?
    @State private var isCreating = false
    @State private var revoking: ConnectorTokenInfo?
    @State private var busyIDs: Set<String> = []
    @State private var note: String?
    @State private var copied = false

    struct NewKey: Equatable {
        let label: String
        let token: String
    }

    private var trimmedLabel: String { label.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var activeKeys: [ConnectorTokenInfo] { keys.filter { $0.revokedAt == nil } }

    var body: some View {
        SettingsSection(title: "Connector", note: "A key lets Claude read your day and add to it. Revoke it to cut access at once.") {
            VStack(alignment: .leading, spacing: 16) {
                if let newKey {
                    NewKeyCard(key: newKey, copied: copied, onCopy: { copy(newKey.token) },
                               onDone: { self.newKey = nil; copied = false })
                }

                HStack(spacing: 8) {
                    TextField("", text: $label, prompt: Text("Key name, e.g. Claude").foregroundStyle(ACEColor.dim))
                        .textInputAutocapitalization(.words)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit { Task { await create() } }
                        .fieldBox()
                        .accessibilityIdentifier("settings.connector.label")
                    Button { Task { await create() } } label: { Text("Create key").padding(.horizontal, 14) }
                        .buttonStyle(ACEButtonStyle(kind: .outline, height: 52))
                        .fixedSize()
                        .disabled(trimmedLabel.isEmpty || isCreating)
                        .accessibilityIdentifier("settings.connector.create")
                }

                if !activeKeys.isEmpty {
                    VStack(spacing: 0) {
                        ForEach(Array(activeKeys.enumerated()), id: \.element.id) { index, key in
                            if index > 0 { CardDivider() }
                            KeyRow(key: key, busy: busyIDs.contains(key.id)) { revoking = key }
                        }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("settings.connector.keys")
                }

                if let note {
                    Text(note)
                        .textStyle(ACEType.caption)
                        .foregroundStyle(ACEColor.muted)
                        .accessibilityIdentifier("settings.connector.note")
                }
            }
        }
        .task { await loadKeys() }
        .onDisappear {
            newKey = nil
            copied = false
        }
        .confirmationDialog(revoking.map { "Revoke \u{201C}\($0.label)\u{201D}?" } ?? "",
                            isPresented: revokingPresented, titleVisibility: .visible, presenting: revoking) { key in
            Button("Revoke key", role: .destructive) { Task { await revoke(key) } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Anything using this key loses access at once.")
        }
    }

    private var revokingPresented: Binding<Bool> {
        Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } })
    }

    // MARK: Calls

    private func loadKeys() async {
        do {
            keys = try await model.api.connectorTokens()
        } catch {
            await failed(error, "Could not load your keys.")
        }
    }

    private func create() async {
        let name = trimmedLabel
        guard !name.isEmpty, !isCreating else { return }
        isCreating = true
        defer { isCreating = false }
        note = nil
        do {
            let created = try await model.api.createConnectorToken(label: name)
            newKey = NewKey(label: name, token: created.token)
            copied = false
            label = ""
            await loadKeys()
        } catch {
            await failed(error, "That did not go through. Try again.")
        }
    }

    private func revoke(_ key: ConnectorTokenInfo) async {
        busyIDs.insert(key.id)
        defer { busyIDs.remove(key.id) }
        note = nil
        do {
            try await model.api.revokeConnectorToken(id: key.id)
            await loadKeys()
        } catch {
            await failed(error, "That did not go through. Try again.")
        }
    }

    /// A 401 here means the session ended: sign out, as the app model does for its own calls.
    private func failed(_ error: any Error, _ text: String) async {
        if let apiError = error as? ACEAPIError, apiError.isUnauthorized, !model.isFixture {
            model.isSettingsPresented = false
            await model.session.signOut()
            return
        }
        note = text
    }

    /// Only on his tap. The copy expires from the pasteboard after ten minutes.
    private func copy(_ token: String) {
        UIPasteboard.general.setItems([[UTType.plainText.identifier: token]],
                                      options: [.expirationDate: Date().addingTimeInterval(600)])
        copied = true
    }
}

/// The key just created, shown once, with Copy and Share.
private struct NewKeyCard: View {
    let key: ConnectorSection.NewKey
    let copied: Bool
    let onCopy: () -> Void
    let onDone: () -> Void

    var body: some View {
        CardContainer(padding: .all(ACEMetrics.cardPadding), shadow: false) {
            VStack(alignment: .leading, spacing: 12) {
                LabelWithDetail(label: key.label, detail: "shown once", accent: true)
                Text(verbatim: key.token)
                    .font(.system(size: 14, design: .monospaced))
                    .foregroundStyle(ACEColor.ivory)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                    .privacySensitive()
                    .accessibilityIdentifier("settings.connector.newKey")
                Text("Copy it now. ACE keeps only a fingerprint and cannot show it again.")
                    .textStyle(ACEType.caption)
                    .foregroundStyle(ACEColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Button(action: onCopy) { Text(copied ? "Copied" : "Copy").frame(maxWidth: .infinity) }
                        .buttonStyle(ACEButtonStyle(kind: .primary))
                        .accessibilityIdentifier("settings.connector.copy")
                    ShareLink(item: key.token) { Text("Share").frame(maxWidth: .infinity) }
                        .buttonStyle(ACEButtonStyle(kind: .outline))
                        .accessibilityIdentifier("settings.connector.share")
                    Button(action: onDone) { Text("Done").padding(.horizontal, 14) }
                        .buttonStyle(ACEButtonStyle(kind: .outline))
                        .accessibilityIdentifier("settings.connector.newKey.done")
                }
            }
        }
    }
}

/// One active key: its label, when it was last used, and Revoke.
private struct KeyRow: View {
    let key: ConnectorTokenInfo
    let busy: Bool
    let onRevoke: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: key.label.isEmpty ? "Key" : key.label)
                    .textStyle(ACEType.listRow)
                    .foregroundStyle(ACEColor.ivory)
                    .lineLimit(1)
                Text(Self.lastUsed(key.lastUsedAt))
                    .textStyle(ACEType.caption)
                    .foregroundStyle(ACEColor.muted)
            }
            Spacer(minLength: 8)
            Button(action: onRevoke) { Text("Revoke").padding(.horizontal, 14) }
                .buttonStyle(ACEButtonStyle(kind: .outline))
                .fixedSize()
                .disabled(busy)
                .accessibilityIdentifier("settings.connector.revoke.\(key.id)")
        }
        .padding(.vertical, 12)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("settings.connector.key.\(key.id)")
    }

    /// "Last used 3 Dec, 09:40" or "Not used yet".
    static func lastUsed(_ iso: String?) -> String {
        guard let iso, let date = parse(iso) else { return "Not used yet" }
        return "Last used " + date.formatted(.dateTime.day().month(.abbreviated).hour(.twoDigits(amPM: .omitted))
            .minute(.twoDigits))
    }

    private static func parse(_ iso: String) -> Date? {
        if let d = try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return d }
        return try? Date(iso, strategy: .iso8601)
    }
}
