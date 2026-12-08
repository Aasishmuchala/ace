import SwiftUI

/// Sign-in, in the Brief's language: ground with the Brief glow, the wordmark, the Newsreader headline, two fields
/// and one ivory button. No reset link. Below the button, a text button switches to making his one account
/// (Decision 26): the same two fields, then a waiting state until the confirmation mail's link has been tapped.
///
/// The password lives only in this view's state: it is never stored, written out or copied, and it is cleared on
/// success, on leaving the waiting state, on every switch of mode, and after 10 minutes in the background.
struct SignInView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase

    @State private var mode = Mode.signIn
    @State private var email = ""
    @State private var password = ""
    @State private var isBusy = false
    @State private var isTrying = false
    @State private var errorText: String?
    @State private var noteText: String?
    @State private var backgroundedAt: Date?
    @FocusState private var focus: Field?

    private enum Field: Hashable { case email, password }
    private enum Mode: Hashable { case signIn, create, wait }

    static let mismatch = "That did not match. Try again."
    static let unreachable = "Could not reach ACE. Try again."
    static let minimumLength = 10
    static let lengthNote = "Use at least 10 characters."
    static let noMail = "No mail? Use the email of your Supabase account, or ask for the account to be added by hand."

    /// While waiting: a try every 10 seconds, at most 12; the no-mail note after 60 seconds.
    private static let tryEvery: Duration = .seconds(10)
    private static let maxTries = 12
    private static let noMailAfter: TimeInterval = 60
    /// After this long in the background the password is dropped.
    private static let forgetAfter: TimeInterval = 10 * 60

    private var address: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var canSubmit: Bool {
        !isBusy && !email.trimmingCharacters(in: .whitespaces).isEmpty && !password.isEmpty
    }

    private var headline: String {
        switch mode {
        case .signIn: "Your day, in one thread."
        case .create: "Make it yours."
        case .wait: "Check your mail."
        }
    }

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text("ACE")
                        .textStyle(ACEType.wordmark)
                        .foregroundStyle(ACEColor.ivory)
                        .accessibilityAddTraits(.isHeader)

                    Text(headline)
                        .textStyle(ACEType.title)
                        .foregroundStyle(ACEColor.ivory)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 88)
                        .accessibilityIdentifier("signin.headline")

                    if mode == .wait {
                        waiting
                    } else {
                        form
                    }

                    messageSlot
                        .padding(.top, 14)
                        .id("error")

                    modeButton
                        .padding(.top, 10)
                }
                .padding(.top, ACEMetrics.screenTop)
                .padding(.horizontal, ACEMetrics.screenSide)
                .padding(.bottom, 24)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: focus) { _, field in
                guard field != nil else { return }
                withAnimation(.easeOut(duration: 0.25)) { scroll.scrollTo("error", anchor: .bottom) }
            }
        }
        .background { GlowBackground(glow: .brief) }
        .onChange(of: email) { errorText = nil }
        .onChange(of: password) { errorText = nil }
        .onChange(of: scenePhase) { _, phase in sceneChanged(phase) }
        .task(id: mode) { await waitLoop() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("signin.screen")
    }

    // MARK: Parts

    /// The two fields and the one ivory button (sign in, or create account).
    @ViewBuilder private var form: some View {
        VStack(alignment: .leading, spacing: 18) {
            LabeledField(label: "Email") {
                TextField("", text: $email, prompt: Text("you@example.com").foregroundStyle(ACEColor.dim))
                    .textContentType(.username)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.next)
                    .focused($focus, equals: .email)
                    .onSubmit { focus = .password }
                    .accessibilityIdentifier("signin.email")
            }
            LabeledField(label: "Password") {
                SecureField("", text: $password, prompt: Text("Password").foregroundStyle(ACEColor.dim))
                    .textContentType(.password)
                    .submitLabel(.go)
                    .focused($focus, equals: .password)
                    .onSubmit { mode == .create ? create() : submit() }
                    .accessibilityIdentifier("signin.password")
            }
        }
        .padding(.top, 44)

        if mode == .create {
            Button { create() } label: { Text("Create account").frame(maxWidth: .infinity) }
                .buttonStyle(ACEButtonStyle(kind: .primary, height: 48, sidePadding: 0))
                .disabled(!canSubmit)
                .padding(.top, 26)
                .accessibilityIdentifier("signin.create")
                .id("submit")
        } else {
            Button { submit() } label: { Text("Sign in").frame(maxWidth: .infinity) }
                .buttonStyle(ACEButtonStyle(kind: .primary, height: 48, sidePadding: 0))
                .disabled(!canSubmit)
                .padding(.top, 26)
                .accessibilityIdentifier("signin.submit")
                .id("submit")
        }
    }

    /// "Check your mail.": where the link went, and "I tapped it".
    private var waiting: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Tap the link sent to \(address), then come back. The page it opens can be closed.")
                .textStyle(ACEType.body)
                .foregroundStyle(ACEColor.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 44)
                .accessibilityIdentifier("signin.wait.line")

            Button { confirmedTapped() } label: { Text("I tapped it").frame(maxWidth: .infinity) }
                .buttonStyle(ACEButtonStyle(kind: .primary, height: 48, sidePadding: 0))
                .disabled(isTrying)
                .padding(.top, 26)
                .accessibilityIdentifier("signin.confirmed")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("signin.wait")
    }

    /// One line under the button: an error in clay, else a quiet note, else a blank line that keeps the layout.
    @ViewBuilder private var messageSlot: some View {
        if let errorText {
            Text(errorText)
                .textStyle(ACEType.detail)
                .foregroundStyle(ACEColor.accent)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("signin.error")
        } else if let note = noteText ?? (mode == .create ? Self.lengthNote : nil) {
            Text(note)
                .textStyle(ACEType.detail)
                .foregroundStyle(ACEColor.muted)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("signin.note")
        } else {
            Text(" ").textStyle(ACEType.detail).accessibilityHidden(true)
        }
    }

    /// The quiet text button that moves between signing in and making the account.
    private var modeButton: some View {
        Button(mode == .signIn ? "First time here? Create your account" : "Back to sign in") { switchMode() }
            .buttonStyle(.plain)
            .textStyle(ACEType.button)
            .foregroundStyle(ACEColor.secondary)
            .frame(minHeight: ACEMetrics.tapTarget, alignment: .leading)
            .contentShape(Rectangle())
            .disabled(isBusy)
            .accessibilityIdentifier("signin.mode")
    }

    // MARK: Actions

    private func submit() {
        guard canSubmit else { return }
        isBusy = true
        errorText = nil
        let address = self.address
        let secret = password
        Task {
            do {
                try await model.session.signIn(email: address, password: secret)
                password = ""
                // RootView switches to the shell; this view goes away.
            } catch is URLError {
                errorText = Self.unreachable
            } catch {
                errorText = Self.mismatch
            }
            isBusy = false
        }
    }

    /// Makes the account. A short password is refused here, before any call.
    private func create() {
        guard canSubmit else { return }
        guard password.count >= Self.minimumLength else {
            errorText = Self.lengthNote
            return
        }
        isBusy = true
        errorText = nil
        noteText = nil
        let address = self.address
        let secret = password
        Task {
            do {
                switch try await model.session.signUp(email: address, password: secret) {
                case .signedIn:
                    password = ""
                case .confirmEmail:
                    focus = nil
                    mode = .wait
                }
            } catch {
                errorText = SignUpError(error).sentence
            }
            isBusy = false
        }
    }

    private func switchMode() {
        focus = nil
        password = ""
        errorText = nil
        noteText = nil
        mode = mode == .signIn ? .create : .signIn
    }

    private func confirmedTapped() {
        #if DEBUG
        SignInStub.linkTapped = true
        #endif
        Task { await tryConfirmed() }
    }

    /// While waiting, signs in with the pair still held here. Any failure (most often "Email not confirmed") keeps
    /// waiting without a word; success opens the app.
    private func tryConfirmed() async {
        guard mode == .wait, !isTrying, !password.isEmpty else { return }
        isTrying = true
        defer { isTrying = false }
        do {
            try await model.session.signIn(email: address, password: password)
            password = ""
        } catch {
            // Still waiting.
        }
    }

    /// The waiting state's clock, restarted whenever the mode changes (and cancelled when it leaves `.wait`).
    private func waitLoop() async {
        guard mode == .wait else { return }
        let started = Date.now
        for _ in 0..<Self.maxTries {
            try? await Task.sleep(for: Self.tryEvery)
            guard !Task.isCancelled, mode == .wait else { return }
            if Date.now.timeIntervalSince(started) >= Self.noMailAfter { noteText = Self.noMail }
            await tryConfirmed()
        }
    }

    private func sceneChanged(_ phase: ScenePhase) {
        switch phase {
        case .background:
            backgroundedAt = backgroundedAt ?? .now
        case .active:
            let away = backgroundedAt.map { Date.now.timeIntervalSince($0) } ?? 0
            backgroundedAt = nil
            if away >= Self.forgetAfter {
                password = ""
                if mode == .wait {
                    // Nothing left to sign in with: back to the sign-in form, email kept.
                    noteText = nil
                    mode = .signIn
                }
            } else if mode == .wait {
                Task { await tryConfirmed() }
            }
        default:
            break
        }
    }
}

/// A small tracked label over one input in the card look: #1A1918 fill, 1 pt #30302E border, radius 8, 52 high,
/// Inter 15 ivory, accent caret. Settings uses it too.
struct LabeledField<Input: View>: View {
    var label: String? = nil
    @ViewBuilder var input: Input

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let label { SmallLabel(label) }
            input.fieldBox()
        }
    }
}

extension View {
    /// The input look shared by sign-in and settings.
    func fieldBox() -> some View {
        modifier(FieldBox())
    }
}

private struct FieldBox: ViewModifier {
    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: ACEMetrics.buttonRadius, style: .continuous)
        content
            .textStyle(ACEType.composer)
            .foregroundStyle(ACEColor.ivory)
            .tint(ACEColor.accent)
            .padding(.horizontal, 14)
            .frame(minHeight: 52)
            .background { shape.fill(ACEColor.card) }
            .overlay { shape.strokeBorder(ACEColor.line, lineWidth: 1) }
            .contentShape(shape)
    }
}
