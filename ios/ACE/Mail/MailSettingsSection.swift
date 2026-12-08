import SwiftUI

/// Settings, "Gmail", after ChatGPT (contract 4.26). The note under the title says what ACE does with his mail. Not
/// set up (no client id in this build): the sentence and no button. Not connected: "Connect Gmail". Connected: the
/// account's address and "Disconnect". The last sign-in sentence goes under it. Draws its own hairline above itself.
struct MailSettingsSection: View {
    private let session = MailSession.shared

    private var sentence: String? {
        session.state == .notSetUp ? "Gmail is not set up in this build." : session.note
    }

    var body: some View {
        SettingsSectionDivider()
        SettingsSection(title: "Gmail",
                        note: "ACE reads the mail that waits on you and writes replies. Nothing is sent until you tap Send.") {
            VStack(alignment: .leading, spacing: 14) {
                switch session.state {
                case .notSetUp:
                    EmptyView()
                case .disconnected:
                    Button { Task { await session.connect() } } label: {
                        Text("Connect Gmail").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(ACEButtonStyle(kind: .primary, sidePadding: 0))
                    .disabled(session.isSigningIn)
                    .accessibilityIdentifier("settings.mail.connect")
                case .connected(let email):
                    connected(email)
                }
                if let sentence {
                    Text(sentence)
                        .textStyle(ACEType.caption)
                        .foregroundStyle(ACEColor.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("settings.mail.note")
                }
            }
        }
    }

    @ViewBuilder private func connected(_ email: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Connected")
                .textStyle(ACEType.listRow)
                .foregroundStyle(ACEColor.ivory)
            if !email.isEmpty {
                Text(verbatim: email)
                    .textStyle(ACEType.caption)
                    .foregroundStyle(ACEColor.muted)
                    .lineLimit(1)
                    .accessibilityIdentifier("settings.mail.account")
            }
        }
        Button { Task { await session.disconnect() } } label: {
            Text("Disconnect").frame(maxWidth: .infinity)
        }
        .buttonStyle(ACEButtonStyle(kind: .outline, sidePadding: 0))
        .disabled(session.isDisconnecting)
        .accessibilityIdentifier("settings.mail.disconnect")
    }
}
