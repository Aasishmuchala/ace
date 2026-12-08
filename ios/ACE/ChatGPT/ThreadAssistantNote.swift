import ACEKit
import SwiftUI

/// The quiet line directly above Thread's composer when ChatGPT is involved (OpenAI's wording, STAGE7 section 3):
/// "Using ChatGPT plan" while his messages go to ChatGPT; "Usage limit reached." with "Manage usage" after the last
/// reply hit the limit; "ChatGPT needs attention in Settings." after `not_eligible` or `auth` (the stored reply
/// already says what happened). Nothing otherwise.
struct ThreadAssistantNote: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    private let account = ChatGPTAccount.shared

    private enum Line { case plan, limit, attention }

    private var line: Line? {
        guard model.api is any RelayServer else { return nil }
        switch model.lastRelayError {
        case "usage_limit": return .limit
        case "not_eligible", "auth": return .attention
        default: return account.usesChatGPT ? .plan : nil
        }
    }

    var body: some View {
        if let line {
            HStack(spacing: 10) {
                Text(text(line))
                    .textStyle(ACEType.caption)
                    .foregroundStyle(line == .plan ? ACEColor.dim : ACEColor.muted)
                    .lineLimit(1)
                    .accessibilityIdentifier("thread.plan")
                if line == .limit {
                    Button("Manage usage") { openURL(ChatGPTEnvironment.manageUsageURL) }
                        .buttonStyle(.plain)
                        .textStyle(ACEType.caption)
                        .foregroundStyle(ACEColor.accent)
                        .frame(minHeight: 28)
                        .contentShape(Rectangle())
                        .accessibilityIdentifier("thread.plan.usage")
                }
                Spacer(minLength: 0)
            }
            .padding(.top, 6)
            .padding(.bottom, 2)
        }
    }

    private func text(_ line: Line) -> String {
        switch line {
        case .plan: "Using ChatGPT plan"
        case .limit: "Usage limit reached."
        case .attention: "ChatGPT needs attention in Settings."
        }
    }
}
