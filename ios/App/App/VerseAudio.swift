import AVFoundation
import MediaToolbox

// Verse – Equalizer für den nativen Player
// 10 Bänder wie am PC (31 Hz … 16 kHz), als Audio-Tap direkt in jedem AVPlayerItem.
// Der Tap hängt immer am Song; ist der Equalizer aus, reicht er den Ton unverändert durch.

/// Aktuelle Einstellungen (vom Haupt-Thread gesetzt, im Audio-Thread gelesen)
final class EqualizerSettings {
    static let shared = EqualizerSettings()
    static let bands: [Double] = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

    private let lock = NSLock()
    private var enabled = false
    private var preamp: Double = 0
    private var gains: [Double] = Array(repeating: 0, count: 10)
    private(set) var version = 0

    func update(enabled: Bool, preamp: Double, gains: [Double]) {
        lock.lock()
        self.enabled = enabled
        self.preamp = preamp
        var g = Array(gains.prefix(10))
        while g.count < 10 { g.append(0) }
        self.gains = g
        version += 1
        lock.unlock()
    }

    /// Im Audio-Thread nicht blockieren: ist gerade gesperrt, gilt der alte Stand weiter
    func trySnapshot() -> (enabled: Bool, preamp: Double, gains: [Double], version: Int)? {
        guard lock.try() else { return nil }
        defer { lock.unlock() }
        return (enabled, preamp, gains, version)
    }
}

/// Biquad-Filter (Formeln nach R. Bristow-Johnson)
private struct Biquad {
    var b0 = 1.0, b1 = 0.0, b2 = 0.0, a1 = 0.0, a2 = 0.0

    static func make(kind: Int, freq: Double, gainDb: Double, sampleRate: Double) -> Biquad {
        let f = min(freq, sampleRate * 0.45)
        let a = pow(10, gainDb / 40)
        let w0 = 2 * Double.pi * f / sampleRate
        let cosw = cos(w0)
        let sinw = sin(w0)
        var b0, b1, b2, a0, a1, a2: Double
        switch kind {
        case 0: // Tiefen-Kuhschwanz
            let alpha = sinw / 2 * sqrt(2)
            let s = 2 * sqrt(a) * alpha
            b0 = a * ((a + 1) - (a - 1) * cosw + s)
            b1 = 2 * a * ((a - 1) - (a + 1) * cosw)
            b2 = a * ((a + 1) - (a - 1) * cosw - s)
            a0 = (a + 1) + (a - 1) * cosw + s
            a1 = -2 * ((a - 1) + (a + 1) * cosw)
            a2 = (a + 1) + (a - 1) * cosw - s
        case 2: // Höhen-Kuhschwanz
            let alpha = sinw / 2 * sqrt(2)
            let s = 2 * sqrt(a) * alpha
            b0 = a * ((a + 1) + (a - 1) * cosw + s)
            b1 = -2 * a * ((a - 1) + (a + 1) * cosw)
            b2 = a * ((a + 1) + (a - 1) * cosw - s)
            a0 = (a + 1) - (a - 1) * cosw + s
            a1 = 2 * ((a - 1) - (a + 1) * cosw)
            a2 = (a + 1) - (a - 1) * cosw - s
        default: // Glocke (eine Oktave breit)
            let alpha = sinw / (2 * 1.41)
            b0 = 1 + alpha * a
            b1 = -2 * cosw
            b2 = 1 - alpha * a
            a0 = 1 + alpha / a
            a1 = -2 * cosw
            a2 = 1 - alpha / a
        }
        return Biquad(b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0)
    }
}

/// Zustand eines Taps (je Song): Filter + Speicher je Kanal
final class EqualizerTapState {
    var sampleRate = 44100.0
    var isFloat = true
    var version = -1
    var enabled = false
    var gain: Float = 1
    private var filters: [Biquad] = []
    /// z1, z2 je Kanal und Filter
    private var z: [Double] = []
    private var channels = 0

    func prepare(format: AudioStreamBasicDescription) {
        sampleRate = format.mSampleRate > 0 ? format.mSampleRate : 44100
        isFloat = (format.mFormatFlags & kAudioFormatFlagIsFloat) != 0 && format.mBitsPerChannel == 32
        version = -1
    }

    private func refresh() {
        guard let s = EqualizerSettings.shared.trySnapshot(), s.version != version else { return }
        version = s.version
        enabled = s.enabled
        gain = Float(pow(10, s.preamp / 20))
        var list: [Biquad] = []
        for (i, f) in EqualizerSettings.bands.enumerated() where abs(s.gains[i]) >= 0.05 {
            let kind = i == 0 ? 0 : (i == EqualizerSettings.bands.count - 1 ? 2 : 1)
            list.append(Biquad.make(kind: kind, freq: f, gainDb: s.gains[i], sampleRate: sampleRate))
        }
        if list.count != filters.count { z = [] }
        filters = list
    }

    func process(_ buffers: UnsafeMutableAudioBufferListPointer, frames: Int) {
        refresh()
        guard enabled, isFloat, frames > 0 else { return }
        // Kanäle zählen (getrennte Puffer oder verschachtelt)
        var total = 0
        for b in buffers { total += Int(b.mNumberChannels) }
        let nf = filters.count
        if z.count != total * nf * 2 { z = Array(repeating: 0, count: total * nf * 2) }
        var channelBase = 0
        for b in buffers {
            guard let raw = b.mData else { continue }
            let data = raw.assumingMemoryBound(to: Float.self)
            let nch = max(1, Int(b.mNumberChannels))
            let count = min(frames, Int(b.mDataByteSize) / (MemoryLayout<Float>.size * nch))
            for c in 0..<nch {
                let ch = channelBase + c
                for fi in 0..<nf {
                    let f = filters[fi]
                    let zi = (ch * nf + fi) * 2
                    var z1 = z[zi]
                    var z2 = z[zi + 1]
                    var i = c
                    for _ in 0..<count {
                        let x = Double(data[i])
                        let y = f.b0 * x + z1
                        z1 = f.b1 * x - f.a1 * y + z2
                        z2 = f.b2 * x - f.a2 * y
                        data[i] = Float(y)
                        i += nch
                    }
                    // sehr kleine Werte nullen (verhindert langsame „Denormal“-Zahlen)
                    z[zi] = abs(z1) < 1e-15 ? 0 : z1
                    z[zi + 1] = abs(z2) < 1e-15 ? 0 : z2
                }
                if gain != 1 {
                    var i = c
                    for _ in 0..<count {
                        data[i] *= gain
                        i += nch
                    }
                }
            }
            channelBase += nch
        }
    }
}

// MARK: - Tap-Callbacks (C-Funktionen, dürfen nichts einfangen)

private let tapInit: MTAudioProcessingTapInitCallback = { _, clientInfo, tapStorageOut in
    tapStorageOut.pointee = clientInfo
}

private let tapFinalize: MTAudioProcessingTapFinalizeCallback = { tap in
    Unmanaged<EqualizerTapState>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).release()
}

private let tapPrepare: MTAudioProcessingTapPrepareCallback = { tap, _, format in
    Unmanaged<EqualizerTapState>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue().prepare(format: format.pointee)
}

private let tapUnprepare: MTAudioProcessingTapUnprepareCallback = { _ in }

private let tapProcess: MTAudioProcessingTapProcessCallback = { tap, numberFrames, _, bufferListInOut, numberFramesOut, flagsOut in
    let status = MTAudioProcessingTapGetSourceAudio(tap, numberFrames, bufferListInOut, flagsOut, nil, numberFramesOut)
    guard status == noErr else { return }
    let state = Unmanaged<EqualizerTapState>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
    state.process(UnsafeMutableAudioBufferListPointer(bufferListInOut), frames: Int(numberFramesOut.pointee))
}

enum EqualizerTap {
    /// Hängt den Equalizer an einen Song, sobald dessen Tonspur bekannt ist
    static func attach(to item: AVPlayerItem) {
        let asset = item.asset
        asset.loadValuesAsynchronously(forKeys: ["tracks"]) { [weak item] in
            DispatchQueue.main.async {
                guard let item = item, let track = asset.tracks(withMediaType: .audio).first, let mix = makeMix(track: track) else { return }
                item.audioMix = mix
            }
        }
    }

    private static func makeMix(track: AVAssetTrack) -> AVAudioMix? {
        let state = Unmanaged.passRetained(EqualizerTapState())
        var callbacks = MTAudioProcessingTapCallbacks(
            version: kMTAudioProcessingTapCallbacksVersion_0,
            clientInfo: state.toOpaque(),
            init: tapInit,
            finalize: tapFinalize,
            prepare: tapPrepare,
            unprepare: tapUnprepare,
            process: tapProcess
        )
        var tap: Unmanaged<MTAudioProcessingTap>?
        let status = MTAudioProcessingTapCreate(kCFAllocatorDefault, &callbacks, kMTAudioProcessingTapCreationFlag_PostEffects, &tap)
        guard status == noErr, let tap = tap else {
            state.release()
            return nil
        }
        let params = AVMutableAudioMixInputParameters(track: track)
        params.audioTapProcessor = tap.takeRetainedValue()
        let mix = AVMutableAudioMix()
        mix.inputParameters = [params]
        return mix
    }
}
