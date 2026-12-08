import SwiftUI

/// Thread's composer, in three states:
/// - resting: the Brief bar's look (56 high inside the border, 58 overall, radius 12, #1A1918, 1 pt #3D3D3A border, the 40 pt accent mic circle,
///   "Tell ACE anything" in #B0AEA5), but the placeholder is a real text field;
/// - typing: the same bar with a #73726C border, the text field growing to four lines and the ivory send circle;
/// - listening (design/Thread.dc.html): 60 high inside the border (62 overall), padding 0 16 0 8, gap 14, border rgba(217,119,87,0.55) with a
///   36 pt glow, the 44 pt accent stop circle with its 6 pt ring and glow, the 18-bar level meter, "Listening".
///
/// The mic listens through `voice` when it is available; otherwise it opens the keyboard.
struct ThreadComposer: View {
    let voice: any VoiceEngine
    let onSend: (String) -> Void

    @State private var draft = ThreadLaunch.draft ?? ""
    @FocusState private var focused: Bool
    @State private var listening = false
    @State private var levels: [Double] = Array(repeating: 0, count: LevelMeter.liveBars)
    @State private var partial = ""
    @State private var listenTask: Task<Void, Never>?

    private var canSend: Bool { !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var typing: Bool { focused || !draft.isEmpty }

    var body: some View {
        Group {
            if listening { listeningBar } else { textBar }
        }
        .animation(.easeOut(duration: 0.18), value: listening)
        .animation(.easeOut(duration: 0.15), value: canSend)
        .onAppear {
            if ThreadLaunch.listenOnAppear { startListening() }
            if ThreadLaunch.draft != nil { focused = true }
        }
        .onDisappear { stopListening() }
    }

    // MARK: Resting and typing

    private var textBar: some View {
        let shape = RoundedRectangle(cornerRadius: ACEMetrics.cardRadius, style: .continuous)
        return HStack(alignment: .bottom, spacing: 12) {
            VoiceEntryButton()
            Button(action: startListening) {
                MicCircle()
                    .frame(height: ACEMetrics.composerHeight)
                    // The circle is 40 wide; the tap target reaches 44 into the bar's side padding.
                    .contentShape(Rectangle().inset(by: -(ACEMetrics.tapTarget - ACEMetrics.composerMic) / 2))
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("thread.mic")
            .accessibilityLabel("Speak")
            .accessibilityHint(voice.isAvailable ? "Starts listening" : "Opens the keyboard")

            TextField("", text: $draft,
                      prompt: Text(verbatim: "Tell ACE anything").foregroundStyle(ACEColor.secondary),
                      axis: .vertical)
                .textStyle(ACEType.composer)
                .foregroundStyle(ACEColor.ivory)
                .tint(ACEColor.accent)
                .lineLimit(1...4)
                .focused($focused)
                .submitLabel(.send)
                .onSubmit(send)
                .padding(.vertical, 18)
                .frame(minHeight: ACEMetrics.composerHeight)
                .accessibilityIdentifier("composer")
                .accessibilityLabel("Tell ACE anything")

            if canSend {
                Button(action: send) {
                    ZStack {
                        Circle().fill(ACEColor.ivory)
                        SendGlyph().glyph(size: 16)
                            .foregroundStyle(ACEColor.ground)
                    }
                    .frame(width: ACEMetrics.composerMic, height: ACEMetrics.composerMic)
                    .frame(height: ACEMetrics.composerHeight)
                    .contentShape(Rectangle().inset(by: -(ACEMetrics.tapTarget - ACEMetrics.composerMic) / 2))
                }
                .buttonStyle(.plain)
                .transition(.scale(scale: 0.6).combined(with: .opacity))
                .accessibilityIdentifier("thread.send")
                .accessibilityLabel("Send")
            }
        }
        .padding(.leading, 8)
        .padding(.trailing, canSend ? 8 : 16)
        .frame(maxWidth: .infinity, minHeight: ACEMetrics.composerHeight)
        .padding(ACEMetrics.composerBorder)
        .background { shape.fill(ACEColor.card) }
        .overlay { shape.strokeBorder(typing ? ACEColor.outline : ACEColor.busy, lineWidth: ACEMetrics.composerBorder) }
        .contentShape(shape)
        .onTapGesture { focused = true }
    }

    // MARK: Listening

    private var listeningBar: some View {
        let shape = RoundedRectangle(cornerRadius: ACEMetrics.cardRadius, style: .continuous)
        return HStack(spacing: 14) {
            Button(action: stopListening) {
                ZStack {
                    Circle()
                        .fill(ACEColor.accent)
                        .shadow(color: ACEColor.accentGlow(0.5), radius: 12)
                        .background {
                            Circle()
                                .fill(ACEColor.accentGlow(0.16))
                                .padding(-6)
                        }
                    MicGlyph().glyph(size: 18)
                        .foregroundStyle(ACEColor.ground)
                }
                .frame(width: ACEMetrics.tapTarget, height: ACEMetrics.tapTarget)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("thread.stop")
            .accessibilityLabel("Stop listening")

            LevelMeter(levels: levels)
                .frame(maxWidth: .infinity)

            Text(verbatim: "Listening")
                .textStyle(ACEType.label)
                .foregroundStyle(ACEColor.accent)
                .fixedSize()
                .accessibilityIdentifier("thread.listening")
                .accessibilityValue(partial)
        }
        .padding(.leading, 8)
        .padding(.trailing, 16)
        .frame(maxWidth: .infinity)
        .frame(height: ACEMetrics.composerListeningHeight)
        .padding(ACEMetrics.composerBorder)
        .background {
            shape.fill(ACEColor.card)
                .shadow(color: ACEColor.accentGlow(0.16), radius: 18)
        }
        .overlay { shape.strokeBorder(ACEColor.accentGlow(0.55), lineWidth: ACEMetrics.composerBorder) }
    }

    // MARK: Actions

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        onSend(text)
    }

    private func startListening() {
        guard voice.isAvailable else {
            focused = true
            return
        }
        guard !listening else { return }
        focused = false
        partial = ""
        levels = Array(repeating: 0, count: LevelMeter.liveBars)
        listening = true
        let stream = voice.start()
        listenTask = Task {
            var finalText: String?
            for await event in stream {
                switch event {
                case .partial(let text): partial = text
                case .level(let level): push(level)
                case .final(let text): finalText = text
                }
            }
            finish(finalText ?? partial)
        }
    }

    private func stopListening() {
        guard listening else { return }
        voice.stop()
        // An engine that never ends its stream after stop() must not leave the bar listening.
        let task = listenTask
        Task {
            try? await Task.sleep(for: .seconds(1.5))
            if listening, listenTask == task {
                task?.cancel()
                finish(partial)
            }
        }
    }

    /// Leaves listening with the words in the field, ready to read over and send.
    private func finish(_ text: String) {
        guard listening else { return }
        listening = false
        listenTask = nil
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !words.isEmpty { draft = words }
    }

    /// The newest level enters on the right.
    private func push(_ level: Double) {
        var next = levels
        next.removeFirst()
        next.append(max(0, min(1, level)))
        withAnimation(.easeOut(duration: 0.08)) { levels = next }
    }
}

/// The listening meter: 18 bars, 2 wide, radius 1, spread across a 30 pt band, centred. The first 14 follow the
/// level (5 to 28 pt; accent, ivory at the loudest); the last 4 are the design's quiet tail, 5 pt high in fading
/// accent (0.6, 0.45, 0.3, 0.3).
struct LevelMeter: View {
    static let liveBars = 14
    static let tail: [Double] = [0.6, 0.45, 0.3, 0.3]

    let levels: [Double]

    var body: some View {
        HStack(alignment: .center, spacing: 0) {
            ForEach(0..<(Self.liveBars + Self.tail.count), id: \.self) { i in
                if i > 0 { Spacer(minLength: 0) }
                bar(i)
            }
        }
        .frame(height: 30)
        .accessibilityHidden(true)
    }

    private func bar(_ i: Int) -> some View {
        let height: CGFloat
        let color: Color
        if i < Self.liveBars {
            let level = i < levels.count ? levels[i] : 0
            height = 5 + 23 * level
            color = level > 0.88 ? ACEColor.ivory : ACEColor.accent
        } else {
            height = 5
            color = ACEColor.accentGlow(Self.tail[i - Self.liveBars])
        }
        return RoundedRectangle(cornerRadius: 1)
            .fill(color)
            .frame(width: 2, height: height)
    }
}
