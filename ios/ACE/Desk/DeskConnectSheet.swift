import ACEKit
import AVFoundation
import SwiftUI
import UIKit

/// The connect sheet (4.12): the camera reads the desk's QR code, or he pastes the key. No design file; built from
/// the Settings sheet's frame (ground colour, small label and a text button on top) and the app's type: the
/// Thread headline for "Connect your desk.", the summary style for the one line under it.
///
/// The scanned or pasted text is a secret. It lives in one local value from the moment it is read until
/// `deskConnect` returns, and then it is gone: it is never kept in this view's state (the field is emptied before
/// every attempt), never written anywhere and never shown. A refused scan is remembered only by a hash, for 2 s,
/// so the same code held in front of the camera is not checked again and again.
struct DeskConnectSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase

    enum Camera { case checking, live, refused, none }

    @State private var camera: Camera = .checking
    @State private var showsPaste = false
    /// The paste field's text. Emptied before every attempt and when the sheet closes.
    @State private var pasted = ""
    @State private var isChecking = false
    /// After the server refused a scanned code, scanning waits for "Scan again".
    @State private var scanPaused = false
    @State private var message: String?
    @State private var messageIsError = false
    @State private var refusedHash: Int?
    @State private var refusedAt: Date?

    static let headline = "Connect your desk."
    static let instruction = "In Sthyra Desk open Settings, Mobile app and other programs, and make a key. "
        + "Point this at its code."

    var body: some View {
        VStack(spacing: 0) {
            topBar
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(Self.headline)
                        .textStyle(ACEType.headline)
                        .foregroundStyle(ACEColor.ivory)
                        .cssLineBox(ACEType.headline)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("desk.sheet.headline")
                    Text(Self.instruction)
                        .textStyle(ACEType.body)
                        .foregroundStyle(ACEColor.secondary)
                        .cssLineBox(ACEType.body)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 12)

                    cameraArea
                        .padding(.top, 24)

                    if let message {
                        Text(message)
                            .textStyle(ACEType.line)
                            .foregroundStyle(messageIsError ? ACEColor.accent : ACEColor.lineText)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.top, 12)
                            .accessibilityIdentifier("desk.sheet.message")
                    }

                    pastePath
                        .padding(.top, 20)
                }
                .padding(.horizontal, ACEMetrics.screenSide)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
        }
        .background(ACEColor.ground.ignoresSafeArea())
        .presentationBackground(ACEColor.ground)
        .presentationDragIndicator(.visible)
        .foregroundStyle(ACEColor.ivory)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("desk.sheet")
        .task { await checkCamera() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, camera == .refused { Task { await checkCamera() } }
        }
        .onDisappear { pasted = "" }
    }

    // MARK: Parts

    /// "Sthyra Desk" on the left, "Cancel" on the right, as the Settings sheet's top bar.
    private var topBar: some View {
        HStack {
            SmallLabel("Sthyra Desk")
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button("Cancel") { dismiss() }
                .buttonStyle(.plain)
                .textStyle(ACEType.button)
                .foregroundStyle(ACEColor.ivory)
                .frame(minWidth: ACEMetrics.tapTarget, minHeight: ACEMetrics.tapTarget, alignment: .trailing)
                .contentShape(Rectangle())
                .accessibilityIdentifier("desk.sheet.cancel")
        }
        .padding(.top, 22)
        .padding(.horizontal, ACEMetrics.screenSide)
        .padding(.bottom, 4)
    }

    @ViewBuilder private var cameraArea: some View {
        switch camera {
        case .live:
            let shape = RoundedRectangle(cornerRadius: ACEMetrics.cardRadius, style: .continuous)
            VStack(alignment: .leading, spacing: 12) {
                DeskScannerView(isScanning: !isChecking && !scanPaused, onPayload: scanned)
                    .frame(height: 320)
                    .clipShape(shape)
                    .overlay { shape.strokeBorder(ACEColor.line, lineWidth: 1) }
                    .accessibilityLabel("Camera")
                    .accessibilityIdentifier("desk.sheet.camera")
                if scanPaused && !isChecking {
                    Button {
                        message = nil
                        scanPaused = false
                    } label: {
                        Text("Scan again").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(ACEButtonStyle(kind: .outline, sidePadding: 0))
                    .accessibilityIdentifier("desk.sheet.scanAgain")
                }
            }
        case .refused:
            VStack(alignment: .leading, spacing: 14) {
                Text("ACE may not use the camera. Allow it in iPhone Settings, or paste the key.")
                    .textStyle(ACEType.line)
                    .foregroundStyle(ACEColor.lineText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("desk.sheet.cameraOff")
                Button("Open iPhone Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
                .buttonStyle(ACEButtonStyle(kind: .outline))
                .accessibilityIdentifier("desk.sheet.openSettings")
            }
        case .checking, .none:
            EmptyView()
        }
    }

    /// With a camera, a quiet "Paste the key instead" that opens the field; without one, the field itself.
    @ViewBuilder private var pastePath: some View {
        if camera == .checking {
            EmptyView()
        } else if (camera == .live || camera == .refused) && !showsPaste {
            Button("Paste the key instead") { showsPaste = true }
                .buttonStyle(.plain)
                .textStyle(ACEType.button)
                .foregroundStyle(ACEColor.ivory)
                .underline()
                .frame(minHeight: ACEMetrics.tapTarget)
                .contentShape(Rectangle())
                .accessibilityIdentifier("desk.sheet.paste")
        } else {
            VStack(alignment: .leading, spacing: 10) {
                DeskKeyField(text: $pasted, placeholder: "Paste the key or the code") { connectPasted() }
                    .fieldBox()
                    .accessibilityIdentifier("desk.sheet.field")
                Button { connectPasted() } label: {
                    Text(isChecking ? "Checking…" : "Connect").frame(maxWidth: .infinity)
                }
                .buttonStyle(ACEButtonStyle(kind: .primary, sidePadding: 0))
                .disabled(pasted.isEmpty || isChecking)
                .accessibilityIdentifier("desk.sheet.connect")
            }
        }
    }

    // MARK: Camera

    /// The scanner shows only when the device has it and the camera may be used. Asks once when not asked yet.
    private func checkCamera() async {
        guard DeskScannerView.isSupported else {
            camera = .none
            return
        }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            camera = DeskScannerView.isReady ? .live : .none
        case .notDetermined:
            let granted = await AVCaptureDevice.requestAccess(for: .video)
            camera = granted ? (DeskScannerView.isReady ? .live : .none) : .refused
        case .denied, .restricted:
            camera = .refused
        @unknown default:
            camera = .none
        }
    }

    // MARK: Attempts

    /// A payload from the camera. Returns true when it passed the rules, so the scanner stops at once.
    private func scanned(_ payload: String) -> Bool {
        guard !isChecking, !scanPaused else { return false }
        let hash = payload.hashValue
        if hash == refusedHash, let refusedAt, Date().timeIntervalSince(refusedAt) < 2 { return false }
        do {
            _ = try DeskConnectCode.parse(payload)
        } catch {
            refusedHash = hash
            refusedAt = Date()
            show((error as? DeskConnectCodeError ?? .badCode).message, error: true)
            return false
        }
        refusedHash = nil
        isChecking = true
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        Task { await attempt(payload, fromCamera: true) }
        return true
    }

    /// The paste field's text, taken out of the field before the attempt.
    private func connectPasted() {
        guard !isChecking, !pasted.isEmpty else { return }
        let code = pasted
        pasted = ""
        Task { await attempt(code, fromCamera: false) }
    }

    /// Checks the rules on the phone (a refused code causes no network call), then sends the text once.
    private func attempt(_ code: String, fromCamera: Bool) async {
        do {
            _ = try DeskConnectCode.parse(code)
        } catch {
            isChecking = false
            show((error as? DeskConnectCodeError ?? .badCode).message, error: true)
            return
        }
        isChecking = true
        show("Checking the key…", error: false)
        do {
            let state = try await model.api.deskConnect(code: code)
            model.apply(state)
            NotificationCenter.default.post(name: .aceNeedsReload, object: nil)
            isChecking = false
            dismiss()
        } catch {
            isChecking = false
            if let apiError = error as? ACEAPIError, apiError.isUnauthorized, !model.isFixture {
                dismiss()
                model.isSettingsPresented = false
                await model.signOut(sessionEnded: true)
                return
            }
            if fromCamera { scanPaused = true }
            show((error as? ACEAPIError)?.message ?? "That did not go through. Try again.", error: true)
        }
    }

    private func show(_ text: String, error: Bool) {
        message = text
        messageIsError = error
    }
}
