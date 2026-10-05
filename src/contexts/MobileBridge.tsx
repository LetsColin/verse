import { musicPlayingAtom } from "@applemusic-like-lyrics/react-full";
import { useAtom, useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { atom } from "jotai";
import { type FC, useEffect } from "react";
import { audioEngine } from "../audio/engine.ts";
import { db, type PlayRecord, type Song } from "../db.ts";
import type { MobileServerStatus } from "../global";
import { queueCurrentIndexAtom, queuePlaylistAtom } from "../states/appAtoms.ts";
import { appStore, queueManager } from "../store.ts";
import { computeMilestones } from "../utils/milestones.ts";
import { loadPool, type QuizSetup } from "../utils/quiz.ts";
import { pickSongOfDay, reasonOf, todayKey } from "../utils/song-of-day.ts";
import { computeStats } from "../utils/stats.ts";
import { normalizeDate } from "../utils/eras-core.ts";
import { parseLyric } from "../utils/lyric.ts";
import { asPhoneImportAtom } from "../autosync/state.ts";
import { computeWrapped, wrappedRange } from "../utils/wrapped.ts";

const opts = { getOnInit: true } as const;
/** Handy-Zugang (Server für die iPhone-App) */
export const mobileEnabledAtom = atomWithStorage("amll-clone.mobile.enabled", false, undefined, opts);
export const mobilePortAtom = atomWithStorage("amll-clone.mobile.port", 47800, undefined, opts);
/** Geheimer Kopplungs-Code (steckt im QR-Code) */
export const mobileTokenAtom = atomWithStorage("amll-clone.mobile.token", "", undefined, opts);
export const mobileStatusAtom = atom<MobileServerStatus & { error?: string }>({ running: false, clients: 0, lanAddresses: [] });

export function newToken() {
	const bytes = crypto.getRandomValues(new Uint8Array(24));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Version eines Covers (ändert sich, wenn das Cover ersetzt wird → Handy lädt es neu) */
const coverVersion = (blob?: Blob, source?: string) => (blob ? `${source ?? "f"}${blob.size}` : "");

async function resizeImage(blob: Blob, size: number): Promise<{ data: Uint8Array; type: string } | null> {
	try {
		const bmp = await createImageBitmap(blob);
		const scale = Math.min(1, size / Math.max(bmp.width, bmp.height));
		const w = Math.max(1, Math.round(bmp.width * scale));
		const h = Math.max(1, Math.round(bmp.height * scale));
		const canvas = new OffscreenCanvas(w, h);
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(bmp, 0, 0, w, h);
		bmp.close();
		const out = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.86 });
		return { data: new Uint8Array(await out.arrayBuffer()), type: "image/jpeg" };
	} catch {
		return null;
	}
}

type Handler = (params: Record<string, unknown>) => Promise<unknown>;

const handlers: Record<string, Handler> = {
	async library() {
		const [songs, playlists] = await Promise.all([db.songs.toArray(), db.playlists.toArray()]);
		return {
			version: Date.now(),
			songs: songs.map((s) => ({
				id: s.id,
				filePath: s.filePath,
				name: s.songName,
				artists: s.songArtists,
				album: s.songAlbum,
				duration: s.duration,
				coverV: s.coverIsVideo ? "" : coverVersion(s.cover, s.coverSource),
				fav: s.favoritedAt ?? 0,
				playCount: s.playCount ?? 0,
				lastPlayed: s.lastPlayed ?? 0,
				addTime: s.addTime ?? 0,
				lyric: !!s.lyric && s.lyricFormat !== "none",
				lossless: !!s.quality?.lossless,
				...(s.era ? { era: s.era } : {}),
				...(s.recordedAt ? { rec: s.recordedAt } : {}),
				...(s.leakedAt ? { leak: s.leakedAt } : {}),
			})),
			playlists: playlists.map((p) => ({
				id: p.id,
				name: p.name,
				songIds: p.songIds,
				updateTime: p.updateTime,
				coverV: p.playlistCover ? `c${p.playlistCover.size}` : "",
			})),
		};
	},
	async cover({ id, size }) {
		const song = await db.songs.get(String(id));
		if (!song?.cover || song.coverIsVideo) return null;
		return resizeImage(song.cover, Number(size) || 600);
	},
	async playlistCover({ id }) {
		const pl = await db.playlists.get(Number(id));
		if (!pl?.playlistCover) return null;
		return resizeImage(pl.playlistCover, 600);
	},
	async lyrics({ id }) {
		const s = await db.songs.get(String(id));
		if (!s) return null;
		return { lyric: s.lyric, lyricFormat: s.lyricFormat, translatedLrc: s.translatedLrc ?? "", romanLrc: s.romanLrc ?? "" };
	},
	async favorite({ songId, favorite, at }) {
		await db.songs.update(String(songId), { favoritedAt: favorite ? Number(at) || Date.now() : undefined });
		return { ok: true };
	},
	/** Hörverlauf vom Handy übernehmen (zählt in Statistik, Rückblick und Meilensteinen) */
	async plays({ records }) {
		const list = (Array.isArray(records) ? records : []) as { songId: string; time: number; listened: number; counted: boolean }[];
		let added = 0;
		for (const r of list) {
			const song = await db.songs.get(String(r.songId));
			if (!song) continue;
			// dasselbe Hören nicht doppelt zählen (z. B. nach abgebrochener Übertragung)
			const dup = await db.plays.where("time").equals(Number(r.time)).filter((p) => p.songId === song.id).first();
			if (dup) continue;
			await db.plays.add({
				songId: song.id,
				time: Number(r.time),
				listened: Math.round(Number(r.listened) || 0),
				counted: !!r.counted,
				songName: song.songName,
				songArtists: song.songArtists,
				songAlbum: song.songAlbum,
			} as PlayRecord);
			if (r.counted) {
				await db.songs.update(song.id, {
					playCount: (song.playCount ?? 0) + 1,
					lastPlayed: Math.max(song.lastPlayed ?? 0, Number(r.time)),
				});
			}
			added++;
		}
		return { ok: true, added };
	},
	async playlistAdd({ playlistId, songIds }) {
		const pl = await db.playlists.get(Number(playlistId));
		if (!pl) throw new Error("Playlist nicht gefunden");
		const add = (songIds as string[]).filter((id) => !pl.songIds.includes(id));
		await db.playlists.update(pl.id, { songIds: [...pl.songIds, ...add], updateTime: Date.now() });
		return { ok: true, added: add.length };
	},
	async playlistRemove({ playlistId, songId }) {
		const pl = await db.playlists.get(Number(playlistId));
		if (!pl) throw new Error("Playlist nicht gefunden");
		await db.playlists.update(pl.id, { songIds: pl.songIds.filter((id) => id !== songId), updateTime: Date.now() });
		return { ok: true };
	},
	// --- Für die iPhone-App: Rückblick, Meilensteine, Song des Tages, Quiz -------------
	async stats({ range }) {
		const now = Date.now();
		const DAY = 86_400_000;
		const from =
			range === "week" ? now - 7 * DAY : range === "month" ? now - 30 * DAY : range === "year" ? new Date(new Date().getFullYear(), 0, 1).getTime() : 0;
		const bucket = range === "week" || range === "month" ? "day" : "month";
		return computeStats({ id: String(range), label: "", from, to: now, bucket }, "de");
	},
	/** Rückblick als Story („month“, „lastMonth“, „year“, „all“ oder eine Jahreszahl) */
	async wrapped({ range }) {
		const r = wrappedRange(String(range || "year"));
		return computeWrapped(r, r.label);
	},
	/** Ära & Leak-Infos vom Handy speichern */
	async songInfo({ songIds, era, recordedAt, leakedAt }) {
		const ids = (Array.isArray(songIds) ? songIds : []).map(String);
		const patch: Partial<Song> = {};
		if (era !== undefined) patch.era = String(era).trim() || undefined;
		if (recordedAt !== undefined) patch.recordedAt = normalizeDate(String(recordedAt)) || undefined;
		if (leakedAt !== undefined) patch.leakedAt = normalizeDate(String(leakedAt)) || undefined;
		for (const id of ids) await db.songs.update(id, patch);
		if (ids.length) queueManager.refreshSongs();
		return { ok: true, updated: ids.length };
	},
	/** Lyrics, die die iPhone-App mit Auto-Sync erzeugt hat (TTML) */
	async saveLyrics({ songId, ttml }) {
		if (!appStore.get(asPhoneImportAtom)) return { ok: false, reason: "off" };
		const id = String(songId ?? "");
		const text = String(ttml ?? "");
		if (!id || text.length > 1_500_000 || !(await db.songs.get(id))) return { ok: false, reason: "song" };
		if (!parseLyric(text, "ttml", "", "").lyricLines.length) return { ok: false, reason: "invalid" };
		await db.songs.update(id, { lyric: text, lyricFormat: "ttml" });
		queueManager.refreshSongs();
		return { ok: true };
	},
	async milestones() {
		return computeMilestones();
	},
	/** Gleicher Song des Tages wie am PC */
	async songOfDay() {
		const today = todayKey();
		let pick: { date: string; songId: string } | null = null;
		try {
			pick = JSON.parse(localStorage.getItem("amll-clone.songOfDay.pick") || "null");
		} catch {}
		let song: Song | null | undefined = pick?.date === today ? await db.songs.get(pick.songId) : null;
		if (!song) song = await pickSongOfDay(today, 0);
		if (!song) return null;
		return { songId: song.id, date: today, ...reasonOf(song) };
	},
	async quizPool({ setup }) {
		const pool = await loadPool(setup as QuizSetup);
		return pool.map((t) => ({
			id: t.id,
			title: t.title,
			artist: t.artist,
			album: t.album,
			duration: t.duration,
			online: t.online,
			preview: t.preview,
			coverUrl: t.coverUrl,
		}));
	},
	// --- Am anderen Gerät weiterhören ------------------------------------------------
	async nowPlaying() {
		const queue = appStore.get(queuePlaylistAtom);
		const index = appStore.get(queueCurrentIndexAtom);
		const song = queue[index];
		return {
			songId: song?.id ?? null,
			position: audioEngine.hasSource ? audioEngine.position : 0,
			playing: appStore.get(musicPlayingAtom),
			ids: queue.slice(0, 2000).map((s) => s.id),
			index,
		};
	},
	async control({ action, ids, index, position }) {
		if (action === "pause") {
			if (appStore.get(musicPlayingAtom)) audioEngine.pause();
			return { ok: true };
		}
		if (action === "play") {
			const songs = (await db.songs.bulkGet((ids as string[]) ?? [])).filter((s): s is Song => !!s);
			if (!songs.length) throw new Error("Songs nicht gefunden");
			const i = Math.min(songs.length - 1, Math.max(0, Number(index) || 0));
			const pos = Number(position) || 0;
			if (pos > 1) {
				const seek = () => audioEngine.seek(pos);
				audioEngine.addEventListener("loaded", seek, { once: true });
				setTimeout(() => audioEngine.removeEventListener("loaded", seek), 15000);
			}
			queueManager.setQueue(songs, undefined, i);
			return { ok: true };
		}
		throw new Error("Unbekannte Aktion");
	},
	async playlistCreate({ name, songIds }) {
		const now = Date.now();
		const id = await db.playlists.add({
			name: String(name || "Neue Playlist"),
			createTime: now,
			updateTime: now,
			playTime: 0,
			songIds: (songIds as string[]) ?? [],
			linkedFolders: [],
		} as never);
		return { ok: true, id };
	},
};

/** Beantwortet Anfragen des Handy-Servers und meldet Änderungen an der Bibliothek */
export const MobileBridge: FC = () => {
	const enabled = useAtomValue(mobileEnabledAtom);
	const port = useAtomValue(mobilePortAtom);
	const [token, setToken] = useAtom(mobileTokenAtom);
	const [, setStatus] = useAtom(mobileStatusAtom);

	useEffect(() => {
		if (enabled && !token) setToken(newToken());
	}, [enabled, token, setToken]);

	useEffect(() => {
		if (!enabled || !token) {
			window.amll.mobile.stop().then(setStatus);
			return;
		}
		window.amll.mobile
			.start({ port, lan: false, token })
			.then(setStatus)
			.catch((e) => setStatus({ running: false, clients: 0, lanAddresses: [], error: String(e?.message ?? e) }));
	}, [enabled, port, token, setStatus]);

	useEffect(() => {
		if (!enabled) return;
		const off = window.amll.mobile.onRequest(async (method, params) => {
			const h = handlers[method];
			if (!h) throw new Error(`Unbekannte Anfrage: ${method}`);
			return h(params ?? {});
		});
		// Änderungen gesammelt melden (z. B. viele Cover auf einmal)
		let timer = 0;
		const changed = () => {
			clearTimeout(timer);
			timer = window.setTimeout(() => window.amll.mobile.libraryChanged(), 1500);
		};
		const tables = [db.songs, db.playlists];
		for (const t of tables) {
			t.hook("creating", changed);
			t.hook("updating", changed);
			t.hook("deleting", changed);
		}
		return () => {
			off();
			clearTimeout(timer);
			for (const t of tables) {
				t.hook("creating").unsubscribe(changed);
				t.hook("updating").unsubscribe(changed);
				t.hook("deleting").unsubscribe(changed);
			}
		};
	}, [enabled]);

	return null;
};
