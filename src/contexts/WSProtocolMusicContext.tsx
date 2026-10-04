import type { LyricLine } from "@applemusic-like-lyrics/core";
import { FFTPlayer } from "@applemusic-like-lyrics/fft";
import {
	fftDataAtom,
	fftDataRangeAtom,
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
	musicVolumeAtom,
	onChangeVolumeAtom,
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
} from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { type FC, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { audioEngine } from "../audio/engine.ts";
import {
	currentLyricAuthorsAtom,
	currentSongWritersAtom,
	languageAtom,
	wsProtocolConnectedAddrsAtom,
	wsProtocolListenAddrAtom,
	wsProtocolAccessTokenAtom,
} from "../states/appAtoms.ts";
import { handleTTMLParsing } from "../utils/ttml-parser.ts";
import { FFTToLowPassContext } from "./FFTToLowPassContext.tsx";

type WSCommand =
	| { command: "pause" }
	| { command: "resume" }
	| { command: "forwardSong" }
	| { command: "backwardSong" }
	| { command: "setVolume"; volume: number }
	| { command: "seekPlayProgress"; progress: number }
	| { command: "setRepeatMode"; mode: RepeatMode }
	| { command: "setShuffleMode"; enabled: boolean };

function toBytes(data: unknown): Uint8Array {
	if (data instanceof Uint8Array) return data;
	if (Array.isArray(data)) return new Uint8Array(data);
	if (typeof data === "string") {
		const bin = atob(data);
		const out = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
		return out;
	}
	return new Uint8Array();
}

/**
 * Empfängt Wiedergabezustände von beliebigen Clients, die das AMLL WS Protocol sprechen
 * (z. B. BetterNCM-/Spicetify-Plugins), und zeigt sie auf der Lyrics-Seite an.
 */
export const WSProtocolMusicContext: FC = () => {
	const listenAddr = useAtomValue(wsProtocolListenAddrAtom);
	const accessToken = useAtomValue(wsProtocolAccessTokenAtom);
	const fftRange = useAtomValue(fftDataRangeAtom);
	const setConnected = useSetAtom(wsProtocolConnectedAddrsAtom);
	const store = useStore();
	const { t } = useTranslation();
	const fftRef = useRef<FFTPlayer | undefined>(undefined);
	const lastProgressRef = useRef({ pos: 0, at: performance.now() });

	// Lokale Wiedergabe pausieren, solange der WS-Modus aktiv ist
	useEffect(() => {
		audioEngine.pause();
	}, []);

	useEffect(() => {
		let canceled = false;
		const fft = new FFTPlayer();
		fft.setFreqRange(fftRange[0], fftRange[1]);
		fftRef.current = fft;
		const buf = new Float32Array(64);
		const onFrame = () => {
			if (canceled) return;
			if (store.get(isLyricPageOpenedAtom)) {
				fft.read(buf);
				store.set(fftDataAtom, Array.from(buf));
			}
			// Zwischen Fortschrittsmeldungen weiterinterpolieren
			if (store.get(musicPlayingAtom)) {
				const { pos, at } = lastProgressRef.current;
				const est = pos + (performance.now() - at);
				const dur = store.get(musicDurationAtom);
				store.set(musicPlayingPositionAtom, Math.min(dur || est, est) | 0);
			}
			requestAnimationFrame(onFrame);
		};
		requestAnimationFrame(onFrame);
		return () => {
			canceled = true;
			fft.free();
			fftRef.current = undefined;
		};
	}, [fftRange, store]);

	useEffect(() => {
		setConnected(new Set());
		store.set(musicNameAtom, t("ws.waiting", "Warte auf Verbindung …"));
		store.set(musicAlbumNameAtom, "");
		store.set(musicCoverAtom, "");
		store.set(musicCoverIsVideoAtom, false);
		store.set(musicArtistsAtom, []);
		store.set(musicLyricLinesAtom, []);
		store.set(isShuffleActiveAtom, false);
		store.set(repeatModeAtom, RepeatMode.Off);
		store.set(musicPlayingAtom, false);
		store.set(musicPlayingPositionAtom, 0);
		store.set(musicDurationAtom, 0);
		lastProgressRef.current = { pos: 0, at: performance.now() };
		store.set(currentLyricAuthorsAtom, []);
		store.set(currentSongWritersAtom, []);

		const sendCommand = (value: WSCommand) => window.amll.ws.broadcast({ type: "command", value });
		const toEmit = <T,>(onEmit: T) => ({ onEmit });
		store.set(onToggleShuffleAtom, toEmit(() =>
			sendCommand({ command: "setShuffleMode", enabled: !store.get(isShuffleActiveAtom) })));
		store.set(onCycleRepeatModeAtom, toEmit(() => {
			const cur = store.get(repeatModeAtom);
			const next = cur === RepeatMode.Off ? RepeatMode.All : cur === RepeatMode.All ? RepeatMode.One : RepeatMode.Off;
			sendCommand({ command: "setRepeatMode", mode: next });
		}));
		store.set(onRequestNextSongAtom, toEmit(() => sendCommand({ command: "forwardSong" })));
		store.set(onRequestPrevSongAtom, toEmit(() => sendCommand({ command: "backwardSong" })));
		store.set(onPlayOrResumeAtom, toEmit(() =>
			sendCommand({ command: store.get(musicPlayingAtom) ? "pause" : "resume" })));
		store.set(onSeekPositionAtom, toEmit((progress: number) => {
			lastProgressRef.current = { pos: progress, at: performance.now() };
			sendCommand({ command: "seekPlayProgress", progress: progress | 0 });
		}));
		store.set(onLyricLineClickAtom, toEmit((evt, playerRef) => {
			sendCommand({ command: "seekPlayProgress", progress: evt.line.getLine().startTime | 0 });
			playerRef?.lyricPlayer?.resetScroll();
		}));
		store.set(onChangeVolumeAtom, toEmit((volume: number) => sendCommand({ command: "setVolume", volume })));
		store.set(onClickControlThumbAtom, toEmit(() => store.set(isLyricPageOpenedAtom, false)));
		store.set(onRequestOpenMenuAtom, toEmit(() =>
			toast.info(t("ws.noOverride", "Im WS-Protokoll-Modus gibt es keine lokalen Song-Daten zum Bearbeiten."))));

		let coverUrl = "";
		const offPayload = window.amll.ws.onPayload((payload) => {
			if (payload?.type !== "state") return;
			const state = payload.value;
			switch (state.update) {
				case "setMusic":
					store.set(musicIdAtom, state.musicId);
					store.set(musicNameAtom, state.musicName);
					store.set(musicAlbumNameAtom, state.albumName);
					store.set(musicDurationAtom, state.duration);
					store.set(musicArtistsAtom, (state.artists ?? []).map((a: { id: string; name: string }) => ({ id: a.id, name: a.name })));
					store.set(musicPlayingPositionAtom, 0);
					lastProgressRef.current = { pos: 0, at: performance.now() };
					break;
				case "setCover": {
					if (coverUrl) URL.revokeObjectURL(coverUrl);
					coverUrl = "";
					if (state.source === "uri") {
						store.set(musicCoverAtom, state.url);
					} else {
						const bytes = toBytes(state.image?.data);
						const blob = new Blob([bytes as BlobPart], { type: state.image?.mimeType || "image/png" });
						coverUrl = URL.createObjectURL(blob);
						store.set(musicCoverAtom, coverUrl);
					}
					store.set(musicCoverIsVideoAtom, false);
					break;
				}
				case "setLyric": {
					let lines: LyricLine[];
					let meta: [string, string[]][] = [];
					if (state.format === "structured") {
						lines = state.lines;
					} else {
						try {
							const res = handleTTMLParsing(state.data, store.get(languageAtom));
							lines = res.lines;
							meta = res.metadata;
						} catch (e) {
							toast.error(t("ws-protocol.toast.ttmlParseError", "Fehler beim Parsen der TTML-Lyrics vom WS-Sender: {{error}}", { error: String(e) }));
							return;
						}
					}
					const processed = lines.map((line) => ({
						...line,
						words: line.words.map((w) => ({ ...w, obscene: false })),
					}));
					store.set(musicLyricLinesAtom, processed);
					store.set(currentLyricAuthorsAtom, meta.find(([k]) => k === "ttmlAuthorGithubLogin")?.[1] ?? []);
					store.set(currentSongWritersAtom, meta.find(([k]) => k === "songwriters")?.[1] ?? []);
					break;
				}
				case "progress":
					lastProgressRef.current = { pos: state.progress, at: performance.now() };
					store.set(musicPlayingPositionAtom, state.progress);
					break;
				case "volume":
					store.set(musicVolumeAtom, state.volume);
					break;
				case "paused":
					store.set(musicPlayingAtom, false);
					break;
				case "resumed":
					lastProgressRef.current = { pos: store.get(musicPlayingPositionAtom), at: performance.now() };
					store.set(musicPlayingAtom, true);
					break;
				case "audioData": {
					const bytes = toBytes(state.data);
					const aligned = new Uint8Array(bytes.byteLength - (bytes.byteLength % 2));
					aligned.set(bytes.subarray(0, aligned.length));
					fftRef.current?.pushDataI16(48000, 2, new Int16Array(aligned.buffer));
					break;
				}
				case "modeChanged":
					store.set(repeatModeAtom, state.repeat);
					store.set(isShuffleActiveAtom, state.shuffle);
					break;
			}
		});
		const offConnected = window.amll.ws.onConnected((addr) => {
			window.amll.ws.broadcast({ type: "ping" });
			setConnected((prev) => new Set([...prev, addr]));
		});
		const offDisconnected = window.amll.ws.onDisconnected((addr) =>
			setConnected((prev) => new Set([...prev].filter((v) => v !== addr))),
		);
		const offError = window.amll.ws.onError((msg) => console.warn(msg));

		window.amll.ws.start(listenAddr || "127.0.0.1:11444", accessToken);
		window.amll.ws.connections().then((a) => setConnected(new Set(a)));

		return () => {
			offPayload();
			offConnected();
			offDisconnected();
			offError();
			window.amll.ws.stop();
			if (coverUrl) URL.revokeObjectURL(coverUrl);
			const noop = { onEmit: () => {} };
			for (const a of [
				onRequestNextSongAtom, onRequestPrevSongAtom, onPlayOrResumeAtom, onSeekPositionAtom,
				onLyricLineClickAtom, onChangeVolumeAtom, onClickControlThumbAtom, onToggleShuffleAtom,
				onCycleRepeatModeAtom, onRequestOpenMenuAtom,
			]) {
				store.set(a as never, noop as never);
			}
			store.set(musicNameAtom, "");
			store.set(musicAlbumNameAtom, "");
			store.set(musicCoverAtom, "");
			store.set(musicArtistsAtom, []);
			store.set(musicIdAtom, "");
			store.set(musicDurationAtom, 0);
			store.set(musicPlayingPositionAtom, 0);
			store.set(musicPlayingAtom, false);
			store.set(musicLyricLinesAtom, []);
		};
	}, [listenAddr, accessToken, setConnected, store, t]);

	return <FFTToLowPassContext />;
};
