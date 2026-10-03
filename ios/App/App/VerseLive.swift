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

/// Hält die Live-Aktivität „Jetzt läuft“ aktuell (inkl. aktueller Lyrics-Zeile)
final class LiveActivityController {
    var enabled = true
    var showLyrics = true
    private var lyricsId = ""
    private var lines: [(t: Double, text: String)] = []
    private var lyricTimer: Timer?
    private var last: (title: String, artist: String, playing: Bool, elapsed: Double, duration: Double, lyric: String, tint: String)?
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

    private func nextLineTime(after position: Double) -> Double? {
        lines.first { $0.t > position + 0.15 }?.t
    }

    /// Vom Player bei jeder Änderung (Song, Play/Pause, Spulen) aufgerufen
    func update(songId: String?, title: String, artist: String, playing: Bool, elapsed: Double, duration: Double, tint: String) {
        lyricTimer?.invalidate()
        lyricTimer = nil
        guard enabled, let songId = songId else {
            end()
            return
        }
        let lyric = currentLine(songId: songId, at: elapsed)
        push(title: title, artist: artist, playing: playing, elapsed: elapsed, duration: duration, lyric: lyric, tint: tint)
        // nächste Lyrics-Zeile vormerken
        guard playing, showLyrics, songId == lyricsId, let next = nextLineTime(after: elapsed) else { return }
        let wait = max(0.8, next - elapsed)
        let started = Date()
        lyricTimer = Timer.scheduledTimer(withTimeInterval: wait, repeats: false) { [weak self] _ in
            self?.update(songId: songId, title: title, artist: artist, playing: true, elapsed: elapsed + Date().timeIntervalSince(started), duration: duration, tint: tint)
        }
        if let t = lyricTimer { RunLoop.main.add(t, forMode: .common) }
    }

    private func push(title: String, artist: String, playing: Bool, elapsed: Double, duration: Double, lyric: String, tint: String) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { return }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        // Unveränderte Zustände nicht erneut senden (Position wird in der Aktivität selbst weitergezählt)
        if let l = last, l.title == title, l.artist == artist, l.playing == playing, l.lyric == lyric, l.tint == tint, abs(l.duration - duration) < 0.5 {
            let expected = playing ? l.elapsed : l.elapsed
            if !playing && abs(expected - elapsed) < 0.5 { return }
        }
        last = (title, artist, playing, elapsed, duration, lyric, tint)
        let state = VerseActivityAttributes.ContentState(
            title: title, artist: artist, playing: playing, elapsed: elapsed, duration: duration, at: Date(), lyric: lyric, tint: tint
        )
        let content = ActivityContent(state: state, staleDate: nil)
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

    func end() {
        lyricTimer?.invalidate()
        lyricTimer = nil
        last = nil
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
