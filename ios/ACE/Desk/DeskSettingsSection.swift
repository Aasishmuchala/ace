import ACEKit
import SwiftUI

/// Settings, "Sthyra Desk" (4.12). Not connected: one row, Connect. Connected: the desk's name, the host, the key
/// as its first 10 characters and "…", when it was connected, when the desk last answered, and Refresh now,
/// Scan a new code and Disconnect (which asks first). The key itself never reaches the phone again.
struct DeskSettingsSection: View {
    @Environment(AppModel.self) private var model

    @State private var info: DeskInfo?
    @State private var isConnectPresented = false
    @State private var isConfirmingDisconnect = false
    @State private var isBusy = false
    @State private var note: String?

    var body: some View {
        SettingsSection(title: "Sthyra Desk") {
            VStack(alignment: .leading, spacing: 14) {
                if let info, info.connected {
                    connected(info)
                } else {
                    Button { isConnectPresented = true } label: {
                        Text("Connect").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(ACEButtonStyle(kind: .outline, sidePadding: 0))
                    .disabled(info == nil)
                    .accessibilityIdentifier("settings.desk.connect")
                }

                if let note {
                    Text(note)
                        .textStyle(ACEType.caption)
                        .foregroundStyle(ACEColor.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("settings.desk.note")
                }
            }
        }
        .task { await loadInfo() }
        .sheet(isPresented: $isConnectPresented, onDismiss: { Task { await loadInfo() } }) {
            DeskConnectSheet()
        }
        .confirmationDialog("Disconnect the desk?", isPresented: $isConfirmingDisconnect,
                            titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) { Task { await disconnect() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("ACE forgets the key. Switch it off in the desk's Settings too.")
        }
    }

    @ViewBuilder private func connected(_ info: DeskInfo) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: info.deskName ?? "Sthyra Desk")
                .textStyle(ACEType.listRow)
                .foregroundStyle(ACEColor.ivory)
                .lineLimit(1)
                .accessibilityIdentifier("settings.desk.name")
            ForEach(Self.details(info), id: \.self) { line in
                Text(verbatim: line)
                    .textStyle(ACEType.caption)
                    .foregroundStyle(ACEColor.muted)
            }
            if info.status == "key_off" {
                Text("The desk key is off. Make a new key and scan it.")
                    .textStyle(ACEType.caption)
                    .foregroundStyle(ACEColor.accent)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 2)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("settings.desk.info")

        HStack(spacing: 8) {
            Button { Task { await refresh() } } label: { Text("Refresh now").frame(maxWidth: .infinity) }
                .buttonStyle(ACEButtonStyle(kind: .outline, sidePadding: 0))
                .disabled(isBusy || info.status == "key_off")
                .accessibilityIdentifier("settings.desk.refresh")
            Button { isConnectPresented = true } label: { Text("Scan a new code").frame(maxWidth: .infinity) }
                .buttonStyle(ACEButtonStyle(kind: .outline, sidePadding: 0))
                .disabled(isBusy)
                .accessibilityIdentifier("settings.desk.scan")
        }
        Button { isConfirmingDisconnect = true } label: { Text("Disconnect").frame(maxWidth: .infinity) }
            .buttonStyle(ACEButtonStyle(kind: .outline, sidePadding: 0))
            .disabled(isBusy)
            .accessibilityIdentifier("settings.desk.disconnect")
    }

    /// The host, the key's prefix, "Connected 7 Dec 2026" and "Last answer 3 min ago".
    static func details(_ info: DeskInfo, now: Date = Date()) -> [String] {
        var lines: [String] = []
        if let host = info.host { lines.append(host) }
        if let prefix = info.keyPrefix { lines.append(prefix + "…") }
        if let connected = info.connectedAt.flatMap(parse) {
            lines.append("Connected " + connected.formatted(.dateTime.day().month(.abbreviated).year()))
        }
        if let last = info.lastOkAt.flatMap(parse) {
            lines.append("Last answer " + age(now.timeIntervalSince(last)))
        } else {
            lines.append("No answer yet")
        }
        return lines
    }

    /// As the card's `ageLabel`: "just now", "4 min ago", "2 h ago", "3 d ago".
    static func age(_ seconds: TimeInterval) -> String {
        if seconds < 120 { return "just now" }
        let minutes = Int(seconds / 60)
        if minutes < 60 { return "\(minutes) min ago" }
        let hours = minutes / 60
        if hours < 24 { return "\(hours) h ago" }
        return "\(hours / 24) d ago"
    }

    private static func parse(_ iso: String) -> Date? {
        if let d = try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return d }
        return try? Date(iso, strategy: .iso8601)
    }

    // MARK: Calls

    private func loadInfo() async {
        do {
            info = try await model.api.deskStatus()
        } catch {
            await failed(error, "Could not read the desk connection.")
        }
    }

    private func refresh() async {
        isBusy = true
        defer { isBusy = false }
        note = nil
        do {
            model.apply(try await model.api.deskRefresh())
            await loadInfo()
            note = "Refreshed."
        } catch {
            await failed(error, (error as? ACEAPIError)?.message ?? "That did not go through. Try again.")
        }
    }

    private func disconnect() async {
        isBusy = true
        defer { isBusy = false }
        note = nil
        do {
            model.apply(try await model.api.deskDisconnect())
            NotificationCenter.default.post(name: .aceNeedsReload, object: nil)
            await loadInfo()
        } catch {
            await failed(error, (error as? ACEAPIError)?.message ?? "That did not go through. Try again.")
        }
    }

    /// A 401 means the session ended: sign out, as the connector section does.
    private func failed(_ error: any Error, _ text: String) async {
        if let apiError = error as? ACEAPIError, apiError.isUnauthorized, !model.isFixture {
            model.isSettingsPresented = false
            await model.signOut(sessionEnded: true)
            return
        }
        note = text
    }
}
