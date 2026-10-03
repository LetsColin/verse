import { atomWithStorage } from "jotai/utils";
import { db } from "../db.ts";
import type { OnlineQuizTrack } from "../global";
import { splitArtists } from "./stats.ts";

// ---------------------------------------------------------------------------
// Einstellungen & Bestenliste
// ---------------------------------------------------------------------------

const opts = { getOnInit: true } as const;
export const quizTileEnabledAtom = atomWithStorage("amll-clone.quiz.tile", true, undefined, opts);
export const quizSetupAtom = atomWithStorage<QuizSetup>(
	"amll-clone.quiz.setup",
	{ source: "library", genre: 116, artist: "", related: false, difficulty: "medium", rounds: 10 },
	undefined,
	opts,
);
export interface HighscoreEntry {
	score: number;
	correct: number;
	rounds: number;
	at: number;
}
export const quizHighscoresAtom = atomWithStorage<Record<string, HighscoreEntry>>("amll-clone.quiz.highscores", {}, undefined, opts);

// ---------------------------------------------------------------------------
// Typen
// ---------------------------------------------------------------------------

export type QuizSourceKind = "library" | "favorites" | "chart" | "genre" | "artist" | "mix";
export type Difficulty = "easy" | "medium" | "hard" | "extreme";

export interface QuizSetup {
	source: QuizSourceKind;
	genre: number;
	artist: string;
	related: boolean;
	difficulty: Difficulty;
	rounds: number;
}

/** Ein Song im Quiz – aus der Bibliothek oder aus dem Internet */
export interface QuizTrack {
	id: string;
	title: string;
	artist: string;
	album: string;
	/** Bibliothek: Dateipfad; online: Vorschau-URL */
	filePath?: string;
	preview?: string;
	link?: string;
	coverBlob?: Blob;
	coverUrl?: string;
	/** Sekunden */
	duration: number;
	online: boolean;
}

export interface DifficultyConfig {
	/** Länge des Ausschnitts in Sekunden */
	snippet: number;
	/** Anzahl Antwortmöglichkeiten; 0 = Titel eintippen */
	choices: number;
	/** Bedenkzeit in Sekunden */
	time: number;
	/** Wie oft der Ausschnitt nochmal abgespielt werden darf */
	replays: number;
	/** „Mehr hören“ (verlängert den Ausschnitt, kostet Punkte) */
	extends: number;
	/** 50:50-Joker pro Spiel */
	jokers: number;
	/** Verschwommenes Cover als Hinweis */
	blurHint: boolean;
	/** Falsche Antworten möglichst vom selben Künstler */
	sameArtist: boolean;
	multiplier: number;
	icon: string;
	color: string;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyConfig> = {
	easy: { snippet: 8, choices: 4, time: 20, replays: 99, extends: 3, jokers: 2, blurHint: true, sameArtist: false, multiplier: 1, icon: "🟢", color: "green" },
	medium: { snippet: 4, choices: 4, time: 15, replays: 2, extends: 2, jokers: 1, blurHint: false, sameArtist: false, multiplier: 2, icon: "🟡", color: "amber" },
	hard: { snippet: 2, choices: 6, time: 12, replays: 1, extends: 1, jokers: 0, blurHint: false, sameArtist: true, multiplier: 3, icon: "🔴", color: "red" },
	extreme: { snippet: 1, choices: 0, time: 20, replays: 0, extends: 1, jokers: 0, blurHint: false, sameArtist: true, multiplier: 5, icon: "💀", color: "purple" },
};

export const QUIZ_GENRES: { id: number; name: string }[] = [
	{ id: 116, name: "Rap/Hip-Hop" },
	{ id: 132, name: "Pop" },
	{ id: 165, name: "R&B" },
	{ id: 152, name: "Rock" },
	{ id: 113, name: "Dance" },
	{ id: 106, name: "Electro" },
	{ id: 85, name: "Alternative" },
	{ id: 459, name: "Deutsche Musik" },
	{ id: 197, name: "Latin" },
	{ id: 464, name: "Heavy Metal" },
];

export const highscoreKey = (s: QuizSetup) => {
	const src = s.source === "genre" ? `genre:${s.genre}` : s.source === "artist" ? `artist:${s.artist.trim().toLowerCase()}${s.related ? "+" : ""}` : s.source;
	return `${src}|${s.difficulty}|${s.rounds}`;
};

// ---------------------------------------------------------------------------
// Titel vergleichen
// ---------------------------------------------------------------------------

/** „Lucid Dreams (OG) [feat. X] - Remastered“ → „lucid dreams“ */
export function normalizeTitle(s: string): string {
	return s
		.toLowerCase()
		.replace(/\(.*?\)|\[.*?\]|\{.*?\}/g, " ")
		.replace(/\s(feat|ft|prod|with)\.?\s.*$/i, " ")
		.replace(/\s[-–—]\s.*$/, " ")
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/&/g, " and ")
		.replace(/[^a-z0-9äöüß ]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function levenshtein(a: string, b: string): number {
	const row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		let prev = row[0];
		row[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const tmp = row[j];
			row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = tmp;
		}
	}
	return row[b.length];
}

/** Eingetippte Antwort prüfen (kleine Tippfehler werden verziehen) */
export function isTypedAnswerCorrect(input: string, title: string): boolean {
	const a = normalizeTitle(input);
	const b = normalizeTitle(title);
	if (!a || !b) return false;
	if (a === b) return true;
	const dist = levenshtein(a, b);
	if (1 - dist / Math.max(a.length, b.length) >= 0.8) return true;
	// ohne Leerzeichen („luciddreams“) oder deutlich mehr als die Hälfte am Stück
	if (a.replace(/ /g, "") === b.replace(/ /g, "")) return true;
	return a.length >= 6 && b.startsWith(a) && a.length / b.length >= 0.6;
}

// ---------------------------------------------------------------------------
// Songs laden
// ---------------------------------------------------------------------------

const fromOnline = (t: OnlineQuizTrack): QuizTrack => ({
	id: t.id,
	title: t.title,
	artist: t.artist,
	album: t.album,
	preview: t.preview,
	link: t.link,
	coverUrl: t.cover,
	duration: 30,
	online: true,
});

async function libraryTracks(onlyFavorites: boolean): Promise<QuizTrack[]> {
	const songs = onlyFavorites ? await db.songs.where("favoritedAt").above(0).toArray() : await db.songs.toArray();
	return songs
		.filter((s) => s.duration >= 15 && s.songName)
		.map((s) => ({
			id: s.id,
			title: s.songName,
			artist: s.songArtists,
			album: s.songAlbum,
			filePath: s.filePath,
			coverBlob: s.coverIsVideo ? undefined : s.cover,
			duration: s.duration,
			online: false,
		}));
}

/** Häufigster Künstler der Bibliothek (Vorschlag für den Künstler-Modus) */
export async function topLibraryArtist(): Promise<string> {
	const counts = new Map<string, number>();
	await db.songs.each((s) => {
		const a = splitArtists(s.songArtists)[0];
		if (a) counts.set(a, (counts.get(a) ?? 0) + 1 + (s.playCount ?? 0));
	});
	return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

export async function loadPool(setup: QuizSetup): Promise<QuizTrack[]> {
	switch (setup.source) {
		case "library":
			return libraryTracks(false);
		case "favorites":
			return libraryTracks(true);
		case "chart":
			return (await window.amll.quiz.tracks({ kind: "chart", genre: 0 })).map(fromOnline);
		case "genre":
			return (await window.amll.quiz.tracks({ kind: "chart", genre: setup.genre })).map(fromOnline);
		case "artist":
			return (await window.amll.quiz.tracks({ kind: "artist", name: setup.artist.trim(), related: setup.related })).map(fromOnline);
		case "mix": {
			const lib = await libraryTracks(false);
			const artist = await topLibraryArtist();
			const online = await Promise.all([
				window.amll.quiz.tracks({ kind: "chart", genre: 0 }).catch(() => []),
				artist ? window.amll.quiz.tracks({ kind: "artist", name: artist, related: true }).catch(() => []) : Promise.resolve([]),
			]);
			return [...lib, ...online.flat().map(fromOnline)];
		}
	}
}

// ---------------------------------------------------------------------------
// Runden bauen
// ---------------------------------------------------------------------------

export interface QuizRound {
	track: QuizTrack;
	/** Antwortmöglichkeiten (inkl. richtiger), leer im Eintipp-Modus */
	options: QuizTrack[];
	/** Startpunkt des Ausschnitts in Sekunden */
	start: number;
}

function shuffle<T>(list: T[]): T[] {
	const a = [...list];
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

const mainArtist = (t: QuizTrack) => (splitArtists(t.artist)[0] ?? t.artist).toLowerCase();

/** Wie viele unterschiedliche Titel stecken im Pool? */
export function distinctTitles(pool: QuizTrack[]) {
	return new Set(pool.map((t) => normalizeTitle(t.title))).size;
}

export function buildRounds(pool: QuizTrack[], difficulty: Difficulty, count: number): QuizRound[] {
	const cfg = DIFFICULTIES[difficulty];
	// gleiche Titel (OG/V2/Remaster …) nur einmal
	const byTitle = new Map<string, QuizTrack>();
	for (const t of shuffle(pool)) {
		const key = normalizeTitle(t.title);
		if (key && !byTitle.has(key)) byTitle.set(key, t);
	}
	const unique = [...byTitle.values()];
	const picks = unique.slice(0, count);
	return picks.map((track) => {
		let options: QuizTrack[] = [];
		if (cfg.choices > 0) {
			const others = unique.filter((t) => t !== track);
			const same = cfg.sameArtist ? shuffle(others.filter((t) => mainArtist(t) === mainArtist(track))) : [];
			const rest = shuffle(others.filter((t) => !same.includes(t)));
			options = shuffle([track, ...[...same, ...rest].slice(0, cfg.choices - 1)]);
		}
		// Ausschnitt: leicht = eher Mitte (Refrain), sonst irgendwo
		const len = cfg.snippet + cfg.extends * 2 + 1;
		const d = Math.max(len, track.duration);
		let from: number;
		let to: number;
		if (track.online) {
			from = 0;
			to = Math.max(0, d - len);
		} else if (difficulty === "easy") {
			from = d * 0.25;
			to = d * 0.6;
		} else {
			from = d * 0.08;
			to = d * 0.85 - len;
		}
		const start = Math.max(0, from + Math.random() * Math.max(0, to - from));
		return { track, options, start };
	});
}

/** Punkte einer Runde: Basis × Schwierigkeit + Zeitbonus, Abzug für Hilfen, Bonus für Serien */
export function roundScore(difficulty: Difficulty, timeLeftFraction: number, extendsUsed: number, streak: number) {
	const cfg = DIFFICULTIES[difficulty];
	const base = 100 + Math.round(100 * Math.max(0, timeLeftFraction));
	const help = Math.max(0.2, 1 - extendsUsed * 0.25);
	const streakMult = streak >= 5 ? 2 : streak >= 3 ? 1.5 : 1;
	return Math.round(base * cfg.multiplier * help * streakMult);
}

export function grade(correct: number, rounds: number): { letter: string; color: string } {
	const r = rounds ? correct / rounds : 0;
	if (r >= 0.95) return { letter: "S", color: "#f5c542" };
	if (r >= 0.8) return { letter: "A", color: "#30c56b" };
	if (r >= 0.6) return { letter: "B", color: "#3a8bfd" };
	if (r >= 0.4) return { letter: "C", color: "#f08c2e" };
	return { letter: "D", color: "#e5484d" };
}
