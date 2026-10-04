# Verse

Ein eigenständiger Musikplayer für Windows (**Electron + React**), entstanden als Nachbau des [AMLL Players](https://github.com/amll-dev/amll-player) und inzwischen deutlich erweitert.
Die Lyrics-Seite im Apple-Music-Stil (Wort-für-Wort-Animation, Feder-Physik, Mesh-Gradient-Hintergrund) kommt – wie beim Original –
aus den offiziellen Open-Source-Bibliotheken von [Apple Music-like Lyrics](https://github.com/amll-dev/applemusic-like-lyrics).
Alles drumherum (Player, Bibliothek, WS-Server, Taskleisten-Lyrics, Erweiterungen …) ist neu geschrieben, weil das Original
dafür ein Rust/Tauri-Backend nutzt.

## Starten

```bash
npm install
npm run start      # baut die Oberfläche und startet die App
npm run dev        # Entwicklungsmodus mit Hot Reload
npm run dist       # erzeugt den Installer release/Verse-Setup-<version>.exe
npm test           # Regressionstests für Medien, Cache, Lyrics und Zugriffsrechte
```

Die fertige Installationsdatei liegt nach `npm run dist` unter `release/`.

> Die App hieß früher „AMLL Clone“. Beim ersten Start als „Verse“ werden Bibliothek, Einstellungen, Erweiterungen und der
> Backup-Ordner automatisch übernommen (`%APPDATA%\AMLL Clone` → `%APPDATA%\Verse`; der alte Ordner bleibt als Sicherung erhalten).
> Alte `.amllbackup`-Dateien lassen sich weiterhin wiederherstellen.

## Funktionen

| Funktion des AMLL Players | Umsetzung im Clone |
| --- | --- |
| Apple-Music-artige Lyrics-Seite (horizontal/vertikal, Cover, Steuerung, Lautstärke) | ✅ `PrebuiltLyricPlayer` aus `@applemusic-like-lyrics/react-full` |
| Lyrics-Formate LRC, ESLRC, YRC, QRC, Lyricify Syllable, TTML | ✅ inkl. Übersetzung, Romanisierung, Duett, Hintergrundgesang, Ruby |
| Übersetzung/Romanisierung als separate LRC zuordnen | ✅ Song-Editor → Lyrics |
| Lokale Audiodateien abspielen | ✅ MP3, FLAC, WAV, OGG, Opus, AAC/M4A, AIFF nativ; APE, WMA, ALAC, DSD, WavPack … automatisch über FFmpeg |
| Playlists (leer / aus Ordner), verknüpfte Ordner, Aktualisieren (neu/geändert/entfernt) | ✅ |
| Playlist-Cover (automatisches Mosaik oder eigenes Bild) | ✅ |
| Song-Überschreibungsdaten (Titel, Interpreten, Album, Cover als Bild **oder Video**) | ✅ ändert nie die Originaldatei |
| Metadaten aus der Datei neu laden | ✅ |
| Lyrics automatisch finden | ✅ gleichnamige `.ttml/.lys/.yrc/.qrc/.eslrc/.lrc` neben der Audiodatei oder eingebettete Lyrics |
| AMLL TTML DB: vollständiger Abgleich bei neuen Versionen + Suche + Import | ✅ korrigierte/entfernte Texte werden übernommen; bisherige Daten bleiben bei Fehlern erhalten |
| Warteschlange: Zufall, Wiederholen (aus/alle/eins), entfernen, Wiederherstellung nach Neustart | ✅ zusätzlich Drag & Drop-Sortierung, „Als Nächstes abspielen“ |
| Suche über Playlists, Titel, Interpreten, Alben, Lyrics-Inhalt mit Filter-Chips | ✅ |
| Audioqualitäts-Tag (Verlustfrei / Hi-Res Lossless) + Detaildialog | ✅ |
| Audio-Visualisierung (FFT) und im Takt pulsierender Hintergrund | ✅ mit der originalen `@applemusic-like-lyrics/fft`-Bibliothek |
| AMLL WS Protocol – Empfänger (BinaryV1 + HybridV2) | ✅ lokal mit Zugangsschlüssel; vollständige Verbindungsadresse in den Client kopieren |
| AMLL WS Protocol – Sender | ✅ im Original noch „in Arbeit“, hier funktionsfähig |
| Systemmediensteuerung (SMTC) / Medientasten | ✅ über die Media Session API |
| Globale Tastenkürzel Strg+Alt+P / ← / → | ✅ frei belegbar (Einstellungen → Tastenkürzel) |
| Taskleisten-Lyrics (ein-/zweizeilig, Ausrichtung, Farbschema) | ✅ als transparentes Fenster über der Taskleiste |
| Kontextmenü der Lyrics-Seite (Vollbild, immer im Vordergrund, Lyrics ein/aus …) | ✅ |
| Aufnahme-Panel (Screenshot in Zwischenablage, Video-Aufnahme) | ✅ Video zusätzlich **mit Ton** |
| Verlustfreies Screenshot-Werkzeug (feste Auflösung, macOS-Schatten) | ✅ |
| Alle Darstellungs-Einstellungen (Schrift, Größe, Blur, Zoom, Feder, Verlaufsbreite, Hintergrund-Renderer Mesh/Pixi/Isolation/CSS, FPS, Auflösung, statischer Modus, FFT-Bereich …) | ✅ |
| Songwriter / Lyrics-Autoren unter den Lyrics | ✅ |
| Design hell/dunkel/automatisch, Sprache, Leistungsstatistik, Neustart | ✅ Deutsch + Englisch |
| Erweiterungssystem (JS-Dateien mit `// @id`-Kopf, `extensionContext`, Inject-Points, eigene Fenster, Audioquellen) | ✅ gleiches Format wie das Original, Beispiel in `examples/` |
| Update-Prüfung | ✅ über GitHub Releases eines eigenen Repositories (in den Einstellungen eintragen) |
| Entwicklerseite | ✅ Lyrics-Spielwiese, Hintergrund-Test, Rohdaten, Export |
| Audio-Ausgabegerät wählen | ✅ (zusätzlich) |
| Audio- und Lyrics-Dateien per Drag & Drop | ✅ (zusätzlich) |
| Automatische Cover (Deezer/Apple Music → Künstlerfoto → erzeugt) | ✅ (zusätzlich) |
| Nahtlose Wiedergabe, Crossfade, 10-Band-Equalizer mit Presets & Limiter | ✅ (zusätzlich) |
| Discord-Status („Hört …“ mit Cover und Restzeit) | ✅ (zusätzlich, eigene Discord Application-ID nötig) |
| Hörstatistik, Jahresrückblick, intelligente Playlists (Zuletzt hinzugefügt, Meistgespielt, …) | ✅ (zusätzlich) |
| Spotlight-Suche (Strg+K): Songs, Playlists, Künstler, Alben – Enter spielt/öffnet, Tab sucht darin | ✅ (zusätzlich) |
| Tastatursteuerung in Listen (Strg+F, ↑/↓, Enter, Umschalt+Enter = als Nächstes) | ✅ (zusätzlich) |
| Künstler- und Albumseiten | ✅ (zusätzlich) |
| Lieblingssongs ❤ (Lyrics-Seite, Wiedergabeleiste, Songlisten) | ✅ (zusätzlich) |
| Karaoke-Modus (Gesang reduzieren) | ✅ (zusätzlich) |
| Backup & Wiederherstellen, automatisches Backup | ✅ (zusätzlich) |
| Einstellungen in Kategorien mit Suche | ✅ (zusätzlich) |
| Frei belegbare Tastenkürzel (in der App und global, mit Konflikterkennung) | ✅ (zusätzlich) |
| „Öffnen mit Verse“ / Rechtsklick „Mit Verse abspielen“, Autostart (optional minimiert) | ✅ (zusätzlich, abschaltbar) |
| Farben passend zum Cover (Akzentfarbe + Hintergrund) | ✅ (zusätzlich, abschaltbar) |
| Song des Tages auf der Startseite | ✅ (zusätzlich, abschaltbar) |
| Hör-Meilensteine mit Benachrichtigung | ✅ (zusätzlich, abschaltbar) |
| Song-Quiz (Bibliothek, Lieblingssongs, Künstler, Charts, Genres, Mix; 4 Schwierigkeiten, Joker, Serien, Rekorde) | ✅ (zusätzlich) |
| Sanftes Pausieren/Fortsetzen (Ein-/Ausblenden) | ✅ (zusätzlich, abschaltbar) |
| iPhone-App über Tailscale HTTPS: Streaming, Lyrics, Playlists, Suche, Offline-Downloads, Sync von Favoriten/Playlists/Hörstatistik | ✅ (zusätzlich, Einstellungen → Handy); die direkte unverschlüsselte WLAN-Freigabe ist abgeschaltet |

### Unterschiede zum Original

- **Plattform:** nur Windows getestet (Electron läuft grundsätzlich auch auf macOS/Linux; MPRIS/macOS-Mediensteuerung gehen dort ebenfalls über die Media Session API).
- **Taskleisten-Lyrics:** Das Original bettet sich per Win32-Hack direkt in die Taskleiste ein. Hier ist es ein randloses, durchklickbares Fenster, das über der Taskleiste liegt – optisch sehr ähnlich, aber bei ungewöhnlichen Taskleisten-Layouts (seitlich, automatisch ausblenden) nicht perfekt platziert.
- **Sprachen:** Deutsch und Englisch statt Chinesisch/Japanisch/Vietnamesisch.
- **Datenmigration** vom alten AMLL-Player-Format entfällt, weil es keine Altdaten gibt.
- Der **Mesh-Gradient-Editor** der Original-Entwicklerseite ist nicht nachgebaut.
- Erweiterungsfenster laufen in einem eigenen Prozess und teilen den Player-Zustand nicht automatisch.

## Erweiterungen

Erweiterungen sind einzelne `.js`-Dateien im Ordner `%APPDATA%\Verse\extensions` (Einstellungen → Erweiterungen → Ordner öffnen).
Beispiel: [`examples/beispiel-erweiterung.js`](examples/beispiel-erweiterung.js).

Ab Version 1.0.1 werden neue Erweiterungen deaktiviert installiert. Auch bestehende Skripte benötigen einmalig eine
Freigabe über den Schalter in den Einstellungen und einen nativen Bestätigungsdialog. Die Freigabe ist an den SHA-256-Hash
des Skripts gebunden; geänderte Inhalte müssen erneut freigegeben werden. Beim Deaktivieren oder Entfernen einer geladenen
Erweiterung startet Verse neu, damit ihr bereits ausgeführter Code nicht weiterläuft.

Das bisherige Erweiterungsformat besitzt **keine eigene Sandbox**: Ein freigegebenes Skript läuft innerhalb der Oberfläche
und hat weitreichenden Zugriff auf Bibliothek und die Dateischnittstelle. Nur vertrauenswürdige Erweiterungen freigeben.
Electron-Fenster sind sandboxed; Systemaufrufe prüfen Fenster, Hauptframe und App-Adresse. Nebenfenster erhalten nur die
für ihre Aufgabe vorgesehenen Systemaufrufe.

Backups enthalten Bibliotheksdaten, Einstellungen und optional Cover, aber **keine Musikdateien**. Handy- und WebSocket-
Zugangsschlüssel werden nicht exportiert und beim Wiederherstellen nicht aus alten Backups übernommen.

Wichtige Teile von `extensionContext`:

- `registerComponent(injectPoint, Component)` – Inject-Points: `context`, `settings`, `lyric-page`, `page.main.top`, `page.main.bottom`, `page.main.sidebar.before/after`, `page.main.menu.top/bottom`, `page.playlist.actions`, `page.song`
- `registerLocale({ de: {...}, en: {...} })`, `i18n`
- `jotaiStore`, `playerStates`, `amllStates` (alle Zustände), `playerDB` (Dexie-Datenbank), `lyric` (Parser), `queue` (Warteschlange)
- `windows.create(id, options)` + `registerWindowComponent(id, Component)`
- `registerPlayerSource(prefix)` – Songs mit dieser ID-Präfix spielt die Erweiterung selbst (Event `play-song`)

Für die Entwicklung steht in den DevTools außerdem `window.__AMLL_DEBUG__` zur Verfügung.

## Projektaufbau

```
electron/            Hauptprozess (Fenster, Dateien, Metadaten, FFmpeg, WS-Server, TTML-DB, Taskleiste)
src/audio/           Audio-Engine (HTMLAudio + WebAudio + FFT)
src/contexts/        Verbindet Player/WS/SMTC/Taskleiste mit den AMLL-Zuständen
src/components/      Oberfläche (Wiedergabeleiste, Lyrics-Seite, Dialoge)
src/pages/           Seiten (Start, Playlist, Song, Suche, Einstellungen, WS, Entwickler)
src/windows/         Nebenfenster (Taskleisten-Lyrics, Screenshot, Erweiterungsfenster)
src/extensions/      Erweiterungssystem
src/utils/           Lyrics-Parser, Warteschlange, Bibliothek
```

## Lizenz

AGPL-3.0 – dieses Projekt verwendet die AGPL-lizenzierten Bibliotheken von Apple Music-like Lyrics.
Wenn du die App weitergibst oder veröffentlichst, muss der Quellcode ebenfalls unter der AGPL verfügbar sein.
Danke an SteveXMH und alle Mitwirkenden von AMLL!
