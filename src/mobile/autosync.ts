import { atom } from "jotai";
import { toast } from "react-toastify";
import { hintWords, parseLyricsText, type SourceLine, type SyncMode, type SyncResult, syncLyrics, toTTML } from "../utils/autosync-core.ts";
import { parseLyric } from "../utils/lyric.ts";
import { api, streamExt, streamUrl } from "./api.ts";
import { localSongs } from "./downloads.ts";
import { autoSyncPrefsAtom } from "./features.ts";
import { autoLyricsGet, autoLyricsPut, kvGet, kvSet } from "./mdb.ts";
import { type AutoSyncAnalysis, VerseNative } from "./native.ts";
import { player } from "./player.ts";
import { connectionAtom, markLyrics, type MSong, mobileStore as store, queueChange } from "./store.ts";

/**
 * Auto-Sync auf dem iPhone: Wort-für-Wort-Lyrics ohne PC.
 * Song (heruntergeladen oder kurz vom PC geladen) → Spracherkennung von iOS auf dem Apple-Chip (VerseAutoSync.swift)
 * → Zuordnung zum Songtext (vom PC, LRCLIB oder eigener Text) → TTML → beim Song gespeichert und an den PC geschickt.
 */

export type ASStatus = "wait" | "run" | "done" | "error" | "cancel";
export interface ASJob {
	key: number;
	song: MSong;
	status: ASStatus;
	/** Was gerade passiert */
	phase: string;
	/** Fortschritt 0–1 */
	frac: number;
	/** Eigener Songtext (statt PC/LRCLIB) */
	lyricsText?: string;
	quality?: number;
	mode?: SyncMode;
	/** Kurze Zusammenfassung nach dem Lauf */
	note?: string;
	error?: string;
	seconds?: number;
}

export const asJobsAtom = atom<ASJob[]>([]);
export const asBusyAtom = atom((get) => get(asJobsAtom).some((j) => j.status === "run" || j.status === "wait"));
/** Songs, die auf dem iPhone mit Auto-Sync Lyrics bekommen haben */
export const asDoneIdsAtom = atom(new Set<string>());

let seq = 0;
let running = false;
let cancelRequested = false;

const update = (key: number, patch: Partial<ASJob>) =>
	store.set(asJobsAtom, (jobs) => jobs.map((j) => (j.key === key ? { ...j, ...patch } : j)));

export async function loadAutoSyncState() {
	const ids = await kvGet<string[]>("autosync.ids");
	if (ids?.length) store.set(asDoneIdsAtom, new Set(ids));
}

/** Songs in die Warteschlange (doppelte werden übersprungen) */
export function queueAutoSync(songs: MSong[], opts: { lyricsText?: string } = {}) {
	const jobs = store.get(asJobsAtom);
	const busy = new Set(jobs.filter((j) => j.status === "wait" || j.status === "run").map((j) => j.song.id));
	const add = songs
		.filter((s) => !busy.has(s.id))
		.map((song): ASJob => ({ key: ++seq, song, status: "wait", phase: "Wartet", frac: 0, lyricsText: opts.lyricsText }));
	if (!add.length) return 0;
	// erledigte Einträge derselben Songs ersetzen
	const ids = new Set(add.map((j) => j.song.id));
	store.set(asJobsAtom, [...jobs.filter((j) => !ids.has(j.song.id)), ...add]);
	run();
	return add.length;
}

export function removeJob(key: number) {
	store.set(asJobsAtom, (jobs) => jobs.filter((j) => j.key !== key || j.status === "run"));
}

export function clearFinished() {
	store.set(asJobsAtom, (jobs) => jobs.filter((j) => j.status === "run" || j.status === "wait"));
}

/** Alles anhalten: laufenden Song abbrechen, wartende entfernen */
export function cancelAutoSync() {
	cancelRequested = true;
	VerseNative.autoSyncCancel().catch(() => {});
	store.set(asJobsAtom, (jobs) => jobs.filter((j) => j.status !== "wait"));
}

async function run() {
	if (running) return;
	running = true;
	cancelRequested = false;
	try {
		for (;;) {
			const job = store.get(asJobsAtom).find((j) => j.status === "wait");
			if (!job || cancelRequested) break;
			const t0 = Date.now();
			update(job.key, { status: "run", phase: "Startet …", frac: 0 });
			try {
				const r = await syncSong(job, (phase, frac) => update(job.key, { phase, frac }));
				update(job.key, { status: "done", phase: "Fertig", frac: 1, quality: r.quality, mode: r.mode, note: r.note, seconds: (Date.now() - t0) / 1000 });
				toast.success(`Lyrics für „${job.song.name}“ fertig`, { toastId: `as-${job.song.id}`, autoClose: 1800 });
			} catch (e) {
				const msg = (e as Error)?.message ?? String(e);
				const cancelled = cancelRequested || /abgebrochen/i.test(msg);
				update(job.key, { status: cancelled ? "cancel" : "error", phase: cancelled ? "Abgebrochen" : "Fehler", error: cancelled ? undefined : msg });
				if (cancelled) break;
			}
		}
	} finally {
		running = false;
	}
}

// ---------------------------------------------------------------------------
// Ein Song
// ---------------------------------------------------------------------------

/** Dateiendungen, die iOS selbst lesen kann (sonst lädt die App eine AAC-Fassung vom PC) */
const READABLE = new Set([".mp3", ".m4a", ".aac", ".wav", ".aif", ".aiff", ".flac", ".caf", ".mp4", ".alac"]);

interface LyricsCandidate {
	lines: SourceLine[];
	source: string;
	online: boolean;
}

/** Vorhandene Lyrics (beliebiges Format) → Zeilen mit Zeiten */
function linesFromStored(lyric: string, format: string): SourceLine[] {
	if (!lyric.trim()) return [];
	if (format === "lrc" || format === "none" || !format) return parseLyricsText(lyric);
	const parsed = parseLyric(lyric, format, "", "");
	const out: SourceLine[] = [];
	for (const l of parsed.lyricLines) {
		const text = l.words
			.map((w) => w.word)
			.join("")
			.replace(/\s+/g, " ")
			.trim();
		if (!text) continue;
		const time = Math.min(l.startTime, ...l.words.map((w) => w.startTime)) / 1000;
		// Hintergrund-Zeilen gehören in Klammern zur Zeile davor
		if (l.isBG && out.length) out[out.length - 1].text += ` (${text.replace(/^\(|\)$/g, "")})`;
		else out.push({ text, time: Number.isFinite(time) ? time : undefined });
	}
	return out.some((l) => l.time === undefined) ? out.map((l) => ({ text: l.text })) : out;
}

interface LrclibEntry {
	id: number;
	trackName: string;
	artistName: string;
	duration: number;
	plainLyrics?: string | null;
	syncedLyrics?: string | null;
}

/** Songtext-Kandidaten von LRCLIB (passende Länge, zeitlich synchronisierte zuerst) */
async function lrclib(song: MSong): Promise<LyricsCandidate[]> {
	const title = song.name.replace(/\s*[([].*?[)\]]/g, "").trim() || song.name;
	const artist = song.artists.split(/\s*(?:,|&| x | feat\.?| ft\.?)\s*/i)[0] ?? "";
	const queries: Record<string, string>[] = [...(artist ? [{ track_name: title, artist_name: artist }] : []), { track_name: title }];
	const seen = new Set<number>();
	const found: LrclibEntry[] = [];
	for (const q of queries) {
		try {
			const ctrl = new AbortController();
			const timer = setTimeout(() => ctrl.abort(), 10000);
			const res = await fetch(`https://lrclib.net/api/search?${new URLSearchParams(q)}`, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
			if (!res.ok) continue;
			for (const d of (await res.json()) as LrclibEntry[]) {
				if (seen.has(d.id) || !(d.plainLyrics || d.syncedLyrics)) continue;
				if (song.duration && Math.abs((d.duration || 0) - song.duration) > 8) continue;
				seen.add(d.id);
				found.push(d);
			}
		} catch {}
		if (found.length >= 3) break;
	}
	found.sort((a, b) => Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics) || Math.abs(a.duration - song.duration) - Math.abs(b.duration - song.duration));
	return found.slice(0, 3).map((d) => ({
		lines: parseLyricsText(d.syncedLyrics || d.plainLyrics || ""),
		source: `LRCLIB: ${d.artistName} – ${d.trackName}`,
		online: true,
	}));
}

function decodeEnv(b64: string): Float32Array {
	const bin = atob(b64);
	const out = new Float32Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) / 255;
	return out;
}

const MODE_TEXT: Record<SyncMode, string> = {
	speech: "Spracherkennung",
	lines: "nur Zeilen-Zeiten (ohne Spracherkennung)",
	beat: "nur geschätzt (ohne Spracherkennung)",
	heard: "Text nur aus dem Gehörten",
};

async function syncSong(job: ASJob, progress: (phase: string, frac: number) => void) {
	const song = job.song;
	const prefs = store.get(autoSyncPrefsAtom);
	const online = store.get(connectionAtom) === "online";

	// 1) Songdatei auf dem iPhone
	let path = localSongs.get(song.id);
	let temp = false;
	if (!path) {
		if (!online) throw new Error("Song ist nicht heruntergeladen und der PC ist nicht erreichbar");
		progress("Song wird vom PC geladen …", 0.02);
		const q = READABLE.has((song.ext || ".mp3").toLowerCase()) ? "original" : "high";
		const ext = streamExt(song, q);
		const r = await VerseNative.download({ url: streamUrl(song.id, q, ext), path: `autosync/tmp/${song.id}`, ext: ext.slice(1) });
		path = r.path;
		temp = true;
	}
	if (cancelRequested) throw new Error("Abgebrochen");

	// 2) Songtext
	progress("Songtext wird gesucht …", 0.1);
	const cands: LyricsCandidate[] = [];
	if (job.lyricsText?.trim()) cands.push({ lines: parseLyricsText(job.lyricsText), source: "eigener Text", online: false });
	if (!cands.length && song.lyric && online) {
		try {
			const d = await api<{ lyric?: string; lyricFormat?: string }>(`/api/lyrics/${song.id}`, {}, 8000);
			const lines = linesFromStored(d.lyric ?? "", d.lyricFormat ?? "");
			if (lines.length) cands.push({ lines, source: `Lyrics vom PC (${(d.lyricFormat ?? "").toUpperCase()})`, online: false });
		} catch {}
	}
	if (!cands.length) {
		const own = await autoLyricsGet(song.id);
		const lines = own ? linesFromStored(own.lyric, own.lyricFormat) : [];
		if (lines.length) cands.push({ lines: lines.map((l) => ({ text: l.text })), source: "letzter Auto-Sync-Text", online: false });
	}
	if (!cands.length && prefs.online) cands.push(...(await lrclib(song)));
	if (cancelRequested) throw new Error("Abgebrochen");

	// 3) Analyse auf dem iPhone (Apple-Chip)
	const hints = hintWords(cands[0]?.lines ?? []);
	const listener = await VerseNative.addListener("autoSync", (p) => {
		if (p.phase === "load") progress("Audio wird gelesen …", 0.15 + p.frac * 0.1);
		else progress(prefs.onDeviceOnly ? "Spracherkennung auf dem iPhone …" : "Spracherkennung …", 0.25 + p.frac * 0.68);
	});
	let a: AutoSyncAnalysis;
	try {
		a = await VerseNative.autoSyncAnalyze({ path, lang: prefs.lang, hints, onDeviceOnly: prefs.onDeviceOnly, speech: true });
	} finally {
		listener.remove();
		if (temp) VerseNative.remove({ path }).catch(() => {});
	}

	// 4) Zuordnen: bei mehreren Online-Texten den nehmen, der am besten zum Gesang passt
	progress("Wörter werden zugeordnet …", 0.95);
	const env = decodeEnv(a.env);
	const base = { heard: a.words, env, rate: a.rate, duration: a.duration };
	let best: { res: SyncResult; cand?: LyricsCandidate } | null = null;
	for (const cand of cands) {
		const res = syncLyrics({ ...base, lines: cand.lines });
		if (!best || res.textMatch > best.res.textMatch) best = { res, cand };
	}
	let note = "";
	// Online-Text, der kaum zum Gehörten passt (anderer Song gleichen Namens), lieber weglassen
	if (best?.cand?.online && a.words.length >= 20 && best.res.textMatch < 0.25) {
		note = `Online-Text passte nicht (${Math.round(best.res.textMatch * 100)} %) · `;
		best = null;
	}
	if (!best) best = { res: syncLyrics({ ...base, lines: [] }) };
	const { res } = best;
	const ttml = toTTML(res.lines, song.name, song.artists);
	if (!ttml || !parseLyric(ttml, "ttml", "", "").lyricLines.length) {
		throw new Error(a.speechError ? `Kein Songtext und keine Wörter erkannt (${a.speechError})` : "Kein Songtext gefunden und kein Gesang erkannt");
	}

	// 5) Speichern (iPhone) und an den PC schicken
	await autoLyricsPut({ id: song.id, lyric: ttml, lyricFormat: "ttml", translatedLrc: "", romanLrc: "" });
	const ids = new Set(store.get(asDoneIdsAtom)).add(song.id);
	store.set(asDoneIdsAtom, ids);
	kvSet("autosync.ids", [...ids]);
	markLyrics(song.id);
	player.refreshLyrics(song.id);
	if (prefs.sendToPc) queueChange("lyrics", { songId: song.id, ttml, source: "iPhone Auto-Sync", quality: res.quality });

	const engine = a.engine === "ondevice" ? "Apple-Chip" : a.engine === "server" ? "Apple-Server" : "";
	note +=
		`${best.cand?.source ?? "ohne Songtext"} · ${MODE_TEXT[res.mode]}` +
		(res.mode === "speech" ? ` · ${res.matched} von ${res.total} Wörtern gehört` : "") +
		(engine ? ` · ${engine}` : "") +
		(res.shift ? ` · Zeiten um ${res.shift.toFixed(1)} s verschoben` : "") +
		(res.unsure.length ? ` · ${res.unsure.length} unsichere Zeilen` : "") +
		(a.speechError ? ` · ${a.speechError}` : "");
	return { quality: res.quality, mode: res.mode, note };
}
