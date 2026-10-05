import { isLyricPageOpenedAtom } from "@applemusic-like-lyrics/react-full";
import { currentServer } from "./api.ts";
import { asJobsAtom, queueAutoSync } from "./autosync.ts";
import { autoSyncPrefsAtom } from "./features.ts";
import { autoLyricsGet } from "./mdb.ts";
import { handleOpenUrl } from "./connection.ts";
import { downloadedAtom, setPlaylistOffline } from "./downloads.ts";
import { VerseNative } from "./native.ts";
import { currentSongAtom, player } from "./player.ts";
import { connectionAtom, libraryAtom, mobileStore as store } from "./store.ts";

/**
 * Nur für den automatischen Test auf GitHub (Simulator wird mit -VerseCIServer gestartet):
 * koppelt, spielt ab, springt weiter, öffnet die Lyrics, lädt herunter – und protokolliert alles.
 */
export async function runCiTest(server: string, token: string) {
	const t0 = Date.now();
	const log = (msg: string) => {
		const line = `[CI ${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`;
		console.log(line);
		fetch(`${server}/api/ci-log?m=${encodeURIComponent(line)}`).catch(() => {});
	};
	const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
	const until = async (what: string, fn: () => boolean, ms = 15000) => {
		const end = Date.now() + ms;
		while (Date.now() < end) {
			if (fn()) return true;
			await wait(250);
		}
		log(`FEHLER: Zeitüberschreitung bei „${what}“`);
		return false;
	};
	try {
		log("Start");
		await handleOpenUrl(`verse://pair?u=${encodeURIComponent(server)}&t=${encodeURIComponent(token)}`);
		await until("Bibliothek", () => (store.get(libraryAtom)?.songs.length ?? 0) > 0);
		log(`Verbindung: ${store.get(connectionAtom)} über ${currentServer()}, ${store.get(libraryAtom)?.songs.length} Songs`);

		const lib = store.get(libraryAtom);
		if (!lib) return;
		player.playList(lib.songs, 0);
		await wait(6000);
		let s = await VerseNative.getState();
		log(`Abspielen: playing=${s.playing} position=${s.position.toFixed(2)} dauer=${s.duration.toFixed(2)} index=${s.index} warteschlange=${s.queueLength}`);
		log(`Sichtbarer Song: ${store.get(currentSongAtom)?.name}`);

		// Equalizer an (Bass-Boost) – Wiedergabe muss weiterlaufen
		await VerseNative.setEqualizer({ enabled: true, preamp: -3, gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] });
		await wait(2500);
		s = await VerseNative.getState();
		log(`Equalizer an: playing=${s.playing} position=${s.position.toFixed(2)}`);

		// Pegel für die Live-Aktivität: der Audio-Tap muss echte Werte messen
		const live = await VerseNative.debugLive();
		log(`Pegel/Live-Aktivität: ${JSON.stringify(live)}`);
		const lv = [...((live.freshLevels as number[] | undefined) ?? []), ...((live.meterLevels as number[] | undefined) ?? [])];
		if (!((live.meterFrames as number) > 0) || !lv.length || Math.max(...lv) < 0.3) log("FEHLER: Pegelmessung liefert keine Werte");
		// Das kleine Cover für die Live-Aktivität muss geladen und klein genug sein (Grenze von iOS: 4 KB für alles)
		if (!live.hasArt) log("FEHLER: Cover für die Live-Aktivität fehlt");
		else if (typeof live.stateArtBytes === "number" && live.stateArtBytes > 2000) log(`FEHLER: Cover der Live-Aktivität zu groß (${live.stateArtBytes} B)`);

		// Kurz vor Schluss springen → der native Player muss nahtlos zum nächsten Song wechseln
		player.seek(Math.max(0, s.duration - 1.5));
		await until("nächster Song", () => store.get(currentSongAtom)?.id === lib.songs[1]?.id, 12000);
		s = await VerseNative.getState();
		log(`Weiter: index=${s.index} id=${s.id} playing=${s.playing} sichtbar=${store.get(currentSongAtom)?.name}`);

		// Überblenden (3 s): der nächste Song muss vor dem Ende einsetzen
		await VerseNative.setCrossfade({ seconds: 3 });
		player.playList(lib.songs, 0);
		await wait(2500);
		s = await VerseNative.getState();
		player.seek(Math.max(0, s.duration - 5));
		await wait(3200);
		s = await VerseNative.getState();
		log(`Überblenden: index=${s.index} id=${s.id} playing=${s.playing} position=${s.position.toFixed(2)} (erwartet: song2, kurz nach dem Start)`);
		await VerseNative.setCrossfade({ seconds: 0 });
		await VerseNative.setEqualizer({ enabled: false, preamp: 0, gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });

		store.set(isLyricPageOpenedAtom, true);
		log("Lyrics-Seite offen");
		await wait(6000);
		store.set(isLyricPageOpenedAtom, false);

		setPlaylistOffline(lib.playlists[0].id, true);
		await until("Download", () => store.get(downloadedAtom).size >= lib.songs.length, 30000);
		const files = await VerseNative.list({ dir: "songs" });
		log(`Downloads: ${[...store.get(downloadedAtom)].join(", ")} | Dateien: ${files.files.map((f) => `${f.name} (${f.size} B)`).join(", ")}`);
		const usage = await VerseNative.usage();
		log(`Speicher: ${usage.used} B belegt, ${Math.round(usage.free / 1e9)} GB frei`);

		// Heruntergeladenen Song abspielen (muss aus der Datei kommen)
		player.playList(lib.songs, 0);
		await wait(4000);
		s = await VerseNative.getState();
		log(`Offline-Datei: playing=${s.playing} position=${s.position.toFixed(2)}`);
		player.pause();
		await wait(1000);
		s = await VerseNative.getState();
		log(`Pause: playing=${s.playing}`);
		const plays = await VerseNative.takePlayLog();
		log(`Hörprotokoll: ${JSON.stringify(plays.entries)}`);

		// Auto-Sync auf dem iPhone: Testsong (Sprachausgabe von macOS) mit bekanntem Text → Wort-für-Wort-Lyrics
		const target = lib.songs[1];
		store.set(autoSyncPrefsAtom, { lang: "de-DE", onDeviceOnly: false, online: false, sendToPc: true });
		queueAutoSync([target], {
			lyricsText: [
				"Hallo, das ist ein Test von Verse auf dem iPhone.",
				"Eins, zwei, drei, vier, fünf, sechs, sieben, acht, neun, zehn.",
				"Die Musik läuft weiter, auch im Hintergrund.",
			].join("\n"),
		});
		const finished = () => store.get(asJobsAtom).find((j) => j.song.id === target.id && (j.status === "done" || j.status === "error"));
		await until("Auto-Sync", () => !!finished(), 170000);
		const job = finished();
		log(`Auto-Sync: ${job?.status} qualität=${job?.quality} modus=${job?.mode} | ${job?.note ?? ""}${job?.error ?? ""}`);
		const made = await autoLyricsGet(target.id);
		const spans = (made?.lyric.match(/<span begin/g) ?? []).length;
		log(`Auto-Sync-Lyrics: ${spans} Wörter, ${made?.lyric.length ?? 0} Zeichen`);
		if (job?.status !== "done" || spans < 20) log("FEHLER: Auto-Sync hat keine Lyrics erzeugt");
		else if (job.mode !== "speech") log("Hinweis: Spracherkennung im Simulator nicht verfügbar – nur geschätzte Zeiten (auf dem iPhone läuft sie auf dem Apple-Chip)");
		log("Fertig");
	} catch (e) {
		log(`FEHLER: ${(e as Error)?.stack ?? e}`);
	}
}
