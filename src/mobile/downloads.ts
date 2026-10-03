import { atom } from "jotai";
import { api, coverStem, coverUrl, localCovers, remoteCoverUrl, streamExt, streamUrl } from "./api.ts";
import { lyricsPut } from "./mdb.ts";
import { nativeMode, VerseNative } from "./native.ts";
import {
	connectionAtom,
	downloadQualityAtom,
	libraryAtom,
	type MSong,
	mobileStore,
	offlinePlaylistsAtom,
	songMapAtom,
} from "./store.ts";

/** Songs, die auf dem iPhone gespeichert sind (laufen ohne PC) */
export const downloadedAtom = atom(new Set<string>());
export const downloadProgressAtom = atom<{ running: boolean; done: number; total: number; current?: string; failed: number }>({
	running: false,
	done: 0,
	total: 0,
	failed: 0,
});
export const storageAtom = atom<{ used: number; quota: number } | null>(null);

const AUDIO = "verse-audio-v1";
const store = mobileStore;
const keyFor = (id: string) => `/api/stream/${id}`;

/** Native App: Song-ID → gespeicherte Datei (z. B. "songs/abc.mp3") */
export const localSongs = new Map<string, string>();

export const localCoverPath = (song: MSong) =>
	localCovers.get(coverStem(song.id, song.coverV, 600)) ?? localCovers.get(coverStem(song.id, song.coverV, 160));

/** Web-App: Speichern geht nur über https (Service Worker); die native App kann es immer */
export const downloadsSupported = () => nativeMode || (typeof caches !== "undefined" && "serviceWorker" in navigator);

/** Hinweis an den Player, dass sich Adressen geändert haben (neue Downloads) */
let onSourcesChanged = () => {};
export const setSourcesChangedHandler = (fn: () => void) => {
	onSourcesChanged = fn;
};

const stem = (name: string) => name.replace(/\.[^.]+$/, "");

export async function refreshDownloaded() {
	if (!downloadsSupported()) return;
	if (nativeMode) {
		const [songs, covers, usage] = await Promise.all([
			VerseNative.list({ dir: "songs" }),
			VerseNative.list({ dir: "covers" }),
			VerseNative.usage().catch(() => null),
		]);
		localSongs.clear();
		for (const f of songs.files) if (f.size > 0) localSongs.set(stem(f.name), `songs/${f.name}`);
		localCovers.clear();
		for (const f of covers.files) if (f.size > 0) localCovers.set(stem(f.name), `covers/${f.name}`);
		store.set(downloadedAtom, new Set(localSongs.keys()));
		if (usage) store.set(storageAtom, { used: usage.used, quota: usage.used + usage.free });
		return;
	}
	const cache = await caches.open(AUDIO);
	const ids = new Set((await cache.keys()).map((r) => decodeURIComponent(new URL(r.url).pathname.split("/").pop() ?? "")));
	store.set(downloadedAtom, ids);
	const est = await navigator.storage?.estimate?.();
	if (est) store.set(storageAtom, { used: est.usage ?? 0, quota: est.quota ?? 0 });
}

/** Alle Songs, die laut den offline markierten Playlists auf dem Handy sein sollen */
export function wantedSongIds(): string[] {
	const lib = store.get(libraryAtom);
	if (!lib) return [];
	const marked = store.get(offlinePlaylistsAtom);
	const ids = new Set<string>();
	for (const m of marked) {
		if (m === "fav") for (const s of lib.songs) if (s.fav) ids.add(s.id);
		const pl = lib.playlists.find((p) => p.id === m);
		if (pl) for (const id of pl.songIds) ids.add(id);
	}
	return [...ids];
}

let running = false;
let rerun = false;

async function saveLyrics(song: MSong) {
	if (!song.lyric) return;
	try {
		const lyr = await api<{ lyric: string; lyricFormat: string; translatedLrc: string; romanLrc: string }>(`/api/lyrics/${song.id}`);
		await lyricsPut({ id: song.id, ...lyr });
	} catch {}
}

async function downloadOneWeb(song: MSong, cache: Cache) {
	const res = await fetch(streamUrl(song.id, store.get(downloadQualityAtom)), { credentials: "same-origin" });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const blob = await res.blob();
	await cache.put(
		keyFor(song.id),
		new Response(blob, { headers: { "Content-Type": res.headers.get("Content-Type") || "audio/mpeg", "Content-Length": String(blob.size) } }),
	);
	// Cover (Liste + Player) und Lyrics gleich mitnehmen
	for (const size of [160, 600]) {
		const url = coverUrl(song, size);
		if (url) await fetch(url).catch(() => {});
	}
	await saveLyrics(song);
}

async function downloadOneNative(song: MSong) {
	const q = store.get(downloadQualityAtom);
	const ext = streamExt(song, q);
	const res = await VerseNative.download({ url: streamUrl(song.id, q, ext), path: `songs/${song.id}`, ext: ext.slice(1) });
	localSongs.set(song.id, res.path);
	for (const size of [160, 600]) {
		const name = coverStem(song.id, song.coverV, size);
		const url = remoteCoverUrl(song, size);
		if (!url || localCovers.has(name)) continue;
		try {
			const c = await VerseNative.download({ url, path: `covers/${name}`, ext: "jpg" });
			localCovers.set(name, c.path);
		} catch {}
	}
	await saveLyrics(song);
}

/** Native App: Song und seine Cover löschen */
async function removeNative(id: string) {
	const file = localSongs.get(id);
	if (file) await VerseNative.remove({ path: file });
	localSongs.delete(id);
	for (const [name, path] of [...localCovers]) {
		if (name.startsWith(`${id}_`) && /^[a-z0-9]+_\d+$/.test(name.slice(id.length + 1))) {
			await VerseNative.remove({ path });
			localCovers.delete(name);
		}
	}
}

/**
 * Gleicht den Handy-Speicher mit den offline markierten Playlists ab:
 * fehlende Songs laden (2 gleichzeitig), nicht mehr benötigte entfernen.
 */
export async function syncDownloads() {
	if (!downloadsSupported()) return;
	if (running) {
		rerun = true;
		return;
	}
	running = true;
	let changed = false;
	try {
		do {
			rerun = false;
			await refreshDownloaded();
			const cache = nativeMode ? null : await caches.open(AUDIO);
			const wanted = new Set(wantedSongIds());
			const have = store.get(downloadedAtom);
			// aufräumen (nur wenn die Bibliothek bekannt ist)
			if (store.get(libraryAtom)) {
				for (const id of have) {
					if (wanted.has(id)) continue;
					if (cache) await cache.delete(keyFor(id));
					else await removeNative(id);
					changed = true;
				}
			}
			if (store.get(connectionAtom) !== "online") break;
			const map = store.get(songMapAtom);
			const todo = [...wanted].filter((id) => !have.has(id)).map((id) => map.get(id)).filter((s): s is MSong => !!s);
			if (!todo.length) break;
			if (!nativeMode) navigator.storage?.persist?.();
			const progress = { running: true, done: 0, total: todo.length, failed: 0, current: undefined as string | undefined };
			store.set(downloadProgressAtom, { ...progress });
			let next = 0;
			const worker = async () => {
				while (next < todo.length && store.get(connectionAtom) === "online") {
					const song = todo[next++];
					progress.current = song.name;
					store.set(downloadProgressAtom, { ...progress });
					try {
						if (cache) await downloadOneWeb(song, cache);
						else await downloadOneNative(song);
						store.set(downloadedAtom, new Set(store.get(downloadedAtom)).add(song.id));
						changed = true;
					} catch {
						progress.failed++;
					}
					progress.done++;
					store.set(downloadProgressAtom, { ...progress });
				}
			};
			await Promise.all([worker(), worker()]);
		} while (rerun);
	} finally {
		running = false;
		store.set(downloadProgressAtom, { ...store.get(downloadProgressAtom), running: false, current: undefined });
		await refreshDownloaded();
		if (changed) onSourcesChanged();
	}
}

export function setPlaylistOffline(id: number | "fav", offline: boolean) {
	const cur = store.get(offlinePlaylistsAtom);
	const next = offline ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
	store.set(offlinePlaylistsAtom, next);
	syncDownloads();
}

export async function removeAllDownloads() {
	store.set(offlinePlaylistsAtom, []);
	if (nativeMode) {
		await VerseNative.remove({ path: "songs" });
		await VerseNative.remove({ path: "covers" });
		localSongs.clear();
		localCovers.clear();
		onSourcesChanged();
	} else if (downloadsSupported()) await caches.delete(AUDIO);
	await refreshDownloaded();
}

// Bei jeder neuen Bibliothek (z. B. Song am PC zur Playlist hinzugefügt) automatisch nachladen
store.sub(libraryAtom, () => {
	if (store.get(offlinePlaylistsAtom).length) syncDownloads();
});
store.sub(connectionAtom, () => {
	if (store.get(connectionAtom) === "online" && store.get(offlinePlaylistsAtom).length) syncDownloads();
});
