import Dexie, { type EntityTable } from "dexie";
import { nativeMode, readJson, writeJson } from "./native.ts";

/**
 * Lokaler Speicher der iPhone-App (Bibliothek für offline, Lyrics, noch nicht übertragene Änderungen).
 * Web-App: IndexedDB. Native App: Dateien im App-Speicher (bleiben sicher erhalten).
 */
export interface KV {
	key: string;
	value: unknown;
}
export interface StoredLyrics {
	id: string;
	lyric: string;
	lyricFormat: string;
	translatedLrc: string;
	romanLrc: string;
}
export type PendingKind = "favorite" | "plays" | "playlistAdd" | "playlistRemove" | "playlistCreate" | "lyrics";
export interface Pending {
	id: number;
	kind: PendingKind;
	body: unknown;
	at: number;
}

const mdb = new Dexie("verse-mobile") as Dexie & {
	kv: EntityTable<KV, "key">;
	lyrics: EntityTable<StoredLyrics, "id">;
	pending: EntityTable<Pending, "id">;
};

mdb.version(1).stores({ kv: "&key", lyrics: "&id", pending: "++id" });

const safe = (key: string) => key.replace(/[^\w.-]/g, "_");

export const kvGet = async <T>(key: string): Promise<T | undefined> =>
	nativeMode ? readJson<T>(`kv/${safe(key)}.json`) : ((await mdb.kv.get(key))?.value as T | undefined);

export const kvSet = (key: string, value: unknown) => (nativeMode ? writeJson(`kv/${safe(key)}.json`, value) : mdb.kv.put({ key, value }));

export const lyricsGet = (id: string): Promise<StoredLyrics | undefined> =>
	nativeMode ? readJson<StoredLyrics>(`lyrics/${safe(id)}.json`) : mdb.lyrics.get(id);

export const lyricsPut = (data: StoredLyrics) => (nativeMode ? writeJson(`lyrics/${safe(data.id)}.json`, data) : mdb.lyrics.put(data));

/** Auf dem iPhone mit Auto-Sync erzeugte Lyrics (getrennt vom Zwischenspeicher der PC-Lyrics, damit sie nicht überschrieben werden) */
export const autoLyricsGet = (id: string): Promise<StoredLyrics | undefined> =>
	nativeMode ? readJson<StoredLyrics>(`autosync/lyrics/${safe(id)}.json`) : kvGet<StoredLyrics>(`autosync.${id}`);

export const autoLyricsPut = (data: StoredLyrics) =>
	nativeMode ? writeJson(`autosync/lyrics/${safe(data.id)}.json`, data) : kvSet(`autosync.${data.id}`, data);

// ---------------------------------------------------------------------------
// Warteschlange für Änderungen, solange der PC nicht erreichbar ist
// ---------------------------------------------------------------------------

let nativePending: Pending[] | null = null;
const loadNativePending = async () => {
	nativePending ??= (await readJson<Pending[]>("kv/pending.json")) ?? [];
	return nativePending;
};
const saveNativePending = () => writeJson("kv/pending.json", nativePending ?? []);

export const pendingQueue = {
	async add(kind: PendingKind, body: unknown) {
		if (!nativeMode) return void (await mdb.pending.add({ kind, body, at: Date.now() } as Pending));
		const list = await loadNativePending();
		list.push({ id: (list.at(-1)?.id ?? 0) + 1, kind, body, at: Date.now() });
		await saveNativePending();
	},
	async all(): Promise<Pending[]> {
		return nativeMode ? [...(await loadNativePending())] : mdb.pending.orderBy("id").toArray();
	},
	async delete(id: number) {
		if (!nativeMode) return void (await mdb.pending.delete(id));
		const list = await loadNativePending();
		nativePending = list.filter((p) => p.id !== id);
		await saveNativePending();
	},
	async count() {
		return nativeMode ? (await loadNativePending()).length : mdb.pending.count();
	},
};
