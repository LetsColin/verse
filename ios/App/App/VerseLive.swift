import Foundation
import UIKit
#if canImport(ActivityKit)
import ActivityKit
#endif
#if canImport(AppIntents)
import AppIntents
#endif

// Verse – Live-Aktivität auf dem Sperrbildschirm und Siri-Kurzbefehle

// MARK: - Befehle von Siri/Kurzbefehlen an die Oberfläche

enum VerseCommands {
    static let notification = Notification.Name("VerseCommand")
    private static var pending: [[String: String]] = []
    private static let lock = NSLock()

    static func send(_ command: [String: String]) {
        lock.lock()
        pending.append(command)
        lock.unlock()
        DispatchQueue.main.async { NotificationCenter.default.post(name: notification, object: nil) }
    }

    static func take() -> [[String: String]] {
        lock.lock()
        defer { lock.unlock() }
        let list = pending
        pending = []
        return list
    }
}

#if canImport(AppIntents)
@available(iOS 16.0, *)
struct PlayFavoritesIntent: AppIntent {
    static var title: LocalizedStringResource = "Lieblingssongs abspielen"
    static var description = IntentDescription("Spielt deine Lieblingssongs in Verse.")
    static var openAppWhenRun = true
    func perform() async throws -> some IntentResult {
        VerseCommands.send(["action": "favorites"])
        return .result()
    }
}

@available(iOS 16.0, *)
struct ShuffleAllIntent: AppIntent {
    static var title: LocalizedStringResource = "Zufallsmix"
    static var description = IntentDescription("Spielt deine ganze Bibliothek in zufälliger Reihenfolge.")
    static var openAppWhenRun = true
    func perform() async throws -> some IntentResult {
        VerseCommands.send(["action": "shuffle"])
        return .result()
    }
}

@available(iOS 16.0, *)
struct PlaySongIntent: AppIntent {
    static var title: LocalizedStringResource = "Song abspielen"
    static var description = IntentDescription("Sucht einen Song in deiner Bibliothek und spielt ihn.")
    static var openAppWhenRun = true
    @Parameter(title: "Song", requestValueDialog: IntentDialog("Welchen Song möchtest du hören?"))
    var query: String
    func perform() async throws -> some IntentResult {
        VerseCommands.send(["action": "song", "query": query])
        return .result()
    }
}

@available(iOS 16.0, *)
struct PlayPlaylistIntent: AppIntent {
    static var title: LocalizedStringResource = "Playlist abspielen"
    static var description = IntentDescription("Spielt eine deiner Playlists.")
    static var openAppWhenRun = true
    @Parameter(title: "Playlist", requestValueDialog: IntentDialog("Welche Playlist?"))
    var query: String
    func perform() async throws -> some IntentResult {
        VerseCommands.send(["action": "playlist", "query": query])
        return .result()
    }
}

@available(iOS 16.0, *)
struct VerseShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: PlayFavoritesIntent(),
            phrases: ["Spiel Lieblingssongs in \(.applicationName)", "Spiele meine Lieblingssongs in \(.applicationName)", "Lieblingssongs in \(.applicationName)"]
        )
        AppShortcut(
            intent: ShuffleAllIntent(),
            phrases: ["Zufallsmix in \(.applicationName)", "Spiel Zufallsmix in \(.applicationName)", "Spiel zufällige Musik in \(.applicationName)"]
        )
        AppShortcut(
            intent: PlaySongIntent(),
            phrases: ["Spiel einen Song in \(.applicationName)", "Spiele einen Song in \(.applicationName)", "Song abspielen in \(.applicationName)"]
        )
        AppShortcut(
            intent: PlayPlaylistIntent(),
            phrases: ["Spiel eine Playlist in \(.applicationName)", "Spiele eine Playlist in \(.applicationName)"]
        )
    }
}
#endif

// MARK: - Live-Aktivität

/// Hält die Live-Aktivität „Jetzt läuft“ aktuell (Cover, aktuelle Lyrics-Zeile, Pegel zur Musik)
final class LiveActivityController {
    var enabled = true
    var showLyrics = true
    /// Pegel-Balken bewegen sich zur Musik
    var animateLevels = true {
        didSet { refreshMeter() }
    }
    /// liefert die aktuellen Pegel (0…1 je Band)
    var levelsProvider: (() -> [Double])?

    private struct Snapshot {
        var songId: String
        var title: String
        var artist: String
        var playing: Bool
        var elapsed: Double
        var duration: Double
        var at: Date
        var tint: String
        var art: Data?
    }

    private var lyricsId = ""
    private var lines: [(t: Double, text: String)] = []
    private var lyricTimer: Timer?
    private var meterTimer: Timer?
    private var now: Snapshot?
    private var lastSent: Any?
    private var activityRef: Any?

    func setLyrics(id: String, lines: [(Double, String)]) {
        lyricsId = id
        self.lines = lines.sorted { $0.0 < $1.0 }.map { (t: $0.0, text: $0.1) }
    }

    private func currentLine(songId: String, at position: Double) -> String {
        guard showLyrics, songId == lyricsId, !lines.isEmpty else { return "" }
        var text = ""
        for l in lines {
            if l.t <= position + 0.15 { text = l.text } else { break }
        }
        return text
    }

    private func position() -> Double {
        guard let n = now else { return 0 }
        return n.playing ? n.elapsed + Date().timeIntervalSince(n.at) : n.elapsed
    }

    /// Vom Player bei jeder Änderung (Song, Play/Pause, Spulen, Cover geladen) aufgerufen
    func update(songId: String?, title: String, artist: String, playing: Bool, elapsed: Double, duration: Double, tint: String, art: Data?) {
        guard enabled, let songId = songId else {
            end()
            return
        }
        // gleicher Stand wie bisher (nur erneut gemeldet) → nichts schicken
        if let old = now, old.songId == songId, old.title == title, old.artist == artist, old.playing == playing, old.tint == tint,
           old.art == art, abs(old.duration - duration) < 0.5, abs(position() - elapsed) < 0.6 {
            refreshMeter()
            return
        }
        now = Snapshot(songId: songId, title: title, artist: artist, playing: playing, elapsed: elapsed, duration: duration, at: Date(), tint: tint, art: art)
        send(force: true)
        scheduleLyric()
        refreshMeter()
    }

    /// nächste Lyrics-Zeile vormerken
    private func scheduleLyric() {
        lyricTimer?.invalidate()
        lyricTimer = nil
        guard let n = now, n.playing, showLyrics, n.songId == lyricsId else { return }
        let pos = position()
        guard let next = lines.first(where: { $0.t > pos + 0.15 })?.t else { return }
        let timer = Timer(timeInterval: max(0.3, next - pos), repeats: false) { [weak self] _ in
            self?.send(force: false)
            self?.scheduleLyric()
        }
        RunLoop.main.add(timer, forMode: .common)
        lyricTimer = timer
    }

    /// Während der Wiedergabe jede Sekunde die Pegel schicken (die Balken gleiten dazwischen weich)
    private func refreshMeter() {
        let want = enabled && animateLevels && (now?.playing ?? false) && levelsProvider != nil
        if want, meterTimer == nil {
            let timer = Timer(timeInterval: 1.0, repeats: true) { [weak self] _ in self?.send(force: false) }
            RunLoop.main.add(timer, forMode: .common)
            meterTimer = timer
        } else if !want {
            meterTimer?.invalidate()
            meterTimer = nil
        }
    }

    private var silentReads = 0

    /// Echte Pegel aus dem Audio-Tap; kommen (noch) keine an, bewegen sich die Balken trotzdem
    private func currentLevels() -> [Double] {
        let real = levelsProvider?() ?? []
        if let mx = real.max(), mx > 0.12 {
            silentReads = 0
            return real
        }
        silentReads += 1
        // kurze Stille (Pause im Song) darf ruhig sein, dauerhaft ohne Messung → Ersatz-Bewegung
        if !real.isEmpty, silentReads < 3 { return real }
        let t = Date().timeIntervalSince1970
        return (0..<5).map { i in
            let d = Double(i)
            let v = 0.3 + 0.65 * abs(sin(t * 2.3 + d * 1.7) * cos(t * 1.1 + d * 0.9))
            return (v * 100).rounded() / 100
        }
    }

    /// Für den Selbsttest: Stand der Aktivität
    func debugInfo() -> [String: Any] {
        var info: [String: Any] = ["enabled": enabled, "animate": animateLevels, "meterRunning": meterTimer != nil, "playing": now?.playing ?? false]
        #if canImport(ActivityKit)
        if #available(iOS 16.2, *) {
            info["authorized"] = ActivityAuthorizationInfo().areActivitiesEnabled
            let list = Activity<VerseActivityAttributes>.activities
            info["activities"] = list.count
            if let st = list.first?.content.state {
                info["statePlaying"] = st.playing
                info["stateLevels"] = st.levels
                info["stateArtBytes"] = st.art?.count ?? 0
            }
        }
        #endif
        return info
    }

    private func send(force: Bool) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *), let n = now else { return }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let levels = n.playing && animateLevels ? currentLevels() : []
        let state = VerseActivityAttributes.ContentState(
            title: n.title, artist: n.artist, playing: n.playing, elapsed: n.elapsed, duration: n.duration, at: n.at,
            lyric: currentLine(songId: n.songId, at: position()), tint: n.tint, levels: levels, art: n.art
        )
        // Unveränderte Zustände nicht erneut senden (die Position zählt die Aktivität selbst weiter)
        if !force, let last = lastSent as? VerseActivityAttributes.ContentState, last == state { return }
        lastSent = state
        // Wird die App beendet, kommen keine Updates mehr: nach dem Songende gilt die Aktivität als veraltet
        // (das Widget zeigt sie dann als pausiert). Neue Songs und Updates schieben das Datum wieder weiter.
        let stale: Date? = n.playing && n.duration > 0 ? Date().addingTimeInterval(max(0, n.duration - position()) + 25) : nil
        let content = ActivityContent(state: state, staleDate: stale)
        if let activity = activityRef as? Activity<VerseActivityAttributes>, activity.activityState == .active {
            Task { await activity.update(content) }
            return
        }
        // eine evtl. noch laufende alte Aktivität übernehmen
        if let existing = Activity<VerseActivityAttributes>.activities.first(where: { $0.activityState == .active }) {
            activityRef = existing
            Task { await existing.update(content) }
            return
        }
        // Starten geht nur, solange die App im Vordergrund ist
        guard UIApplication.shared.applicationState == .active else { return }
        activityRef = try? Activity.request(attributes: VerseActivityAttributes(), content: content, pushType: nil)
        #endif
    }

    /// Beim Beenden der App: Aktivität sofort wegnehmen (wartet kurz, bis iOS sie entfernt hat)
    func endNow() {
        lyricTimer?.invalidate()
        lyricTimer = nil
        meterTimer?.invalidate()
        meterTimer = nil
        now = nil
        lastSent = nil
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        let list = Activity<VerseActivityAttributes>.activities
        activityRef = nil
        guard !list.isEmpty else { return }
        let done = DispatchSemaphore(value: 0)
        Task {
            for a in list { await a.end(nil, dismissalPolicy: .immediate) }
            done.signal()
        }
        _ = done.wait(timeout: .now() + 1.0)
        #endif
    }

    func end() {
        lyricTimer?.invalidate()
        lyricTimer = nil
        meterTimer?.invalidate()
        meterTimer = nil
        now = nil
        lastSent = nil
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        let list = Activity<VerseActivityAttributes>.activities
        activityRef = nil
        for a in list {
            Task { await a.end(nil, dismissalPolicy: .immediate) }
        }
        #endif
    }
}

/// Kleines Cover für die Live-Aktivität (alle Daten zusammen dürfen höchstens 4 KB groß sein)
func liveThumbnail(of image: UIImage) -> Data? {
    let src = image.size
    guard src.width > 0, src.height > 0 else { return nil }
    for (side, quality) in [(84.0, 0.62), (72.0, 0.55), (64.0, 0.45), (52.0, 0.4)] {
        let size = CGSize(width: side, height: side)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        // quadratisch ausschneiden (wie „aspect fill“)
        let scale = max(side / src.width, side / src.height)
        let drawn = CGSize(width: src.width * scale, height: src.height * scale)
        let img = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(x: (side - drawn.width) / 2, y: (side - drawn.height) / 2, width: drawn.width, height: drawn.height))
        }
        if let data = img.jpegData(compressionQuality: quality), data.count <= 1900 { return data }
    }
    return nil
}

/// Mittlere Farbe eines Covers als Hex (für die Live-Aktivität)
func averageColorHex(of image: UIImage) -> String {
    guard let cg = image.cgImage else { return "#E93D82" }
    var px = [UInt8](repeating: 0, count: 4)
    guard let ctx = CGContext(
        data: &px, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return "#E93D82" }
    ctx.interpolationQuality = .medium
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    // etwas kräftiger, damit es auf dem Sperrbildschirm nicht grau wirkt
    var r = Double(px[0]), g = Double(px[1]), b = Double(px[2])
    let mx = max(r, g, b, 1)
    let boost = min(1.6, 200 / mx)
    r = min(255, r * boost); g = min(255, g * boost); b = min(255, b * boost)
    return String(format: "#%02X%02X%02X", Int(r), Int(g), Int(b))
}
