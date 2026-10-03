import { musicDurationAtom, musicIdAtom, musicPlayingAtom } from "@applemusic-like-lyrics/react-full";
import { useStore } from "jotai";
import { type FC, useEffect } from "react";
import { audioEngine } from "../audio/engine.ts";
import { db } from "../db.ts";

interface Session {
	songId: string;
	start: number;
	listened: number;
	recordId?: number;
	counted: boolean;
	lastSaved: number;
}

/**
 * Schreibt den Hörverlauf für Statistik, Jahresrückblick und intelligente Playlists.
 * Gezählt wird wie bei Last.fm: mindestens die Hälfte des Songs oder 4 Minuten gehört.
 */
export const PlayTracker: FC = () => {
	const store = useStore();

	useEffect(() => {
		let session: Session | null = null;
		let lastTick = performance.now();
		let lastPos = 0;

		const save = async (s: Session) => {
			if (s.listened < 10 && !s.recordId) return;
			const song = await db.songs.get(s.songId);
			if (!song) return;
			const listened = Math.round(s.listened);
			if (s.recordId) {
				await db.plays.update(s.recordId, { listened, counted: s.counted });
			} else {
				s.recordId = (await db.plays.add({
					songId: s.songId,
					time: s.start,
					listened,
					counted: s.counted,
					songName: song.songName,
					songArtists: song.songArtists,
					songAlbum: song.songAlbum,
				} as never)) as number;
			}
			s.lastSaved = s.listened;
		};

		const markCounted = async (s: Session) => {
			s.counted = true;
			await save(s);
			await db.songs
				.where("id")
				.equals(s.songId)
				.modify((song) => {
					song.playCount = (song.playCount ?? 0) + 1;
					song.lastPlayed = Date.now();
				});
		};

		const tick = () => {
			const now = performance.now();
			const delta = Math.min(5, (now - lastTick) / 1000);
			lastTick = now;
			const id = store.get(musicIdAtom);
			if (!id || !audioEngine.hasSource) return;
			// Song wurde neu gestartet (z. B. Wiederholen) → neue Wiedergabe beginnen
			const pos = audioEngine.position;
			const restarted = session?.songId === id && pos < 5 && lastPos > 20;
			lastPos = pos;
			if (!session || session.songId !== id || restarted) {
				if (session) save(session);
				session = { songId: id, start: Date.now(), listened: 0, counted: false, lastSaved: 0 };
			}
			if (!store.get(musicPlayingAtom)) return;
			session.listened += delta;
			const duration = store.get(musicDurationAtom) / 1000;
			const threshold = duration > 30 ? Math.min(duration / 2, 240) : Number.POSITIVE_INFINITY;
			if (!session.counted && session.listened >= threshold) {
				markCounted(session);
			} else if (session.listened - session.lastSaved >= 15) {
				save(session);
			}
		};

		const timer = setInterval(tick, 1000);
		const onUnload = () => session && save(session);
		window.addEventListener("beforeunload", onUnload);
		return () => {
			clearInterval(timer);
			window.removeEventListener("beforeunload", onUnload);
			if (session) save(session);
		};
	}, [store]);

	return null;
};
