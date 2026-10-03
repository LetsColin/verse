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

/// Pegel für die Live-Aktivität: Energie in 5 Frequenzbereichen (Bass … Höhen).
/// Der Audio-Thread sammelt, der Haupt-Thread holt alle ~0,5 s den Stand ab.
final class AudioMeter {
    static let shared = AudioMeter()
    static let bands = 5

    private let lock = NSLock()
    private var sums = [Double](repeating: 0, count: AudioMeter.bands)
    private var frames = 0
    /// zuletzt erreichte Spitzenwerte (fallen langsam ab) → Balken passen sich jedem Song an
    private var peaks = [Double](repeating: 1e-4, count: AudioMeter.bands)
    private var totalPeak = 1e-4
    /// für den Selbsttest: wie viele Abtastwerte insgesamt gemessen wurden, letzte Pegel
    private(set) var totalFrames = 0
    private(set) var lastLevels: [Double] = []

    /// Audio-Thread: blockiert nie; klappt das Sperren nicht, sammelt der Aufrufer einfach weiter
    func tryAdd(_ local: inout [Double], frames n: inout Int) {
        guard n > 0, lock.try() else { return }
        for i in 0..<AudioMeter.bands {
            sums[i] += local[i]
            local[i] = 0
        }
        frames += n
        totalFrames += n
        n = 0
        lock.unlock()
    }

    /// Haupt-Thread: Werte 0…1 je Band (leer, wenn gerade nichts läuft)
    func read() -> [Double] {
        lock.lock()
        let s = sums
        let n = frames
        for i in 0..<AudioMeter.bands { sums[i] = 0 }
        frames = 0
        lock.unlock()
        guard n > 0 else { return [] }
        var rms = [Double](repeating: 0, count: AudioMeter.bands)
        var total = 0.0
        for i in 0..<AudioMeter.bands {
            rms[i] = (s[i] / Double(n)).squareRoot()
            total += rms[i]
            peaks[i] = max(rms[i], peaks[i] * 0.985, 1e-4)
        }
        totalPeak = max(total, totalPeak * 0.985, 1e-4)
        let loud = total / totalPeak
        let levels = rms.enumerated().map { i, v -> Double in
            let rel = pow(v / peaks[i], 0.85)
            return (min(1, max(0.08, rel * 0.6 + loud * 0.4)) * 100).rounded() / 100
        }
        lastLevels = levels
        return levels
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
    // Pegel: einfache Tiefpässe teilen das Signal in 5 Bereiche
    private var meterCoef = [Double](repeating: 0, count: 4)
    private var meterLp = [Double](repeating: 0, count: 4)
    private var meterSums = [Double](repeating: 0, count: AudioMeter.bands)
    private var meterFrames = 0
    /// z1, z2 je Kanal und Filter
    private var z: [Double] = []
    private var channels = 0

    func prepare(format: AudioStreamBasicDescription) {
        sampleRate = format.mSampleRate > 0 ? format.mSampleRate : 44100
        isFloat = (format.mFormatFlags & kAudioFormatFlagIsFloat) != 0 && format.mBitsPerChannel == 32
        version = -1
        meterCoef = [120.0, 500.0, 2000.0, 6000.0].map { 1 - exp(-2 * Double.pi * $0 / sampleRate) }
    }

    /// Erster Kanal → Energie je Frequenzbereich aufsummieren
    private func meter(_ buffers: UnsafeMutableAudioBufferListPointer, frames: Int) {
        guard let first = buffers.first, let raw = first.mData else { return }
        let data = raw.assumingMemoryBound(to: Float.self)
        let nch = max(1, Int(first.mNumberChannels))
        let count = min(frames, Int(first.mDataByteSize) / (MemoryLayout<Float>.size * nch))
        var l0 = meterLp[0], l1 = meterLp[1], l2 = meterLp[2], l3 = meterLp[3]
        let c0 = meterCoef[0], c1 = meterCoef[1], c2 = meterCoef[2], c3 = meterCoef[3]
        var s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0, s4 = 0.0
        var i = 0
        for _ in 0..<count {
            let x = Double(data[i])
            l0 += c0 * (x - l0)
            l1 += c1 * (x - l1)
            l2 += c2 * (x - l2)
            l3 += c3 * (x - l3)
            let b1 = l1 - l0, b2 = l2 - l1, b3 = l3 - l2, b4 = x - l3
            s0 += l0 * l0
            s1 += b1 * b1
            s2 += b2 * b2
            s3 += b3 * b3
            s4 += b4 * b4
            i += nch
        }
        // ohne neues Array (im Audio-Thread nichts anlegen)
        meterLp[0] = abs(l0) < 1e-15 ? 0 : l0
        meterLp[1] = abs(l1) < 1e-15 ? 0 : l1
        meterLp[2] = abs(l2) < 1e-15 ? 0 : l2
        meterLp[3] = abs(l3) < 1e-15 ? 0 : l3
        meterSums[0] += s0
        meterSums[1] += s1
        meterSums[2] += s2
        meterSums[3] += s3
        meterSums[4] += s4
        meterFrames += count
        AudioMeter.shared.tryAdd(&meterSums, frames: &meterFrames)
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
        guard isFloat, frames > 0 else { return }
        if meterCoef[0] > 0 { meter(buffers, frames: frames) }
        guard enabled else { return }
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
