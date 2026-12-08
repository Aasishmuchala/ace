import ACEKit
import SwiftUI

/// Settings, "ChatGPT" (Decisions 21, 22; OpenAI's wording, STAGE7 section 3). Not connected: "Use your ChatGPT
/// plan", OpenAI's line, and "Continue with ChatGPT". Connected: "Using ChatGPT plan", the account's email, the
/// model, who answers (ChatGPT plan or Server), "Manage usage" and Disconnect. After the first connect, once, the
/// notice "You're using your ChatGPT plan". Draws its own hairline above itself.
struct ChatGPTSettingsSection: View {
    @Environment(\.openURL) private var openURL
    private let account = ChatGPTAccount.shared

    var body: some View {
        @Bindable var account = account
        SettingsSectionDivider()
        SettingsSection(title: "ChatGPT") {
            VStack(alignment: .leading, spacing: 14) {
                if account.isConnected {
                    connected
                } else {
                    notConnected
                }
                if let note = account.note {
                    Text(note)
                        .textStyle(ACEType.caption)
                        .foregroundStyle(ACEColor.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("settings.chatgpt.note")
                }
            }
        }
        .task(id: account.usesChatGPT) { await account.loadModels() }
        .sheet(isPresented: $account.isWelcomeDue) {
            ChatGPTWelcomeSheet { account.isWelcomeDue = false }
        }
    }

    private var notConnected: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Use your ChatGPT plan")
                    .textStyle(ACEType.listRow)
                    .foregroundStyle(ACEColor.ivory)
                    .accessibilityIdentifier("settings.chatgpt.title")
                Text("Complete eligible AI requests in this app with usage included in your ChatGPT plan or credits balance.")
                    .textStyle(ACEType.detail)
                    .foregroundStyle(ACEColor.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("settings.chatgpt.description")
            }
            Button { Task { await account.connect() } } label: {
                Text("Continue with ChatGPT").frame(maxWidth: .infinity)
            }
            .buttonStyle(ACEButtonStyle(kind: .primary, sidePadding: 0))
            .disabled(account.isSigningIn)
            .accessibilityIdentifier("settings.chatgpt.connect")
        }
    }

    @ViewBuilder private var connected: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Using ChatGPT plan")
                .textStyle(ACEType.listRow)
                .foregroundStyle(ACEColor.ivory)
                .accessibilityIdentifier("settings.chatgpt.status")
            if let email = account.email {
                Text(verbatim: email)
                    .textStyle(ACEType.caption)
                    .foregroundStyle(ACEColor.muted)
                    .lineLimit(1)
                    .accessibilityIdentifier("settings.chatgpt.email")
            }
        }

        ModelRow()
        ProviderChoice()

        HStack(spacing: 8) {
            Button { openURL(ChatGPTEnvironment.manageUsageURL) } label: {
                Text("Manage usage").frame(maxWidth: .infinity)
            }
            .buttonStyle(ACEButtonStyle(kind: .outline, sidePadding: 0))
            .accessibilityIdentifier("settings.chatgpt.usage")
            Button { Task { await account.disconnect() } } label: {
                Text("Disconnect").frame(maxWidth: .infinity)
            }
            .buttonStyle(ACEButtonStyle(kind: .outline, sidePadding: 0))
            .disabled(account.isDisconnecting)
            .accessibilityIdentifier("settings.chatgpt.disconnect")
        }
    }
}

/// "Model" and the picked model's name; a menu of the models his account lists.
private struct ModelRow: View {
    private let account = ChatGPTAccount.shared

    private var current: String {
        guard let slug = account.model else { return "Default" }
        return account.models.first { $0.slug == slug }?.displayName ?? slug
    }

    var body: some View {
        Menu {
            ForEach(account.models, id: \.slug) { model in
                Button {
                    account.pick(model: model.slug)
                } label: {
                    if model.slug == account.model {
                        Label(model.displayName, systemImage: "checkmark")
                    } else {
                        Text(model.displayName)
                    }
                }
            }
        } label: {
            HStack {
                Text("Model")
                    .textStyle(ACEType.listRow)
                    .foregroundStyle(ACEColor.ivory)
                Spacer()
                Text(verbatim: current)
                    .textStyle(ACEType.detail)
                    .foregroundStyle(ACEColor.secondary)
                    .lineLimit(1)
            }
            .frame(minHeight: ACEMetrics.tapTarget)
            .contentShape(Rectangle())
        }
        .disabled(account.models.isEmpty)
        .accessibilityIdentifier("settings.chatgpt.model")
        .accessibilityValue(current)
    }
}

/// Who answers: "ChatGPT plan" or "Server" (the server's own assistant).
private struct ProviderChoice: View {
    private let account = ChatGPTAccount.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Answers come from")
                .textStyle(ACEType.detail)
                .foregroundStyle(ACEColor.muted)
            HStack(spacing: 8) {
                option("ChatGPT plan", .chatgpt)
                option("Server", .server)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("settings.chatgpt.provider")
    }

    private func option(_ title: String, _ value: AssistantProvider) -> some View {
        let chosen = account.provider == value
        return Button { account.provider = value } label: {
            Text(title).frame(maxWidth: .infinity)
        }
        .buttonStyle(ACEButtonStyle(kind: chosen ? .primary : .outline, sidePadding: 0))
        .accessibilityAddTraits(chosen ? .isSelected : [])
        .accessibilityIdentifier("settings.chatgpt.provider.\(value.rawValue)")
    }
}

/// The one-time notice after the first connect.
private struct ChatGPTWelcomeSheet: View {
    let done: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("You're using your ChatGPT plan")
                .textStyle(ACEType.headline)
                .foregroundStyle(ACEColor.ivory)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("settings.chatgpt.welcome.title")
            Text("Requests in ACE use your ChatGPT plan. Manage it in ChatGPT settings.")
                .textStyle(ACEType.body)
                .foregroundStyle(ACEColor.lineText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            Button(action: done) {
                Text("Got it").frame(maxWidth: .infinity)
            }
            .buttonStyle(ACEButtonStyle(kind: .primary, sidePadding: 0))
            .accessibilityIdentifier("settings.chatgpt.welcome.ok")
        }
        .padding(.horizontal, ACEMetrics.screenSide)
        .padding(.top, 32)
        .padding(.bottom, 16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(ACEColor.ground.ignoresSafeArea())
        .presentationBackground(ACEColor.ground)
        .presentationDetents([.height(280)])
        .presentationDragIndicator(.visible)
        .interactiveDismissDisabled()
    }
}
