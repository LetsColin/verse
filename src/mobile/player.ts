import {
	hideLyricViewAtom,
	isLyricPageOpenedAtom,
	isShuffleActiveAtom,
	musicAlbumNameAtom,
	musicArtistsAtom,
	musicCoverAtom,
	musicCoverIsVideoAtom,
	musicDurationAtom,
	musicIdAtom,
	musicLyricLinesAtom,
	musicNameAtom,
	musicPlayingAtom,
	musicPlayingPositionAtom,
	onClickControlThumbAtom,
	onCycleRepeatModeAtom,
	onLyricLineClickAtom,
	onPlayOrResumeAtom,
	onRequestNextSongAtom,
	onRequestOpenMenuAtom,
	onRequestPrevSongAtom,
	onSeekPositionAtom,
	onToggleShuffleAtom,
	RepeatMode,
	repeatModeAtom,
	showVolumeControlAtom,
} from "@applemusic-like-lyrics/react-full";
import { atom } from "jotai";
import { toast } from "react-toastify";
import { requestFrame } from "../utils/frame-limit.ts";
import { parseLyric } from "../utils/lyric.ts";
import { api, coverUrl, remoteCoverUrl, streamExt, streamUrl } from "./api.ts";
import { downloadedAtom, localCoverPath, localSongs } from "./downloads.ts";
import { autoLyricsGet, lyricsGet, lyricsPut, type StoredLyrics } from "./mdb.ts";
import { type AudioRoute, type NativeQueueItem, type NativeState, nativeMode, VerseNative } from "./native.ts";
import { connectionAtom, type MSong, mobileStore, recordPlay, songMapAtom, streamQualityAtom } from "./store.ts";
import { crossfadeAtom, eqAtom, liveActivityEnabledAtom, liveActivityLevelsAtom, liveActivityLyricsAtom } from "./features.ts";

export const queueAtom = atom<MSong[]>([]);
export const queueIndexAtom = atom(-1);
export const currentSongAtom = atom((get) => get(queueAtom)[get(queueIndexAtom)] ?? null);
/** Aktionsmenü (… / langes Drücken) für einen Song */
export const songMenuAtom = atom<MSong | null>(null);
export const queueSheetOpenAtom = atom(false);
/** Wohin der Ton gerade geht (für den AirPlay-Knopf im Player) */
export const audioRouteAtom = atom<AudioRoute>({ name: "iPhone", kind: "speaker" });

const STATE_KEY = "verse-m.queue";
const store = mobileStore;

const shuffleArray = <T>(a: T[]) => {
	const r = [...a];
	for (let i = r.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[r[i], r[j]] = [r[j], r[i]];
	}
	return r;
};

/** Zählt wie am PC: halber Song oder 4 Minuten */
const playThreshold = (duration: number) => (duration > 30 ? Math.min(duration / 2, 240) : Number.POSITIVE_INFINITY);

/**
 * Gemeinsamer Teil: Warteschlange, Lyrics-Seite (AMLL), Songinfos, Zustand merken.
 * Die eigentliche Wiedergabe macht WebPlayer (Audio-Element, Web-App) bzw. NativePlayer (AVQueuePlayer, App).
 */
abstract class BasePlayer {
	protected original: MSong[] = [];
	private frameLoop = false;

	constructor() {
		const emit = <T>(onEmit: T) => ({ onEmit });
		store.set(showVolumeControlAtom, false); // Lautstärke regelt das iPhone selbst
		store.set(onPlayOrResumeAtom, emit(() => this.toggle()));
		store.set(onRequestNextSongAtom, emit(() => this.next()));
		store.set(onRequestPrevSongAtom, emit(() => this.prev()));
		store.set(onSeekPositionAtom, emit((ms: number) => this.seek(ms / 1000)));
		store.set(onLyricLineClickAtom, emit((e: { line: { getLine(): { startTime: number } } }) => this.seek(e.line.getLine().startTime / 1000)));
		store.set(onToggleShuffleAtom, emit(() => this.setShuffle(!store.get(isShuffleActiveAtom))));
		store.set(onCycleRepeatModeAtom, emit(() => {
			const cur = store.get(repeatModeAtom);
			store.set(repeatModeAtom, cur === RepeatMode.Off ? RepeatMode.All : cur === RepeatMode.All ? RepeatMode.One : RepeatMode.Off);
			this.saveState();
		}));
		store.set(onClickControlThumbAtom, emit(() => store.set(isLyricPageOpenedAtom, false)));
		store.set(onRequestOpenMenuAtom, emit(() => store.set(songMenuAtom, store.get(currentSongAtom))));
		store.sub(isLyricPageOpenedAtom, () => this.updatePositionLoop());
		// Ohne Lyrics bleibt die Cover-Ansicht – sonst landet man in einer leeren Lyrics-Ansicht
		store.sub(hideLyricViewAtom, () => {
			if (!store.get(hideLyricViewAtom) && store.get(musicLyricLinesAtom).length === 0) {
				store.set(hideLyricViewAtom, true);
				toast("Für diesen Song gibt es keine Lyrics", { toastId: "no-lyrics", autoClose: 1500 });
			}
		});
	}

	// --- Wiedergabe (je nach Variante) -------------------------------------

	abstract get currentTime(): number;
	abstract get isPaused(): boolean;
	protected abstract loadIndex(index: number, autoplay: boolean, startAt?: number): void;
	/** Warteschlange hat sich geändert, der aktuelle Song läuft weiter */
	protected abstract queueChanged(): void;
	abstract play(): void;
	abstract pause(): void;
	abstract next(): void;
	abstract prev(): void;
	abstract seek(seconds: number): void;
	abstract showAirPlay(): void;
	abstract restore(): Promise<void>;

	toggle() {
		if (this.isPaused) this.play();
		else this.pause();
	}

	// --- Warteschlange -----------------------------------------------------

	playList(songs: MSong[], startIndex = 0, shuffle = false) {
		if (!songs.length) return;
		this.original = [...songs];
		let list = [...songs];
		let index = Math.max(0, startIndex);
		if (shuffle) {
			const first = songs[index] ?? songs[0];
			list = [first, ...shuffleArray(songs.filter((s) => s !== first))];
			index = 0;
		}
		store.set(isShuffleActiveAtom, shuffle);
		store.set(queueAtom, list);
		this.loadIndex(index, true);
	}

	playNext(song: MSong) {
		const q = [...store.get(queueAtom)];
		const i = store.get(queueIndexAtom);
		if (i < 0) return this.playList([song]);
		q.splice(i + 1, 0, song);
		store.set(queueAtom, q);
		this.original.push(song);
		toast(`Als Nächstes: ${song.name}`, { autoClose: 1200 });
		this.queueChanged();
		this.saveState();
	}

	addToQueue(song: MSong) {
		if (store.get(queueIndexAtom) < 0) return this.playList([song]);
		store.set(queueAtom, [...store.get(queueAtom), song]);
		this.original.push(song);
		toast(`Zur Warteschlange: ${song.name}`, { autoClose: 1200 });
		this.queueChanged();
		this.saveState();
	}

	jumpTo(index: number) {
		this.loadIndex(index, true);
	}

	/** Song in der Warteschlange verschieben (Ziehen in „Als Nächstes“) */
	move(from: number, to: number) {
		const q = [...store.get(queueAtom)];
		const cur = store.get(queueIndexAtom);
		if (from === to || from === cur || to <= cur || from < 0 || from >= q.length) return;
		const [song] = q.splice(from, 1);
		q.splice(Math.min(to, q.length), 0, song);
		store.set(queueAtom, q);
		this.queueChanged();
		this.saveState();
	}

	/** Alles nach dem aktuellen Song entfernen */
	clearUpcoming() {
		const cur = store.get(queueIndexAtom);
		const q = store.get(queueAtom);
		if (cur < 0 || cur >= q.length - 1) return;
		store.set(queueAtom, q.slice(0, cur + 1));
		this.queueChanged();
		this.saveState();
	}

	removeAt(index: number) {
		const q = [...store.get(queueAtom)];
		const cur = store.get(queueIndexAtom);
		if (index === cur) return;
		q.splice(index, 1);
		store.set(queueAtom, q);
		if (index < cur) store.set(queueIndexAtom, cur - 1);
		this.queueChanged();
		this.saveState();
	}

	setShuffle(on: boolean) {
		const cur = store.get(currentSongAtom);
		if (!cur) return;
		let list: MSong[];
		if (on) list = [cur, ...shuffleArray(store.get(queueAtom).filter((s) => s !== cur))];
		else list = this.original.length ? [...this.original] : store.get(queueAtom);
		store.set(isShuffleActiveAtom, on);
		store.set(queueAtom, list);
		store.set(queueIndexAtom, Math.max(0, list.findIndex((s) => s.id === cur.id)));
		this.queueChanged();
		this.saveState();
	}

	// --- Songinfos und Lyrics ----------------------------------------------

	protected applySongInfo(song: MSong) {
		store.set(musicIdAtom, song.id);
		store.set(musicNameAtom, song.name);
		store.set(musicArtistsAtom, song.artists.split(/\s*(?:\/|,|;|&| x | feat\.? | ft\.? )\s*/i).filter(Boolean).map((n) => ({ id: n, name: n })));
		store.set(musicAlbumNameAtom, song.album);
		this.setCover(song);
		store.set(musicCoverIsVideoAtom, false);
		store.set(musicDurationAtom, Math.round(song.duration * 1000));
		store.set(musicPlayingPositionAtom, 0);
		store.set(musicLyricLinesAtom, []);
		store.set(hideLyricViewAtom, true);
		this.loadLyrics(song);
	}

	protected setCover(song: MSong) {
		store.set(musicCoverAtom, coverUrl(song, 600));
	}

	/** Lyrics des laufenden Songs neu laden (z. B. nachdem Auto-Sync sie erzeugt hat) */
	refreshLyrics(songId: string) {
		const song = store.get(currentSongAtom);
		if (song?.id === songId) this.loadLyrics({ ...song, lyric: true });
	}

	private async loadLyrics(song: MSong) {
		// mit Auto-Sync auf dem iPhone erzeugt
		const auto = await autoLyricsGet(song.id);
		if (!song.lyric && !auto) return;
		let data: StoredLyrics | undefined;
		if (song.lyric) {
			try {
				if (store.get(connectionAtom) === "offline") throw new Error("offline");
				const res = await api<Omit<StoredLyrics, "id">>(`/api/lyrics/${song.id}`, {}, 8000);
				data = { id: song.id, ...res };
				lyricsPut(data);
			} catch {
				data = await lyricsGet(song.id);
			}
		}
		// Auto-Sync-Lyrics vom iPhone, solange der PC keine Wort-für-Wort-Lyrics (TTML) hat
		if (auto?.lyric && (!data?.lyric || data.lyricFormat !== "ttml")) data = auto;
		if (!data?.lyric || store.get(musicIdAtom) !== song.id) return;
		const parsed = parseLyric(data.lyric, data.lyricFormat, data.translatedLrc, data.romanLrc);
		store.set(musicLyricLinesAtom, parsed.lyricLines);
		store.set(hideLyricViewAtom, parsed.lyricLines.length === 0);
	}

	// --- Position (Lyrics-Seite offen → flüssig, sonst sparsam) ------------

	protected syncPosition() {
		store.set(musicPlayingPositionAtom, Math.round(this.currentTime * 1000));
	}

	protected updatePositionLoop() {
		const want = store.get(isLyricPageOpenedAtom) && !this.isPaused && document.visibilityState === "visible";
		if (!want || this.frameLoop) return;
		this.frameLoop = true;
		const loop = () => {
			if (!store.get(isLyricPageOpenedAtom) || this.isPaused || document.visibilityState !== "visible") {
				this.frameLoop = false;
				return;
			}
			store.set(musicPlayingPositionAtom, Math.round(this.currentTime * 1000));
			requestFrame(loop);
		};
		requestFrame(loop);
	}

	// --- Zustand merken (nach Neustart der App weiterhören) ----------------

	saveState() {
		try {
			localStorage.setItem(
				STATE_KEY,
				JSON.stringify({
					ids: store.get(queueAtom).map((s) => s.id),
					original: this.original.map((s) => s.id),
					index: store.get(queueIndexAtom),
					position: Math.floor(this.currentTime || 0),
					shuffle: store.get(isShuffleActiveAtom),
					repeat: store.get(repeatModeAtom),
				}),
			);
		} catch {}
	}

	/** Gespeicherte Warteschlange in die Atome übernehmen; liefert Index und Position */
	protected restoreQueue(): { index: number; position: number } | null {
		try {
			const raw = localStorage.getItem(STATE_KEY);
			if (!raw) return null;
			const st = JSON.parse(raw);
			const map = store.get(songMapAtom);
			const q = (st.ids as string[]).map((id) => map.get(id)).filter((s): s is MSong => !!s);
			if (!q.length) return null;
			this.original = (st.original as string[]).map((id) => map.get(id)).filter((s): s is MSong => !!s);
			store.set(queueAtom, q);
			store.set(isShuffleActiveAtom, !!st.shuffle);
			if (st.repeat) store.set(repeatModeAtom, st.repeat);
			return { index: Math.min(q.length - 1, Math.max(0, st.index)), position: st.position || 0 };
		} catch {
			return null;
		}
	}

	/** Bibliothek wurde aktualisiert → Songinfos in der Warteschlange auffrischen */
	refreshSongs() {
		const map = store.get(songMapAtom);
		const q = store.get(queueAtom);
		if (!q.length) return;
		const next = q.map((s) => map.get(s.id) ?? s);
		store.set(queueAtom, next);
		this.original = this.original.map((s) => map.get(s.id) ?? s);
	}

	/** Adressen haben sich geändert (anderer Weg zum PC, neue Downloads) */
	refreshSources() {}
}

// ===========================================================================
// Web-App: Audio-Element im Browser
// ===========================================================================

class WebPlayer extends BasePlayer {
	readonly audio = new Audio();
	private session: { songId: string; start: number; listened: number; counted: boolean } | null = null;
	private lastTick = 0;
	private failures = 0;

	constructor() {
		super();
		const a = this.audio;
		a.preload = "auto";
		a.setAttribute("playsinline", "");
		a.addEventListener("play", () => {
			store.set(musicPlayingAtom, true);
			this.lastTick = performance.now();
			this.updatePositionLoop();
		});
		a.addEventListener("pause", () => {
			store.set(musicPlayingAtom, false);
			this.syncPosition();
			this.saveState();
		});
		a.addEventListener("timeupdate", () => {
			this.trackListening();
			this.syncPosition();
		});
		a.addEventListener("loadedmetadata", () => {
			if (Number.isFinite(a.duration)) store.set(musicDurationAtom, Math.round(a.duration * 1000));
			this.failures = 0;
		});
		a.addEventListener("ended", () => this.onEnded());
		a.addEventListener("error", () => this.onError());

		// Sperrbildschirm / Kontrollzentrum
		const ms = navigator.mediaSession;
		if (ms) {
			const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
				try {
					ms.setActionHandler(action, handler);
				} catch {}
			};
			set("play", () => this.play());
			set("pause", () => this.audio.pause());
			set("nexttrack", () => this.next());
			set("previoustrack", () => this.prev());
			set("seekto", (d) => d.seekTime !== undefined && this.seek(d.seekTime));
		}

		window.addEventListener("pagehide", () => {
			this.finishSession();
			this.saveState();
		});
	}

	get currentTime() {
		return this.audio.currentTime;
	}
	get isPaused() {
		return this.audio.paused;
	}

	protected queueChanged() {}

	protected loadIndex(index: number, autoplay: boolean, startAt = 0) {
		const song = store.get(queueAtom)[index];
		if (!song) return;
		this.finishSession();
		store.set(queueIndexAtom, index);
		this.audio.src = streamUrl(song.id, store.get(streamQualityAtom));
		if (startAt > 0) {
			const seek = () => {
				this.audio.currentTime = startAt;
			};
			this.audio.addEventListener("loadedmetadata", seek, { once: true });
		}
		this.applySongInfo(song);
		if (navigator.mediaSession) {
			const cover = coverUrl(song, 600);
			navigator.mediaSession.metadata = new MediaMetadata({
				title: song.name,
				artist: song.artists,
				album: song.album,
				artwork: cover ? [{ src: cover, sizes: "600x600", type: "image/jpeg" }] : [],
			});
		}
		if (autoplay) this.play();
		this.saveState();
	}

	async play() {
		if (!this.audio.src) {
			const cur = store.get(currentSongAtom);
			if (!cur) return;
			this.audio.src = streamUrl(cur.id, store.get(streamQualityAtom));
		}
		try {
			await this.audio.play();
		} catch (e) {
			if ((e as Error).name !== "AbortError") console.warn(e);
		}
	}

	pause() {
		this.audio.pause();
	}

	next(auto = false) {
		const q = store.get(queueAtom);
		const i = store.get(queueIndexAtom);
		if (i + 1 < q.length) this.loadIndex(i + 1, true);
		else if (store.get(repeatModeAtom) === RepeatMode.All && q.length) this.loadIndex(0, true);
		else if (auto) {
			this.audio.pause();
			this.audio.currentTime = 0;
		}
	}

	prev() {
		if (this.audio.currentTime > 4) {
			this.seek(0);
			return;
		}
		const i = store.get(queueIndexAtom);
		if (i > 0) this.loadIndex(i - 1, true);
		else this.seek(0);
	}

	seek(seconds: number) {
		this.audio.currentTime = Math.max(0, seconds);
		this.syncPosition();
	}

	showAirPlay() {
		(this.audio as HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void }).webkitShowPlaybackTargetPicker?.();
	}

	async restore() {
		const r = this.restoreQueue();
		if (r) this.loadIndex(r.index, false, r.position);
	}

	private onEnded() {
		this.finishSession();
		if (store.get(repeatModeAtom) === RepeatMode.One) {
			this.seek(0);
			this.play();
			return;
		}
		this.next(true);
	}

	/** Nicht abspielbar (z. B. offline und nicht heruntergeladen) → nächsten Song versuchen */
	private onError() {
		const song = store.get(currentSongAtom);
		if (!song) return;
		const offline = store.get(connectionAtom) !== "online";
		const downloaded = store.get(downloadedAtom).has(song.id);
		toast.warn(offline && !downloaded ? `„${song.name}“ ist nicht heruntergeladen` : `„${song.name}“ konnte nicht abgespielt werden`, {
			toastId: `err-${song.id}`,
		});
		if (++this.failures < 5) this.next(true);
	}

	protected syncPosition() {
		super.syncPosition();
		const ms = navigator.mediaSession;
		if (ms && Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
			try {
				ms.setPositionState({ duration: this.audio.duration, position: Math.min(this.audio.currentTime, this.audio.duration), playbackRate: 1 });
			} catch {}
		}
	}

	private trackListening() {
		const song = store.get(currentSongAtom);
		if (!song || this.audio.paused) return;
		const now = performance.now();
		const delta = Math.min(5, (now - this.lastTick) / 1000);
		this.lastTick = now;
		if (!this.session || this.session.songId !== song.id) {
			this.session = { songId: song.id, start: Date.now(), listened: 0, counted: false };
		}
		this.session.listened += delta;
		if (!this.session.counted && this.session.listened >= playThreshold(song.duration)) this.session.counted = true;
	}

	private finishSession() {
		const s = this.session;
		this.session = null;
		if (s && s.listened >= 10) recordPlay({ songId: s.songId, time: s.start, listened: Math.round(s.listened), counted: s.counted });
	}
}

// ===========================================================================
// Native App: AVQueuePlayer (nahtlos, Hintergrund, Sperrbildschirm)
// ===========================================================================

const REPEAT_NATIVE = { [RepeatMode.Off]: "off", [RepeatMode.All]: "all", [RepeatMode.One]: "one" } as const;

class NativePlayer extends BasePlayer {
	applySettings = () => {};
	private st: NativeState = { playing: false, buffering: false, position: 0, duration: 0, index: -1, id: "" };
	private stAt = performance.now();
	private coverObjectUrl = "";

	constructor() {
		super();
		VerseNative.addListener("state", (s) => this.onState(s));
		VerseNative.addListener("trackChange", (e) => {
			this.onTrackChange(e.index, e.id);
			setTimeout(() => this.collectPlays(), 500);
		});
		VerseNative.addListener("ended", () => {
			store.set(musicPlayingAtom, false);
			this.saveState();
		});
		VerseNative.addListener("error", (e) => {
			const song = store.get(songMapAtom).get(e.id);
			if (!song) return;
			const offline = store.get(connectionAtom) !== "online";
			toast.warn(offline && !localSongs.has(song.id) ? `„${song.name}“ ist nicht heruntergeladen` : `„${song.name}“ konnte nicht abgespielt werden`, {
				toastId: `err-${song.id}`,
			});
		});
		store.sub(repeatModeAtom, () => VerseNative.setRepeat({ mode: REPEAT_NATIVE[store.get(repeatModeAtom)] ?? "off" }));
		window.addEventListener("pagehide", () => this.saveState());
		// Klang und Sperrbildschirm an den nativen Player weitergeben
		const applyEq = () => {
			const eq = store.get(eqAtom);
			VerseNative.setEqualizer({ enabled: eq.enabled, preamp: eq.preamp, gains: eq.gains }).catch(() => {});
		};
		const applyCrossfade = () => VerseNative.setCrossfade({ seconds: store.get(crossfadeAtom) }).catch(() => {});
		const applyLive = () =>
			VerseNative.setLiveActivity({
				enabled: store.get(liveActivityEnabledAtom),
				lyrics: store.get(liveActivityLyricsAtom),
				levels: store.get(liveActivityLevelsAtom),
			}).catch(() => {});
		store.sub(eqAtom, applyEq);
		store.sub(crossfadeAtom, applyCrossfade);
		store.sub(liveActivityEnabledAtom, applyLive);
		store.sub(liveActivityLyricsAtom, applyLive);
		store.sub(liveActivityLevelsAtom, applyLive);
		// Tonausgabe (AirPods, AirPlay …) für den Knopf im Player
		VerseNative.addListener("route", (r) => store.set(audioRouteAtom, r));
		VerseNative.getRoute()
			.then((r) => store.set(audioRouteAtom, r))
			.catch(() => {});
		// Lyrics-Zeilen für die Live-Aktivität
		store.sub(musicLyricLinesAtom, () => {
			const id = store.get(musicIdAtom);
			const lines = store
				.get(musicLyricLinesAtom)
				.filter((l) => !l.isBG)
				.map((l) => ({ t: l.startTime / 1000, text: l.words.map((w) => w.word).join("").trim() }))
				.filter((l) => l.text);
			VerseNative.setLyrics({ id, lines }).catch(() => {});
		});
		this.applySettings = () => {
			applyEq();
			applyCrossfade();
			applyLive();
		};
	}

	get currentTime() {
		const s = this.st;
		if (!s.playing || s.buffering) return s.position;
		const t = s.position + (performance.now() - this.stAt) / 1000;
		return s.duration > 0 ? Math.min(t, s.duration) : t;
	}
	get isPaused() {
		return !this.st.playing;
	}

	private onState(s: NativeState) {
		const wasPlaying = this.st.playing;
		this.st = s;
		this.stAt = performance.now();
		const q = store.get(queueAtom);
		if (s.id && q[store.get(queueIndexAtom)]?.id !== s.id) this.onTrackChange(s.index, s.id);
		store.set(musicPlayingAtom, s.playing);
		if (s.duration > 0) store.set(musicDurationAtom, Math.round(s.duration * 1000));
		this.syncPosition();
		this.updatePositionLoop();
		if (wasPlaying && !s.playing) this.saveState();
	}

	private onTrackChange(index: number, id: string) {
		const q = store.get(queueAtom);
		const i = q[index]?.id === id ? index : q.findIndex((s) => s.id === id);
		if (i < 0) return;
		if (i === store.get(queueIndexAtom) && store.get(musicIdAtom) === id) return;
		store.set(queueIndexAtom, i);
		this.applySongInfo(q[i]);
		this.saveState();
	}

	private toItem(song: MSong): NativeQueueItem {
		const local = localSongs.get(song.id);
		const q = store.get(streamQualityAtom);
		return {
			id: song.id,
			url: local ? `local:${local}` : streamUrl(song.id, q, streamExt(song, q)),
			title: song.name,
			artist: song.artists,
			album: song.album,
			artwork: coverForNowPlaying(song),
			duration: song.duration,
		};
	}

	private push(index: number, opts: { play?: boolean; position?: number; keepCurrent?: boolean }) {
		const items = store.get(queueAtom).map((s) => this.toItem(s));
		return VerseNative.setQueue({ items, index, ...opts }).catch((e) => console.warn("setQueue", e));
	}

	protected loadIndex(index: number, autoplay: boolean, startAt = 0) {
		const song = store.get(queueAtom)[index];
		if (!song) return;
		store.set(queueIndexAtom, index);
		this.applySongInfo(song);
		this.st = { ...this.st, playing: autoplay, position: startAt, index, id: song.id };
		this.stAt = performance.now();
		this.push(index, { play: autoplay, position: startAt });
		this.saveState();
	}

	protected queueChanged() {
		const i = store.get(queueIndexAtom);
		if (i >= 0) this.push(i, { keepCurrent: true });
	}

	refreshSources() {
		this.queueChanged();
	}

	play() {
		if (store.get(queueIndexAtom) < 0) return;
		this.st = { ...this.st, playing: true };
		this.stAt = performance.now();
		VerseNative.play();
	}
	pause() {
		this.st = { ...this.st, playing: false, position: this.currentTime };
		this.stAt = performance.now();
		VerseNative.pause();
	}
	next() {
		VerseNative.next();
	}
	prev() {
		VerseNative.previous();
	}
	seek(seconds: number) {
		this.st = { ...this.st, position: Math.max(0, seconds) };
		this.stAt = performance.now();
		this.syncPosition();
		VerseNative.seek({ position: Math.max(0, seconds) });
	}
	showAirPlay() {
		VerseNative.showAirPlayPicker();
	}

	/** Cover der Lyrics-Seite: als eigene Adresse laden (der Hintergrund braucht Bilddaten ohne Herkunftssperre) */
	protected setCover(song: MSong) {
		const local = coverUrl(song, 600);
		if (!local || !local.startsWith("http")) {
			store.set(musicCoverAtom, local);
			return;
		}
		fetch(local)
			.then((r) => (r.ok ? r.blob() : Promise.reject()))
			.then((blob) => {
				if (store.get(musicIdAtom) !== song.id) return;
				const url = URL.createObjectURL(blob);
				store.set(musicCoverAtom, url);
				if (this.coverObjectUrl) setTimeout((old: string) => URL.revokeObjectURL(old), 3000, this.coverObjectUrl);
				this.coverObjectUrl = url;
			})
			.catch(() => store.set(musicCoverAtom, ""));
	}

	async restore() {
		const r = this.restoreQueue();
		this.applySettings();
		await VerseNative.setRepeat({ mode: REPEAT_NATIVE[store.get(repeatModeAtom)] ?? "off" });
		const s = await VerseNative.getState().catch(() => null);
		const q = store.get(queueAtom);
		// Die Oberfläche wurde neu geladen, die Musik lief weiter → nur übernehmen
		if (s?.queueLength && s.id) {
			const i = q[s.index]?.id === s.id ? s.index : q.findIndex((x) => x.id === s.id);
			if (i >= 0) {
				store.set(queueIndexAtom, i);
				this.applySongInfo(q[i]);
				this.onState(s);
				return;
			}
		}
		if (r) this.loadIndex(r.index, false, r.position);
	}

	/** Nach der Rückkehr in die App: Zustand und Hörstatistik vom nativen Player holen */
	async resync() {
		const s = await VerseNative.getState().catch(() => null);
		if (s?.queueLength) this.onState(s);
		await this.collectPlays();
	}

	async collectPlays() {
		const { entries } = await VerseNative.takePlayLog().catch(() => ({ entries: [] }));
		const map = store.get(songMapAtom);
		for (const e of entries) {
			const song = map.get(e.songId);
			recordPlay({ songId: e.songId, time: e.time, listened: e.listened, counted: !!song && e.listened >= playThreshold(song.duration) });
		}
	}
}

/** Cover fürs Kontrollzentrum: gespeicherte Datei oder Adresse am PC */
function coverForNowPlaying(song: MSong) {
	const local = coverUrl(song, 600);
	if (local && !local.startsWith("http")) {
		const path = localCoverPath(song);
		if (path) return `local:${path}`;
	}
	return remoteCoverUrl(song, 600);
}

export const player: BasePlayer & { resync?: () => Promise<void>; collectPlays?: () => Promise<void> } = nativeMode ? new NativePlayer() : new WebPlayer();
