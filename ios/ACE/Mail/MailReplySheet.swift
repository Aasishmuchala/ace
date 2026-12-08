import ACEKit
import SwiftUI

/// The reply sheet for a "Review reply" card (contract 4.26), shown by `ShellView` while `AppModel.mailReply` is set.
func makeMailReplySheet(action: MailReplyAction) -> some View {
    MailReplySheet(action: action)
}

/// Placeholder until T69: the slate ground and a close button. It calls nothing.
struct MailReplySheet: View {
    @Environment(AppModel.self) private var model

    let action: MailReplyAction

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Spacer()
                Button("Close") { model.closeMailReply() }
                    .buttonStyle(.plain)
                    .textStyle(ACEType.button)
                    .foregroundStyle(ACEColor.ivory)
                    .frame(minWidth: ACEMetrics.tapTarget, minHeight: ACEMetrics.tapTarget, alignment: .trailing)
                    .contentShape(Rectangle())
                    .accessibilityIdentifier("mail.reply.close")
            }
            .padding(.top, 22)
            .padding(.horizontal, ACEMetrics.screenSide)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(ACEColor.ground.ignoresSafeArea())
        .presentationBackground(ACEColor.ground)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mail.reply.sheet")
    }
}
