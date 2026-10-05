import { Capacitor, type PluginListenerHandle, registerPlugin } from "@capacitor/core";

/**
 * Brücke zur nativen iPhone-App (ios/App/App/VerseNative.swift).
 * Im Browser (Web-App über den PC) bleibt alles wie bisher; zum Testen der App-Logik am PC
 * lässt sich mit localStorage „verse-m.nativeTest“ = "1" eine Browser-Nachbildung einschalten.
 */

export interface NativeQueueItem {
	id: string;
	url: string;
	title: string;
	artist: string;
	album: string;
	artwork: string;
	duration: number;
}

export interface NativeState {
	playing: boolean;
	buffering: boolean;
	position: number;
	duration: number;
	index: number;
	id: string;
	queueLength?: number;
}

export interface AudioRoute {
	/** z. B. „AirPods von Colin“ */
	name: string;
	kind: "speaker" | "headphones" | "bluetooth" | "airplay" | "car" | "other";
}

export interface PlayLogEntry {
	songId: string;
	time: number;
	listened: number;
}

export interface VerseNativePlugin {
	setQueue(o: { items: NativeQueueItem[]; index: number; position?: number; play?: boolean; keepCurrent?: boolean }): Promise<void>;
	skipTo(o: { index: number; play?: boolean }): Promise<void>;
	next(): Promise<void>;
	previous(): Promise<void>;
	play(): Promise<void>;
	pause(): Promise<void>;
	seek(o: { position: number }): Promise<void>;
	setRepeat(o: { mode: "off" | "all" | "one" }): Promise<void>;
	getState(): Promise<NativeState>;
	takePlayLog(): Promise<{ entries: PlayLogEntry[] }>;
	showAirPlayPicker(): Promise<void>;
	/** Echter AirPlay-Knopf von iOS, unsichtbar über dem Knopf der Oberfläche (Position in CSS-Pixeln) */
	setAirPlayButton(o: { visible: boolean; x?: number; y?: number; width?: number; height?: number }): Promise<void>;
	/** Aktuelle Tonausgabe (iPhone, Kopfhörer, Bluetooth, AirPlay …) */
	getRoute(): Promise<AudioRoute>;
	/** Bild über das iOS-Teilen-Menü teilen (Base64-PNG) */
	shareImage(o: { data: string; name: string }): Promise<void>;
	/** Nur für den Selbsttest: Pegelmessung und Live-Aktivität */
	debugLive(): Promise<Record<string, unknown>>;
	/** Equalizer: 10 Bänder (31 Hz … 16 kHz) in dB */
	setEqualizer(o: { enabled: boolean; preamp: number; gains: number[] }): Promise<void>;
	/** Überblenden in Sekunden (0 = nahtlos) */
	setCrossfade(o: { seconds: number }): Promise<void>;
	/** Live-Aktivität auf dem Sperrbildschirm */
	setLiveActivity(o: { enabled: boolean; lyrics: boolean; levels: boolean }): Promise<void>;
	/** Lyrics-Zeilen des aktuellen Songs für die Live-Aktivität (Zeit in Sekunden) */
	setLyrics(o: { id: string; lines: { t: number; text: string }[] }): Promise<void>;
	/** Befehle von Siri/Kurzbefehlen abholen */
	takeCommands(): Promise<{ commands: { action?: string; query?: string }[] }>;
	getPaths(): Promise<{ base: string; ciServer?: string; ciToken?: string }>;
	/** Lädt eine Datei in den App-Speicher. Mit `ext` wird die Endung aus dem Dateityp der Antwort bestimmt. */
	download(o: { url: string; path: string; ext?: string }): Promise<{ path: string; size: number }>;
	list(o: { dir: string }): Promise<{ files: { name: string; size: number }[] }>;
	remove(o: { path: string }): Promise<void>;
	writeText(o: { path: string; text: string }): Promise<void>;
	readText(o: { path: string }): Promise<{ text?: string }>;
	usage(): Promise<{ used: number; free: number }>;
	/**
	 * Auto-Sync: Song (Datei im App-Speicher) auf dem iPhone analysieren – Lautstärkeverlauf und, mit `speech`,
	 * Wörter mit Zeiten aus der Spracherkennung von iOS (auf dem Gerät = Apple-Chip). Fortschritt über das Ereignis „autoSync“.
	 */
	autoSyncAnalyze(o: { path: string; lang: string; hints: string[]; onDeviceOnly: boolean; speech: boolean }): Promise<AutoSyncAnalysis>;
	autoSyncCancel(): Promise<void>;
	addListener(event: "state", fn: (s: NativeState) => void): Promise<PluginListenerHandle>;
	addListener(event: "trackChange", fn: (e: { index: number; id: string }) => void): Promise<PluginListenerHandle>;
	addListener(event: "ended", fn: (e: { index: number }) => void): Promise<PluginListenerHandle>;
	addListener(event: "error", fn: (e: { index: number; id: string; message: string }) => void): Promise<PluginListenerHandle>;
	addListener(event: "command", fn: () => void): Promise<PluginListenerHandle>;
	addListener(event: "route", fn: (r: AudioRoute) => void): Promise<PluginListenerHandle>;
	addListener(event: "autoSync", fn: (p: { phase: "load" | "speech"; frac: number }) => void): Promise<PluginListenerHandle>;
}

export interface AutoSyncAnalysis {
	duration: number;
	/** Werte pro Sekunde im Lautstärkeverlauf */
	rate: number;
	/** Lautstärkeverlauf 0–255 als Base64 */
	env: string;
	words: { t: string; s: number; d: number; c?: number }[];
	/** ondevice = Apple-Chip, server = Apple-Server, none = ohne Spracherkennung */
	engine: "ondevice" | "server" | "none";
	speechError?: string;
	chunks: number;
	seconds: number;
}

const testMode = (() => {
	try {
		return localStorage.getItem("verse-m.nativeTest") === "1";
	} catch {
		return false;
	}
})();

/** Läuft als echte App (oder als Browser-Nachbildung dafür) */
export const nativeMode = Capacitor.isNativePlatform() || testMode;
export const isRealApp = Capacitor.isNativePlatform();

// Capacitor ruft die Fabrik bei gleichzeitigen ersten Aufrufen mehrfach auf → Instanz selbst merken
let webImpl: Promise<unknown> | null = null;
export const VerseNative = registerPlugin<VerseNativePlugin>("VerseNative", {
	web: () => (webImpl ??= import("./native-web.ts").then((m) => new m.VerseNativeWeb())) as never,
});

// ---------------------------------------------------------------------------
// Dateien im App-Speicher als Bild-/Audio-Adresse
// ---------------------------------------------------------------------------

let baseDir = "";
/** Nur im automatischen Test gesetzt */
export let ciConfig: { server: string; token: string } | null = null;
/** Nur für die Browser-Nachbildung: Pfad → blob:-Adresse */
export const testFileUrls = new Map<string, string>();

export async function initNativeFiles() {
	if (!nativeMode) return;
	const paths = await VerseNative.getPaths();
	baseDir = paths.base;
	if (paths.ciServer) ciConfig = { server: paths.ciServer, token: paths.ciToken ?? "" };
}

/** Adresse, unter der die WebView eine gespeicherte Datei anzeigen kann */
export function localSrc(rel: string): string {
	if (!isRealApp) return testFileUrls.get(rel) ?? "";
	return Capacitor.convertFileSrc(`${baseDir}/${rel}`);
}

export const readJson = async <T>(path: string): Promise<T | undefined> => {
	try {
		const { text } = await VerseNative.readText({ path });
		return text ? (JSON.parse(text) as T) : undefined;
	} catch {
		return undefined;
	}
};

/** Bild teilen: in der App über das iOS-Teilen-Menü, im Browser über „Teilen“ bzw. als Download */
export async function shareImage(png: Blob, name: string) {
	if (isRealApp) {
		const data = await new Promise<string>((resolve, reject) => {
			const r = new FileReader();
			r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
			r.onerror = () => reject(r.error);
			r.readAsDataURL(png);
		});
		await VerseNative.shareImage({ data, name });
		return;
	}
	const file = new File([png], name, { type: "image/png" });
	if (navigator.canShare?.({ files: [file] })) {
		await navigator.share({ files: [file] }).catch(() => {});
		return;
	}
	const a = document.createElement("a");
	a.href = URL.createObjectURL(png);
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const writeJson = (path: string, value: unknown) => VerseNative.writeText({ path, text: JSON.stringify(value) }).catch(() => {});
