import { atomWithStorage } from "jotai/utils";
import { db } from "../db.ts";
import { splitArtists } from "./stats.ts";

const opts = { getOnInit: true } as const;
export const milestonesEnabledAtom = atomWithStorage("amll-clone.milestones.enabled", true, undefined, opts);
export const milestoneToastsAtom = atomWithStorage("amll-clone.milestones.notify", true, undefined, opts);
/** Erreichte Meilensteine: id → Zeitpunkt + Beschriftung zum Zeitpunkt des Erreichens */
export const achievedMilestonesAtom = atomWithStorage<Record<string, { at: number; label: string }>>(
	"amll-clone.milestones.achieved",
	{},
	undefined,
	opts,
);

export type MilestoneGroupId = "hours" | "artist" | "streak" | "plays" | "songs" | "loop" | "favorites" | "night" | "explorer";

export interface MilestoneGroup {
	id: MilestoneGroupId;
	icon: string;
	tiers: number[];
	value: number;
	/** z. B. Künstlername oder Songtitel, der zum Wert gehört */
	subject?: string;
}

export const MILESTONE_TIERS: Record<MilestoneGroupId, { icon: string; tiers: number[] }> = {
	hours: { icon: "🎧", tiers: [1, 10, 50, 100, 250, 500, 1000] },
	artist: { icon: "🎤", tiers: [10, 50, 100, 250, 500] },
	streak: { icon: "🔥", tiers: [3, 7, 14, 30, 100, 365] },
	plays: { icon: "▶️", tiers: [100, 500, 1000, 5000, 10000] },
	songs: { icon: "🎵", tiers: [50, 100, 250, 500, 1000] },
	loop: { icon: "🔁", tiers: [10, 25, 50, 100] },
	favorites: { icon: "❤️", tiers: [10, 25, 50, 100] },
	night: { icon: "🌙", tiers: [1, 10, 50] },
	explorer: { icon: "🧭", tiers: [25, 50, 75, 100] },
};

const DAY = 24 * 60 * 60 * 1000;

/** Aktueller Stand aller Meilenstein-Gruppen (über den gesamten Hörverlauf) */
export async function computeMilestones(): Promise<MilestoneGroup[]> {
	// Songs nur zählen (über Indizes), nicht komplett laden
	const [plays, songCount, played, favorites] = await Promise.all([
		db.plays.toArray(),
		db.songs.count(),
		db.songs.where("playCount").above(0).count(),
		db.songs.where("favoritedAt").above(0).count(),
	]);
	let seconds = 0;
	let nightSeconds = 0;
	let counted = 0;
	const artistSeconds = new Map<string, { name: string; s: number }>();
	const songPlays = new Map<string, { name: string; n: number }>();
	const days = new Set<number>();
	const heard = new Set<string>();

	for (const p of plays) {
		seconds += p.listened;
		const hour = new Date(p.time).getHours();
		if (hour < 5) nightSeconds += p.listened;
		for (const a of splitArtists(p.songArtists)) {
			const e = artistSeconds.get(a.toLowerCase()) ?? { name: a, s: 0 };
			e.s += p.listened;
			artistSeconds.set(a.toLowerCase(), e);
		}
		if (p.counted) {
			counted++;
			heard.add(p.songId);
			const e = songPlays.get(p.songId) ?? { name: p.songName, n: 0 };
			e.n++;
			songPlays.set(p.songId, e);
		}
		if (p.listened >= 30) {
			const d = new Date(p.time);
			days.add(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime());
		}
	}

	// längste Serie aufeinanderfolgender Tage
	let best = 0;
	let run = 0;
	let prev = 0;
	for (const d of [...days].sort((a, b) => a - b)) {
		run = prev && Math.round((d - prev) / DAY) === 1 ? run + 1 : 1;
		best = Math.max(best, run);
		prev = d;
	}

	const topArtist = [...artistSeconds.values()].sort((a, b) => b.s - a.s)[0];
	const topSong = [...songPlays.values()].sort((a, b) => b.n - a.n)[0];

	const groups: MilestoneGroup[] = [
		{ id: "hours", ...MILESTONE_TIERS.hours, value: seconds / 3600 },
		{ id: "artist", ...MILESTONE_TIERS.artist, value: (topArtist?.s ?? 0) / 3600, subject: topArtist?.name },
		{ id: "streak", ...MILESTONE_TIERS.streak, value: best },
		{ id: "plays", ...MILESTONE_TIERS.plays, value: counted },
		{ id: "songs", ...MILESTONE_TIERS.songs, value: heard.size },
		{ id: "loop", ...MILESTONE_TIERS.loop, value: topSong?.n ?? 0, subject: topSong?.name },
		{ id: "favorites", ...MILESTONE_TIERS.favorites, value: favorites },
		{ id: "night", ...MILESTONE_TIERS.night, value: nightSeconds / 3600 },
	];
	// Entdecker erst ab einer sinnvollen Bibliotheksgröße
	if (songCount >= 20) groups.push({ id: "explorer", ...MILESTONE_TIERS.explorer, value: (played / songCount) * 100 });
	return groups;
}

/** Kurzer „Fingerabdruck“ der Hördaten – ändert er sich nicht, muss nichts neu berechnet werden */
export async function milestoneSignature(): Promise<string> {
	const [plays, last, favorites, songs] = await Promise.all([
		db.plays.count(),
		db.plays.orderBy("time").last(),
		db.songs.where("favoritedAt").above(0).count(),
		db.songs.count(),
	]);
	return `${plays}|${last?.id}|${last?.listened}|${favorites}|${songs}`;
}

export const milestoneId = (group: MilestoneGroupId, tier: number) => `${group}-${tier}`;

/** Höchste erreichte Stufe und nächstes Ziel */
export function tierInfo(g: MilestoneGroup) {
	const reached = g.tiers.filter((t) => g.value >= t);
	const next = g.tiers.find((t) => g.value < t);
	const prevTier = reached[reached.length - 1] ?? 0;
	return {
		reached,
		current: reached.length ? prevTier : null,
		next: next ?? null,
		progress: next ? Math.min(1, (g.value - prevTier) / (next - prevTier)) : 1,
	};
}
