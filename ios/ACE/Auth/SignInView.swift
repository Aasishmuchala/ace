import SwiftUI

/// Sign-in, in the Brief's language: ground with the Brief glow, the wordmark, the Newsreader headline, two fields
/// and one ivory button. No sign-up and no reset link (his one account was made by hand, T13).
struct SignInView: View {
    @Environment(AppModel.self) private var model

    @State private var email = ""
    @State private var password = ""
    @State private var isBusy = false
    @State private var errorText: String?
    @FocusState private var focus: Field?

    private enum Field: Hashable { case email, password }

    static let mismatch = "That did not match. Try again."
    static let unreachable = "Could not reach ACE. Try again."

    private var canSubmit: Bool {
        !isBusy && !email.trimmingCharacters(in: .whitespaces).isEmpty && !password.isEmpty
    }

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text("ACE")
                        .textStyle(ACEType.wordmark)
                        .foregroundStyle(ACEColor.ivory)
                        .accessibilityAddTraits(.isHeader)

                    Text("Your day, in one thread.")
                        .textStyle(ACEType.title)
                        .foregroundStyle(ACEColor.ivory)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 88)
                        .accessibilityIdentifier("signin.headline")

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
                                .onSubmit { submit() }
                                .accessibilityIdentifier("signin.password")
                        }
                    }
                    .padding(.top, 44)

                    Button { submit() } label: { Text("Sign in").frame(maxWidth: .infinity) }
                        .buttonStyle(ACEButtonStyle(kind: .primary, height: 48, sidePadding: 0))
                        .disabled(!canSubmit)
                        .padding(.top, 26)
                        .accessibilityIdentifier("signin.submit")
                        .id("submit")

                    Group {
                        if let errorText {
                            Text(errorText)
                                .textStyle(ACEType.detail)
                                .foregroundStyle(ACEColor.accent)
                                .accessibilityIdentifier("signin.error")
                        } else {
                            Text(" ").textStyle(ACEType.detail).accessibilityHidden(true)
                        }
                    }
                    .padding(.top, 14)
                    .id("error")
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
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("signin.screen")
    }

    private func submit() {
        guard canSubmit else { return }
        isBusy = true
        errorText = nil
        let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let secret = password
        Task {
            do {
                try await model.session.signIn(email: address, password: secret)
                // RootView switches to the shell; this view goes away.
            } catch is URLError {
                errorText = Self.unreachable
            } catch {
                errorText = Self.mismatch
            }
            isBusy = false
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
