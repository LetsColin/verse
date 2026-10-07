# Verse – Hinweise für Claude

Verse ist ein Musik-Player für lokale Dateien (Electron, entstanden als Nachbau des AMLL Players, stark erweitert) mit einer
eigenen **iPhone-App** (Capacitor, native Swift-Teile). Der Nutzer hört vor allem Juice-WRLD-Leaks (~1000 Songs), schreibt
**Deutsch** und will **einfache, eindeutige Einzelschritte** statt langer Listen. Oberfläche und Meldungen sind deutsch.

## Regeln

- **Nie die echte Bibliothek anfassen** (`%APPDATA%\Verse`). Testinstanzen am PC immer mit
  `AMLL_USER_DATA=<frischer Temp-Ordner> npx electron . --mute-audio --remote-debugging-port=9333` starten
  (`--mute-audio`, sonst spielt Ton über die Lautsprecher). Registry-Tests mit `VERSE_REG_ROOT=HKEY_CURRENT_USER\Software\VerseTest\Classes`.
- **Jede neue Funktion bekommt einen Schalter in den Einstellungen** (PC: `src/pages/SettingsPage.tsx`, iPhone: `src/mobile/views.tsx` + `src/mobile/features.ts`).
- Keine urheberrechtlich geschützte Leak-Musik besorgen, keine Passwörter/Zugangsdaten für den Nutzer eingeben.
- Neue Animationen nie mit eigenem Dauer-`requestAnimationFrame`; den gemeinsamen Taktgeber `src/utils/frame-limit.ts` benutzen (Monitor mit 280 Hz).
- Nicht erfinden, was nicht geprüft ist: Live-Aktivität, Siri, Vibration, AirPlay und der Ton lassen sich nur auf einem echten iPhone sehen.

## Aufbau

| Bereich | Ort |
| --- | --- |
| PC-App (Electron) | `electron/` (Hauptprozess, `mobile-server.cjs` = Server für das Handy), `src/` (React, Dexie-Datenbank `src/db.ts`) |
| iPhone-Oberfläche (läuft in WKWebView) | `src/mobile/` (Einstieg `main.tsx`, Seiten `views*.tsx`, Player `player.ts`, Stil `mobile.css`) |
| Native iPhone-Teile | `ios/App/App/` (`VerseNative.swift` Player/Dateien, `VerseAudio.swift` Equalizer + Pegel, `VerseLive.swift` Live-Aktivität/Siri), Widget `ios/App/VerseWidget/` |
| Gemeinsame Module PC + iPhone (ohne Datenbank) | `src/utils/*-core.ts` (`versions-core`, `eras-core`, `wrapped-core`, `quiz-core`), `src/components/Wrapped.tsx` |
| Brücke PC ↔ iPhone | `src/contexts/MobileBridge.tsx` (Anfragen), `electron/mobile-server.cjs` (HTTP, `/api/call/<name>`), `src/mobile/connection.ts` (Auto-Verbinden) |
| Auto-Sync (Wort-für-Wort-Lyrics erzeugen, früher eigene App „TTML Auto-Sync“) | Python in `autosync/` (`autosync.py` Rechenkern, `bridge.py` Arbeitsprozess, `gpu_setup.py`), Start/Verbindung `electron/autosync.cjs`, Oberfläche `src/pages/AutoSyncPage.tsx` + Zustand `src/autosync/state.ts`, Umschalter oben in `src/components/TitleBar.tsx` (Stil `app-switch.css`) |
| Auto-Sync auf dem iPhone (ohne PC) | `ios/App/App/VerseAutoSync.swift` (Audio lesen, Lautstärkeverlauf, Spracherkennung von iOS – auf dem Gerät = Apple-Chip), Zuordnung + TTML in `src/utils/autosync-core.ts` (getestet in `tests/autosync-core.test.cjs`), Ablauf `src/mobile/autosync.ts`, Seite `src/mobile/views3.tsx`; Ergebnis geht über `/api/call/saveLyrics` an den PC (Schalter „Lyrics vom iPhone übernehmen“) |
| Tests | `tests/` (`npm test`, Node-Tests für Server/Sicherheit), Selbsttest der iPhone-App: `scripts/ci-sim-test.sh`, `scripts/ci-mock-pc.cjs`, `src/mobile/ci-test.ts` |

Wichtige Entscheidungen:
- Die iPhone-App ist Capacitor 8 (SPM). Plugin `VerseNative` (Swift) ↔ `src/mobile/native.ts`; im Browser gibt es eine Nachbildung (`native-web.ts`, aktivierbar mit localStorage `verse-m.nativeTest=1`).
- Verbindung: Tailscale (HTTPS). Der Handy-Server lauscht nur lokal; Zugriff von außen nur über `tailscale serve`. Schlüssel (Token) mindestens 24 Zeichen.
- Daten vom PC zum Handy: Bibliothek über `library`, alles andere über `POST /api/call/<stats|milestones|songOfDay|quizPool|nowPlaying|control|wrapped|songInfo|saveLyrics>`.
- Umschalter oben in der Titelleiste: „Verse | Auto-Sync | Song-Quiz | Einstellungen“ (`src/components/TitleBar.tsx`, Schalter `asShowSwitchAtom`, `quizSwitchAtom`, `settingsSwitchAtom`). „Zurück“-Knöpfe nutzen `goBack` aus `src/utils/app-switch.ts`: kam man von Auto-Sync/Quiz/Einstellungen, geht es ins Menü statt dorthin. Das Quiz hat keine Kachel mehr unter „Für dich“.
- Automatische Cover (`src/utils/auto-cover.ts`, `electron/cover-finder.cjs`): ohne Album-Cover bekommt ein Song eines von 5–10 Künstlerbildern (Deezer-Foto + Wikipedia-Fotos, bei Bedarf Deezer-Alben-Cover), je Song-ID ein festes; Schalter `autoCoverMultiArtistAtom`, Knopf „Künstlerbilder neu verteilen“.
- Verknüpfte Ordner einer Playlist werden automatisch beobachtet (`electron/folder-watch.cjs` meldet nach 8 s Ruhe, `src/contexts/FolderWatcher.tsx` ruft `refreshPlaylist(id, undefined, false)` auf – nur Neues hinzufügen, nie entfernen; auch einmal beim Start). Schalter `autoWatchFoldersAtom` (Einstellungen → Bibliothek → Ordner). Spotify-Offline-Downloads sind verschlüsselt (DRM) und werden bewusst nicht unterstützt.
- Die Sicherheitsregel (CSP) steht in `index.html`. Der Lyrics-Hintergrund lädt das Cover per fetch von `blob:` – fehlt das in `connect-src`, bleibt der Player schwarz (Test: `tests/csp.test.cjs`).
- Versionen eines Songs (OG, V2, Snippet …) werden über den Titel erkannt (`versions-core.ts`); Ära/Aufnahme-/Leak-Datum sind Song-Felder `era`, `recordedAt`, `leakedAt` (iPhone: `era`, `rec`, `leak`).

## Auto-Sync

- Verse startet `autosync/bridge.py` als dauerhaften Arbeitsprozess: mit der Grafikkarten-Umgebung `%LOCALAPPDATA%\TTML-AutoSync\gpu-env` (falls eingerichtet), sonst mit `uv run --script` (Pakete stehen im Skriptkopf).
- Verbindung über **lokales TCP (127.0.0.1, Zufallsport, Schlüssel)**, NICHT über stdin: unter Windows blockiert ein wartendes Lesen auf stdin das Laden von numpy in anderen Fäden.
- PyTorch wird beim Start einmal vorab geladen (`warmup`); gleichzeitiges erstes Importieren aus mehreren Fäden kann hängen.
- Zwischenspeicher, Modelle und Trennmodelle liegen weiter unter `%LOCALAPPDATA%\TTML-AutoSync` (gemeinsam mit der alten App). Warteschlange (Fortsetzen nach Absturz) und Protokolle: `%APPDATA%\Verse\autosync`.
- Testen ohne Verse: `scripts`-artiger Testclient, der einen TCP-Server öffnet und `bridge.py` mit `AUTOSYNC_PORT/AUTOSYNC_TOKEN` startet. Testsongs immer als **Kopie in einen Temp-Ordner** legen (Auto-Sync schreibt die TTML neben den Song).
- Genauigkeit vergleichen: `autosync/compare_ttml.py alt.ttml neu.ttml` (Abweichung der Zeilen-/Wortanfänge).
- **Genauigkeits-Test** (Karte „Genauigkeit prüfen“ auf der Auto-Sync-Seite, Schalter `asAccuracyToolAtom`): nimmt Bibliotheks-Songs, zu denen die AMLL-TTML-Datenbank Wort-für-Wort-Lyrics hat (`ttmldb:match`), erzeugt sie an einer Kopie (`%APPDATA%\Verseutosyncccuracy\<Song-ID>`, Pfad bleibt gleich → Zwischenspeicher gilt wieder) und vergleicht Wort für Wort (`src/autosync/accuracy-core.ts`, Tests `tests/accuracy-core.test.cjs`; Ablauf `accuracy.ts`, Lauf ohne Einfluss auf die Liste über `runSongs` in `state.ts`). Ergebnisse (Note = Anteil der Referenzwörter ≤ 250 ms) stehen mit den Einstellungen im Verlauf; „Bericht kopieren“ liefert Text. Geprüft nur mit einem synthetischen Sprach-Testsong (Windows-Sprachausgabe, Einzelwörter zusammengesetzt, exakte Zeiten): Note 88, Mitte 28 ms – für echten Gesang gibt es noch keine Messung. Bei unveröffentlichten Leaks gibt es meist keine Referenz.

## Bauen und Prüfen

**PC-Version bearbeiten (geprüft mit einer frischen Kopie aus GitHub):** Der gesamte Quellcode steht in `src/` (Oberfläche, Datenbank, Seiten) und `electron/` (Hauptprozess, Handy-Server).
Ohne Windows laufen: `npm ci --ignore-scripts && npx patch-package`, dann `npx tsc --noEmit -p tsconfig.json`, `npx vite build` und `npm test`.
Nur unter Windows gehen: Starten zum Ansehen (`npm run dev`) und der Installer (`npm run dist`). Fertige PC-Installer liegen als Release `pc-<Version>` auf GitHub (nur zum Herunterladen, nicht zum Bearbeiten).

- PC: `npm run dist` (nur Windows, erzeugt `release/Verse-Setup-<Version>.exe`), Tests: `npm test`, Typen: `npx tsc --noEmit -p tsconfig.json`.
- iPhone: wird **ausschließlich auf GitHub gebaut** (`.github/workflows/ios.yml`, macos-15). Push auf `main` mit Änderungen in `src/mobile`, `ios`, … startet den Lauf:
  unsignierte `.ipa` + Simulator-Version, danach **Selbsttest im iPhone-Simulator** (koppeln, abspielen, Equalizer, Überblenden, Pegel, Cover der Live-Aktivität, Downloads).
  Das Release `ios-<Version>-<Lauf>` entsteht **nur, wenn der Selbsttest besteht**. Ergebnis steht im Artefakt `Simulator-Test-<Lauf>/ci-out/ergebnis.txt`.
  Im Workflow muss `defaults: run: shell: bash` stehen (sonst verschluckt `| tail` Build-Fehler).
- Die `.ipa` installiert der Nutzer mit **Sideloadly** (kostenlose Apple-ID, läuft 7 Tage). TestFlight (99 €/Jahr) ist nicht eingerichtet.
- Oberfläche ohne iPhone ansehen: `VERSE_BUILD=dev npm run build:ios`, dann `electron/mobile-server.cjs` mit Testdaten starten (Beispiel: `scripts/ci-mock-pc.cjs`, Kopie `dist-ios/index.html` → `dist-ios/mobile.html`) und im Browser mit Handy-Größe öffnen.

## Offene Ideen (Nutzer will sie später)

Sleep-Timer, Doppeltipp-Herz, Lyrics als Bild teilen, Endlos-Autoplay, Home-Bildschirm-Widget, Control-Center-Knopf, App-Symbol wählen,
Auto-Abspielen bei AirPods/Auto, Smart-Downloads, Schütteln = Zufallsmix; „An diesem Tag“ (Aufnahme/Leak-Datum), Ära-Mix, Ära-Zeitleiste,
schnelles Taggen von Songs ohne Ära, Story mit Musik, monatlicher Rückblick-Hinweis, Lieblingsversion, Einstellung „beim Abspielen alle Versionen einreihen“.
Weitere aus früheren Runden: Lyrics automatisch suchen, ReplayGain, Duplikate finden, Lyrics synchronisieren, Sterne-Bewertung, A-B-Schleife, BPM/Tonart.
