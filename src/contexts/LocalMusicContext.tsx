import {
	AudioQualityType,
	fftDataAtom,
	fftDataRangeAtom,
	isLyricPageOpenedAtom,
	type MusicQualityState,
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
	musicQualityAtom,
	musicQualityTagAtom,
	musicVolumeAtom,
	onChangeVolumeAtom,
	onClickAudioQualityTagAtom,
	onClickControlThumbAtom,
	onCycleRepeatModeAtom,
	onLyricLineClickAtom,
	onPlayOrResumeAtom,
	onRequestNextSongAtom,
	onRequestOpenMenuAtom,
	onRequestPrevSongAtom,
	onSeekPositionAtom,
	onToggleShuffleAtom,
} from "@applemusic-like-lyrics/react-full";
import { useLiveQuery } from "dexie-react-hooks";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { type FC, useEffect, useLayoutEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { audioEngine } from "../audio/engine.ts";
import { requestFrame } from "../utils/frame-limit.ts";
import { db, type Song } from "../db.ts";
import type { AudioQualityInfo } from "../global";
import {
	advanceLyricDynamicLyricTimeAtom,
	audioOutputDeviceAtom,
	audioQualityDialogOpenedAtom,
	currentAudioInfoAtom,
	currentLyricAuthorsAtom,
	currentSongWritersAtom,
	languageAtom,
	queueCurrentIndexAtom,
	queueCurrentSongAtom,
} from "../states/appAtoms.ts";
import { queueManager } from "../store.ts";
import {
	crossfadeSecondsAtom,
	crossfadeSmartAlbumAtom,
	eqEnabledAtom,
	eqGainsAtom,
	eqPreampAtom,
	karaokeAmountAtom,
	karaokeEnabledAtom,
	softPauseEnabledAtom,
	softPauseMsAtom,
	transitionModeAtom,
} from "../states/audioSettings.ts";
import { parseLyric } from "../utils/lyric.ts";
import { FFTToLowPassContext } from "./FFTToLowPassContext.tsx";

const EMPTY_COVER =
	"data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export function processAudioQuality(q?: AudioQualityInfo | null): MusicQualityState {
	const base = {
		codec: q?.codec || "unknown",
		channels: q?.channels ?? 0,
		sampleRate: q?.sampleRate ?? 0,
		sampleFormat: q?.sampleFormat || "unknown",
	};
	if (base.codec === "unknown") return { ...base, type: AudioQualityType.None };
	const lossless =
		q?.lossless || ["flac", "alac", "ape", "wav", "aiff", "wv", "tta"].includes(base.codec.toLowerCase());
	if (lossless) {
		if ((q?.sampleRate ?? 0) >= 96000 && (q?.bitsPerSample ?? 0) >= 24) {
			return { ...base, type: AudioQualityType.HiResLossless };
		}
		return { ...base, type: AudioQualityType.Lossless };
	}
	return { ...base, type: AudioQualityType.None };
}

const MusicQualityTagText: FC = () => {
	const { t } = useTranslation();
	const quality = useAtomValue(musicQualityAtom);
	const setTag = useSetAtom(musicQualityTagAtom);
	useLayoutEffect(() => {
		switch (quality.type) {
			case AudioQualityType.Lossless:
				return setTag({ tagIcon: true, tagText: t("amll.qualityTag.lossless", "Verlustfrei"), isDolbyAtmos: false });
			case AudioQualityType.HiResLossless:
				return setTag({ tagIcon: true, tagText: t("amll.qualityTag.hires", "Hi-Res Lossless"), isDolbyAtmos: false });
			case AudioQualityType.DolbyAtmos:
				return setTag({ tagIcon: false, tagText: "", isDolbyAtmos: true });
			default:
				return setTag(null);
		}
	}, [quality, t, setTag]);
	return null;
};

/** Parst die Lyrics des aktuellen Songs (reagiert live auf Änderungen in der Datenbank) */
const LyricContext: FC = () => {
	const musicId = useAtomValue(musicIdAtom);
	const language = useAtomValue(languageAtom);
	const advance = useAtomValue(advanceLyricDynamicLyricTimeAtom);
	const setLines = useSetAtom(musicLyricLinesAtom);
	const setAuthors = useSetAtom(currentLyricAuthorsAtom);
	const setWriters = useSetAtom(currentSongWritersAtom);
	const song = useLiveQuery(() => (musicId ? db.songs.get(musicId) : undefined), [musicId]);

	const parsed = useMemo(
		() => parseLyric(song?.lyric, song?.lyricFormat, song?.translatedLrc, song?.romanLrc, language, advance),
		[song?.lyric, song?.lyricFormat, song?.translatedLrc, song?.romanLrc, language, advance],
	);

	useEffect(() => {
		setLines(parsed.lyricLines);
		let authors: string[] = [];
		let writers: string[] = [];
		for (const [key, values] of parsed.metadata) {
			if (key === "ttmlAuthorGithubLogin") authors = values;
			else if (key === "songwriters") writers = values;
		}
		setAuthors(authors);
		setWriters(writers);
	}, [parsed, setLines, setAuthors, setWriters]);

	return null;
};

/** Hält Titel, Interpret, Cover usw. mit dem aktuellen Song synchron */
const SongInfoContext: FC = () => {
	const store = useStore();
	const current = useAtomValue(queueCurrentSongAtom);
	const song = useLiveQuery(
		() => (current ? db.songs.get(current.id) : undefined),
		[current?.id],
	) as Song | undefined;

	useEffect(() => {
		const s = song ?? current;
		if (!s) return;
		store.set(musicIdAtom, s.id);
		store.set(musicNameAtom, s.songName);
		store.set(musicAlbumNameAtom, s.songAlbum);
		store.set(
			musicArtistsAtom,
			s.songArtists
				.split(/[/;、]/)
				.map((v) => v.trim())
				.filter(Boolean)
				.map((v) => ({ id: v, name: v })),
		);
		if (s.duration) store.set(musicDurationAtom, (s.duration * 1000) | 0);
		store.set(musicQualityAtom, processAudioQuality(s.quality));
		store.set(currentAudioInfoAtom, s.quality ?? null);
		let url = EMPTY_COVER;
		if (s.cover) url = URL.createObjectURL(s.cover);
		store.set(musicCoverAtom, url);
		store.set(musicCoverIsVideoAtom, !!s.coverIsVideo);
		return () => {
			if (url !== EMPTY_COVER) setTimeout(() => URL.revokeObjectURL(url), 5000);
		};
	}, [song, current, store]);

	return null;
};

export const LocalMusicContext: FC = () => {
	const store = useStore();
	const { t } = useTranslation();
	const fftRange = useAtomValue(fftDataRangeAtom);
	const outputDevice = useAtomValue(audioOutputDeviceAtom);

	useEffect(() => audioEngine.setFFTRange(fftRange[0], fftRange[1]), [fftRange]);

	// Klang-Einstellungen an die Engine weitergeben
	const transitionMode = useAtomValue(transitionModeAtom);
	const crossfadeSeconds = useAtomValue(crossfadeSecondsAtom);
	const smartAlbum = useAtomValue(crossfadeSmartAlbumAtom);
	const eqEnabled = useAtomValue(eqEnabledAtom);
	const eqGains = useAtomValue(eqGainsAtom);
	const eqPreamp = useAtomValue(eqPreampAtom);
	useEffect(() => {
		audioEngine.setTransition(transitionMode, crossfadeSeconds, smartAlbum);
	}, [transitionMode, crossfadeSeconds, smartAlbum]);
	useEffect(() => {
		audioEngine.setEqualizer({ enabled: eqEnabled, preamp: eqPreamp, gains: eqGains });
	}, [eqEnabled, eqGains, eqPreamp]);
	const softPause = useAtomValue(softPauseEnabledAtom);
	const softPauseMs = useAtomValue(softPauseMsAtom);
	useEffect(() => audioEngine.setSoftPause(softPause, softPauseMs), [softPause, softPauseMs]);
	const karaokeEnabled = useAtomValue(karaokeEnabledAtom);
	const karaokeAmount = useAtomValue(karaokeAmountAtom);
	useEffect(() => {
		audioEngine.setKaraoke(karaokeEnabled, karaokeAmount);
	}, [karaokeEnabled, karaokeAmount]);
	useEffect(() => {
		audioEngine.setOutputDevice(outputDevice);
	}, [outputDevice]);

	// Position und FFT-Daten übernehmen – nur so oft wie nötig:
	// Lyrics-Seite offen → pro Bild (höchstens ~70×/s, auch auf 144-Hz-Monitoren),
	// sonst 4×/s (Fortschrittsleiste rechnet selbst weiter), pausiert gar nicht.
	const lyricOpened = useAtomValue(isLyricPageOpenedAtom);
	const playing = useAtomValue(musicPlayingAtom);
	useEffect(() => {
		audioEngine.setAnalysisActive(lyricOpened && playing);
	}, [lyricOpened, playing]);
	// Während der Wiedergabe nie drosseln (Übergänge brauchen exakte Timer), sonst darf Windows sparen
	useEffect(() => {
		window.amll.win.setBackgroundThrottling(!playing);
		// andere Modi (z. B. WS-Protokoll) bekommen wieder exakte Timer
		return () => {
			window.amll.win.setBackgroundThrottling(false);
		};
	}, [playing]);
	useEffect(() => {
		const sync = () => {
			if (!audioEngine.hasSource) return;
			const pos = (audioEngine.position * 1000) | 0;
			if (pos !== store.get(musicPlayingPositionAtom)) store.set(musicPlayingPositionAtom, pos);
		};
		sync();
		if (!playing) return;
		if (!lyricOpened) {
			const timer = setInterval(sync, 250);
			return () => {
				clearInterval(timer);
				sync();
			};
		}
		// im gemeinsamen (gedrosselten) Takt der Lyrics-Seite
		let stopped = false;
		const loop = () => {
			if (stopped) return;
			sync();
			const fft = audioEngine.readFFT();
			if (fft) store.set(fftDataAtom, fft);
			requestFrame(loop);
		};
		requestFrame(loop);
		// Ist das Fenster verdeckt/minimiert, ruht requestAnimationFrame – dann langsam weiterzählen
		const timer = setInterval(() => document.hidden && sync(), 250);
		return () => {
			stopped = true;
			clearInterval(timer);
			sync();
		};
	}, [store, lyricOpened, playing]);

	useEffect(() => {
		const toEmit = <T,>(onEmit: T) => ({ onEmit });
		audioEngine.setVolume(store.get(musicVolumeAtom));

		// Letzte Warteschlange wiederherstellen
		queueManager.restore().then(async ({ restored, position }) => {
			if (!restored) return;
			const song = queueManager.getCurrentSong();
			if (!song) return;
			await audioEngine.load(song.filePath, false);
			const seekWhenReady = () => {
				audioEngine.seek(position);
				store.set(musicPlayingPositionAtom, (position * 1000) | 0);
			};
			if (audioEngine.audio.readyState >= 1) seekWhenReady();
			else audioEngine.audio.addEventListener("loadedmetadata", seekWhenReady, { once: true });
		});

		const persistTimer = setInterval(() => queueManager.persist(), 5000);
		const onUnload = () => queueManager.persist();
		window.addEventListener("beforeunload", onUnload);

		store.set(onClickAudioQualityTagAtom, toEmit(() => store.set(audioQualityDialogOpenedAtom, true)));
		store.set(onPlayOrResumeAtom, toEmit(() => {
			if (!audioEngine.hasSource) {
				if (queueManager.getCurrentSong()) {
					queueManager.playAt(Math.max(0, store.get(queueCurrentIndexAtom)));
				}
				return;
			}
			audioEngine.togglePlay();
		}));
		store.set(onRequestNextSongAtom, toEmit(() => queueManager.advanceForUser()));
		store.set(onRequestPrevSongAtom, toEmit(() => queueManager.retreatForUser()));
		store.set(onToggleShuffleAtom, toEmit(() => queueManager.toggleShuffle()));
		store.set(onCycleRepeatModeAtom, toEmit(() => queueManager.cycleRepeatMode()));
		store.set(onClickControlThumbAtom, toEmit(() => store.set(isLyricPageOpenedAtom, false)));
		store.set(onSeekPositionAtom, toEmit((time: number) => {
			store.set(musicPlayingPositionAtom, time);
			audioEngine.seek(time / 1000);
		}));
		store.set(onLyricLineClickAtom, toEmit((evt) => {
			const ms = evt.line.getLine().startTime;
			store.set(musicPlayingPositionAtom, ms);
			audioEngine.seek(ms / 1000);
		}));
		store.set(onChangeVolumeAtom, toEmit((volume: number) => {
			store.set(musicVolumeAtom, volume);
			audioEngine.setVolume(volume);
		}));
		// „…“ neben dem Songtitel: Song-Überschreibungsdaten des aktuellen Songs bearbeiten
		store.set(onRequestOpenMenuAtom, toEmit(() => {
			const id = store.get(musicIdAtom);
			if (!id) {
				toast.info(t("amll.noSongToEdit", "Es wird gerade kein Song abgespielt."));
				return;
			}
			store.set(isLyricPageOpenedAtom, false);
			location.hash = `#/song/${encodeURIComponent(id)}`;
		}));

		const onPlay = () => store.set(musicPlayingAtom, true);
		const onPause = () => store.set(musicPlayingAtom, false);
		const onEnded = () => queueManager.advanceForAutoEnd();
		const onAdvance = () => queueManager.onEngineAdvanced();
		const onLoaded = () => {
			if (audioEngine.duration > 0) store.set(musicDurationAtom, (audioEngine.duration * 1000) | 0);
		};
		const onError = (e: Event) => {
			toast.error(
				t("amll.loadAudioError", "Beim Laden der Audiodatei ist ein Fehler aufgetreten:\n{{error}}", {
					error: String((e as CustomEvent).detail),
				}),
			);
		};
		audioEngine.addEventListener("play", onPlay);
		audioEngine.addEventListener("pause", onPause);
		audioEngine.addEventListener("ended", onEnded);
		audioEngine.addEventListener("advance", onAdvance);
		audioEngine.addEventListener("loaded", onLoaded);
		audioEngine.addEventListener("error", onError);

		return () => {
			clearInterval(persistTimer);
			window.removeEventListener("beforeunload", onUnload);
			queueManager.persist();
			audioEngine.removeEventListener("play", onPlay);
			audioEngine.removeEventListener("pause", onPause);
			audioEngine.removeEventListener("ended", onEnded);
			audioEngine.removeEventListener("advance", onAdvance);
			audioEngine.removeEventListener("loaded", onLoaded);
			audioEngine.removeEventListener("error", onError);
			const noop = toEmit(() => {});
			for (const a of [
				onClickAudioQualityTagAtom, onPlayOrResumeAtom, onRequestNextSongAtom, onRequestPrevSongAtom,
				onToggleShuffleAtom, onCycleRepeatModeAtom, onClickControlThumbAtom, onSeekPositionAtom,
				onLyricLineClickAtom, onChangeVolumeAtom, onRequestOpenMenuAtom,
			]) {
				store.set(a as never, noop as never);
			}
		};
	}, [store, t]);

	return (
		<>
			<SongInfoContext />
			<LyricContext />
			<FFTToLowPassContext />
			<MusicQualityTagText />
		</>
	);
};
