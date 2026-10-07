import { db, type Playlist, type Song, songIdFromPath } from "../db.ts";
import type { MusicMetadata } from "../global";

export const AUDIO_EXTENSIONS = [
	"mp3", "flac", "wav", "ogg", "oga", "opus", "m4a", "m4b", "aac", "alac",
	"aiff", "aif", "ape", "wma", "wv", "dsf", "dff", "mka", "webm", "tta",
	"mp2", "mpc", "caf", "mp4",
];

export interface ImportFailure {
	path: string;
	error: string;
}

function metadataToSong(
	filePath: string,
	meta: MusicMetadata,
	sourceFolder?: string,
): Song {
	// Eingebettete "Cover" mit nur wenigen Byte sind kaputt → wie fehlendes Cover behandeln
	if (meta.cover && meta.cover.length < 1024) meta.cover = null;
	return {
		id: songIdFromPath(filePath),
		filePath,
		songName: meta.name,
		songArtists: meta.artist,
		songAlbum: meta.album,
		cover: meta.cover ? new Blob([meta.cover as BlobPart], { type: meta.coverMime }) : undefined,
		coverSource: meta.cover ? "file" : undefined,
		coverIsVideo: false,
		duration: meta.duration,
		lyricFormat: meta.lyricFormat,
		lyric: meta.lyric,
		sourceFolder,
		mtime: meta.mtime,
		addTime: Date.now(),
		quality: meta.quality,
	};
}

/** Liest Dateien ein und legt fehlende Songs in der Datenbank an. */
export async function importFiles(
	paths: string[],
	options: {
		sourceFolder?: string;
		onProgress?: (current: number, total: number) => void;
	} = {},
): Promise<{ songIds: string[]; failed: ImportFailure[]; imported: number }> {
	const songIds: string[] = [];
	const failed: ImportFailure[] = [];
	let imported = 0;
	let i = 0;
	for (const filePath of paths) {
		options.onProgress?.(++i, paths.length);
		const id = songIdFromPath(filePath);
		try {
			const existing = await db.songs.get(id);
			if (existing) {
				if (options.sourceFolder && !existing.sourceFolder) {
					await db.songs.update(id, { sourceFolder: options.sourceFolder });
				}
				songIds.push(id);
				continue;
			}
			const meta = await window.amll.music.readMetadata(filePath);
			await db.songs.put(metadataToSong(filePath, meta, options.sourceFolder));
			songIds.push(id);
			imported++;
		} catch (e) {
			failed.push({ path: filePath, error: String((e as Error)?.message ?? e) });
		}
	}
	return { songIds, failed, imported };
}

export async function addSongsToPlaylist(playlistId: number, songIds: string[]) {
	await db.playlists
		.where("id")
		.equals(playlistId)
		.modify((p) => {
			const set = new Set(p.songIds);
			for (const id of songIds) {
				if (!set.has(id)) {
					p.songIds.push(id);
					set.add(id);
				}
			}
			p.updateTime = Date.now();
		});
}

export async function removeSongFromPlaylist(playlistId: number, songId: string) {
	await db.playlists
		.where("id")
		.equals(playlistId)
		.modify((p) => {
			p.songIds = p.songIds.filter((v) => v !== songId);
			p.updateTime = Date.now();
		});
}

export async function createPlaylist(name: string): Promise<number> {
	const now = Date.now();
	return (await db.playlists.add({
		name,
		createTime: now,
		updateTime: now,
		playTime: 0,
		songIds: [],
		linkedFolders: [],
	} as Omit<Playlist, "id"> as Playlist)) as number;
}

export async function linkFolder(
	playlistId: number,
	folder: string,
	onProgress?: (count: number) => void,
) {
	const unlisten = window.amll.music.onScanProgress((f, count) => {
		if (f === folder) onProgress?.(count);
	});
	try {
		const files = await window.amll.music.scanFolder(folder);
		const result = await importFiles(
			files.map((f) => f.path),
			{ sourceFolder: folder, onProgress: (c) => onProgress?.(c) },
		);
		await addSongsToPlaylist(playlistId, result.songIds);
		await db.playlists
			.where("id")
			.equals(playlistId)
			.modify((p) => {
				p.linkedFolders ??= [];
				if (!p.linkedFolders.includes(folder)) p.linkedFolders.push(folder);
			});
		return { imported: result.songIds.length, failed: result.failed.length };
	} finally {
		unlisten();
	}
}

export async function unlinkFolder(playlistId: number, folder: string) {
	const playlist = await db.playlists.get(playlistId);
	if (!playlist) return;
	const songs = await db.songs.bulkGet(playlist.songIds);
	const toRemove = new Set(
		songs.filter((s) => s && s.sourceFolder === folder).map((s) => s!.id),
	);
	await db.playlists.update(playlistId, {
		songIds: playlist.songIds.filter((id) => !toRemove.has(id)),
		linkedFolders: (playlist.linkedFolders ?? []).filter((f) => f !== folder),
		updateTime: Date.now(),
	});
}

/** Liest alle verknüpften Ordner neu ein: neue Dateien hinzufügen, geänderte aktualisieren, gelöschte entfernen. */
export async function refreshPlaylist(
	playlistId: number,
	onProgress?: (count: number) => void,
	/** false = Songs, deren Datei fehlt, bleiben (für das automatische Aktualisieren: ein nicht erreichbares Laufwerk soll nichts leeren) */
	removeMissing = true,
) {
	const playlist = await db.playlists.get(playlistId);
	if (!playlist) throw new Error("Playlist nicht gefunden");
	let added = 0;
	let updated = 0;
	let removed = 0;
	let scanned = 0;
	const currentSongs = (await db.songs.bulkGet(playlist.songIds)).filter(
		(s): s is Song => !!s,
	);
	const removeIds = new Set<string>();
	const newIds: string[] = [];
	for (const folder of playlist.linkedFolders ?? []) {
		const files = await window.amll.music.scanFolder(folder);
		scanned += files.length;
		onProgress?.(scanned);
		const fileMap = new Map(files.map((f) => [songIdFromPath(f.path), f]));
		for (const song of currentSongs) {
			if (song.sourceFolder !== folder) continue;
			const file = fileMap.get(song.id);
			if (!file) {
				if (removeMissing) {
					removeIds.add(song.id);
					removed++;
				}
			} else if (song.mtime && file.mtime && Math.abs(file.mtime - song.mtime) > 1) {
				try {
					const meta = await window.amll.music.readMetadata(file.path);
					await db.songs.update(song.id, {
						songName: meta.name,
						songArtists: meta.artist,
						songAlbum: meta.album,
						duration: meta.duration,
						mtime: meta.mtime,
						...(meta.cover
							? { cover: new Blob([meta.cover as BlobPart], { type: meta.coverMime }), coverSource: "file" as const }
							: {}),
						...(meta.lyric && !song.lyric
							? { lyric: meta.lyric, lyricFormat: meta.lyricFormat }
							: {}),
					});
					updated++;
				} catch {}
			}
			fileMap.delete(song.id);
		}
		const existingIds = new Set(playlist.songIds);
		const newFiles = [...fileMap.entries()]
			.filter(([id]) => !existingIds.has(id))
			.map(([, f]) => f.path);
		const result = await importFiles(newFiles, { sourceFolder: folder });
		newIds.push(...result.songIds);
		added += result.songIds.length;
	}
	const fresh = await db.playlists.get(playlistId);
	if (fresh) {
		const ids = fresh.songIds.filter((id) => !removeIds.has(id));
		for (const id of newIds) if (!ids.includes(id)) ids.push(id);
		await db.playlists.update(playlistId, { songIds: ids, updateTime: Date.now() });
	}
	return { added, updated, removed };
}

export async function reloadMetadataFromFile(songId: string) {
	const song = await db.songs.get(songId);
	if (!song) return;
	const meta = await window.amll.music.readMetadata(song.filePath);
	await db.songs.update(songId, {
		songName: meta.name,
		songArtists: meta.artist,
		songAlbum: meta.album,
		duration: meta.duration,
		mtime: meta.mtime,
		quality: meta.quality,
		cover: meta.cover ? new Blob([meta.cover as BlobPart], { type: meta.coverMime }) : undefined,
		coverSource: meta.cover ? "file" : undefined,
		coverIsVideo: false,
	});
}

export function guessLyricFormatFromFileName(name: string): string {
	const ext = name.split(".").pop()?.toLowerCase() ?? "";
	if (["ttml", "lrc", "eslrc", "yrc", "qrc", "lys"].includes(ext)) return ext;
	if (ext === "xml") return "ttml";
	return "lrc";
}
