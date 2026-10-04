import { atomWithStorage } from "jotai/utils";
import { db, type Song } from "../db.ts";
import { computeStats, type StatsRange } from "./stats.ts";
import { parseVersion, versionKey } from "./versions-core.ts";
import { listenerOf, type WrappedData } from "./wrapped-core.ts";

const opts = { getOnInit: true } as const;
/** Versionen (OG, V2, Snippet …) in Songlisten zusammenfassen */
export const groupVersionsAtom = atomWithStorage("amll-clone.groupVersions", true, undefined, opts);
/** Ära & Leak-Infos in Listen und Songinfos anzeigen */
export const eraInfoAtom = atomWithStorage("amll-clone.eraInfo", true, undefined, opts);

const DAY = 86_400_000;

/** Zeiträume für die Story (am iPhone per Name) */
export function wrappedRange(kind: string): StatsRange & { label: string } {
	const now = new Date();
	if (kind === "month") {
		const from = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
		return { id: "month", label: now.toLocaleDateString("de-DE", { month: "long", year: "numeric" }), from, to: now.getTime() + DAY, bucket: "day" };
	}
	if (kind === "lastMonth") {
		const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
		const to = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
		return { id: "lastMonth", label: from.toLocaleDateString("de-DE", { month: "long", year: "numeric" }), from: from.getTime(), to, bucket: "day" };
	}
	if (kind === "all") return { id: "all", label: "Gesamt", from: 0, to: now.getTime() + DAY, bucket: "month" };
	const year = /^\d{4}$/.test(kind) ? Number(kind) : now.getFullYear();
	return { id: String(year), label: String(year), from: new Date(year, 0, 1).getTime(), to: new Date(year + 1, 0, 1).getTime(), bucket: "month" };
}

/** Alles für die Rückblick-Story eines Zeitraums */
export async function computeWrapped(range: StatsRange, label: string): Promise<WrappedData> {
	const stats = await computeStats(range, "de-DE");
	const plays = await db.plays.where("time").between(range.from, range.to, true, false).toArray();
	const ids = [...new Set(plays.map((p) => p.songId))];
	const songs = new Map((await db.songs.bulkGet(ids)).filter((s): s is Song => !!s).map((s) => [s.id, s]));

	// Neu entdeckt: vorher nie gehört
	let newSongs = 0;
	if (range.from > 0) {
		const before = new Set<string>();
		await db.plays.where("time").below(range.from).each((p) => {
			before.add(p.songId);
		});
		newSongs = ids.filter((id) => !before.has(id)).length;
	}

	// Ären nach Hörzeit
	const eras = new Map<string, { minutes: number; songs: Map<string, number> }>();
	let eraMinutes = 0;
	// Songfamilien (alle Versionen eines Songs)
	const families = new Map<string, { name: string; ids: Set<string>; minutes: number; best: Map<string, number> }>();
	for (const p of plays) {
		const m = p.listened / 60;
		const song = songs.get(p.songId);
		const era = song?.era?.trim();
		if (era) {
			const e = eras.get(era) ?? { minutes: 0, songs: new Map() };
			e.minutes += m;
			e.songs.set(p.songId, (e.songs.get(p.songId) ?? 0) + m);
			eras.set(era, e);
			eraMinutes += m;
		}
		const name = song?.songName ?? p.songName;
		const key = versionKey(name, song?.songArtists ?? p.songArtists);
		const f = families.get(key) ?? { name: parseVersion(name).base, ids: new Set(), minutes: 0, best: new Map() };
		f.ids.add(p.songId);
		f.minutes += m;
		f.best.set(p.songId, (f.best.get(p.songId) ?? 0) + m);
		families.set(key, f);
	}
	const topOf = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
	const topEras = [...eras.entries()]
		.sort((a, b) => b[1].minutes - a[1].minutes)
		.slice(0, 5)
		.map(([era, e]) => ({ era, minutes: e.minutes, share: eraMinutes ? e.minutes / eraMinutes : 0, songId: topOf(e.songs) }));
	const fam = [...families.values()].sort((a, b) => b.ids.size - a.ids.size || b.minutes - a.minutes)[0];

	const months = range.bucket === "month" ? stats.timeline.filter((t) => t.minutes > 0).sort((a, b) => b.minutes - a.minutes) : [];
	const peakHour = stats.byHour.indexOf(Math.max(...stats.byHour));

	return {
		periodLabel: label,
		totalMinutes: stats.totalMinutes,
		plays: stats.plays,
		distinctSongs: stats.distinctSongs,
		newSongs,
		topSongs: stats.topSongs.slice(0, 5).map((s) => ({ songId: s.songId, name: s.name, artists: s.artists, plays: s.plays, minutes: s.minutes })),
		topArtists: stats.topArtists.slice(0, 5).map((a) => ({ name: a.name, minutes: a.minutes, songId: a.topSongId })),
		topEras,
		versionFamily: fam && fam.ids.size > 1 ? { name: fam.name, versions: fam.ids.size, minutes: fam.minutes, songId: topOf(fam.best) } : undefined,
		peakHour: Math.max(0, peakHour),
		listener: listenerOf(stats.byHour),
		streakDays: stats.streakDays,
		busiestDay: stats.busiestDay,
		topMonth:
			months.length > 1
				? {
						label: new Date(`${months[0].key}-01T12:00:00`).toLocaleDateString("de-DE", { month: "long", year: "numeric" }),
						minutes: months[0].minutes,
					}
				: undefined,
	};
}
