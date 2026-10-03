import { atom } from "jotai";
import { toast } from "react-toastify";
import { post } from "./api.ts";
import { haptic } from "./haptics.ts";
import { kvGet, kvSet } from "./mdb.ts";
import { player, queueAtom, queueIndexAtom } from "./player.ts";
import { connectionAtom, type MSong, mobileStore as store, songMapAtom } from "./store.ts";

/**
 * Daten, die der PC berechnet (Rückblick, Meilensteine, Song des Tages, Quiz-Songs)
 * und das Weiterhören zwischen PC und iPhone.
 */

export const callPc = <T>(method: string, body: Record<string, unknown> = {}) => post<T>(`/api/call/${method}`, body);

/** Vom PC holen; offline die zuletzt gespeicherte Antwort */
export async function cachedCall<T>(method: string, body: Record<string, unknown> = {}): Promise<T | null> {
	const key = `pc-${method}-${JSON.stringify(body)}`;
	if (store.get(connectionAtom) === "online") {
		try {
			const res = await callPc<T>(method, body);
			kvSet(key, res);
			return res;
		} catch {}
	}
	return (await kvGet<T>(key)) ?? null;
}

// ---------------------------------------------------------------------------
// Rückblick & Meilensteine
// ---------------------------------------------------------------------------

export interface PcStats {
	totalMinutes: number;
	plays: number;
	distinctSongs: number;
	distinctArtists: number;
	topSongs: { songId: string; name: string; artists: string; plays: number; minutes: number }[];
	topArtists: { name: string; plays: number; minutes: number; topSongId: string }[];
	topAlbum?: { name: string; artist: string; minutes: number; songId: string };
	byHour: number[];
	timeline: { key: string; label: string; minutes: number }[];
	busiestDay?: { date: string; minutes: number };
	streakDays: number;
}

export interface PcMilestone {
	id: string;
	icon: string;
	tiers: number[];
	value: number;
	subject?: string;
}

/** Höchste erreichte Stufe und nächstes Ziel (wie am PC) */
export function tierInfo(g: PcMilestone) {
	const reached = g.tiers.filter((t) => g.value >= t);
	const next = g.tiers.find((t) => g.value < t);
	const prev = reached[reached.length - 1] ?? 0;
	return { reached, current: reached.length ? prev : null, next: next ?? null, progress: next ? Math.min(1, (g.value - prev) / (next - prev)) : 1 };
}

const nf = new Intl.NumberFormat("de-DE");

/** Titel der Gruppe und Text einer Stufe (wie am PC) */
export const MILESTONE_TITLE: Record<string, string> = {
	hours: "Hörzeit",
	artist: "Lieblingskünstler",
	streak: "Serie",
	plays: "Wiedergaben",
	songs: "Vielfalt",
	loop: "Dauerschleife",
	favorites: "Sammler",
	night: "Nachteule",
	explorer: "Entdecker",
};

export function milestoneLabel(id: string, n: number, subject?: string) {
	const s = subject ?? "";
	switch (id) {
		case "hours":
			return n === 1 ? "Deine erste Stunde Musik" : `${nf.format(n)} Stunden Musik`;
		case "artist":
			return `${nf.format(n)} Stunden ${s}`;
		case "streak":
			return `${n} Tage am Stück Musik gehört`;
		case "plays":
			return `${nf.format(n)} Wiedergaben`;
		case "songs":
			return `${nf.format(n)} verschiedene Songs gehört`;
		case "loop":
			return `„${s}“ ${n}× gehört`;
		case "favorites":
			return `${n} Lieblingssongs`;
		case "night":
			return n === 1 ? "Eine Stunde Musik nach Mitternacht" : `${n} Stunden Musik nach Mitternacht`;
		case "explorer":
			return `${n} % deiner Bibliothek gehört`;
	}
	return String(n);
}

export function milestoneValue(id: string, v: number) {
	if (id === "hours" || id === "artist" || id === "night") return `${nf.format(Math.floor(v * 10) / 10)} Std.`;
	if (id === "explorer") return `${Math.floor(v)} %`;
	return nf.format(Math.floor(v));
}

// ---------------------------------------------------------------------------
// Song des Tages
// ---------------------------------------------------------------------------

export interface SongOfDay {
	songId: string;
	date: string;
	reason: "never" | "favorite" | "forgotten" | "random";
	days: number;
}

export const songOfDayAtom = atom<SongOfDay | null>(null);

export async function loadSongOfDay() {
	const res = await cachedCall<SongOfDay>("songOfDay");
	if (res) store.set(songOfDayAtom, res);
}

export const reasonText = (s: SongOfDay) =>
	s.reason === "never"
		? "Noch nie gehört"
		: s.reason === "favorite"
			? `Lieblingssong · seit ${s.days} Tagen nicht gehört`
			: s.reason === "forgotten"
				? `Seit ${s.days} Tagen nicht gehört`
				: "Zufällig für dich ausgewählt";

// ---------------------------------------------------------------------------
// Am anderen Gerät weiterhören
// ---------------------------------------------------------------------------

export interface PcNow {
	songId: string | null;
	position: number;
	playing: boolean;
	ids: string[];
	index: number;
}

/** Was gerade am PC läuft (für den Hinweis auf der Startseite) */
export const pcNowAtom = atom<PcNow | null>(null);
/** Hinweis wurde für diesen Song weggetippt */
export const pcNowDismissedAtom = atom<string | null>(null);

export async function refreshPcNow() {
	if (store.get(connectionAtom) !== "online") {
		store.set(pcNowAtom, null);
		return;
	}
	try {
		store.set(pcNowAtom, await callPc<PcNow>("nowPlaying"));
	} catch {
		store.set(pcNowAtom, null);
	}
}

/** PC pausieren und hier an derselben Stelle weiterspielen */
export async function continueFromPc() {
	const now = await callPc<PcNow>("nowPlaying").catch(() => null);
	if (!now?.songId) {
		toast.info("Am PC läuft gerade nichts.");
		return;
	}
	const map = store.get(songMapAtom);
	const songs = now.ids.map((id) => map.get(id)).filter((s): s is MSong => !!s);
	const index = Math.max(0, songs.findIndex((s) => s.id === now.songId));
	if (!songs.length) return;
	await callPc("control", { action: "pause" }).catch(() => {});
	player.playList(songs, index);
	if (now.position > 1) setTimeout(() => player.seek(now.position), 700);
	store.set(pcNowAtom, { ...now, playing: false });
	haptic("success");
	toast.success(`Läuft jetzt hier: ${map.get(now.songId)?.name ?? ""}`, { autoClose: 1800 });
}

/** Hier pausieren und am PC an derselben Stelle weiterspielen */
export async function sendToPc() {
	const queue = store.get(queueAtom);
	const index = store.get(queueIndexAtom);
	if (index < 0 || !queue[index]) return;
	try {
		await callPc("control", { action: "play", ids: queue.map((s) => s.id), index, position: player.currentTime });
		player.pause();
		haptic("success");
		toast.success("Läuft jetzt am PC", { autoClose: 1800 });
	} catch {
		toast.error("PC nicht erreichbar");
	}
}
