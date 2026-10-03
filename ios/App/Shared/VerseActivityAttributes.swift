import Foundation

#if canImport(ActivityKit)
import ActivityKit

/// Live-Aktivität „Jetzt läuft“ – gemeinsam für App und Widget-Erweiterung
@available(iOS 16.1, *)
struct VerseActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title: String
        var artist: String
        var playing: Bool
        /// Position in Sekunden zum Zeitpunkt `at`
        var elapsed: Double
        var duration: Double
        var at: Date
        /// Aktuelle Lyrics-Zeile (leer = keine)
        var lyric: String
        /// Farbe passend zum Cover, z. B. "#E93D82"
        var tint: String
    }

    var appName: String = "Verse"
}
#endif
