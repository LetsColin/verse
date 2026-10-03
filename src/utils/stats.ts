import { db, type PlayRecord, type Song } from "../db.ts";

// ---------------------------------------------------------------------------
// Intelligente Playlists
// ---------------------------------------------------------------------------

export type SmartKind = "favorites" | "recent-added" | "most-played" | "recent-played" | "forgotten" | "never-played";

export const SMART_KINDS: SmartKind[] = ["favorites", "recent-added", "most-played", "recent-played", "forgotten", "never-played"];

const DAY = 24 * 60 * 60 * 1000;
const LIMIT = 100;

export async function getSmartSongs(kind: SmartKind): Promise<Song[]> {
	switch (kind) {
		case "favorites":
			return db.songs.orderBy("favoritedAt").reverse().toArray();
		case "recent-added":
			return db.songs.orderBy("addTime").reverse().limit(LIMIT).toArray();
		case "most-played":
			return (await db.songs.where("playCount").above(0).toArray())
				.sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0) || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
				.slice(0, LIMIT);
		case "recent-played":
			return db.songs.orderBy("lastPlayed").reverse().limit(LIMIT).toArray();
		case "forgotten":
			// Früher gehört, aber seit über 30 Tagen nicht mehr – am längsten vergessene zuerst
			return db.songs.where("lastPlayed").below(Date.now() - 30 * DAY).limit(LIMIT).toArray();
		case "never-played":
			return (await db.songs.filter((s) => !s.playCount).toArray())
				.sort((a, b) => (b.addTime ?? 0) - (a.addTime ?? 0))
				.slice(0, 500);
	}
}

// ---------------------------------------------------------------------------
// Statistik / Rückblick
// ---------------------------------------------------------------------------

export type StatsRange = { id: string; label: string; from: number; to: number; bucket: "day" | "month" };

export function buildRanges(years: number[], t: (k: string, d: string, o?: Record<string, unknown>) => string): StatsRange[] {
	const now = Date.now();
	const ranges: StatsRange[] = [
		{ id: "7d", label: t("stats.range.7d", "Letzte 7 Tage"), from: now - 7 * DAY, to: now, bucket: "day" },
		{ id: "30d", label: t("stats.range.30d", "Letzte 30 Tage"), from: now - 30 * DAY, to: now, bucket: "day" },
	];
	for (const y of years) {
		ranges.push({ id: String(y), label: String(y), from: new Date(y, 0, 1).getTime(), to: new Date(y + 1, 0, 1).getTime(), bucket: "month" });
	}
	ranges.push({ id: "all", label: t("stats.range.all", "Gesamt"), from: 0, to: now + DAY, bucket: "month" });
	return ranges;
}

export async function getYearsWithPlays(): Promise<number[]> {
	const first = await db.plays.orderBy("time").first();
	if (!first) return [new Date().getFullYear()];
	const years: number[] = [];
	for (let y = new Date().getFullYear(); y >= new Date(first.time).getFullYear(); y--) years.push(y);
	return years;
}

export interface RankedSong {
	songId: string;
	name: string;
	artists: string;
	album: string;
	plays: number;
	minutes: number;
}

export interface RankedArtist {
	name: string;
	plays: number;
	minutes: number;
	topSongId: string;
}

export interface StatsResult {
	totalMinutes: number;
	plays: number;
	distinctSongs: number;
	distinctArtists: number;
	topSongs: RankedSong[];
	topArtists: RankedArtist[];
	topAlbum?: { name: string; artist: string; minutes: number; songId: string };
	/** Minuten je Stunde (0–23) */
	byHour: number[];
	/** Minuten je Zeitabschnitt (Tag oder Monat) */
	timeline: { key: string; label: string; minutes: number }[];
	busiestDay?: { date: string; minutes: number };
	streakDays: number;
}

export function splitArtists(s: string): string[] {
	return s
		.split(/\s*(?:\/|,|;|&| x | feat\.? | ft\.? )\s*/i)
		.map((a) => a.trim())
		.filter(Boolean);
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export async function computeStats(range: StatsRange, locale: string): Promise<StatsResult> {
	const plays: PlayRecord[] = await db.plays.where("time").between(range.from, range.to, true, false).toArray();
	const songs = new Map<string, RankedSong>();
	const artists = new Map<string, RankedArtist & { songs: Map<string, number> }>();
	const albums = new Map<string, { name: string; artist: string; minutes: number; songs: Map<string, number> }>();
	const byHour = new Array(24).fill(0);
	const byDay = new Map<string, number>();
	let totalSeconds = 0;
	let counted = 0;

	for (const p of plays) {
		const minutes = p.listened / 60;
		totalSeconds += p.listened;
		if (p.counted) counted++;
		const d = new Date(p.time);
		byHour[d.getHours()] += minutes;
		byDay.set(dayKey(d), (byDay.get(dayKey(d)) ?? 0) + minutes);

		const s = songs.get(p.songId) ?? { songId: p.songId, name: p.songName, artists: p.songArtists, album: p.songAlbum, plays: 0, minutes: 0 };
		s.minutes += minutes;
		if (p.counted) s.plays++;
		songs.set(p.songId, s);

		for (const a of splitArtists(p.songArtists)) {
			const key = a.toLowerCase();
			const e = artists.get(key) ?? { name: a, plays: 0, minutes: 0, topSongId: p.songId, songs: new Map() };
			e.minutes += minutes;
			if (p.counted) e.plays++;
			e.songs.set(p.songId, (e.songs.get(p.songId) ?? 0) + minutes);
			artists.set(key, e);
		}
		if (p.songAlbum) {
			const key = `${p.songAlbum.toLowerCase()}|${splitArtists(p.songArtists)[0]?.toLowerCase() ?? ""}`;
			const e = albums.get(key) ?? { name: p.songAlbum, artist: splitArtists(p.songArtists)[0] ?? "", minutes: 0, songs: new Map() };
			e.minutes += minutes;
			e.songs.set(p.songId, (e.songs.get(p.songId) ?? 0) + minutes);
			albums.set(key, e);
		}
	}

	const topBy = <T extends { plays: number; minutes: number }>(list: T[]) =>
		list.sort((a, b) => b.plays - a.plays || b.minutes - a.minutes);
	const topSongOf = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";

	const topArtists = topBy([...artists.values()])
		.slice(0, 10)
		.map(({ songs: s, ...a }) => ({ ...a, topSongId: topSongOf(s) }));
	const albumEntry = [...albums.values()].sort((a, b) => b.minutes - a.minutes)[0];

	// Zeitverlauf: Tage (kurze Zeiträume) oder Monate
	const timeline: StatsResult["timeline"] = [];
	if (range.bucket === "day") {
		for (let t = range.from; t < range.to; t += DAY) {
			const d = new Date(t);
			timeline.push({ key: dayKey(d), label: d.toLocaleDateString(locale, { day: "numeric", month: "numeric" }), minutes: byDay.get(dayKey(d)) ?? 0 });
		}
	} else {
		const byMonth = new Map<string, number>();
		for (const [k, v] of byDay) byMonth.set(k.slice(0, 7), (byMonth.get(k.slice(0, 7)) ?? 0) + v);
		const start = range.id === "all" ? (plays[0] ? new Date(Math.min(...plays.map((p) => p.time))) : new Date()) : new Date(range.from);
		const end = range.id === "all" ? new Date() : new Date(range.to - 1);
		for (let y = start.getFullYear(), m = start.getMonth(); y < end.getFullYear() || (y === end.getFullYear() && m <= end.getMonth()); m === 11 ? (y++, (m = 0)) : m++) {
			const key = `${y}-${String(m + 1).padStart(2, "0")}`;
			timeline.push({
				key,
				label: new Date(y, m, 1).toLocaleDateString(locale, range.id === "all" ? { month: "short", year: "2-digit" } : { month: "short" }),
				minutes: byMonth.get(key) ?? 0,
			});
		}
	}

	const busiest = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0];
	// längste Serie aufeinanderfolgender Tage mit Musik
	const days = [...byDay.keys()].sort();
	let streak = 0;
	let best = 0;
	let prev = 0;
	for (const k of days) {
		const t = new Date(`${k}T12:00:00`).getTime();
		streak = prev && Math.round((t - prev) / DAY) === 1 ? streak + 1 : 1;
		best = Math.max(best, streak);
		prev = t;
	}

	return {
		totalMinutes: totalSeconds / 60,
		plays: counted,
		distinctSongs: songs.size,
		distinctArtists: artists.size,
		topSongs: topBy([...songs.values()]).slice(0, 10),
		topArtists,
		topAlbum: albumEntry ? { name: albumEntry.name, artist: albumEntry.artist, minutes: albumEntry.minutes, songId: topSongOf(albumEntry.songs) } : undefined,
		byHour,
		timeline,
		busiestDay: busiest
			? { date: new Date(`${busiest[0]}T12:00:00`).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" }), minutes: busiest[1] }
			: undefined,
		streakDays: best,
	};
}
