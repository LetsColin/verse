import Dexie, { type EntityTable } from "dexie";
import type { AudioQualityInfo } from "./global";

export interface Playlist {
	id: number;
	name: string;
	/** Eigenes Cover; ohne wird automatisch ein Mosaik aus den Song-Covern erzeugt */
	playlistCover?: Blob;
	createTime: number;
	updateTime: number;
	playTime: number;
	songIds: string[];
	/** Verknüpfte Ordner, die beim Aktualisieren neu eingelesen werden */
	linkedFolders: string[];
}

export interface Song {
	id: string;
	filePath: string;
	songName: string;
	songArtists: string;
	songAlbum: string;
	cover?: Blob;
	/** Cover ist ein Video (z. B. animiertes Apple-Music-Cover) */
	coverIsVideo?: boolean;
	duration: number;
	lyricFormat: string;
	lyric: string;
	translatedLrc?: string;
	romanLrc?: string;
	/** Ordner, aus dem der Song automatisch importiert wurde */
	sourceFolder?: string;
	mtime?: number;
	addTime?: number;
	quality?: AudioQualityInfo;
	/** Herkunft des Covers: Datei, manuell gesetzt oder automatisch (Internet/Künstlerfoto/generiert) */
	coverSource?: CoverSource;
	/** Öffentliche Bild-URL des Covers (für Discord); "" = gesucht, nichts gefunden */
	coverUrl?: string;
	/** Anzahl gezählter Wiedergaben (mind. Hälfte oder 4 Minuten gehört) */
	playCount?: number;
	/** Zeitpunkt der letzten gezählten Wiedergabe */
	lastPlayed?: number;
	/** Als Lieblingssong markiert (Zeitpunkt) */
	favoritedAt?: number;
	/** Ära, z. B. „Goodbye & Good Riddance“ */
	era?: string;
	/** Aufnahme-Datum: „2018“, „2018-05“ oder „2018-05-21“ */
	recordedAt?: string;
	/** Leak-Datum (gleiches Format) */
	leakedAt?: string;
}

/** Ein Hörvorgang (für Statistik und Jahresrückblick) */
export interface PlayRecord {
	id: number;
	songId: string;
	/** Startzeitpunkt (ms) */
	time: number;
	/** Tatsächlich gehörte Sekunden */
	listened: number;
	/** Zählt als Wiedergabe (Hälfte des Songs oder 4 Minuten gehört) */
	counted: boolean;
	/** Momentaufnahme, falls der Song später gelöscht wird */
	songName: string;
	songArtists: string;
	songAlbum: string;
}

export type CoverSource = "file" | "manual" | "deezer" | "itunes" | "artist" | "generated";

export const db = new Dexie("amll-clone") as Dexie & {
	playlists: EntityTable<Playlist, "id">;
	songs: EntityTable<Song, "id">;
	plays: EntityTable<PlayRecord, "id">;
};

db.version(1).stores({
	playlists: "++id,name,createTime,updateTime,playTime",
	songs: "&id,filePath,songName,songArtists,songAlbum,sourceFolder",
});

// v2: Hörverlauf + Indizes für intelligente Playlists
db.version(2).stores({
	songs: "&id,filePath,songName,songArtists,songAlbum,sourceFolder,addTime,lastPlayed,playCount",
	plays: "++id,songId,time",
});

// v3: Lieblingssongs
db.version(3).stores({
	songs: "&id,filePath,songName,songArtists,songAlbum,sourceFolder,addTime,lastPlayed,playCount,favoritedAt",
});

/** Stabile Song-ID aus dem Dateipfad (FNV-1a 64 Bit) */
export function songIdFromPath(filePath: string): string {
	let hash = 0xcbf29ce484222325n;
	const prime = 0x100000001b3n;
	const normalized = filePath.replace(/\\/g, "/").toLowerCase();
	for (let i = 0; i < normalized.length; i++) {
		hash ^= BigInt(normalized.charCodeAt(i));
		hash = (hash * prime) & 0xffffffffffffffffn;
	}
	return hash.toString(16).padStart(16, "0");
}
