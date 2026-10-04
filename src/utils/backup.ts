// Backup & Wiederherstellen: Playlists, Songs (inkl. eigener Lyrics/Überschreibungen/Cover),
// Hörverlauf und alle Einstellungen in einer einzigen .versebackup-Datei (ZIP).
// Ältere .amllbackup-Dateien (aus der Zeit als „AMLL Clone“) werden weiterhin gelesen.

import JSZip from "jszip";
import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { db, type Playlist, type PlayRecord, type Song } from "../db.ts";
import { appStore } from "../store.ts";

const opts = { getOnInit: true } as const;
export const autoBackupEnabledAtom = atomWithStorage("amll-clone.backup.auto", true, undefined, opts);
export const autoBackupIntervalAtom = atomWithStorage<"daily" | "weekly" | "monthly">("amll-clone.backup.interval", "weekly", undefined, opts);
export const autoBackupKeepAtom = atomWithStorage("amll-clone.backup.keep", 3, undefined, opts);
export const autoBackupFolderAtom = atomWithStorage("amll-clone.backup.folder", "", undefined, opts);
export const backupIncludeCoversAtom = atomWithStorage("amll-clone.backup.covers", true, undefined, opts);
export const lastBackupAtom = atomWithStorage("amll-clone.backup.last", 0, undefined, opts);
export const backupBusyAtom = atom<string | null>(null);

const SETTINGS_PREFIXES = ["amll-clone.", "amll-react-full."];
const PRIVATE_SETTINGS = new Set(["amll-clone.mobile.token", "amll-clone.wsAccessToken"]);
const FORMAT_VERSION = 1;
export const BACKUP_EXTENSION = "versebackup";
const LEGACY_EXTENSION = "amllbackup";
const isBackupFile = (name: string) =>
	/^(Verse|AMLL-Clone)-Backup_/.test(name) && (name.endsWith(`.${BACKUP_EXTENSION}`) || name.endsWith(`.${LEGACY_EXTENSION}`));
export { isBackupFile };

interface BackupManifest {
	format: "amll-clone-backup";
	version: number;
	createdAt: number;
	appVersion: string;
	counts: { playlists: number; songs: number; plays: number; covers: number };
	playlists: (Omit<Playlist, "playlistCover"> & { cover?: string })[];
	songs: (Omit<Song, "cover"> & { cover?: string })[];
	plays: PlayRecord[];
	settings: Record<string, string>;
}

const extFor = (mime: string) =>
	mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : mime.includes("gif") ? "gif" : mime.includes("mp4") ? "mp4" : mime.includes("webm") ? "webm" : "jpg";

export async function defaultBackupFolder() {
	return `${await window.amll.app.getPath("documents")}\\Verse Backups`;
}

export function backupFileName(date = new Date()) {
	const p = (n: number) => String(n).padStart(2, "0");
	return `Verse-Backup_${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}-${p(date.getMinutes())}.${BACKUP_EXTENSION}`;
}

/** Erstellt das Backup als ZIP-Daten */
export async function createBackup(includeCovers: boolean, onProgress?: (text: string) => void): Promise<Uint8Array> {
	const zip = new JSZip();
	const covers = zip.folder("covers");
	let coverCount = 0;

	onProgress?.("Playlists …");
	const playlists = await db.playlists.toArray();
	const playlistOut: BackupManifest["playlists"] = [];
	for (const { playlistCover, ...p } of playlists) {
		const entry: BackupManifest["playlists"][number] = { ...p };
		if (includeCovers && playlistCover) {
			entry.cover = `playlist-${p.id}.${extFor(playlistCover.type)}`;
			covers?.file(entry.cover, await playlistCover.arrayBuffer(), { binary: true });
			coverCount++;
		}
		playlistOut.push(entry);
	}

	const songOut: BackupManifest["songs"] = [];
	let i = 0;
	const total = await db.songs.count();
	for (const { cover, ...s } of await db.songs.toArray()) {
		if (++i % 50 === 0) onProgress?.(`Songs ${i} / ${total} …`);
		const entry: BackupManifest["songs"][number] = { ...s };
		if (includeCovers && cover && cover.size > 0) {
			entry.cover = `song-${s.id}.${extFor(cover.type)}`;
			covers?.file(entry.cover, await cover.arrayBuffer(), { binary: true });
			coverCount++;
		}
		songOut.push(entry);
	}

	onProgress?.("Hörverlauf & Einstellungen …");
	const plays = await db.plays.toArray();
	const settings: Record<string, string> = {};
	for (let k = 0; k < localStorage.length; k++) {
		const key = localStorage.key(k);
		if (key && SETTINGS_PREFIXES.some((p) => key.startsWith(p)) && !PRIVATE_SETTINGS.has(key) && !key.startsWith("amll-clone.backup.last")) {
			settings[key] = localStorage.getItem(key) ?? "";
		}
	}

	const manifest: BackupManifest = {
		format: "amll-clone-backup",
		version: FORMAT_VERSION,
		createdAt: Date.now(),
		appVersion: await window.amll.app.getVersion(),
		counts: { playlists: playlistOut.length, songs: songOut.length, plays: plays.length, covers: coverCount },
		playlists: playlistOut,
		songs: songOut,
		plays,
		settings,
	};
	zip.file("backup.json", JSON.stringify(manifest), { compression: "DEFLATE", compressionOptions: { level: 6 } });
	onProgress?.("Datei wird geschrieben …");
	// Cover sind bereits komprimiert → speichern statt erneut packen (schneller)
	return zip.generateAsync({ type: "uint8array", compression: "STORE" });
}

export interface BackupInfo {
	createdAt: number;
	appVersion: string;
	counts: BackupManifest["counts"];
}

async function openBackup(data: Uint8Array) {
	const zip = await JSZip.loadAsync(data);
	const file = zip.file("backup.json");
	if (!file) throw new Error("Keine gültige Verse-Backup-Datei");
	const manifest = JSON.parse(await file.async("string")) as BackupManifest;
	if (manifest.format !== "amll-clone-backup") throw new Error("Keine gültige Verse-Backup-Datei");
	if (manifest.version > FORMAT_VERSION) throw new Error("Das Backup stammt aus einer neueren App-Version");
	return { zip, manifest };
}

export async function readBackupInfo(data: Uint8Array): Promise<BackupInfo> {
	const { manifest } = await openBackup(data);
	return { createdAt: manifest.createdAt, appVersion: manifest.appVersion, counts: manifest.counts };
}

/** Ersetzt die komplette Bibliothek und alle Einstellungen durch das Backup */
export async function restoreBackup(data: Uint8Array, onProgress?: (text: string) => void) {
	const { zip, manifest } = await openBackup(data);
	const loadCover = async (name?: string) => {
		if (!name) return undefined;
		const f = zip.file(`covers/${name}`);
		if (!f) return undefined;
		const ext = name.split(".").pop() ?? "jpg";
		const type = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : ext === "mp4" ? "video/mp4" : ext === "webm" ? "video/webm" : "image/jpeg";
		return new Blob([await f.async("uint8array") as BlobPart], { type });
	};

	onProgress?.("Songs werden wiederhergestellt …");
	const songs: Song[] = [];
	for (const { cover, ...s } of manifest.songs) songs.push({ ...s, cover: await loadCover(cover) } as Song);
	const playlists: Playlist[] = [];
	for (const { cover, ...p } of manifest.playlists) playlists.push({ ...p, playlistCover: await loadCover(cover) } as Playlist);

	await db.transaction("rw", db.songs, db.playlists, db.plays, async () => {
		await db.songs.clear();
		await db.playlists.clear();
		await db.plays.clear();
		await db.songs.bulkPut(songs);
		await db.playlists.bulkPut(playlists);
		await db.plays.bulkPut(manifest.plays);
	});

	onProgress?.("Einstellungen …");
	for (const key of Object.keys(localStorage)) {
		if (SETTINGS_PREFIXES.some((p) => key.startsWith(p)) && !PRIVATE_SETTINGS.has(key) && !key.startsWith("amll-clone.backup.")) localStorage.removeItem(key);
	}
	for (const [k, v] of Object.entries(manifest.settings)) {
		if (SETTINGS_PREFIXES.some((p) => k.startsWith(p)) && !PRIVATE_SETTINGS.has(k) && !k.startsWith("amll-clone.backup.") && typeof v === "string") localStorage.setItem(k, v);
	}
}

const INTERVALS = { daily: 864e5, weekly: 7 * 864e5, monthly: 30 * 864e5 };

/** Schreibt ein Backup in den Backup-Ordner und löscht alte über dem Limit */
export async function writeBackupToFolder(includeCovers: boolean, onProgress?: (text: string) => void) {
	const folder = appStore.get(autoBackupFolderAtom) || (await defaultBackupFolder());
	const data = await createBackup(includeCovers, onProgress);
	const target = `${folder}\\${backupFileName()}`;
	await window.amll.fs.writeBinary(target, data);
	appStore.set(lastBackupAtom, Date.now());
	const keep = Math.max(1, appStore.get(autoBackupKeepAtom));
	const existing = (await window.amll.fs.list(folder))
		.filter((f) => isBackupFile(f.name))
		.sort((a, b) => b.mtime - a.mtime);
	for (const old of existing.slice(keep)) await window.amll.fs.remove(old.path);
	return { path: target, size: data.byteLength };
}

/** Automatisches Backup, wenn das letzte länger als das Intervall zurückliegt */
export async function maybeAutoBackup() {
	if (!appStore.get(autoBackupEnabledAtom) || appStore.get(backupBusyAtom)) return null;
	const due = Date.now() - appStore.get(lastBackupAtom) >= INTERVALS[appStore.get(autoBackupIntervalAtom)];
	if (!due || (await db.songs.count()) === 0) return null;
	appStore.set(backupBusyAtom, "auto");
	try {
		return await writeBackupToFolder(appStore.get(backupIncludeCoversAtom));
	} finally {
		appStore.set(backupBusyAtom, null);
	}
}
