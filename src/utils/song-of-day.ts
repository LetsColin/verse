import { atomWithStorage } from "jotai/utils";
import { db, type Song } from "../db.ts";

const opts = { getOnInit: true } as const;
export const songOfDayEnabledAtom = atomWithStorage("amll-clone.songOfDay.enabled", true, undefined, opts);
/** Auswahl des heutigen Tages (bleibt bis Mitternacht gleich) */
export const songOfDayPickAtom = atomWithStorage<{ date: string; songId: string; rolls: number } | null>(
	"amll-clone.songOfDay.pick",
	null,
	undefined,
	opts,
);

const DAY = 24 * 60 * 60 * 1000;

export const todayKey = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Deterministischer Zufall: gleicher Tag → gleicher Song */
function seededRandom(seed: string) {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
	return () => {
		h = Math.imul(h ^ (h >>> 15), 2246822507);
		h = Math.imul(h ^ (h >>> 13), 3266489909);
		return ((h ^= h >>> 16) >>> 0) / 4294967296;
	};
}

export type SongOfDayReason = "never" | "favorite" | "forgotten" | "random";

export function reasonOf(song: Song): { reason: SongOfDayReason; days: number } {
	const days = song.lastPlayed ? Math.floor((Date.now() - song.lastPlayed) / DAY) : 0;
	if (!song.playCount) return { reason: "never", days };
	if (song.favoritedAt && days >= 14) return { reason: "favorite", days };
	if (days >= 30) return { reason: "forgotten", days };
	return { reason: "random", days };
}

/**
 * Wählt einen Song, den du lange nicht (oder noch nie) gehört hast.
 * Vergessene Lieblingssongs werden bevorzugt.
 */
export async function pickSongOfDay(date: string, rolls: number, exclude?: string): Promise<Song | null> {
	const all = await db.songs.toArray();
	if (!all.length) return null;
	const now = Date.now();
	const weighted: { song: Song; w: number }[] = [];
	for (const song of all) {
		if (song.id === exclude) continue;
		const since = song.lastPlayed ? now - song.lastPlayed : Number.POSITIVE_INFINITY;
		if (song.favoritedAt && since > 14 * DAY) weighted.push({ song, w: 4 });
		else if (song.playCount && since > 30 * DAY) weighted.push({ song, w: 3 });
		else if (!song.playCount) weighted.push({ song, w: 1 });
	}
	const pool = weighted.length ? weighted : all.filter((s) => s.id !== exclude).map((song) => ({ song, w: 1 }));
	if (!pool.length) return all[0];
	// stabile Reihenfolge, damit derselbe Tag denselben Song liefert
	pool.sort((a, b) => (a.song.id < b.song.id ? -1 : 1));
	const total = pool.reduce((n, p) => n + p.w, 0);
	let r = seededRandom(`${date}#${rolls}`)() * total;
	for (const p of pool) {
		r -= p.w;
		if (r <= 0) return p.song;
	}
	return pool[pool.length - 1].song;
}
