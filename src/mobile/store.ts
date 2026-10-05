import { atom, createStore } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { toast } from "react-toastify";
import { ApiError, api, currentServer, eventsUrl, post, type Quality } from "./api.ts";
import { FEATURE_ATOMS } from "./features.ts";
import { kvGet, kvSet, type PendingKind, pendingQueue } from "./mdb.ts";
import { nativeMode } from "./native.ts";

export interface MSong {
	id: string;
	name: string;
	artists: string;
	album: string;
	duration: number;
	coverV: string;
	fav: number;
	playCount: number;
	lastPlayed: number;
	addTime: number;
	lyric: boolean;
	lossless: boolean;
	/** Dateiendung am PC (z. B. ".mp3") */
	ext?: string;
	/** Ära & Leak-Infos (vom PC) */
	era?: string;
	rec?: string;
	leak?: string;
}
export interface MPlaylist {
	id: number;
	name: string;
	songIds: string[];
	updateTime: number;
	coverV: string;
}
export interface Library {
	version: number;
	songs: MSong[];
	playlists: MPlaylist[];
}

export type Connection = "connecting" | "online" | "offline" | "unpaired";

export const mobileStore = createStore();

const opts = { getOnInit: true } as const;
export const libraryAtom = atom<Library | null>(null);
export const connectionAtom = atom<Connection>("connecting");
export const serverNameAtom = atomWithStorage("verse-m.serverName", "", undefined, opts);
export const streamQualityAtom = atomWithStorage<Quality>("verse-m.quality", "original", undefined, opts);
export const downloadQualityAtom = atomWithStorage<Quality>("verse-m.dlQuality", "original", undefined, opts);
/** Playlists, die auf dem Handy gespeichert bleiben ("fav" = Lieblingssongs) */
export const offlinePlaylistsAtom = atomWithStorage<(number | "fav")[]>("verse-m.offline", [], undefined, opts);
export const smoothAnimationsAtom = atomWithStorage("verse-m.fps120", false, undefined, opts);
export const pendingCountAtom = atom(0);

export const songMapAtom = atom((get) => new Map((get(libraryAtom)?.songs ?? []).map((s) => [s.id, s])));

// Native App: Einstellungen zusätzlich als Datei sichern (localStorage der WebView ist nicht garantiert dauerhaft)
const PERSISTED = [
	["serverName", serverNameAtom],
	["quality", streamQualityAtom],
	["dlQuality", downloadQualityAtom],
	["offline", offlinePlaylistsAtom],
	["fps120", smoothAnimationsAtom],
	...FEATURE_ATOMS,
] as const;

export async function restoreNativeSettings() {
	if (!nativeMode) return;
	const saved = await kvGet<Record<string, unknown>>("settings");
	if (saved) for (const [key, a] of PERSISTED) if (key in saved) mobileStore.set(a as never, saved[key] as never);
	const save = () => kvSet("settings", Object.fromEntries(PERSISTED.map(([key, a]) => [key, mobileStore.get(a as never)])));
	for (const [, a] of PERSISTED) mobileStore.sub(a, save);
}

// ---------------------------------------------------------------------------
// Bibliothek laden
// ---------------------------------------------------------------------------

let loading: Promise<void> | null = null;

export function loadLibrary(): Promise<void> {
	if (loading) return loading;
	loading = (async () => {
		try {
			if (nativeMode && !currentServer()) throw new Error("Kein PC bekannt");
			const lib = await api<Library>("/api/library", {}, 20000);
			mobileStore.set(libraryAtom, lib);
			mobileStore.set(connectionAtom, "online");
			kvSet("library", lib);
		} catch (e) {
			if (e instanceof ApiError && e.status === 401) mobileStore.set(connectionAtom, "unpaired");
			else mobileStore.set(connectionAtom, "offline");
			if (!mobileStore.get(libraryAtom)) {
				const cached = await kvGet<Library>("library");
				if (cached) mobileStore.set(libraryAtom, cached);
			}
		} finally {
			loading = null;
		}
	})();
	return loading;
}

/** Gespeicherte Bibliothek sofort anzeigen (App startet auch ohne PC) */
export async function loadCachedLibrary() {
	const cached = await kvGet<Library>("library");
	if (cached && !mobileStore.get(libraryAtom)) mobileStore.set(libraryAtom, cached);
}

// ---------------------------------------------------------------------------
// Live-Verbindung: Änderungen am PC sofort übernehmen
// ---------------------------------------------------------------------------

let events: EventSource | null = null;

export function connectEvents() {
	events?.close();
	if (nativeMode && !currentServer()) return;
	events = new EventSource(eventsUrl());
	events.addEventListener("hello", () => {
		mobileStore.set(connectionAtom, "online");
		loadLibrary();
		flushPending();
	});
	events.addEventListener("library", () => loadLibrary());
	events.onerror = () => {
		// EventSource verbindet sich selbst neu; bis dahin gilt die App als offline
		if (mobileStore.get(connectionAtom) === "online") mobileStore.set(connectionAtom, "offline");
	};
}

export const eventsClosed = () => !events || events.readyState === EventSource.CLOSED;

let visibleHandler = () => {
	loadLibrary().then(() => {
		if (mobileStore.get(connectionAtom) === "online") flushPending();
	});
	if (eventsClosed()) connectEvents();
};
/** Native App: eigene Verbindungslogik beim Zurückkehren (PC suchen, Hörstatistik holen …) */
export const setVisibleHandler = (fn: () => void) => {
	visibleHandler = fn;
};

// Beim Zurückkehren in die App (z. B. aus dem Hintergrund) sofort nachsehen
if (typeof document !== "undefined") {
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible" && mobileStore.get(connectionAtom) !== "unpaired") visibleHandler();
	});
}

// ---------------------------------------------------------------------------
// Änderungen vom Handy (auch offline) → PC
// ---------------------------------------------------------------------------

const ENDPOINT: Record<PendingKind, string> = {
	favorite: "/api/favorite",
	plays: "/api/plays",
	playlistAdd: "/api/playlist/add",
	playlistRemove: "/api/playlist/remove",
	playlistCreate: "/api/playlist/create",
	lyrics: "/api/call/saveLyrics",
};

async function updatePendingCount() {
	mobileStore.set(pendingCountAtom, await pendingQueue.count());
}

export async function queueChange(kind: PendingKind, body: unknown) {
	await pendingQueue.add(kind, body);
	await updatePendingCount();
	flushPending();
}

let flushing = false;
export async function flushPending() {
	if (flushing) return;
	flushing = true;
	try {
		for (const item of await pendingQueue.all()) {
			try {
				await post(ENDPOINT[item.kind], item.body);
			} catch (e) {
				// Server antwortet mit Fehler (z. B. Playlist gelöscht) → verwerfen; Netzfehler → später erneut
				if (e instanceof ApiError && e.status !== 401) {
					await pendingQueue.delete(item.id);
					continue;
				}
				break;
			}
			await pendingQueue.delete(item.id);
		}
	} finally {
		flushing = false;
		await updatePendingCount();
	}
}

// ---------------------------------------------------------------------------
// Aktionen (sofort lokal sichtbar, dann synchronisiert)
// ---------------------------------------------------------------------------

function patchLibrary(fn: (lib: Library) => Library) {
	const lib = mobileStore.get(libraryAtom);
	if (!lib) return;
	const next = fn(lib);
	mobileStore.set(libraryAtom, next);
	kvSet("library", next);
}

export function toggleFavorite(songId: string) {
	const song = mobileStore.get(songMapAtom).get(songId);
	if (!song) return;
	const favorite = !song.fav;
	const at = Date.now();
	patchLibrary((lib) => ({ ...lib, songs: lib.songs.map((s) => (s.id === songId ? { ...s, fav: favorite ? at : 0 } : s)) }));
	queueChange("favorite", { songId, favorite, at });
	toast(favorite ? `❤ ${song.name}` : `♡ ${song.name}`, { toastId: "fav", autoClose: 1200 });
}

export function addToPlaylist(playlistId: number, songIds: string[]) {
	const pl = mobileStore.get(libraryAtom)?.playlists.find((p) => p.id === playlistId);
	if (!pl) return;
	const add = songIds.filter((id) => !pl.songIds.includes(id));
	patchLibrary((lib) => ({
		...lib,
		playlists: lib.playlists.map((p) => (p.id === playlistId ? { ...p, songIds: [...p.songIds, ...add], updateTime: Date.now() } : p)),
	}));
	queueChange("playlistAdd", { playlistId, songIds: add });
	toast.success(add.length ? `Zu „${pl.name}“ hinzugefügt` : `Schon in „${pl.name}“`, { autoClose: 1500 });
}

export function removeFromPlaylist(playlistId: number, songId: string) {
	patchLibrary((lib) => ({
		...lib,
		playlists: lib.playlists.map((p) => (p.id === playlistId ? { ...p, songIds: p.songIds.filter((id) => id !== songId) } : p)),
	}));
	queueChange("playlistRemove", { playlistId, songId });
}

export function createPlaylist(name: string, songIds: string[]) {
	queueChange("playlistCreate", { name, songIds });
	toast.success(`Playlist „${name}“ wird angelegt`, { autoClose: 1500 });
}

/** Song hat jetzt Lyrics (z. B. von Auto-Sync auf dem iPhone) */
export function markLyrics(songId: string) {
	patchLibrary((lib) => ({ ...lib, songs: lib.songs.map((s) => (s.id === songId ? { ...s, lyric: true } : s)) }));
}

/** Ära & Leak-Infos am PC speichern (nur mit Verbindung) und gleich hier anzeigen */
export async function saveSongInfo(songIds: string[], info: { era: string; rec: string; leak: string }) {
	await post("/api/call/songInfo", { songIds, era: info.era, recordedAt: info.rec, leakedAt: info.leak });
	const ids = new Set(songIds);
	patchLibrary((lib) => ({
		...lib,
		songs: lib.songs.map((s) => (ids.has(s.id) ? { ...s, era: info.era || undefined, rec: info.rec || undefined, leak: info.leak || undefined } : s)),
	}));
	toast.success("Gespeichert", { autoClose: 1200 });
}

export function recordPlay(record: { songId: string; time: number; listened: number; counted: boolean }) {
	if (record.counted) {
		patchLibrary((lib) => ({
			...lib,
			songs: lib.songs.map((s) => (s.id === record.songId ? { ...s, playCount: s.playCount + 1, lastPlayed: record.time } : s)),
		}));
	}
	queueChange("plays", { records: [record] });
}
