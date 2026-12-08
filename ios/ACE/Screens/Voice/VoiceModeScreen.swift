import ACEKit
import SwiftUI
import UIKit

/// Voice mode, shown full screen by `ShellView` while `AppModel.isVoicePresented`.
@MainActor @ViewBuilder
func makeVoiceModeScreen() -> some View {
    VoiceModeScreen()
}

/// Voice mode: Thread's ground and warm glow; the state in small capitals ("Listening", "Thinking", "ACE",
/// "Ended", accent while listening); one Newsreader paragraph (his words, or the first sentence ACE is saying); the
/// composer's 18-bar meter; the last reply's buttons drawn by the thread's own button views; and the clay End pill.
/// A tap anywhere else is the turn's `tap` (stop listening and take the words, or cut ACE short).
///
/// Listening starts when the screen appears. Closing it, or the app leaving the foreground, ends the turn and gives
/// the microphone and audio session back; the screen is kept awake while it is open.
struct VoiceModeScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase
    @State private var voice: VoiceModeModel?

    var body: some View {
        ZStack {
            GlowBackground(glow: .thread)
            if let voice {
                VoiceModeContent(voice: voice) {
                    voice.end()
                    app.isVoicePresented = false
                }
            }
        }
        .environment(UsedBlocks.shared)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("voice.screen")
        .onAppear {
            UIApplication.shared.isIdleTimerDisabled = true
            guard voice == nil else { return }
            let model = makeVoiceModeModel(app: app)
            voice = model
            model.begin()
        }
        .onDisappear {
            UIApplication.shared.isIdleTimerDisabled = false
            voice?.shutDown()
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background: voice?.appLeft(background: true)
            case .inactive: voice?.appLeft(background: false)
            default: break
            }
        }
    }
}

private struct VoiceModeContent: View {
    let voice: VoiceModeModel
    let onEnd: () -> Void

    /// The pill: 44 high like every button, wide enough to find without looking.
    private static let endWidth: CGFloat = 132

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            stateLabel
            Spacer(minLength: 24)
            Text(verbatim: voice.paragraph)
                .textStyle(ACEType.headline)
                .foregroundStyle(voice.isEnded ? ACEColor.secondary : ACEColor.ivory)
                .fixedSize(horizontal: false, vertical: true)
                .cssLineBox(ACEType.headline)
                .frame(maxWidth: .infinity, alignment: .leading)
                .animation(.easeOut(duration: 0.18), value: voice.paragraph)
                .accessibilityIdentifier("voice.text")
            LevelMeter(levels: voice.levels)
                .animation(.easeOut(duration: 0.08), value: voice.levels)
                .padding(.top, 28)
                .accessibilityElement()
                .accessibilityLabel("Level")
                .accessibilityIdentifier("voice.meter")
            if !voice.shownButtons.isEmpty {
                BlockButtonsView(buttons: voice.shownButtons, key: voice.buttonsKey, message: voice.replyID)
                    .padding(.top, 24)
            }
            Spacer(minLength: 24)
            endPill
                .frame(maxWidth: .infinity)
            spokenForTests
        }
        .padding(.top, ACEMetrics.screenTop)
        .padding(.horizontal, ACEMetrics.screenSide)
        .padding(.bottom, ACEMetrics.screenBottom)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        .onTapGesture { voice.tap() }
    }

    private var stateLabel: some View {
        Text(verbatim: voice.stateWord)
            .textStyle(ACEType.label)
            .foregroundStyle(voice.stateWord == "Listening" ? ACEColor.accent : ACEColor.muted)
            .accessibilityLabel(Text(verbatim: voice.stateWord))
            .accessibilityValue(Text(verbatim: trail))
            .accessibilityIdentifier("voice.state")
    }

    private var endPill: some View {
        Button(action: onEnd) {
            Text(verbatim: "End")
                .textStyle(ACEType.buttonPrimary)
                .foregroundStyle(ACEColor.ground)
                .frame(width: Self.endWidth, height: ACEMetrics.tapTarget)
                .background {
                    Capsule()
                        .fill(ACEColor.accent)
                        .shadow(color: ACEColor.accentGlow(0.45), radius: 11)
                }
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("voice.end")
        .accessibilityLabel("End")
        .accessibilityHint("Closes voice mode")
    }

    /// The state words seen so far (Debug fakes only), so a test can see "Thinking" however short it was.
    private var trail: String {
        #if DEBUG
        voice.trail.joined(separator: " ")
        #else
        ""
        #endif
    }

    /// The sentence the silent fake "spoke", in a hidden element (Debug fakes only).
    @ViewBuilder private var spokenForTests: some View {
        #if DEBUG
        if let silent = voice.speech as? SilentSpeechOutput {
            Text(verbatim: silent.spoken)
                .font(.system(size: 1))
                .foregroundStyle(Color.clear)
                .frame(width: 1, height: 1)
                .accessibilityIdentifier("voice.spoken")
        }
        #endif
    }
}
