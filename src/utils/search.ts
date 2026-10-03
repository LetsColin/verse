import type { Song } from "../db.ts";

/** Kleinbuchstaben, ohne Akzente/Sonderzeichen – für tolerante Suche */
export function normalize(s: string): string {
	return (s || "")
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

export function splitArtists(s: string): string[] {
	return (s || "")
		.split(/\s*(?:\/|,|;|&| x | feat\.? | ft\.? )\s*/i)
		.map((a) => a.trim())
		.filter(Boolean);
}

/**
 * Bewertet, wie gut ein Text zur Suche passt (0 = gar nicht).
 * Exakt > Anfang > Wortanfang > irgendwo enthalten; alle Suchwörter müssen vorkommen.
 */
export function matchScore(text: string, query: string): number {
	const t = normalize(text);
	const q = normalize(query);
	if (!q) return 0;
	if (t === q) return 100;
	if (t.startsWith(q)) return 85;
	const words = q.split(" ");
	let score = 0;
	for (const w of words) {
		if (!w) continue;
		const idx = t.indexOf(w);
		if (idx < 0) return 0;
		score += idx === 0 || t[idx - 1] === " " ? 20 : 8;
	}
	return Math.min(80, 30 + score / words.length);
}

export interface ArtistEntry {
	key: string;
	name: string;
	songs: Song[];
}

export interface AlbumEntry {
	key: string;
	name: string;
	artist: string;
	songs: Song[];
}

export function buildIndex(songs: Song[]) {
	const artists = new Map<string, ArtistEntry>();
	const albums = new Map<string, AlbumEntry>();
	for (const s of songs) {
		const names = splitArtists(s.songArtists);
		for (const a of names) {
			const key = normalize(a);
			if (!key) continue;
			const e = artists.get(key) ?? { key, name: a, songs: [] };
			e.songs.push(s);
			artists.set(key, e);
		}
		if (s.songAlbum?.trim()) {
			const main = names[0] ?? "";
			const key = `${normalize(s.songAlbum)}|${normalize(main)}`;
			const e = albums.get(key) ?? { key, name: s.songAlbum.trim(), artist: main, songs: [] };
			e.songs.push(s);
			albums.set(key, e);
		}
	}
	return { artists, albums };
}

export function songsOfArtist(songs: Song[], artist: string) {
	const key = normalize(artist);
	return songs.filter((s) => splitArtists(s.songArtists).some((a) => normalize(a) === key));
}

export function songsOfAlbum(songs: Song[], album: string, artist?: string) {
	const ak = normalize(album);
	const rk = artist ? normalize(artist) : "";
	return songs.filter(
		(s) => normalize(s.songAlbum) === ak && (!rk || normalize(splitArtists(s.songArtists)[0] ?? "") === rk),
	);
}
