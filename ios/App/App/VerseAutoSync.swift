import AVFoundation
import Foundation
import Speech

// Auto-Sync auf dem iPhone (Wort-für-Wort-Lyrics ohne PC)
// • Audio lesen (16 kHz mono), Gesangsbereich hervorheben (Bandpass 150 Hz – 3,8 kHz)
// • Lautstärkeverlauf (50 Werte pro Sekunde) → zeigt, wo gesungen wird
// • Spracherkennung von iOS – „auf dem Gerät“ läuft sie auf dem Apple-Chip (Neural Engine), ohne Internet.
//   Das Lied wird an leisen Stellen in Abschnitte von ~25 s geteilt; jedes Wort kommt mit Start und Dauer zurück.
// Die Zuordnung zum Songtext und die TTML macht die Oberfläche (src/utils/autosync-core.ts).

enum AutoSyncError: LocalizedError {
    case cancelled
    case audio(String)
    case speech(String)

    var errorDescription: String? {
        switch self {
        case .cancelled: return "Abgebrochen"
        case .audio(let m), .speech(let m): return m
        }
    }
}

struct AutoSyncWord {
    let text: String
    let start: Double
    let duration: Double
    let confidence: Double
}

struct AutoSyncResult {
    let duration: Double
    let envRate: Int
    /// Lautstärke je Rahmen, 0–255 (Base64)
    let env: String
    let words: [AutoSyncWord]
    /// "ondevice" (Apple-Chip), "server" (Apple-Server) oder "none"
    let engine: String
    let speechError: String?
    let chunks: Int
    let seconds: Double
}

/// Ruft einen Abschluss genau einmal auf (Ergebnis, Fehler oder Zeitüberschreitung – was zuerst kommt)
private final class Once<T> {
    private let lock = NSLock()
    private var done = false
    private let fn: (T) -> Void
    init(_ fn: @escaping (T) -> Void) { self.fn = fn }
    func call(_ value: T) {
        lock.lock()
        let first = !done
        done = true
        lock.unlock()
        if first { fn(value) }
    }
}

final class VerseAutoSync {
    static let shared = VerseAutoSync()

    private let sampleRate = 16000.0
    private let envRate = 50
    private let lock = NSLock()
    private var cancelled = false
    private var currentTask: SFSpeechRecognitionTask?

    private var isCancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return cancelled
    }

    func cancel() {
        lock.lock()
        cancelled = true
        let task = currentTask
        lock.unlock()
        task?.cancel()
    }

    func analyze(url: URL, lang: String, hints: [String], onDeviceOnly: Bool, useSpeech: Bool,
                 progress: @escaping (String, Double) -> Void) async throws -> AutoSyncResult {
        lock.lock()
        cancelled = false
        lock.unlock()
        let t0 = Date()
        progress("load", 0)
        var samples = try decode(url) { progress("load", $0) }
        if isCancelled { throw AutoSyncError.cancelled }
        guard samples.count > Int(sampleRate) else { throw AutoSyncError.audio("Die Datei ist zu kurz oder leer") }
        let duration = Double(samples.count) / sampleRate
        bandpass(&samples)
        let env = envelope(samples)

        var words: [AutoSyncWord] = []
        var engine = "none"
        var speechError: String?
        var chunkCount = 0
        if useSpeech {
            do {
                let r = try await recognize(samples, env: env, lang: lang, hints: hints, onDeviceOnly: onDeviceOnly, progress: progress)
                words = r.words
                engine = r.engine
                chunkCount = r.chunks
            } catch AutoSyncError.cancelled {
                throw AutoSyncError.cancelled
            } catch {
                speechError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
        }
        if isCancelled { throw AutoSyncError.cancelled }
        let bytes = env.map { UInt8(max(0, min(255, ($0 * 255).rounded()))) }
        return AutoSyncResult(duration: duration, envRate: envRate, env: Data(bytes).base64EncodedString(), words: words,
                              engine: engine, speechError: speechError, chunks: chunkCount, seconds: Date().timeIntervalSince(t0))
    }

    // MARK: - Audio

    /// Ganze Datei als 16-kHz-Mono (Float)
    private func decode(_ url: URL, progress: (Double) -> Void) throws -> [Float] {
        let file: AVAudioFile
        do {
            file = try AVAudioFile(forReading: url)
        } catch {
            throw AutoSyncError.audio("Datei lässt sich nicht lesen (\(url.pathExtension))")
        }
        let inFormat = file.processingFormat
        guard let outFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false),
              let converter = AVAudioConverter(from: inFormat, to: outFormat) else {
            throw AutoSyncError.audio("Audioformat wird nicht unterstützt")
        }
        converter.downmix = true
        let inCap: AVAudioFrameCount = 32768
        let outCap = AVAudioFrameCount(Double(inCap) * sampleRate / inFormat.sampleRate) + 4096
        guard let inBuf = AVAudioPCMBuffer(pcmFormat: inFormat, frameCapacity: inCap),
              let outBuf = AVAudioPCMBuffer(pcmFormat: outFormat, frameCapacity: outCap) else {
            throw AutoSyncError.audio("Kein Speicher für die Umwandlung")
        }
        let total = max(1, file.length)
        var out: [Float] = []
        out.reserveCapacity(Int(Double(total) * sampleRate / inFormat.sampleRate) + 8192)
        var ended = false
        var lastReport = -1.0
        while true {
            if isCancelled { throw AutoSyncError.cancelled }
            outBuf.frameLength = 0
            var convError: NSError?
            let status = converter.convert(to: outBuf, error: &convError) { _, inStatus in
                if ended {
                    inStatus.pointee = .endOfStream
                    return nil
                }
                do {
                    try file.read(into: inBuf, frameCount: inCap)
                } catch {
                    ended = true
                }
                if ended || inBuf.frameLength == 0 {
                    ended = true
                    inStatus.pointee = .endOfStream
                    return nil
                }
                inStatus.pointee = .haveData
                return inBuf
            }
            if let convError = convError { throw AutoSyncError.audio("Umwandlung fehlgeschlagen: \(convError.localizedDescription)") }
            if outBuf.frameLength > 0, let ch = outBuf.floatChannelData {
                out.append(contentsOf: UnsafeBufferPointer(start: ch[0], count: Int(outBuf.frameLength)))
            }
            let frac = min(1, Double(file.framePosition) / Double(total))
            if frac - lastReport >= 0.05 {
                lastReport = frac
                progress(frac)
            }
            if status == .endOfStream || status == .error || (ended && outBuf.frameLength == 0) { break }
        }
        return out
    }

    /// Bandpass (Hochpass 150 Hz + Tiefpass 3,8 kHz): Bass und Becken leiser, Stimme bleibt
    private func bandpass(_ x: inout [Float]) {
        func coeffs(highpass: Bool, f: Double) -> (Float, Float, Float, Float, Float) {
            let w0 = 2 * Double.pi * f / sampleRate
            let alpha = sin(w0) / (2 * 0.7071)
            let c = cos(w0)
            let a0 = 1 + alpha
            let (b0, b1, b2) = highpass ? ((1 + c) / 2, -(1 + c), (1 + c) / 2) : ((1 - c) / 2, 1 - c, (1 - c) / 2)
            return (Float(b0 / a0), Float(b1 / a0), Float(b2 / a0), Float(-2 * c / a0), Float((1 - alpha) / a0))
        }
        for (b0, b1, b2, a1, a2) in [coeffs(highpass: true, f: 150), coeffs(highpass: false, f: 3800)] {
            var x1: Float = 0, x2: Float = 0, y1: Float = 0, y2: Float = 0
            x.withUnsafeMutableBufferPointer { buf in
                for i in 0..<buf.count {
                    let xi = buf[i]
                    let y = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
                    x2 = x1
                    x1 = xi
                    y2 = y1
                    y1 = y
                    buf[i] = y
                }
            }
        }
    }

    /// Lautstärke (dB) je 20 ms, auf 0–1 gebracht (5 %- bis 95 %-Wert des Songs)
    private func envelope(_ x: [Float]) -> [Float] {
        let hop = Int(sampleRate) / envRate
        let n = x.count / hop
        var db = [Float](repeating: 0, count: n)
        x.withUnsafeBufferPointer { buf in
            for f in 0..<n {
                var s: Float = 0
                let a = f * hop
                for i in a..<(a + hop) { s += buf[i] * buf[i] }
                db[f] = 20 * log10(sqrt(s / Float(hop)) + 1e-6)
            }
        }
        let sorted = db.sorted()
        guard let first = sorted.first else { return [] }
        let lo = sorted[min(sorted.count - 1, sorted.count * 5 / 100)]
        let hi = max(sorted[min(sorted.count - 1, sorted.count * 95 / 100)], first + 1)
        return db.map { max(0, min(1, ($0 - lo) / max(1, hi - lo))) }
    }

    /// Abschnitte von 20–30 s, geschnitten an der leisesten Stelle (kein Wort wird zerteilt)
    private func chunkBounds(env: [Float], total: Int) -> [(Int, Int)] {
        let hop = Int(sampleRate) / envRate
        var out: [(Int, Int)] = []
        var start = 0
        while start < total {
            if total - start <= Int(sampleRate * 32) {
                out.append((start, total))
                break
            }
            let f0 = (start + Int(sampleRate * 20)) / hop
            let f1 = min(env.count - 1, (start + Int(sampleRate * 30)) / hop)
            var best = f1
            var bestValue = Float.greatestFiniteMagnitude
            if f0 <= f1 {
                for f in f0...f1 {
                    var s: Float = 0
                    for k in max(0, f - 5)...min(env.count - 1, f + 5) { s += env[k] }
                    if s < bestValue {
                        bestValue = s
                        best = f
                    }
                }
            }
            let cut = min(total, max(start + Int(sampleRate * 5), best * hop))
            out.append((start, cut))
            start = cut
        }
        return out
    }

    // MARK: - Spracherkennung

    private func authorize() async -> SFSpeechRecognizerAuthorizationStatus {
        let status = SFSpeechRecognizer.authorizationStatus()
        if status != .notDetermined { return status }
        return await withCheckedContinuation { cont in
            let once = Once<SFSpeechRecognizerAuthorizationStatus> { cont.resume(returning: $0) }
            SFSpeechRecognizer.requestAuthorization { once.call($0) }
            // Ohne Antwort (z. B. Simulator-Test) nicht ewig warten
            DispatchQueue.global().asyncAfter(deadline: .now() + 40) { once.call(.notDetermined) }
        }
    }

    private func recognize(_ voice: [Float], env: [Float], lang: String, hints: [String], onDeviceOnly: Bool,
                           progress: @escaping (String, Double) -> Void) async throws -> (words: [AutoSyncWord], engine: String, chunks: Int) {
        progress("speech", 0)
        let status = await authorize()
        switch status {
        case .authorized: break
        case .denied, .restricted:
            throw AutoSyncError.speech("Spracherkennung ist nicht erlaubt (iPhone-Einstellungen → Verse → Spracherkennung)")
        default:
            throw AutoSyncError.speech("Spracherkennung wurde nicht bestätigt")
        }
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: lang)) else {
            throw AutoSyncError.speech("Sprache \(lang) wird von der Spracherkennung nicht unterstützt")
        }
        let onDevice = recognizer.supportsOnDeviceRecognition
        if onDeviceOnly && !onDevice {
            throw AutoSyncError.speech("Das iPhone kann \(lang) nicht auf dem Gerät erkennen (Diktier-Sprache in den iPhone-Einstellungen laden oder „Nur auf dem iPhone“ ausschalten)")
        }
        guard recognizer.isAvailable else {
            throw AutoSyncError.speech("Spracherkennung gerade nicht verfügbar (Siri & Diktieren eingeschaltet?)")
        }
        recognizer.defaultTaskHint = .dictation
        let chunks = chunkBounds(env: env, total: voice.count)
        var words: [AutoSyncWord] = []
        var firstError: String?
        for (k, chunk) in chunks.enumerated() {
            if isCancelled { throw AutoSyncError.cancelled }
            progress("speech", Double(k) / Double(chunks.count))
            let offset = Double(chunk.0) / sampleRate
            do {
                let segments = try await recognizeChunk(recognizer, samples: voice[chunk.0..<chunk.1], onDevice: onDevice, hints: hints)
                for s in segments where !s.substring.isEmpty {
                    words.append(AutoSyncWord(text: s.substring, start: s.timestamp + offset, duration: s.duration, confidence: Double(s.confidence)))
                }
            } catch AutoSyncError.cancelled {
                throw AutoSyncError.cancelled
            } catch {
                // „Keine Sprache erkannt“ in einem Abschnitt (z. B. Intro) ist normal
                let ns = error as NSError
                if !(ns.domain == "kAFAssistantErrorDomain" && (ns.code == 1110 || ns.code == 203)) && firstError == nil {
                    firstError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
                }
            }
        }
        progress("speech", 1)
        if words.isEmpty, let firstError = firstError { throw AutoSyncError.speech(firstError) }
        return (words, onDevice ? "ondevice" : "server", chunks.count)
    }

    private func recognizeChunk(_ recognizer: SFSpeechRecognizer, samples: ArraySlice<Float>, onDevice: Bool,
                                hints: [String]) async throws -> [SFTranscriptionSegment] {
        guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false),
              let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
              let dst = buf.floatChannelData?[0] else { return [] }
        buf.frameLength = AVAudioFrameCount(samples.count)
        samples.withUnsafeBufferPointer { src in
            if let base = src.baseAddress { dst.update(from: base, count: samples.count) }
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = onDevice
        request.shouldReportPartialResults = false
        request.taskHint = .dictation
        request.contextualStrings = Array(hints.prefix(100))
        if #available(iOS 16.0, *) { request.addsPunctuation = false }
        request.append(buf)
        request.endAudio()

        return try await withCheckedThrowingContinuation { cont in
            let once = Once<Result<[SFTranscriptionSegment], Error>> { [weak self] result in
                self?.lock.lock()
                self?.currentTask = nil
                self?.lock.unlock()
                cont.resume(with: result)
            }
            let task = recognizer.recognitionTask(with: request) { result, error in
                if let result = result, result.isFinal {
                    once.call(.success(result.bestTranscription.segments))
                } else if let error = error {
                    once.call(.failure(error))
                }
            }
            lock.lock()
            currentTask = task
            let stop = cancelled
            lock.unlock()
            if stop {
                task.cancel()
                once.call(.failure(AutoSyncError.cancelled))
            }
            // Sicherheitsnetz: ein Abschnitt darf nicht ewig hängen
            DispatchQueue.global().asyncAfter(deadline: .now() + 120) {
                task.cancel()
                once.call(.failure(AutoSyncError.speech("Zeitüberschreitung bei der Spracherkennung")))
            }
        }
    }
}
