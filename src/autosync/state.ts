/**
 * Auto-Sync in Verse: Zustand und Steuerung (Wort-für-Wort-Lyrics automatisch erzeugen).
 * Die eigentliche Arbeit macht der Python-Prozess autosync/bridge.py (gestartet von electron/autosync.cjs).
 * Läuft weiter, während man in Verse unterwegs ist; die Seite zeigt nur den Stand.
 */
import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { toast } from "react-toastify";
import { db } from "../db.ts";
import type { AutoSyncEvent, AutoSyncWorkerStatus } from "../global";
import { appStore, queueManager } from "../store.ts";

const store = appStore;
const opts = { getOnInit: true } as const;

// ---------------------------------------------------------------------------
// Einstellungen (wie in der früheren App, plus Verse-eigene)
// ---------------------------------------------------------------------------

export type ExistsMode = "nachfragen" | "umbenennen" | "überschreiben" | "überspringen";
export const EXISTS: Record<ExistsMode, "rename" | "overwrite" | "skip" | null> = {
	nachfragen: null,
	umbenennen: "rename",
	überschreiben: "overwrite",
	überspringen: "skip",
};

export interface AutoSyncSettings {
	model: string;
	lang: string;
	/** Versatz in Millisekunden (> 0 = Text später) */
	offset: number;
	separate: boolean;
	sep_model: string;
	online: boolean;
	vad: boolean;
	exists: ExistsMode;
	fallback: boolean;
	crosscheck: boolean;
	whisper_batch: boolean;
	diagnose: boolean;
	device: "auto" | "gpu" | "cpu";
	/** Gegenprobe gleichzeitig zur Haupt-Erkennung (schneller, gleiches Ergebnis) */
	cross_parallel: boolean;
	/** BS-RoFormer mit halber Überlappung (etwa doppelt so schnelle Trennung) */
	sep_fast: boolean;
	/** Modelle nach einem Lauf noch so viele Minuten geladen lassen (0 = sofort entladen) */
	keep_minutes: number;
	/** Fertige TTML gleich als Lyrics des Songs in Verse übernehmen (falls der Song in der Bibliothek ist) */
	importToVerse: boolean;
}

/** Übernommen aus deinen Einstellungen der bisherigen Auto-Sync-App */
export const DEFAULT_SETTINGS: AutoSyncSettings = {
	model: "Qwen3-ASR 1.7B",
	lang: "Englisch (en)",
	offset: 0,
	separate: true,
	sep_model: "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
	online: true,
	vad: true,
	exists: "überschreiben",
	fallback: false,
	crosscheck: true,
	whisper_batch: false,
	diagnose: true,
	device: "auto",
	cross_parallel: true,
	sep_fast: false,
	keep_minutes: 5,
	importToVerse: true,
};

export const asSettingsAtom = atomWithStorage<AutoSyncSettings>("verse.autosync.settings", DEFAULT_SETTINGS, undefined, opts);
/** Umschalter „Verse | Auto-Sync“ oben in der Titelleiste */
export const asShowSwitchAtom = atomWithStorage("verse.autosync.showSwitch", true, undefined, opts);
/** Lyrics, die die iPhone-App mit Auto-Sync erzeugt hat, in die Bibliothek übernehmen */
export const asPhoneImportAtom = atomWithStorage("verse.autosync.phoneImport", true, undefined, opts);
/** Einzelne Einstellung als eigenes Atom (für Schalter in den Verse-Einstellungen) */
export const asImportAtom = atom(
	(get) => ({ ...DEFAULT_SETTINGS, ...get(asSettingsAtom) }).importToVerse,
	(get, set, v: boolean) => set(asSettingsAtom, { ...DEFAULT_SETTINGS, ...get(asSettingsAtom), importToVerse: v }),
);

const settings = () => ({ ...DEFAULT_SETTINGS, ...store.get(asSettingsAtom) });

// ---------------------------------------------------------------------------
// Zustand
// ---------------------------------------------------------------------------

export interface WorkerInfo {
	models: string[];
	defaultModel: string;
	langs: string[];
	seps: [string, string][];
	sepDefault: string;
	cache: string;
	python: string;
	state: string;
}

export const asWorkerAtom = atom<AutoSyncWorkerStatus>({ state: "stopped", kind: null, python: null, error: null });
export const asInfoAtom = atom<WorkerInfo | null>(null);
export const asGpuAtom = atom<{ inGpuEnv: boolean; ready: boolean; name: string | null } | null>(null);
export const asHardwareAtom = atom<string>("");
/** letzte Rohausgabe beim Einrichten (uv lädt Pakete) */
export const asSetupLineAtom = atom<string>("");
export const asModelsLoadedAtom = atom<{ loaded: boolean; minutes?: number }>({ loaded: false });

/** Songs in der Liste (Dateipfade) */
export const asFilesAtom = atom<string[]>([]);
/** Titel/Interpret je Song (für die Online-Suche und die TTML), vorausgefüllt aus Tags bzw. Verse */
export const asOverridesAtom = atom<Record<string, [string, string]>>({});
export const asSelectedAtom = atom<string | null>(null);
/** eingefügter Songtext (nur bei einem Song) */
export const asTextAtom = atom("");

export interface SongResult {
	file: string;
	status: string;
	rows: number;
	seconds: number;
	score: number | null;
}
/** Ergebnis je Datei (für die Liste) */
export const asFileStateAtom = atom<Record<string, { status: "läuft" | "fertig" | "Fehler" | "übersprungen" | "abgebrochen" | "nichts erkannt"; score?: number | null; ttml?: string }>>({});

export interface RunState {
	running: boolean;
	song: number;
	songs: number;
	t0: number;
	weights: number[] | null;
	file: string | null;
	name: string;
	stage: string;
	stageFrac: number;
	songFrac: number;
	allFrac: number;
	status: string;
	detail: string;
	cancelling: boolean;
}
const IDLE_RUN: RunState = {
	running: false,
	song: 0,
	songs: 0,
	t0: 0,
	weights: null,
	file: null,
	name: "",
	stage: "",
	stageFrac: 0,
	songFrac: 0,
	allFrac: 0,
	status: "Bereit.",
	detail: "",
	cancelling: false,
};
export const asRunAtom = atom<RunState>(IDLE_RUN);
export const asLastOutDirAtom = atom<string | null>(null);
export const asSummaryAtom = atom<SongResult[] | null>(null);
export const asResumeAtom = atom<{ queue: Record<string, unknown>; todo: string[] } | null>(null);
export const asExistsAskAtom = atom<{ files: string[]; resolve: (v: "rename" | "overwrite" | "skip" | null) => void } | null>(null);
export const asGpuSetupAtom = atom<{ running: boolean; done?: { ok: boolean; msg: string } }>({ running: false });

// ---------------------------------------------------------------------------
// Protokoll (wie im alten Fenster: „\r“ überschreibt die letzte Zeile, Farben je Zeilenart)
// ---------------------------------------------------------------------------

export type LogTag = "head" | "err" | "ok" | "warn" | "dim" | "";
export interface LogLine {
	id: number;
	text: string;
	/** Song, zu dem die Zeile gehört (für „Stelle anhören“) */
	file: string | null;
}
export const asLogAtom = atom<LogLine[]>([]);
const MAX_LINES = 4000;
let lineId = 1;

export function classify(line: string): LogTag {
	const s = line.trim();
	if (!s) return "";
	if (s.startsWith("Fehler") || s.startsWith("FEHLER") || s.startsWith("Traceback") || s.includes("Fehler bei")) return "err";
	if (s.startsWith("Fertig:") || s.startsWith("Qualität ") || (s.startsWith("Alle ") && s.includes("genau ausgerichtet"))) return "ok";
	if (
		s.startsWith("Bitte kurz prüfen") ||
		s.startsWith("WARNUNG") ||
		(line.startsWith("    ") &&
			line.trimEnd().endsWith(")") &&
			["(nicht gehört", "(nur grob", "(nach Whisper", "(unsicher (Engines", "hat die Zeile gehört)"].some((k) => line.includes(k)))
	)
		return "warn";
	if (/^\[\d\d:\d\d:\d\d\]/.test(s) || /^=== Sitzung/.test(s)) return "head";
	return "";
}
/** Unsichere Zeile mit Zeitstempel „    1:46  …“ → Sekunden (zum Anhören) */
export function lineTime(line: string): number | null {
	const m = /^\s{4}(\d+):(\d\d)(?=\s\s)/.exec(line);
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

let pendingText = "";
let flushTimer = 0;
function log(s: string) {
	pendingText += s;
	if (!flushTimer) flushTimer = window.setTimeout(flushLog, 60);
}
function flushLog() {
	flushTimer = 0;
	const s = pendingText;
	pendingText = "";
	if (!s) return;
	const file = store.get(asRunAtom).file;
	const lines = [...store.get(asLogAtom)];
	if (!lines.length) lines.push({ id: lineId++, text: "", file });
	s.split("\r").forEach((part, k) => {
		if (k > 0) lines[lines.length - 1] = { ...lines[lines.length - 1], text: "" };
		const pieces = part.split("\n");
		pieces.forEach((piece, i) => {
			if (i > 0) lines.push({ id: lineId++, text: "", file });
			if (piece) {
				const last = lines[lines.length - 1];
				lines[lines.length - 1] = { ...last, text: last.text + piece, file: last.file ?? file };
			}
		});
	});
	store.set(asLogAtom, lines.length > MAX_LINES ? lines.slice(-MAX_LINES) : lines);
}
export function say(s: string) {
	log(s);
}
export function clearLog() {
	store.set(asLogAtom, []);
}

// ---------------------------------------------------------------------------
// Verbindung zum Python-Prozess
// ---------------------------------------------------------------------------

const call = <T>(cmd: string, payload: Record<string, unknown> = {}) => window.amll.autosync.call<T>(cmd, payload);

const STAGES: Record<string, [number, number]> = {
	"Gesang trennen": [0.0, 0.3],
	"Gesang abhören": [0.3, 0.66],
	"Zweiter Durchgang": [0.66, 0.72],
	Klanganalyse: [0.72, 0.88],
	"Wörter ausrichten": [0.88, 0.99],
	Fertig: [1.0, 1.0],
};

const fmtLeft = (sec: number) => (sec >= 60 ? `${Math.floor(sec / 60)} min ${String(Math.floor(sec % 60)).padStart(2, "0")} s` : `${Math.floor(sec)} s`);

function overall(run: RunState, n: number, songFrac: number) {
	const w = run.weights;
	if (!w || w.length < n) return (n - 1 + songFrac) / Math.max(run.songs, 1);
	const sum = w.reduce((a, b) => a + b, 0);
	return (w.slice(0, n - 1).reduce((a, b) => a + b, 0) + w[n - 1] * songFrac) / sum;
}

function patchRun(p: Partial<RunState>) {
	store.set(asRunAtom, { ...store.get(asRunAtom), ...p });
}
function setFileState(file: string, v: Record<string, unknown>) {
	store.set(asFileStateAtom, { ...store.get(asFileStateAtom), [file]: { ...store.get(asFileStateAtom)[file], ...v } as never });
}

/** Trennung mit audio-separator meldet keinen eigenen Fortschritt – aus den Fortschrittsbalken im Text lesen */
function progressFromText(s: string) {
	const run = store.get(asRunAtom);
	if (!run.running || run.stage !== "Gesang trennen") return;
	const m = /(\d+)%\|/.exec(s.split("\r").pop() ?? "");
	if (m) onProgress("Gesang trennen", Number(m[1]) / 100);
}

function onProgress(stage: string, frac: number) {
	const run = store.get(asRunAtom);
	const [lo, hi] = STAGES[stage] ?? [0, 1];
	const songFrac = lo + (hi - lo) * Math.max(0, Math.min(1, frac));
	const allFrac = overall(run, Math.max(run.song, 1), songFrac);
	const el = (Date.now() - run.t0) / 1000;
	const left = allFrac > 0.03 ? `  ·  noch ca. ${fmtLeft((el * (1 - allFrac)) / allFrac)}` : "";
	patchRun({ stage, stageFrac: frac, songFrac, allFrac, detail: `${stage}: ${Math.round(frac * 100)} % erledigt${left}` });
}

/** Fertige TTML in Verse übernehmen (wenn der Song in der Bibliothek ist) */
async function importToVerse(file: string, ttml: string) {
	if (!settings().importToVerse) return;
	const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();
	const target = norm(file);
	const song = await db.songs.filter((s) => norm(s.filePath) === target).first();
	if (!song) return;
	try {
		const lyric = await window.amll.fs.readText(ttml);
		if (!lyric.trim()) return;
		await db.songs.update(song.id, { lyric, lyricFormat: "ttml" });
		queueManager.refreshSongs();
		say(`  In Verse übernommen: Lyrics von „${song.songName}“\n`);
	} catch (e) {
		say(`  (Lyrics konnten nicht in Verse übernommen werden: ${String((e as Error)?.message ?? e)})\n`);
	}
}

/**
 * Lauf mit eigener Songliste für den Genauigkeits-Test: Fertige TTMLs gehen an `onDone` statt in die Bibliothek,
 * die normale Liste, die Übersicht und die Meldungen bleiben unberührt.
 */
let quiet: { onDone: (file: string, ttml: string) => void; finish: () => void } | null = null;

export async function runSongs(
	todo: string[],
	overrides: Record<string, [string, string]>,
	onDone: (file: string, ttml: string) => void,
): Promise<void> {
	if (store.get(asRunAtom).running) throw new Error("Es läuft schon ein Durchgang");
	if (!(await connect())) throw new Error("Auto-Sync ist nicht bereit");
	return new Promise<void>((resolve, reject) => {
		quiet = { onDone, finish: resolve };
		store.set(asRunAtom, { ...IDLE_RUN, running: true, songs: todo.length, t0: Date.now(), status: "Genauigkeits-Test startet …" });
		call("start", { todo, settings: settings(), text: "", overrides, exists: "overwrite", queue: null }).catch((e) => {
			quiet = null;
			patchRun({ running: false, status: "Bereit." });
			reject(e);
		});
	});
}

function onEvent(ev: AutoSyncEvent) {
	switch (ev.t) {
		case "status":
			store.set(asWorkerAtom, ev.status);
			if (ev.status.state === "ready") store.set(asSetupLineAtom, "");
			return;
		case "text":
			log(ev.s);
			progressFromText(ev.s);
			return;
		case "raw": {
			log(ev.s);
			const last = ev.s.trim().split(/\r?\n/).pop() ?? "";
			if (store.get(asWorkerAtom).state === "starting") store.set(asSetupLineAtom, last.slice(0, 140));
			progressFromText(ev.s);
			return;
		}
		case "prog":
			onProgress(ev.stage, ev.frac);
			return;
		case "weights":
			patchRun({ weights: ev.w });
			return;
		case "song": {
			const run = store.get(asRunAtom);
			patchRun({
				song: ev.n,
				songs: ev.total,
				file: ev.file,
				name: ev.name,
				status: `Song ${ev.n} von ${ev.total}: ${ev.name}`,
				songFrac: 0,
				stage: "",
				allFrac: overall({ ...run, songs: ev.total }, ev.n, 0),
			});
			if (!quiet) setFileState(ev.file, { status: "läuft" });
			return;
		}
		case "done":
			if (quiet) {
				quiet.onDone(ev.file, ev.ttml);
				return;
			}
			setFileState(ev.file, { status: "fertig", score: ev.score, ttml: ev.ttml });
			importToVerse(ev.file, ev.ttml);
			return;
		case "out":
			store.set(asLastOutDirAtom, ev.dir);
			return;
		case "end": {
			flushLog();
			const cancelled = ev.cancelled;
			const results: SongResult[] = ev.results.map(([file, status, rows, seconds, score]) => ({ file, status, rows, seconds, score }));
			if (quiet) {
				const q = quiet;
				quiet = null;
				patchRun({ running: false, cancelling: false, status: cancelled ? "Abgebrochen." : "Fertig.", detail: "", ...(cancelled ? {} : { songFrac: 1, allFrac: 1 }) });
				q.finish();
				return;
			}
			for (const r of results) if (r.status !== "fertig") setFileState(r.file, { status: r.status as never });
			const run = store.get(asRunAtom);
			patchRun({
				running: false,
				cancelling: false,
				status: cancelled ? "Abgebrochen." : "Fertig.",
				detail: "",
				...(cancelled ? {} : { songFrac: 1, allFrac: 1 }),
			});
			const ok = results.filter((r) => r.status === "fertig").length;
			if (!cancelled) toast.success(`Auto-Sync fertig: ${ok} von ${ev.total} Songs erstellt`);
			if (ev.total >= 2 && results.length && !cancelled) store.set(asSummaryAtom, results);
			void run;
			return;
		}
		case "gpu_done":
			store.set(asGpuSetupAtom, { running: false, done: { ok: ev.ok, msg: ev.msg } });
			say(`${ev.ok ? "Fertig: " : "FEHLER: "}${ev.msg}\n`);
			refreshGpu();
			return;
		case "models":
			store.set(asModelsLoadedAtom, { loaded: ev.loaded, minutes: ev.minutes });
			return;
		case "exit":
			if (store.get(asRunAtom).running) {
				patchRun({ running: false, cancelling: false, status: "Abgebrochen (Auto-Sync-Prozess beendet).", detail: "" });
			}
			if (quiet) {
				const q = quiet;
				quiet = null;
				q.finish();
			}
			if (ev.error) say(`FEHLER: ${ev.error}\n`);
			store.set(asInfoAtom, null);
			return;
	}
}

let initialized = false;
/** Einmal beim Start von Verse: Meldungen empfangen (die Seite selbst darf jederzeit wechseln) */
export function initAutoSync() {
	if (initialized) return;
	initialized = true;
	window.amll.autosync.onEvent(onEvent);
	window.amll.autosync.status().then((s) => store.set(asWorkerAtom, s));
}

let connecting: Promise<boolean> | null = null;
/** Python-Prozess starten (falls nötig) und Grunddaten holen */
export function connect(): Promise<boolean> {
	if (store.get(asInfoAtom) && store.get(asWorkerAtom).state === "ready") return Promise.resolve(true);
	if (connecting) return connecting;
	connecting = (async () => {
		try {
			const st = await window.amll.autosync.ensure();
			store.set(asWorkerAtom, st);
			if (st.state !== "ready" && st.state !== "starting") return false;
			const info = await call<WorkerInfo>("hello");
			store.set(asInfoAtom, info);
			if (!store.get(asLogAtom).length) {
				say(`\n=== Sitzung ${new Date().toLocaleString("de-DE")} ===\n`);
				say("Bereit. Songs reinziehen und auf Starten klicken.\n");
			}
			refreshGpu();
			const resume = await call<{ queue: Record<string, unknown>; todo: string[] } | null>("queueLoad");
			if (resume && !store.get(asRunAtom).running) store.set(asResumeAtom, resume);
			return true;
		} catch (e) {
			say(`FEHLER: ${String((e as Error)?.message ?? e)}\n`);
			return false;
		} finally {
			connecting = null;
		}
	})();
	return connecting;
}

export async function refreshGpu() {
	try {
		const device = settings().device;
		store.set(asGpuAtom, await call("gpuStatus", { device }));
		store.set(asHardwareAtom, await call<string>("hardware", { device }));
	} catch {}
}

// ---------------------------------------------------------------------------
// Aktionen
// ---------------------------------------------------------------------------

/** Dateien oder Ordner hinzufügen (Ordner werden durchsucht). overrides: Titel/Interpret aus Verse */
export async function addPaths(paths: string[], overrides?: Record<string, [string, string]>) {
	if (!paths.length) return;
	if (!(await connect())) return;
	const found = await call<string[]>("collect", { paths });
	const files = store.get(asFilesAtom);
	const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();
	const have = new Set(files.map(norm));
	const add = found.filter((f) => !have.has(norm(f)));
	store.set(asFilesAtom, [...files, ...add]);
	if (overrides) {
		const ov = { ...store.get(asOverridesAtom) };
		for (const f of found) {
			const o = overrides[norm(f)];
			if (o && !ov[f]) ov[f] = o;
		}
		store.set(asOverridesAtom, ov);
	}
	if (found.length > add.length) say(`${found.length - add.length} Songs waren schon in der Liste.\n`);
	if (!store.get(asSelectedAtom) && add.length) selectFile(add[0]);
}

/** Songs aus der Verse-Bibliothek hinzufügen (mit den Titeln/Interpreten aus Verse) */
export async function addLibrarySongs(songs: { filePath: string; songName: string; songArtists: string }[]) {
	const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();
	const overrides: Record<string, [string, string]> = {};
	for (const s of songs) overrides[norm(s.filePath)] = [s.songName, s.songArtists];
	await addPaths(
		songs.map((s) => s.filePath),
		overrides,
	);
}

export async function selectFile(file: string | null) {
	store.set(asSelectedAtom, file);
	if (!file || store.get(asOverridesAtom)[file]) return;
	try {
		const [t, a] = await call<[string, string]>("tags", { file });
		if (!store.get(asOverridesAtom)[file]) store.set(asOverridesAtom, { ...store.get(asOverridesAtom), [file]: [t, a] });
	} catch {}
}

export function setOverride(file: string, title: string, artist: string) {
	store.set(asOverridesAtom, { ...store.get(asOverridesAtom), [file]: [title, artist] });
}

export function removeFile(file: string) {
	if (store.get(asRunAtom).running && store.get(asRunAtom).file === file) return;
	store.set(
		asFilesAtom,
		store.get(asFilesAtom).filter((f) => f !== file),
	);
	if (store.get(asSelectedAtom) === file) store.set(asSelectedAtom, null);
}

export function clearList() {
	if (store.get(asRunAtom).running) return;
	store.set(asFilesAtom, []);
	store.set(asSelectedAtom, null);
	store.set(asFileStateAtom, {});
}

async function askExists(todo: string[]): Promise<"rename" | "overwrite" | "skip" | null> {
	const have = await call<string[]>("existing", { files: todo });
	if (!have.length) return "overwrite";
	return new Promise((resolve) => store.set(asExistsAskAtom, { files: have, resolve }));
}

/** Lauf starten (alle Songs der Liste oder die übergebenen, z. B. Fehlgeschlagene erneut / Fortsetzen) */
export async function start(todoArg?: string[], queue?: Record<string, unknown>) {
	if (store.get(asRunAtom).running) return;
	if (!(await connect())) return;
	const todo = [...(todoArg ?? store.get(asFilesAtom))];
	if (!todo.length) {
		say("Bitte zuerst einen Song reinziehen.\n");
		return;
	}
	const cfg = settings();
	let exists = queue ? ((queue.vorhanden as string) ?? "overwrite") : EXISTS[cfg.exists];
	if (exists === null) {
		exists = await askExists(todo);
		if (exists === null) return;
	}
	const text = store.get(asTextAtom).trim();
	const overrides = { ...((queue?.overrides as Record<string, [string, string]>) ?? {}), ...store.get(asOverridesAtom) };
	store.set(asRunAtom, { ...IDLE_RUN, running: true, songs: todo.length, t0: Date.now(), status: "Startet …" });
	for (const f of todo) setFileState(f, { status: undefined as never });
	try {
		await call("start", {
			todo,
			settings: cfg,
			text: queue ? ((queue.text as string) ?? "") : text,
			overrides,
			exists,
			queue: queue ?? null,
		});
	} catch (e) {
		patchRun({ running: false, status: "Bereit." });
		say(`FEHLER: ${String((e as Error)?.message ?? e)}\n`);
	}
}

export async function cancel() {
	patchRun({ cancelling: true, status: "Wird abgebrochen …" });
	try {
		await call("cancel");
	} catch {}
}

/** Letzten (unfertigen) Lauf fortsetzen: Einstellungen von damals übernehmen */
export async function resume(choice: "ja" | "nein" | "weg") {
	const r = store.get(asResumeAtom);
	store.set(asResumeAtom, null);
	if (!r) return;
	if (choice === "weg") {
		await call("queueDiscard");
		say("Letzter Lauf verworfen.\n");
		return;
	}
	if (choice === "nein") return;
	const cfg = (r.queue.einstellungen ?? {}) as Partial<AutoSyncSettings>;
	store.set(asSettingsAtom, { ...settings(), ...cfg, exists: store.get(asSettingsAtom).exists });
	if (r.queue.text) store.set(asTextAtom, String(r.queue.text));
	const files = store.get(asFilesAtom);
	store.set(asFilesAtom, [...files, ...r.todo.filter((f) => !files.includes(f))]);
	say(`Setze letzten Lauf fort: ${r.todo.length} Songs.\n`);
	await start(r.todo, r.queue);
}

export async function cacheSize(): Promise<[number, number]> {
	await connect();
	return call<[number, number]>("cacheSize");
}

export async function clearCache() {
	const freed = await call<number>("clearCache");
	say(`Zwischenspeicher geleert (${Math.round(freed / 1e6)} MB frei).\n`);
}

export async function setupGpu() {
	store.set(asGpuSetupAtom, { running: true });
	try {
		await call("gpuSetup");
	} catch (e) {
		store.set(asGpuSetupAtom, { running: false, done: { ok: false, msg: String((e as Error)?.message ?? e) } });
	}
}

export async function detectGpu(): Promise<[string | null, string, string | null, string]> {
	await connect();
	return call("gpuDetect");
}

/** Mit der Grafikkarten-Umgebung neu starten (nach dem Einrichten) */
export async function restartWorker() {
	store.set(asInfoAtom, null);
	const st = await window.amll.autosync.restart();
	store.set(asWorkerAtom, st);
	await connect();
}

export async function releaseModels() {
	try {
		await call("release");
	} catch {}
}

let snippetAudio: HTMLAudioElement | null = null;
/** Stelle im Song anhören (10 s ab 1 s vor der Zeit) */
export async function playAt(file: string, t: number) {
	try {
		const wav = await call<string>("snippet", { file, t });
		snippetAudio?.pause();
		snippetAudio = new Audio(window.amll.music.mediaUrl(wav));
		await snippetAudio.play();
	} catch (e) {
		say(`  (Abspielen nicht möglich: ${String((e as Error)?.message ?? e)})\n`);
	}
}
export function stopSnippet() {
	snippetAudio?.pause();
}

export async function openOutDir() {
	const dir = store.get(asLastOutDirAtom);
	if (dir) await window.amll.shell.openPath(dir);
}

export async function openLogDir() {
	await window.amll.shell.openPath(await window.amll.autosync.logDir());
}

/** Textdatei als Songtext laden */
export async function loadTextFile(path: string) {
	const t = await window.amll.fs.readText(path);
	store.set(asTextAtom, t.replace(/^\uFEFF/, ""));
}
