import {
	hideLyricViewAtom,
	musicAlbumNameAtom,
	musicArtistsAtom,
	musicCoverAtom,
	musicDurationAtom,
	musicLyricLinesAtom,
	musicNameAtom,
	musicPlayingAtom,
	musicPlayingPositionAtom,
	onPlayOrResumeAtom,
	onRequestNextSongAtom,
	onRequestPrevSongAtom,
	onSeekPositionAtom,
} from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { type FC, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import Stats from "stats.js";
import { audioEngine } from "../audio/engine.ts";
import {
	autoDarkModeAtom,
	DarkMode,
	darkModeAtom,
	enableAlwaysOnTopAtom,
	enableMediaControlsAtom,
	enableTaskbarLyricAtom,
	isDarkThemeAtom,
	MusicContextMode,
	musicContextModeAtom,
	taskbarLyricAlignSettingAtom,
	taskbarLyricModeSettingAtom,
	taskbarLyricThemeSettingAtom,
	userHideLyricAtom,
} from "../states/appAtoms.ts";

/** Aktuelle Position in ms – lokal direkt aus der Engine (das Atom wird nur noch selten aktualisiert) */
function currentPositionMs(store: ReturnType<typeof useStore>) {
	if (store.get(musicContextModeAtom) === MusicContextMode.Local && audioEngine.hasSource) return audioEngine.position * 1000;
	return store.get(musicPlayingPositionAtom);
}

/**
 * Systemmediensteuerung (SMTC unter Windows) über die Media Session API von Chromium:
 * Titel/Cover im Lautstärke-Overlay und Medientasten der Tastatur.
 */
export const MediaSessionContext: FC = () => {
	const enabled = useAtomValue(enableMediaControlsAtom);
	const name = useAtomValue(musicNameAtom);
	const artists = useAtomValue(musicArtistsAtom);
	const album = useAtomValue(musicAlbumNameAtom);
	const cover = useAtomValue(musicCoverAtom);
	const playing = useAtomValue(musicPlayingAtom);
	const duration = useAtomValue(musicDurationAtom);
	const store = useStore();

	useEffect(() => {
		const ms = navigator.mediaSession;
		if (!ms) return;
		if (!enabled) {
			ms.metadata = null;
			ms.playbackState = "none";
			for (const a of ["play", "pause", "nexttrack", "previoustrack", "seekto", "stop"] as MediaSessionAction[]) {
				try {
					ms.setActionHandler(a, null);
				} catch {}
			}
			return;
		}
		const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
			["play", () => store.get(onPlayOrResumeAtom).onEmit?.()],
			["pause", () => store.get(onPlayOrResumeAtom).onEmit?.()],
			["nexttrack", () => store.get(onRequestNextSongAtom).onEmit?.()],
			["previoustrack", () => store.get(onRequestPrevSongAtom).onEmit?.()],
			["seekto", (d) => d.seekTime !== undefined && store.get(onSeekPositionAtom).onEmit?.(d.seekTime * 1000)],
		];
		for (const [a, h] of handlers) {
			try {
				ms.setActionHandler(a, h);
			} catch {}
		}
	}, [enabled, store]);

	useEffect(() => {
		const ms = navigator.mediaSession;
		if (!ms || !enabled) return;
		ms.metadata = new MediaMetadata({
			title: name,
			artist: artists.map((a) => a.name).join(", "),
			album,
			artwork: cover && !cover.startsWith("data:image/gif") ? [{ src: cover, sizes: "512x512" }] : [],
		});
	}, [enabled, name, artists, album, cover]);

	useEffect(() => {
		if (!navigator.mediaSession || !enabled) return;
		navigator.mediaSession.playbackState = playing ? "playing" : "paused";
	}, [enabled, playing]);

	useEffect(() => {
		if (!navigator.mediaSession || !enabled || !duration) return;
		const update = () => {
			try {
				navigator.mediaSession.setPositionState({
					duration: duration / 1000,
					position: Math.min(duration, currentPositionMs(store)) / 1000,
					playbackRate: 1,
				});
			} catch {}
		};
		update();
		const timer = setInterval(update, 2000);
		return () => clearInterval(timer);
	}, [enabled, duration, store]);

	return null;
};

/** Hell/Dunkel-Modus und Fenster-Einstellungen */
export const ThemeManager: FC = () => {
	const darkMode = useAtomValue(darkModeAtom);
	const setAutoDark = useSetAtom(autoDarkModeAtom);
	const isDark = useAtomValue(isDarkThemeAtom);
	const alwaysOnTop = useAtomValue(enableAlwaysOnTopAtom);

	useEffect(() => {
		const src = darkMode === DarkMode.Auto ? "system" : darkMode;
		window.amll.win.setThemeSource(src).then(() => window.amll.win.shouldUseDark().then(setAutoDark));
	}, [darkMode, setAutoDark]);

	useEffect(() => {
		window.amll.win.shouldUseDark().then(setAutoDark);
		return window.amll.win.onThemeChanged(setAutoDark);
	}, [setAutoDark]);

	useEffect(() => {
		document.documentElement.dataset.theme = isDark ? "dark" : "light";
	}, [isDark]);

	useEffect(() => {
		window.amll.win.setAlwaysOnTop(alwaysOnTop);
	}, [alwaysOnTop]);

	return null;
};

/** Sendet den aktuellen Lyrics-Zustand an das Taskleisten-Lyrics-Fenster */
export const TaskbarLyricBridge: FC = () => {
	const enabled = useAtomValue(enableTaskbarLyricAtom);
	const theme = useAtomValue(taskbarLyricThemeSettingAtom);
	const align = useAtomValue(taskbarLyricAlignSettingAtom);
	const mode = useAtomValue(taskbarLyricModeSettingAtom);
	const lines = useAtomValue(musicLyricLinesAtom);
	const name = useAtomValue(musicNameAtom);
	const artists = useAtomValue(musicArtistsAtom);
	const playing = useAtomValue(musicPlayingAtom);
	const store = useStore();

	useEffect(() => {
		window.amll.taskbar.setEnabled(enabled, { theme, align, mode });
		return () => {
			window.amll.taskbar.setEnabled(false);
		};
	}, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps

	useEffect(() => {
		if (enabled) window.amll.taskbar.setSettings({ theme, align, mode });
	}, [enabled, theme, align, mode]);

	useEffect(() => {
		if (!enabled) return;
		const sendFull = () =>
			window.amll.taskbar.sendState({
				kind: "full",
				lines: lines.map((l) => ({
					startTime: l.startTime,
					endTime: l.endTime,
					isBG: l.isBG,
					text: l.words.map((w) => w.word).join(""),
					translatedLyric: l.translatedLyric,
					words: l.words.map((w) => ({ startTime: w.startTime, endTime: w.endTime, word: w.word })),
				})),
				name,
				artists: artists.map((a) => a.name).join(", "),
				playing,
				position: currentPositionMs(store),
			});
		sendFull();
		const off = window.amll.taskbar.onRequestState(sendFull);
		return off;
	}, [enabled, lines, name, artists, playing, store]);

	useEffect(() => {
		if (!enabled) return;
		const timer = setInterval(() => {
			window.amll.taskbar.sendState({
				kind: "position",
				position: currentPositionMs(store),
				playing: store.get(musicPlayingAtom),
			});
		}, 250);
		return () => clearInterval(timer);
	}, [enabled, store]);

	return null;
};

/** FPS-/Speicheranzeige (stats.js) */
export const StatsComponent: FC = () => {
	useEffect(() => {
		const stats = new Stats();
		const panels = [0, 1, 2];
		stats.dom.style.position = "fixed";
		stats.dom.style.left = "auto";
		stats.dom.style.right = "8px";
		stats.dom.style.top = "40px";
		stats.dom.style.zIndex = "100000";
		stats.dom.style.display = "flex";
		stats.dom.style.pointerEvents = "none";
		for (const p of panels) {
			stats.showPanel(p);
		}
		for (const child of Array.from(stats.dom.children) as HTMLElement[]) child.style.display = "block";
		document.body.appendChild(stats.dom);
		let raf = 0;
		const loop = () => {
			stats.update();
			raf = requestAnimationFrame(loop);
		};
		raf = requestAnimationFrame(loop);
		return () => {
			cancelAnimationFrame(raf);
			stats.dom.remove();
		};
	}, []);
	return null;
};

/**
 * Lyrics-Ansicht nur zeigen, wenn es Lyrics gibt.
 * Die Ein/Aus-Wahl des Nutzers wird gemerkt und gilt für alle Songs mit Lyrics.
 */
export const LyricVisibilityGuard: FC = () => {
	const { t } = useTranslation();
	const store = useStore();
	const lines = useAtomValue(musicLyricLinesAtom);
	const hide = useAtomValue(hideLyricViewAtom);
	const hasLyrics = lines.length > 0;
	const programmatic = useRef(false);

	useEffect(() => {
		const target = hasLyrics ? store.get(userHideLyricAtom) : true;
		if (store.get(hideLyricViewAtom) !== target) {
			programmatic.current = true;
			store.set(hideLyricViewAtom, target);
		}
	}, [lines, store]); // eslint-disable-line react-hooks/exhaustive-deps

	useEffect(() => {
		const wasProgrammatic = programmatic.current;
		programmatic.current = false;
		if (hasLyrics) {
			if (!wasProgrammatic) store.set(userHideLyricAtom, hide);
			return;
		}
		if (!hide) {
			store.set(hideLyricViewAtom, true);
			if (!wasProgrammatic) {
				toast.info(t("amll.noLyrics", "Für diesen Song gibt es keine Lyrics"), { toastId: "no-lyrics" });
			}
		}
	}, [hide]); // eslint-disable-line react-hooks/exhaustive-deps

	return null;
};
