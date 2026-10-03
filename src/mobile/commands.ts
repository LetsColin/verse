import { toast } from "react-toastify";
import { matchScore } from "../utils/search.ts";
import { haptic } from "./haptics.ts";
import { isRealApp, VerseNative } from "./native.ts";
import { player } from "./player.ts";
import { libraryAtom, type MSong, mobileStore as store } from "./store.ts";

/**
 * Siri & Kurzbefehle: Die App-Intents (VerseLive.swift) legen Befehle ab,
 * hier werden sie ausgeführt, sobald die Bibliothek bereitsteht.
 */

type Command = { action?: string; query?: string };

const best = <T>(items: T[], text: (t: T) => string, query: string) =>
	items
		.map((x) => ({ x, s: matchScore(text(x), query) }))
		.filter((r) => r.s > 0)
		.sort((a, b) => b.s - a.s)[0]?.x;

function run(c: Command) {
	const lib = store.get(libraryAtom);
	if (!lib) return false;
	const q = (c.query ?? "").trim();
	switch (c.action) {
		case "favorites": {
			const favs = lib.songs.filter((s) => s.fav).sort((a, b) => b.fav - a.fav);
			if (!favs.length) toast.info("Du hast noch keine Lieblingssongs.");
			else player.playList(favs, 0);
			break;
		}
		case "shuffle":
			player.playList(lib.songs, Math.floor(Math.random() * lib.songs.length), true);
			break;
		case "song": {
			const song = best<MSong>(lib.songs, (s) => `${s.name} ${s.artists}`, q);
			if (song) player.playList([song], 0);
			else toast.info(`„${q}“ nicht gefunden`);
			break;
		}
		case "playlist": {
			const pl = best(lib.playlists, (p) => p.name, q);
			const map = new Map(lib.songs.map((s) => [s.id, s]));
			const songs = pl?.songIds.map((id) => map.get(id)).filter((s): s is MSong => !!s) ?? [];
			if (songs.length) player.playList(songs, 0);
			else toast.info(`Playlist „${q}“ nicht gefunden`);
			break;
		}
		default:
			return true;
	}
	haptic("success");
	return true;
}

let waiting: Command[] = [];

async function pull() {
	const { commands } = await VerseNative.takeCommands().catch(() => ({ commands: [] as Command[] }));
	waiting.push(...commands);
	waiting = waiting.filter((c) => !run(c));
}

export function initCommands() {
	if (!isRealApp) return;
	VerseNative.addListener("command", () => pull());
	// Bibliothek kam erst später → wartende Befehle jetzt ausführen
	store.sub(libraryAtom, () => {
		if (waiting.length) waiting = waiting.filter((c) => !run(c));
	});
	pull();
}
