import {
	musicAlbumNameAtom,
	musicArtistsAtom,
	musicCoverAtom,
	musicDurationAtom,
	musicIdAtom,
	musicNameAtom,
	musicPlayingAtom,
	musicPlayingPositionAtom,
} from "@applemusic-like-lyrics/react-full";
import { atom, useAtomValue, useSetAtom, useStore } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { type FC, useEffect, useRef, useState } from "react";
import { db } from "../db.ts";
import type { DiscordStatus } from "../global";

const opts = { getOnInit: true } as const;
export const discordEnabledAtom = atomWithStorage("amll-clone.discord.enabled", false, undefined, opts);
export const discordClientIdAtom = atomWithStorage("amll-clone.discord.clientId", "", undefined, opts);
export const discordShowPausedAtom = atomWithStorage("amll-clone.discord.showPaused", false, undefined, opts);
export const discordShowCoverAtom = atomWithStorage("amll-clone.discord.showCover", true, undefined, opts);
export const discordStatusAtom = atom<DiscordStatus>({ connected: false, user: null });

/** Discord verlangt 2–128 Zeichen pro Textfeld */
const fit = (s: string) => {
	const t = (s || "").trim();
	if (!t) return undefined;
	return (t.length < 2 ? `${t} ` : t).slice(0, 128);
};

/** Ermittelt eine öffentliche Cover-URL für den aktuellen Song */
function useCoverUrl(enabled: boolean) {
	const musicId = useAtomValue(musicIdAtom);
	const cover = useAtomValue(musicCoverAtom);
	const name = useAtomValue(musicNameAtom);
	const artists = useAtomValue(musicArtistsAtom);
	const album = useAtomValue(musicAlbumNameAtom);
	const [url, setUrl] = useState<string | undefined>();

	useEffect(() => {
		if (!enabled) return;
		let canceled = false;
		setUrl(undefined);
		(async () => {
			// WS-Modus liefert oft direkt eine http-URL
			if (/^https?:\/\//.test(cover)) {
				setUrl(cover);
				return;
			}
			const song = musicId ? await db.songs.get(musicId) : undefined;
			if (song?.coverUrl !== undefined) {
				if (!canceled) setUrl(song.coverUrl || undefined);
				return;
			}
			if (!name) return;
			const found = await window.amll.cover
				.url({ title: name, artist: artists.map((a) => a.name).join("/"), album })
				.catch(() => null);
			if (canceled) return;
			setUrl(found ?? undefined);
			if (song && song.coverSource !== "generated" && song.coverSource !== "manual") {
				db.songs.update(song.id, { coverUrl: found ?? "" });
			}
		})();
		return () => {
			canceled = true;
		};
	}, [enabled, musicId, cover, name, artists, album]);

	return url;
}

/** „Hört …“-Status im Discord-Profil */
export const DiscordPresence: FC = () => {
	const store = useStore();
	const enabled = useAtomValue(discordEnabledAtom);
	const clientId = useAtomValue(discordClientIdAtom);
	const showPaused = useAtomValue(discordShowPausedAtom);
	const showCover = useAtomValue(discordShowCoverAtom);
	const setStatus = useSetAtom(discordStatusAtom);
	const name = useAtomValue(musicNameAtom);
	const artists = useAtomValue(musicArtistsAtom);
	const album = useAtomValue(musicAlbumNameAtom);
	const playing = useAtomValue(musicPlayingAtom);
	const duration = useAtomValue(musicDurationAtom);
	const active = enabled && /^\d{15,22}$/.test(clientId.trim());
	const coverUrl = useCoverUrl(active && showCover);
	const [seekTick, setSeekTick] = useState(0);
	const lastSent = useRef(0);
	const timer = useRef(0);

	useEffect(() => window.amll.discord.onStatus(setStatus), [setStatus]);

	useEffect(() => {
		window.amll.discord.configure(active ? clientId.trim() : "");
		if (active) window.amll.discord.status().then(setStatus);
	}, [active, clientId, setStatus]);

	// Spulen erkennen, damit die Restzeit in Discord stimmt
	useEffect(() => {
		if (!active || !playing) return;
		let expected = store.get(musicPlayingPositionAtom);
		let at = performance.now();
		const t = setInterval(() => {
			const pos = store.get(musicPlayingPositionAtom);
			const predicted = expected + (performance.now() - at);
			if (Math.abs(pos - predicted) > 2500) setSeekTick((v) => v + 1);
			expected = pos;
			at = performance.now();
		}, 2000);
		return () => clearInterval(t);
	}, [active, playing, store]);

	useEffect(() => {
		if (!active) return;
		const build = () => {
			const artistText = artists.map((a) => a.name).join(", ");
			if (!name || (!playing && !showPaused)) return null;
			const activity: Record<string, unknown> = {
				type: 2, // „Hört“
				status_display_type: 2, // in der Mitgliederliste den Songtitel zeigen
				details: fit(name),
				state: fit(playing ? artistText : `Pausiert · ${artistText}`),
				assets: {
					large_image: showCover ? coverUrl : undefined,
					large_text: fit(album || name),
				},
				instance: false,
			};
			if (playing && duration > 0) {
				const pos = store.get(musicPlayingPositionAtom);
				const start = Date.now() - pos;
				activity.timestamps = { start, end: start + duration };
			}
			return activity;
		};
		// Discord erlaubt nur wenige Aktualisierungen pro 20 s → bündeln
		const sendNow = () => {
			lastSent.current = Date.now();
			window.amll.discord.setActivity(build());
		};
		clearTimeout(timer.current);
		const wait = Math.max(0, 2000 - (Date.now() - lastSent.current));
		timer.current = window.setTimeout(sendNow, wait);
		return () => clearTimeout(timer.current);
	}, [active, name, artists, album, playing, duration, coverUrl, showPaused, showCover, seekTick, store]);

	useEffect(() => {
		if (!active) window.amll.discord.setActivity(null);
	}, [active]);

	return null;
};
