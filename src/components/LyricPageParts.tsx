import {
	isLyricPageOpenedAtom,
	LyricSizePreset,
	lyricSizePresetAtom,
	musicIdAtom,
	musicQualityAtom,
	hideLyricViewAtom,
	onPlayOrResumeAtom,
	onRequestNextSongAtom,
	onRequestPrevSongAtom,
} from "@applemusic-like-lyrics/react-full";
import { CameraIcon, Cross1Icon, StopIcon } from "@radix-ui/react-icons";
import { Button, ContextMenu, DataList, Dialog, Flex, Separator } from "@radix-ui/themes";
import { AnimatePresence, motion } from "framer-motion";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { type FC, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { audioEngine } from "../audio/engine.ts";
import { toggleFavorite, useIsFavorite } from "./Favorite.tsx";
import { karaokeEnabledAtom } from "../states/audioSettings.ts";
import {
	audioQualityDialogOpenedAtom,
	BottomLyricDisplayMode,
	bottomLyricDisplayModeAtom,
	currentAudioInfoAtom,
	currentLyricAuthorsAtom,
	currentSongWritersAtom,
	enableAlwaysOnTopAtom,
	MusicContextMode,
	musicContextModeAtom,
	recordPanelOpenedAtom,
} from "../states/appAtoms.ts";

// ---------------------------------------------------------------------------
// Kontextmenü der Lyrics-Seite
// ---------------------------------------------------------------------------

export const AMLLContextMenuContent: FC = () => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const [hideLyric, setHideLyric] = useAtom(hideLyricViewAtom);
	const [alwaysOnTop, setAlwaysOnTop] = useAtom(enableAlwaysOnTopAtom);
	const setLyricOpened = useSetAtom(isLyricPageOpenedAtom);
	const setRecordOpened = useSetAtom(recordPanelOpenedAtom);
	const onPrev = useAtomValue(onRequestPrevSongAtom).onEmit;
	const onNext = useAtomValue(onRequestNextSongAtom).onEmit;
	const onPlay = useAtomValue(onPlayOrResumeAtom).onEmit;
	const musicId = useAtomValue(musicIdAtom);
	const mode = useAtomValue(musicContextModeAtom);
	const isFav = useIsFavorite(musicId);
	const [karaoke, setKaraoke] = useAtom(karaokeEnabledAtom);

	return (
		<ContextMenu.Content>
			<ContextMenu.Item onClick={onPrev} shortcut="Strg Alt ←">
				{t("amll.contextMenu.rewindSong", "Vorheriger Song")}
			</ContextMenu.Item>
			<ContextMenu.Item onClick={onPlay} shortcut="Strg Alt P">
				{t("amll.contextMenu.pauseOrResume", "Pause / Fortsetzen")}
			</ContextMenu.Item>
			<ContextMenu.Item onClick={onNext} shortcut="Strg Alt →">
				{t("amll.contextMenu.forwardSong", "Nächster Song")}
			</ContextMenu.Item>
			<ContextMenu.Separator />
			<ContextMenu.Item onClick={() => window.amll.win.toggleFullscreen()} shortcut="F11">
				{t("amll.contextMenu.toggleFullscreen", "Vollbild ein / aus")}
			</ContextMenu.Item>
			<ContextMenu.CheckboxItem checked={alwaysOnTop} onCheckedChange={(v) => setAlwaysOnTop(!!v)}>
				{t("amll.contextMenu.windowAlwaysOnTop", "Fenster immer im Vordergrund")}
			</ContextMenu.CheckboxItem>
			<ContextMenu.Separator />
			<ContextMenu.CheckboxItem checked={karaoke} disabled={mode !== MusicContextMode.Local} onCheckedChange={(v) => setKaraoke(!!v)}>
				{t("karaoke.menu", "Karaoke-Modus")}
			</ContextMenu.CheckboxItem>
			<ContextMenu.CheckboxItem
				checked={isFav}
				disabled={mode !== MusicContextMode.Local || !musicId}
				onCheckedChange={() => musicId && toggleFavorite(musicId)}
			>
				{t("favorite.menu", "Lieblingssong")}
			</ContextMenu.CheckboxItem>
			<ContextMenu.CheckboxItem checked={!hideLyric} onCheckedChange={(v) => setHideLyric(!v)}>
				{t("amll.contextMenu.toggleLyrics", "Lyrics anzeigen")}
			</ContextMenu.CheckboxItem>
			<ContextMenu.Item
				disabled={mode !== MusicContextMode.Local || !musicId}
				onClick={() => {
					setLyricOpened(false);
					navigate(`/song/${musicId}`);
				}}
			>
				{t("amll.contextMenu.editMusicOverrideMessage", "Song-Überschreibungsdaten bearbeiten")}
			</ContextMenu.Item>
			<ContextMenu.Separator />
			<ContextMenu.Item onClick={() => setRecordOpened(true)}>
				{t("amll.contextMenu.openRecorder", "Aufnahme-Panel öffnen")}
			</ContextMenu.Item>
			<ContextMenu.Item onClick={() => window.amll.screenshot.openWindow()}>
				{t("amll.contextMenu.openScreenshotTool", "Screenshot-Werkzeug öffnen")}
			</ContextMenu.Item>
			<ContextMenu.Separator />
			<ContextMenu.Item onClick={() => setLyricOpened(false)} shortcut="Esc">
				{t("amll.contextMenu.exitLyricPage", "Lyrics-Seite verlassen")}
			</ContextMenu.Item>
		</ContextMenu.Content>
	);
};

// ---------------------------------------------------------------------------
// Songwriter / Lyrics-Autoren unter den Lyrics
// ---------------------------------------------------------------------------

function bottomFontSize(preset: LyricSizePreset) {
	switch (preset) {
		case LyricSizePreset.Tiny: return "max(max(1.5vh, 0.75vw), 10px)";
		case LyricSizePreset.ExtraSmall: return "max(max(1.8vh, 0.9vw), 10px)";
		case LyricSizePreset.Small: return "max(max(2.4vh, 1.2vw), 10px)";
		case LyricSizePreset.Large: return "max(max(3.6vh, 1.8vw), 12px)";
		case LyricSizePreset.ExtraLarge: return "max(max(4.2vh, 2.1vw), 14px)";
		case LyricSizePreset.Huge: return "max(max(4.8vh, 2.4vw), 16px)";
		default: return "max(max(3vh, 1.5vw), 10px)";
	}
}

export const BottomLyricInfo: FC = () => {
	const { t } = useTranslation();
	const mode = useAtomValue(bottomLyricDisplayModeAtom);
	const authors = useAtomValue(currentLyricAuthorsAtom);
	const writers = useAtomValue(currentSongWritersAtom);
	const preset = useAtomValue(lyricSizePresetAtom);

	const content = useMemo(() => {
		const hasAuthors = authors.length > 0;
		const hasWriters = writers.length > 0;
		const renderAuthors = () => (
			<>
				<strong>{t("bottom_lyric.lyricAuthor", "Lyrics von:")} </strong>
				{authors.map((a, i) => (
					<span key={a}>
						<a
							href={`https://github.com/${a}`}
							onClick={(e) => {
								e.preventDefault();
								window.amll.shell.openExternal(`https://github.com/${a}`);
							}}
						>
							{a}
						</a>
						{i < authors.length - 1 ? ", " : ""}
					</span>
				))}
			</>
		);
		const renderWriters = () => (
			<>
				<strong>{t("bottom_lyric.songWriter", "Geschrieben von:")} </strong>
				{writers.join(", ")}
			</>
		);
		switch (mode) {
			case BottomLyricDisplayMode.OnlyLyricAuthors: return hasAuthors ? renderAuthors() : null;
			case BottomLyricDisplayMode.OnlySongWriters: return hasWriters ? renderWriters() : null;
			case BottomLyricDisplayMode.PreferLyricAuthors:
				return hasAuthors ? renderAuthors() : hasWriters ? renderWriters() : null;
			case BottomLyricDisplayMode.PreferSongWriters:
				return hasWriters ? renderWriters() : hasAuthors ? renderAuthors() : null;
			default: return null;
		}
	}, [mode, authors, writers, t]);

	if (!content) return null;
	return (
		<div className="bottom-lyric-info" style={{ fontSize: bottomFontSize(preset) }}>
			{content}
		</div>
	);
};

// ---------------------------------------------------------------------------
// Audioqualitäts-Dialog
// ---------------------------------------------------------------------------

export const AudioQualityDialog: FC = () => {
	const { t } = useTranslation();
	const [opened, setOpened] = useAtom(audioQualityDialogOpenedAtom);
	const quality = useAtomValue(musicQualityAtom);
	const info = useAtomValue(currentAudioInfoAtom);
	return (
		<Dialog.Root open={opened} onOpenChange={setOpened}>
			<Dialog.Content width="fit-content" minWidth="340px">
				<Dialog.Title>{t("amll.audioQuality.title", "Audio-Details")}</Dialog.Title>
				<Separator size="4" my="3" />
				<DataList.Root>
					<DataList.Item>
						<DataList.Label>{t("amll.audioQuality.codec", "Audio-Codec")}</DataList.Label>
						<DataList.Value>{quality.codec}{info?.codecProfile ? ` (${info.codecProfile})` : ""}</DataList.Value>
					</DataList.Item>
					<DataList.Item>
						<DataList.Label>{t("amll.audioQuality.channels", "Audiokanäle")}</DataList.Label>
						<DataList.Value>{quality.channels}</DataList.Value>
					</DataList.Item>
					<DataList.Item>
						<DataList.Label>{t("amll.audioQuality.sampleRate", "Abtastrate")}</DataList.Label>
						<DataList.Value>{quality.sampleRate} Hz</DataList.Value>
					</DataList.Item>
					<DataList.Item>
						<DataList.Label>{t("amll.audioQuality.sampleFormat", "Sample-Format")}</DataList.Label>
						<DataList.Value>{quality.sampleFormat}</DataList.Value>
					</DataList.Item>
					{info?.bitsPerSample ? (
						<DataList.Item>
							<DataList.Label>{t("amll.audioQuality.bitDepth", "Bittiefe")}</DataList.Label>
							<DataList.Value>{info.bitsPerSample} Bit</DataList.Value>
						</DataList.Item>
					) : null}
					{info?.bitrate ? (
						<DataList.Item>
							<DataList.Label>{t("amll.audioQuality.bitrate", "Bitrate")}</DataList.Label>
							<DataList.Value>{Math.round(info.bitrate / 1000)} kbit/s</DataList.Value>
						</DataList.Item>
					) : null}
					{info?.container ? (
						<DataList.Item>
							<DataList.Label>{t("amll.audioQuality.container", "Container")}</DataList.Label>
							<DataList.Value>{info.container}</DataList.Value>
						</DataList.Item>
					) : null}
				</DataList.Root>
				<Separator size="4" my="3" />
				<Flex justify="end">
					<Dialog.Close>
						<Button>{t("common.dialog.close", "Schließen")}</Button>
					</Dialog.Close>
				</Flex>
			</Dialog.Content>
		</Dialog.Root>
	);
};

// ---------------------------------------------------------------------------
// Aufnahme-Panel (Screenshot in die Zwischenablage / Video mit Ton aufnehmen)
// ---------------------------------------------------------------------------

const PreviewVideo: FC<{ stream: MediaStream }> = ({ stream }) => {
	const ref = useRef<HTMLVideoElement>(null);
	useLayoutEffect(() => {
		if (ref.current) ref.current.srcObject = stream;
	}, [stream]);
	return <video autoPlay playsInline muted ref={ref} />;
};

export const RecordPanel: FC = () => {
	const { t } = useTranslation();
	const lyricOpened = useAtomValue(isLyricPageOpenedAtom);
	const [opened, setOpened] = useAtom(recordPanelOpenedAtom);
	const [stream, setStream] = useState<MediaStream>();
	const [recorder, setRecorder] = useState<MediaRecorder>();

	useEffect(() => {
		if (!lyricOpened || !opened) return;
		let ignore = false;
		let media: MediaStream | undefined;
		(async () => {
			try {
				media = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 120 } }, audio: false });
				if (ignore) {
					for (const tr of media.getTracks()) tr.stop();
					return;
				}
				media.getVideoTracks()[0].onended = () => {
					setOpened(false);
					setStream(undefined);
				};
				setStream(media);
			} catch (e) {
				if ((e as Error).name !== "NotAllowedError") toast.error(t("record.startFailed", "Aufnahme konnte nicht gestartet werden"));
				if (!ignore) setOpened(false);
			}
		})();
		return () => {
			ignore = true;
			for (const tr of media?.getTracks() ?? []) tr.stop();
			setStream(undefined);
		};
	}, [lyricOpened, opened, setOpened, t]);

	const takeScreenshot = async () => {
		if (!stream) return;
		(document.activeElement as HTMLElement | null)?.blur?.();
		const [track] = stream.getVideoTracks();
		const capture = new (window as unknown as { ImageCapture: new (t: MediaStreamTrack) => { grabFrame(): Promise<ImageBitmap> } }).ImageCapture(track);
		const frame = await capture.grabFrame();
		const canvas = document.createElement("canvas");
		canvas.width = frame.width;
		canvas.height = frame.height;
		canvas.getContext("bitmaprenderer")?.transferFromImageBitmap(frame);
		canvas.toBlob((blob) => {
			if (!blob) return;
			navigator.clipboard
				.write([new ClipboardItem({ "image/png": blob })])
				.then(() => toast.success(t("record.copied", "Bild wurde in die Zwischenablage kopiert")))
				.catch((err) => toast.error(String(err)));
		});
	};

	const toggleRecording = async () => {
		if (recorder) {
			recorder.stop();
			setRecorder(undefined);
			return;
		}
		if (!stream) return;
		const audio = await audioEngine.getRecordingStream();
		const combined = new MediaStream([...stream.getVideoTracks(), ...(audio?.getAudioTracks() ?? [])]);
		const mimeType = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"].find(
			(m) => MediaRecorder.isTypeSupported(m),
		);
		const rec = new MediaRecorder(combined, { videoBitsPerSecond: 20_000_000, mimeType });
		const chunks: Blob[] = [];
		rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
		rec.onstop = async () => {
			const ext = mimeType?.startsWith("video/mp4") ? "mp4" : "webm";
			const blob = new Blob(chunks, { type: mimeType });
			const saved = await window.amll.dialog.saveFile(
				`Verse-${new Date().toISOString().replace(/[:.]/g, "-")}.${ext}`,
				new Uint8Array(await blob.arrayBuffer()),
			);
			if (saved) toast.success(t("record.saved", "Aufnahme gespeichert: {{path}}", { path: saved }));
			setRecorder(undefined);
		};
		rec.start(1000);
		setRecorder(rec);
	};

	return (
		<div className="record-panel-container">
			<AnimatePresence>
				{opened && stream && (
					<motion.div
						className="record-panel"
						initial={{ scale: 0.8, opacity: 0 }}
						animate={{ scale: 1, opacity: 1, transition: { type: "spring", damping: 15 } }}
						exit={{ scale: 0.8, opacity: 0 }}
					>
						<button type="button" onClick={takeScreenshot} title={t("record.screenshot", "Screenshot kopieren")}>
							<CameraIcon />
						</button>
						<button
							type="button"
							onClick={toggleRecording}
							style={recorder ? { background: "var(--red-9)" } : undefined}
							title={t("record.record", "Aufnahme starten/stoppen")}
						>
							{recorder ? (
								<StopIcon />
							) : (
								<span style={{ width: "1em", height: "1em", borderRadius: "50%", background: "var(--red-9)" }} />
							)}
						</button>
						<PreviewVideo stream={stream} />
						<button type="button" onClick={() => setOpened(false)}>
							<Cross1Icon />
						</button>
					</motion.div>
				)}
			</AnimatePresence>
		</div>
	);
};
