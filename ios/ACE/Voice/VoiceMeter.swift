import AVFoundation
import Synchronization

/// The microphone tap writes each buffer's loudness here (audio thread); the listening run reads it 20 times a
/// second (main actor). Only a number crosses threads; the audio itself is never kept.
final class VoiceMeterInput: Sendable {
    private let rms = Mutex<Float>(0)

    /// Root-mean-square of the buffer's first channel.
    func record(_ buffer: AVAudioPCMBuffer) {
        guard let channel = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
        let count = Int(buffer.frameLength)
        var sum: Float = 0
        for i in 0..<count { sum += channel[i] * channel[i] }
        let value = (sum / Float(count)).squareRoot()
        rms.withLock { $0 = value }
    }

    var latest: Float { rms.withLock { $0 } }

    /// The tap block, built outside the main actor because AVAudioEngine calls it on its own thread.
    func tap(feeding feed: @escaping AudioFeed) -> AVAudioNodeTapBlock {
        { buffer, _ in
            self.record(buffer)
            feed(buffer)
        }
    }
}

/// Turns raw loudness into the meter's 0–1 and tells speech from quiet.
struct VoiceLevel {
    /// dBFS mapped to 0 (and below) ... 1 (and above).
    static let floorDB: Float = -55
    static let ceilingDB: Float = -10
    /// Above this the room counts as someone speaking, for the silence timer.
    static let speechDB: Float = -32

    private(set) var smoothed: Double = 0

    static func decibels(_ rms: Float) -> Float {
        20 * log10(max(rms, 1e-6))
    }

    /// Rises quickly, falls slowly, so the bars move like a voice and do not flicker.
    mutating func update(rms: Float) -> Double {
        let db = Self.decibels(rms)
        let target = Double(min(1, max(0, (db - Self.floorDB) / (Self.ceilingDB - Self.floorDB))))
        let rate = target > smoothed ? 0.55 : 0.2
        smoothed += (target - smoothed) * rate
        return smoothed
    }
}
