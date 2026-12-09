import ACEKit
import SwiftUI

/// The reply sheet for a "Review reply" card (contract 4.26), shown by `ShellView` while `AppModel.mailReply` is set.
func makeMailReplySheet(action: MailReplyAction) -> some View {
    MailReplySheet(action: action)
}

/// The reply sheet: who the reply goes to (as the server read it), the subject, the text he can change until his
/// first tap, then Send (one draft, one send) or Save as draft (one draft). All of the work is `MailReplyModel`'s;
/// this view only draws its phase and hands it the two taps.
struct MailReplySheet: View {
    @Environment(AppModel.self) private var model

    let action: MailReplyAction

    var body: some View {
        MailReplyContent(reply: MailReplyModel.forCard(action: action, buttonID: model.mailReplyButtonID, app: model))
    }
}

private struct MailReplyContent: View {
    @Environment(AppModel.self) private var model
    @State private var reply: MailReplyModel

    init(reply: MailReplyModel) {
        _reply = State(initialValue: reply)
    }

    var body: some View {
        VStack(spacing: 0) {
            topRow
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    field("To", value: reply.thread?.to ?? reply.action.toName, id: "mail.reply.to")
                    othersToggle
                    field("Subject", value: reply.thread?.subject ?? reply.action.subject, id: "mail.reply.subject")
                    editor
                }
                .padding(.horizontal, ACEMetrics.screenSide)
                .padding(.top, 14)
                .padding(.bottom, 24)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { footer }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(ACEColor.ground.ignoresSafeArea())
        .presentationBackground(ACEColor.ground)
        .presentationDragIndicator(.visible)
        .foregroundStyle(ACEColor.ivory)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mail.reply.sheet")
        .task { await reply.load() }
    }

    // MARK: Parts

    /// "Reply" on the left, "Close" on the right, as the settings sheet's top row.
    private var topRow: some View {
        HStack {
            SmallLabel("Reply")
                .accessibilityAddTraits(.isHeader)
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
        .padding(.bottom, 4)
    }

    private func field(_ label: String, value: String, id: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            SmallLabel(label)
            Text(verbatim: value)
                .textStyle(ACEType.line)
                .foregroundStyle(ACEColor.lineText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier(id)
        }
    }

    /// "Also to the {n} others", off by default, only when the thread has others; the others listed when on.
    @ViewBuilder private var othersToggle: some View {
        if let others = reply.thread?.others, !others.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Toggle(isOn: $reply.all) {
                    Text(verbatim: "Also to the \(others.count) \(others.count == 1 ? "other" : "others")")
                        .textStyle(ACEType.line)
                        .foregroundStyle(ACEColor.ivory)
                }
                .tint(ACEColor.accent)
                .disabled(!reply.isEditable)
                .accessibilityIdentifier("mail.reply.all")
                if reply.all {
                    Text(verbatim: others.joined(separator: "\n"))
                        .textStyle(ACEType.detail)
                        .foregroundStyle(ACEColor.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("mail.reply.others")
                }
            }
        }
    }

    /// The reply text, editable until the first tap on Send or Save.
    private var editor: some View {
        let shape = RoundedRectangle(cornerRadius: ACEMetrics.buttonRadius, style: .continuous)
        return TextEditor(text: $reply.body)
            .textStyle(ACEType.message)
            .foregroundStyle(reply.isEditable ? ACEColor.ivory : ACEColor.secondary)
            .tint(ACEColor.accent)
            .scrollContentBackground(.hidden)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(minHeight: 180)
            .background(shape.fill(ACEColor.card))
            .overlay(shape.strokeBorder(ACEColor.busy, lineWidth: 1))
            .disabled(!reply.isEditable)
            .accessibilityIdentifier("mail.reply.body")
    }

    /// The note, then the buttons: Send and Save as draft; "Try again" in place of the tap it repeats; "Done" (and
    /// "Open Gmail" where it helps) once the work is over.
    private var footer: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let note = reply.note {
                Text(verbatim: note)
                    .textStyle(ACEType.line)
                    .foregroundStyle(ACEColor.lineText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("mail.reply.note")
            }
            HStack(spacing: 8) {
                if reply.isFinished {
                    Button("Done") { model.closeMailReply() }
                        .buttonStyle(ACEButtonStyle(kind: .primary))
                        .accessibilityIdentifier("mail.reply.done")
                    if reply.offersGmail {
                        Button("Open Gmail") { Task { await Self.openGmail() } }
                            .buttonStyle(ACEButtonStyle(kind: .outline))
                            .accessibilityIdentifier("mail.reply.open")
                    }
                } else if let again = reply.tryAgainIntent {
                    Button("Try again") { tap(again) }
                        .buttonStyle(ACEButtonStyle(kind: again == .send ? .primary : .outline))
                        .disabled(reply.isBusy)
                        .accessibilityIdentifier(again == .send ? "mail.reply.send" : "mail.reply.draft")
                } else {
                    if reply.action.send {
                        Button("Send") { tap(.send) }
                            .buttonStyle(ACEButtonStyle(kind: .primary))
                            .disabled(!canTap)
                            .accessibilityIdentifier("mail.reply.send")
                    }
                    Button("Save as draft") { tap(.save) }
                        .buttonStyle(ACEButtonStyle(kind: .outline))
                        .disabled(!canTap)
                        .accessibilityIdentifier("mail.reply.draft")
                }
                Spacer(minLength: 0)
            }
        }
        .padding(.horizontal, ACEMetrics.screenSide)
        .padding(.top, 12)
        .padding(.bottom, ACEMetrics.screenBottom)
        .background(ACEColor.ground)
    }

    /// Send and Save are on only in `ready` with some text.
    private var canTap: Bool { reply.isEditable && reply.hasText }

    /// Hands one tap to the model. The model moves its phase on before its first request, so a second tap finds
    /// the buttons off and a phase that takes no tap.
    private func tap(_ intent: MailReplyModel.Intent) {
        let reply = reply
        Task {
            switch intent {
            case .send: await reply.send()
            case .save: await reply.save()
            }
        }
    }

    /// The Gmail app if it takes the link, else Gmail on the web (4.26). No link-support probe.
    private static func openGmail() async {
        if let app = URL(string: "googlegmail://"), await AppModel.systemOpenURL(app) { return }
        if let web = URL(string: "https://mail.google.com/") { _ = await AppModel.systemOpenURL(web) }
    }
}
