import AVFoundation

/// The audio session of voice mode, shared by the listening runs (`OnDeviceVoiceEngine` with the `conversation`
/// profile) and the spoken replies (`SystemSpeechOutput`): play and record, voice chat (the system's voice
/// processing route), the loudspeaker by default, Bluetooth hands-free allowed. It stays active between turns and is
/// released only by voice mode, when the conversation ends, the screen closes or the app leaves the foreground.
/// The composer's dictation keeps its own record-only session and releases it after every run.
@MainActor
final class ConversationAudio {
    static let shared = ConversationAudio()

    private(set) var isActive = false

    private init() {}

    /// Sets the category and activates the session; does nothing while it is already active.
    func activate() throws {
        guard !isActive else { return }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try session.setActive(true)
        isActive = true
    }

    /// Gives the audio back to other apps. Call after the microphone and the voice have stopped.
    func release() {
        guard isActive else { return }
        isActive = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
