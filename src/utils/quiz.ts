import { atomWithStorage } from "jotai/utils";
import { db } from "../db.ts";
import type { OnlineQuizTrack } from "../global";
import { type QuizSetup, type QuizTrack } from "./quiz-core.ts";
import { splitArtists } from "./stats.ts";

export * from "./quiz-core.ts";

// ---------------------------------------------------------------------------
// Einstellungen & Bestenliste
// ---------------------------------------------------------------------------

const opts = { getOnInit: true } as const;
/** Song-Quiz als dritter Knopf im Umschalter oben („Verse | Auto-Sync | Song-Quiz“) */
export const quizSwitchAtom = atomWithStorage("amll-clone.quiz.switch", true, undefined, opts);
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

