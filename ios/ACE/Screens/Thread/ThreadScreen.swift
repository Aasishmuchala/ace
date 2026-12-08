import ACEKit
import SwiftUI
import UIKit

/// Thread (design/Thread.dc.html): the header with `time_label`, the conversation (newest at the bottom, 13 apart,
/// starting 26 below the header), and the composer above the nav. The conversation scrolls; scrolling to the top
/// loads older messages. While the keyboard is up the composer rides on it (the nav goes under the keyboard).
struct ThreadScreen: View {
    @Environment(AppModel.self) private var model

    /// Where the keyboard's top edge is, in global coordinates (infinity when it is down).
    @State private var keyboardTop: CGFloat = .infinity
    /// The composer's bottom edge with no keyboard, in global coordinates.
    @State private var composerRestBottom: CGFloat = 0

    /// The conversation's scroll position (kept at the bottom edge when something new arrives).
    @State private var position = ScrollPosition(edge: .bottom)

    /// Gap between the composer and the keyboard.
    private static let keyboardGap: CGFloat = 8

    private var lift: CGFloat {
        guard keyboardTop.isFinite, composerRestBottom > 0 else { return 0 }
        return max(0, composerRestBottom + Self.keyboardGap - keyboardTop)
    }

    private var voice: any VoiceEngine { ThreadLaunch.fakeEngine ?? model.voiceEngine }

    var body: some View {
        ScreenScaffold(.thread, headerLabel: model.state?.header.timeLabel ?? "") {
            VStack(spacing: 0) {
                conversation
                ThreadAssistantNote()
                ThreadComposer(voice: voice) { text in
                    Task { await model.send(text) }
                }
                .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { bottom in
                    composerRestBottom = bottom + lift
                }
            }
            .padding(.bottom, lift)
        }
        .ignoresSafeArea(.keyboard)
        .environment(UsedBlocks.shared)
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) {
            keyboardChanged($0)
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) {
            keyboardChanged($0, hiding: true)
        }
    }

    // MARK: Conversation

    private var conversation: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 13) {
                if model.messages.isEmpty && !model.hasLoaded {
                    placeholders
                }
                ForEach(model.messages) { message in
                    MessageView(message: message, failed: model.failedMessageIDs.contains(message.id)) {
                        Task { await model.retry(messageID: message.id) }
                    }
                }
                if model.isAwaitingReply {
                    AwaitingMark()
                }
            }
        }
        .scrollPosition($position)
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .contentMargins(.top, 26, for: .scrollContent)
        .contentMargins(.bottom, 16, for: .scrollContent)
        .defaultScrollAnchor(.top, for: .alignment)
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        .defaultScrollAnchor(.bottom, for: .sizeChanges)
        // Messages fade out under the header and above the composer instead of being cut.
        .mask {
            VStack(spacing: 0) {
                LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom)
                    .frame(height: 22)
                Color.black
                LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                    .frame(height: 10)
            }
        }
        .onScrollGeometryChange(for: Bool.self) { geometry in
            geometry.contentSize.height > geometry.containerSize.height
                && geometry.contentOffset.y + geometry.contentInsets.top < 60
        } action: { _, isNearTop in
            if isNearTop, model.hasMoreMessages {
                Task { await model.loadOlderMessages() }
            }
        }
        .onChange(of: model.messages.last?.id) { _, _ in followNewest() }
        .onChange(of: model.isAwaitingReply) { _, _ in followNewest() }
        // The keyboard lifted the composer: follow it too.
        .onChange(of: lift) { _, _ in followNewest() }
    }

    /// Dim shapes in the thread's rhythm while the first load runs (never a spinner on a blank screen).
    private var placeholders: some View {
        VStack(alignment: .leading, spacing: 13) {
            ForEach(0..<3, id: \.self) { i in
                let shape = UnevenRoundedRectangle(topLeadingRadius: 12, bottomLeadingRadius: 12,
                                                   bottomTrailingRadius: 2, topTrailingRadius: 12)
                shape.fill(ACEColor.card)
                    .frame(width: [220, 160, 250][i], height: 42)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                VStack(alignment: .leading, spacing: 6) {
                    AssistantMark().opacity(0.4)
                    RoundedRectangle(cornerRadius: 4).fill(ACEColor.card)
                        .frame(width: [200, 240, 150][i], height: 14)
                }
            }
        }
        .accessibilityHidden(true)
    }

    /// Scrolls to the newest message now, and once more when the layout has settled: a new bubble, the reply
    /// after it, or the keyboard's lift can still be changing the content's height when the first scroll picks its
    /// target, which would leave the newest line under the composer.
    private func followNewest() {
        scrollToBottom()
        Task {
            try? await Task.sleep(for: .milliseconds(350))
            scrollToBottom()
        }
    }

    private func scrollToBottom() {
        withAnimation(.easeOut(duration: 0.25)) {
            position.scrollTo(edge: .bottom)
        }
    }

    // MARK: Keyboard

    private func keyboardChanged(_ note: Notification, hiding: Bool = false) {
        let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double) ?? 0.25
        let top: CGFloat = if !hiding, let end, end.height > 0 { end.minY } else { .infinity }
        withAnimation(.easeOut(duration: duration)) {
            keyboardTop = top
        }
    }
}
