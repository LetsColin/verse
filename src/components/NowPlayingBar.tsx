import {
	isLyricPageOpenedAtom,
	musicArtistsAtom,
	musicCoverAtom,
	musicDurationAtom,
	musicNameAtom,
	musicPlayingAtom,
	musicPlayingPositionAtom,
	musicVolumeAtom,
	onChangeVolumeAtom,
	onPlayOrResumeAtom,
	onRequestNextSongAtom,
	onRequestPrevSongAtom,
	onSeekPositionAtom,
} from "@applemusic-like-lyrics/react-full";
import {
	ListBulletIcon,
	PauseIcon,
	PlayIcon,
	SpeakerLoudIcon,
	SpeakerModerateIcon,
	SpeakerOffIcon,
	SpeakerQuietIcon,
	TrackNextIcon,
	TrackPreviousIcon,
} from "@radix-ui/react-icons";
import { IconButton, Slider, Tooltip } from "@radix-ui/themes";
import classNames from "classnames";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { type FC, type MouseEvent, useEffect, useRef, type WheelEvent } from "react";
import { useTranslation } from "react-i18next";
import { hideNowPlayingBarAtom, lyricPageWarmAtom, playlistCardOpenedAtom } from "../states/appAtoms.ts";
import { NowPlaylistCard } from "./NowPlaylistCard.tsx";
import { LyricPageFavorite } from "./Favorite.tsx";

export const LyricIcon = ({ size = 28 }: { size?: number }) => (
	<svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
		<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h9a1.5 1.5 0 0 1 0 3h-9A1.5 1.5 0 0 1 4 5.5Zm0 6A1.5 1.5 0 0 1 5.5 10h13a1.5 1.5 0 0 1 0 3h-13A1.5 1.5 0 0 1 4 11.5Zm0 6A1.5 1.5 0 0 1 5.5 16h6a1.5 1.5 0 0 1 0 3h-6A1.5 1.5 0 0 1 4 17.5Z" />
	</svg>
);

/** Lautstärke direkt in der Wiedergabeleiste: Klick aufs Symbol = stumm, Mausrad = feiner regeln */
const VolumeControl: FC = () => {
	const { t } = useTranslation();
	const volume = useAtomValue(musicVolumeAtom);
	const onChange = useAtomValue(onChangeVolumeAtom).onEmit;
	const beforeMute = useRef(0.5);
	const set = (v: number) => onChange?.(Math.min(1, Math.max(0, Math.round(v * 100) / 100)));
	const Icon = volume === 0 ? SpeakerOffIcon : volume < 0.34 ? SpeakerQuietIcon : volume < 0.67 ? SpeakerModerateIcon : SpeakerLoudIcon;
	return (
		<div
			className="playbar-volume"
			onWheel={(e: WheelEvent) => set(volume + (e.deltaY < 0 ? 0.05 : -0.05))}
		>
			<Tooltip content={volume === 0 ? t("playbar.unmute", "Ton an") : t("playbar.mute", "Stumm")}>
				<button
					type="button"
					className="media-btn small"
					onClick={() => {
						if (volume > 0) {
							beforeMute.current = volume;
							set(0);
						} else set(beforeMute.current || 0.5);
					}}
				>
					<Icon width={18} height={18} />
				</button>
			</Tooltip>
			<Slider
				size="1"
				min={0}
				max={1}
				step={0.01}
				value={[volume]}
				onValueChange={([v]) => set(v)}
				aria-label={t("playbar.volume", "Lautstärke")}
				style={{ width: 110 }}
			/>
			<span className="volume-value">{Math.round(volume * 100)}</span>
		</div>
	);
};

/**
 * Fortschrittsleiste: rechnet zwischen den (seltenen) Positions-Updates selbst weiter und
 * ändert die Anzeige nur, wenn sie sich um mindestens einen Pixel bewegt – statt 60–144× pro Sekunde.
 */
const ProgressLine: FC = () => {
	const pos = useAtomValue(musicPlayingPositionAtom);
	const dur = useAtomValue(musicDurationAtom);
	const playing = useAtomValue(musicPlayingAtom);
	const onSeek = useAtomValue(onSeekPositionAtom).onEmit;
	const trackRef = useRef<HTMLDivElement>(null);
	const barRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const track = trackRef.current;
		const bar = barRef.current;
		if (!track || !bar) return;
		const t0 = performance.now();
		let width = track.clientWidth || 1;
		let lastPx = -1;
		const apply = () => {
			const cur = playing ? pos + (performance.now() - t0) : pos;
			const frac = dur > 0 ? Math.min(1, Math.max(0, cur / dur)) : 0;
			const px = Math.round(frac * width);
			if (px === lastPx) return;
			lastPx = px;
			bar.style.transform = `scaleX(${frac})`;
		};
		apply();
		const ro = new ResizeObserver(() => {
			width = track.clientWidth || 1;
			lastPx = -1;
			apply();
		});
		ro.observe(track);
		// so oft, wie die Leiste einen Pixel weiterrückt (z. B. 3-Min.-Song, 1100 px → alle 160 ms)
		const timer = playing && dur > 0 ? window.setInterval(apply, Math.max(16, Math.min(250, dur / width))) : 0;
		return () => {
			ro.disconnect();
			clearInterval(timer);
		};
	}, [pos, dur, playing]);

	const onClick = (e: MouseEvent<HTMLDivElement>) => {
		const rect = e.currentTarget.getBoundingClientRect();
		onSeek?.(((e.clientX - rect.left) / rect.width) * dur);
	};
	return (
		<div className="progress" onClick={onClick} ref={trackRef}>
			<div ref={barRef} />
		</div>
	);
};

export const NowPlayingBar: FC = () => {
	const { t } = useTranslation();
	const hide = useAtomValue(hideNowPlayingBarAtom);
	const name = useAtomValue(musicNameAtom);
	const artists = useAtomValue(musicArtistsAtom);
	const playing = useAtomValue(musicPlayingAtom);
	const cover = useAtomValue(musicCoverAtom);
	const [queueOpened, setQueueOpened] = useAtom(playlistCardOpenedAtom);
	const setLyricOpened = useSetAtom(isLyricPageOpenedAtom);
	const setWarm = useSetAtom(lyricPageWarmAtom);
	const onPlayOrResume = useAtomValue(onPlayOrResumeAtom).onEmit;
	const onPrev = useAtomValue(onRequestPrevSongAtom).onEmit;
	const onNext = useAtomValue(onRequestNextSongAtom).onEmit;

	return (
		<>
			{queueOpened && <NowPlaylistCard />}
			<div className={classNames("playbar", hide && "hide")}>
				<div className="section">
					<button
						type="button"
						className="cover-button"
						style={{ backgroundImage: cover ? `url(${cover})` : undefined }}
						onClick={() => setLyricOpened(true)}
						onPointerEnter={() => setWarm(true)}
						onPointerLeave={() => setWarm(false)}
						title={t("playbar.openLyrics", "Lyrics-Seite öffnen")}
					>
						<div className="overlay">
							<LyricIcon />
						</div>
					</button>
					<div className="info">
						<span className="name">{name || t("playbar.nothing", "Nichts wird abgespielt")}</span>
						<span className="artists">{artists.map((a) => a.name).join(", ")}</span>
					</div>
					<div style={{ marginLeft: 8 }}>
						<LyricPageFavorite variant="bar" />
					</div>
				</div>
				<div className="section center">
					<button type="button" className="media-btn" onClick={onPrev}>
						<TrackPreviousIcon width={22} height={22} />
					</button>
					<button type="button" className="media-btn big" onClick={onPlayOrResume}>
						{playing ? <PauseIcon width={28} height={28} /> : <PlayIcon width={28} height={28} />}
					</button>
					<button type="button" className="media-btn" onClick={onNext}>
						<TrackNextIcon width={22} height={22} />
					</button>
				</div>
				<div className="section right">
					<VolumeControl />
					<Tooltip content={t("playbar.playlist.title", "Aktuelle Warteschlange")}>
						<IconButton variant={queueOpened ? "solid" : "soft"} onClick={() => setQueueOpened((v) => !v)}>
							<ListBulletIcon />
						</IconButton>
					</Tooltip>
				</div>
				<ProgressLine />
			</div>
		</>
	);
};
