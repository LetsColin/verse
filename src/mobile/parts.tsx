import {
	hideLyricViewAtom,
	isLyricPageOpenedAtom,
	isShuffleActiveAtom,
	musicCoverAtom,
	musicDurationAtom,
	musicPlayingAtom,
	musicPlayingPositionAtom,
	PrebuiltLyricPlayer,
	RepeatMode,
	repeatModeAtom,
	VerticalCoverLayout,
	verticalCoverLayoutAtom,
} from "@applemusic-like-lyrics/react-full";
import classNames from "classnames";
import { atom, useAtom, useAtomValue, useSetAtom } from "jotai";
import { type FC, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { coverUrl } from "./api.ts";
import { downloadedAtom } from "./downloads.ts";
import { ERA_SUGGESTIONS, eraHue, eraShort, formatDate, infoLine, normalizeDate, toInput } from "../utils/eras-core.ts";
import { type VersionRow, versionLabel } from "../utils/versions-core.ts";
import { asDoneIdsAtom, queueAutoSync } from "./autosync.ts";
import { autoSyncEnabledAtom, eraInfoAtom, immersiveCoverAtom, lyricsCoverBgAtom, swipeGesturesAtom } from "./features.ts";
import { haptic } from "./haptics.ts";
import { Icon } from "./icons.tsx";
import { navigate } from "./nav.ts";
import { toast } from "react-toastify";
import { isRealApp, VerseNative } from "./native.ts";
import { audioRouteAtom, currentSongAtom, player, queueAtom, queueIndexAtom, queueSheetOpenAtom, songMenuAtom } from "./player.ts";
import { addToPlaylist, createPlaylist, libraryAtom, type MSong, removeFromPlaylist, saveSongInfo, songMapAtom, toggleFavorite } from "./store.ts";

export { Icon } from "./icons.tsx";

// ---------------------------------------------------------------------------
// Cover (blendet weich ein, sobald es geladen ist)
// ---------------------------------------------------------------------------

const CoverImg: FC<{ src: string; onError?: () => void }> = ({ src, onError }) => {
	const [loaded, setLoaded] = useState(false);
	return <img src={src} alt="" loading="lazy" decoding="async" className={loaded ? "in" : ""} onLoad={() => setLoaded(true)} onError={onError} />;
};

export const Cover: FC<{ song?: MSong; size: number; radius?: number; px?: number; className?: string }> = ({ song, size, radius = 8, px, className }) => {
	const [failed, setFailed] = useState(false);
	const url = coverUrl(song, px ?? (size > 90 ? 600 : 160));
	return (
		<div className={classNames("m-cover", className)} style={{ width: size, height: size, borderRadius: radius }}>
			{url && !failed ? <CoverImg key={url} src={url} onError={() => setFailed(true)} /> : <Icon name="wave" size={Math.max(14, size * 0.36)} />}
		</div>
	);
};

/** Playlist-Cover: eigenes Bild oder Mosaik aus den ersten Songs */
export const MosaicCover: FC<{ songIds: string[]; size: number; radius?: number; custom?: string }> = ({ songIds, size, radius = 10, custom }) => {
	const map = useAtomValue(songMapAtom);
	if (custom)
		return (
			<div className="m-cover" style={{ width: size, height: size, borderRadius: radius }}>
				<CoverImg src={custom} />
			</div>
		);
	const songs = songIds.map((id) => map.get(id)).filter((s): s is MSong => !!s?.coverV);
	const unique = songs.filter((s, i) => songs.findIndex((x) => x.coverV === s.coverV) === i).slice(0, 4);
	if (unique.length < 4) return <Cover song={unique[0]} size={size} radius={radius} />;
	return (
		<div className="m-cover mosaic" style={{ width: size, height: size, borderRadius: radius }}>
			{unique.map((s) => (
				<CoverImg key={s.id} src={coverUrl(s, size > 120 ? 300 : 160)} />
			))}
		</div>
	);
};

// ---------------------------------------------------------------------------
// Songzeile (Tippen = abspielen, lange drücken = Menü, wischen = einreihen)
// ---------------------------------------------------------------------------

const SWIPE_AT = 76;

export const SongRow: FC<{
	song: MSong;
	onPlay: () => void;
	playlistId?: number;
	/** Versionen-Knopf bzw. Versions-Name */
	version?: ReactNode;
	/** Zeile ist eine Version unter einem Song (eingerückt) */
	child?: boolean;
}> = ({ song, onPlay, playlistId, version, child }) => {
	const eraOn = useAtomValue(eraInfoAtom);
	const current = useAtomValue(currentSongAtom);
	const playing = useAtomValue(musicPlayingAtom);
	const downloaded = useAtomValue(downloadedAtom).has(song.id);
	const swipeOn = useAtomValue(swipeGesturesAtom);
	const setMenu = useSetAtom(songMenuAtom);
	const setMenuContext = useSetAtom(menuPlaylistAtom);
	const timer = useRef(0);
	const rowRef = useRef<HTMLDivElement>(null);
	const wrapRef = useRef<HTMLDivElement>(null);
	const g = useRef<{ x: number; y: number; dx: number; mode: "?" | "h" | "v"; armed: number; moved: boolean } | null>(null);
	const openMenu = () => {
		haptic("medium");
		setMenuContext(playlistId ?? null);
		setMenu(song);
	};
	const isCurrent = current?.id === song.id;

	const onTouchStart = (e: React.TouchEvent) => {
		const t = e.touches[0];
		g.current = { x: t.clientX, y: t.clientY, dx: 0, mode: "?", armed: 0, moved: false };
		timer.current = window.setTimeout(openMenu, 550);
	};
	const onTouchMove = (e: React.TouchEvent) => {
		const s = g.current;
		if (!s) return;
		const t = e.touches[0];
		const dx = t.clientX - s.x;
		const dy = t.clientY - s.y;
		if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
			clearTimeout(timer.current);
			s.moved = true;
		}
		if (s.mode === "?" && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) s.mode = swipeOn && Math.abs(dx) > Math.abs(dy) * 1.3 ? "h" : "v";
		if (s.mode !== "h" || !rowRef.current || !wrapRef.current) return;
		// mit Widerstand hinter der Schwelle
		const over = Math.max(0, Math.abs(dx) - SWIPE_AT);
		const shown = Math.sign(dx) * (Math.min(Math.abs(dx), SWIPE_AT) + over * 0.35);
		s.dx = dx;
		rowRef.current.style.transition = "none";
		rowRef.current.style.transform = `translateX(${shown}px)`;
		wrapRef.current.dataset.side = dx > 0 ? "left" : "right";
		const armed = Math.abs(dx) >= SWIPE_AT ? Math.sign(dx) : 0;
		if (armed !== s.armed) {
			s.armed = armed;
			wrapRef.current.dataset.armed = armed ? "1" : "";
			if (armed) haptic("select");
		}
	};
	const onTouchEnd = () => {
		clearTimeout(timer.current);
		const s = g.current;
		if (!s) return;
		if (s.mode === "h" && rowRef.current) {
			rowRef.current.style.transition = "";
			rowRef.current.style.transform = "";
			if (s.armed > 0) player.playNext(song);
			if (s.armed < 0) player.addToQueue(song);
			if (s.armed) haptic("success");
		}
		if (wrapRef.current) {
			const wrap = wrapRef.current;
			wrap.dataset.armed = "";
			if (s.mode === "h") setTimeout(() => (wrap.dataset.side = ""), 450);
		}
		// nach einem Wischen nicht zusätzlich abspielen
		if (s.moved) setTimeout(() => (g.current = null), 0);
		else g.current = null;
	};

	return (
		<div className="m-swipe" ref={wrapRef}>
			<div className="m-swipe-bg left">
				<Icon name="playNext" size={22} />
				<span>Als Nächstes</span>
			</div>
			<div className="m-swipe-bg right">
				<span>Warteschlange</span>
				<Icon name="playLater" size={22} />
			</div>
			<div
				ref={rowRef}
				className={classNames("m-song", isCurrent && "active", child && "version-child")}
				onClick={() => {
					if (g.current?.moved) return;
					haptic("light");
					onPlay();
				}}
				onContextMenu={(e) => {
					e.preventDefault();
					openMenu();
				}}
				onTouchStart={onTouchStart}
				onTouchMove={onTouchMove}
				onTouchEnd={onTouchEnd}
				onTouchCancel={onTouchEnd}
			>
				<div className="m-song-cover">
					<Cover song={song} size={48} />
					{isCurrent && (
						<div className={classNames("m-eq-bars", playing && "on")}>
							<i />
							<i />
							<i />
						</div>
					)}
				</div>
				<div className="m-song-meta">
					<div className="m-song-title-row">
						<div className="m-song-title">{song.name}</div>
						{version}
					</div>
					<div className="m-song-sub">
						{downloaded && <Icon name="downloaded" size={13} style={{ color: "var(--m-muted)", flexShrink: 0 }} />}
						{eraOn && song.era && <EraTag era={song.era} />}
						<span>{song.artists}</span>
					</div>
				</div>
				{song.fav ? <Icon name="heartFill" size={14} style={{ color: "var(--accent-9)", flexShrink: 0 }} /> : null}
				<button
					type="button"
					className="m-icon-btn"
					onClick={(e) => {
						e.stopPropagation();
						openMenu();
					}}
				>
					<Icon name="more" size={20} />
				</button>
			</div>
		</div>
	);
};

/** Farbige Ära-Kennzeichnung (kurz) */
export const EraTag: FC<{ era: string; long?: boolean }> = ({ era, long }) => (
	<span className="m-era-tag" style={{ "--era-hue": eraHue(era) } as React.CSSProperties}>
		{long ? era : eraShort(era)}
	</span>
);

/** „3 ▾“ in der Zeile eines Songs mit mehreren Versionen bzw. Versions-Name in der aufgeklappten Zeile */
export const MVersionBadge: FC<{ row: VersionRow<MSong>; expanded: boolean; onToggle: () => void }> = ({ row, expanded, onToggle }) => {
	if (row.kind === "version") return <span className="m-version-label">{versionLabel(row.item.name)}</span>;
	const n = row.group.versions.length;
	if (n < 2) return null;
	return (
		<button
			type="button"
			className={classNames("m-version-badge", expanded && "open")}
			onClick={(e) => {
				e.stopPropagation();
				haptic("light");
				onToggle();
			}}
			onTouchStart={(e) => e.stopPropagation()}
			aria-label={`${n} Versionen`}
		>
			{n}
			<Icon name="chevronDown" size={12} stroke={2.6} />
		</button>
	);
};

const infoTargetAtom = atom<MSong | null>(null);

/** Ära & Leak-Infos eines Songs bearbeiten (wird am PC gespeichert) */
const SongInfoSheet: FC = () => {
	const [song, setSong] = useAtom(infoTargetAtom);
	const lib = useAtomValue(libraryAtom);
	const [v, setV] = useState({ era: "", rec: "", leak: "" });
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		if (song) setV({ era: song.era ?? "", rec: toInput(song.rec), leak: toInput(song.leak) });
	}, [song]);
	const eras = useMemo(() => {
		const set = new Set(ERA_SUGGESTIONS);
		for (const s of lib?.songs ?? []) if (s.era) set.add(s.era);
		return [...set];
	}, [lib]);
	const close = () => setSong(null);
	const badRec = !!v.rec.trim() && !normalizeDate(v.rec);
	const badLeak = !!v.leak.trim() && !normalizeDate(v.leak);
	const save = async () => {
		if (!song || badRec || badLeak) return;
		setBusy(true);
		try {
			await saveSongInfo([song.id], { era: v.era.trim(), rec: normalizeDate(v.rec), leak: normalizeDate(v.leak) });
			haptic("success");
			close();
		} catch {
			toast.error("Nicht gespeichert – der PC ist gerade nicht erreichbar");
		}
		setBusy(false);
	};
	return (
		<Sheet open={!!song} onClose={close}>
			<div className="m-sheet-title">Ära & Leak-Infos</div>
			{song && <div className="m-muted small m-info-song">{song.name}</div>}
			<div className="m-info-form">
				<label>
					<span>Ära</span>
					<input className="m-input" list="m-eras" placeholder="z. B. Goodbye & Good Riddance" value={v.era} onChange={(e) => setV({ ...v, era: e.target.value })} />
					<datalist id="m-eras">
						{eras.map((e) => (
							<option key={e} value={e} />
						))}
					</datalist>
				</label>
				<div className="m-era-picks">
					{eras.slice(0, 12).map((e) => (
						<button type="button" key={e} className={classNames(v.era === e && "on")} onClick={() => setV({ ...v, era: v.era === e ? "" : e })}>
							<EraTag era={e} long />
						</button>
					))}
				</div>
				<label>
					<span>Aufgenommen {v.rec.trim() && !badRec && <em>{formatDate(normalizeDate(v.rec))}</em>}</span>
					<input className={classNames("m-input", badRec && "bad")} inputMode="numeric" placeholder="z. B. 05.2018" value={v.rec} onChange={(e) => setV({ ...v, rec: e.target.value })} />
				</label>
				<label>
					<span>Geleakt {v.leak.trim() && !badLeak && <em>{formatDate(normalizeDate(v.leak))}</em>}</span>
					<input className={classNames("m-input", badLeak && "bad")} inputMode="numeric" placeholder="z. B. 12.2019" value={v.leak} onChange={(e) => setV({ ...v, leak: e.target.value })} />
				</label>
				<button type="button" className="m-btn primary wide" disabled={busy || badRec || badLeak} onClick={save}>
					{busy ? "Speichert …" : "Speichern"}
				</button>
			</div>
		</Sheet>
	);
};

// ---------------------------------------------------------------------------
// Unteres Blatt (zum Schließen nach unten ziehen)
// ---------------------------------------------------------------------------

export const Sheet: FC<{ open: boolean; onClose: () => void; children: ReactNode; tall?: boolean; className?: string }> = ({
	open,
	onClose,
	children,
	tall,
	className,
}) => {
	const [visible, setVisible] = useState(open);
	const [shown, setShown] = useState(false);
	const sheetRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ y: number; dy: number } | null>(null);
	useEffect(() => {
		if (open) {
			setVisible(true);
			// erst einblenden, wenn das Blatt im DOM ist (sonst fehlt die Animation)
			requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
		} else {
			setShown(false);
			const t = setTimeout(() => setVisible(false), 320);
			return () => clearTimeout(t);
		}
	}, [open]);
	if (!visible) return null;
	const start = (e: React.TouchEvent) => {
		const list = sheetRef.current?.querySelector(".m-sheet-list");
		const inList = list?.contains(e.target as Node);
		if (inList && (list?.scrollTop ?? 0) > 0) return;
		drag.current = { y: e.touches[0].clientY, dy: 0 };
	};
	const move = (e: React.TouchEvent) => {
		if (!drag.current || !sheetRef.current) return;
		const dy = Math.max(0, e.touches[0].clientY - drag.current.y);
		drag.current.dy = dy;
		sheetRef.current.style.transition = "none";
		sheetRef.current.style.transform = `translateY(${dy}px)`;
	};
	const end = () => {
		if (!drag.current || !sheetRef.current) return;
		const close = drag.current.dy > 110;
		sheetRef.current.style.transition = "";
		sheetRef.current.style.transform = "";
		drag.current = null;
		if (close) onClose();
	};
	return (
		<div className={classNames("m-sheet-wrap", shown && "open")} onClick={onClose}>
			<div
				ref={sheetRef}
				className={classNames("m-sheet", tall && "tall", className)}
				onClick={(e) => e.stopPropagation()}
				onTouchStart={start}
				onTouchMove={move}
				onTouchEnd={end}
			>
				<div className="m-sheet-grip" />
				{children}
			</div>
		</div>
	);
};

/** In welcher Playlist das Menü geöffnet wurde („Aus Playlist entfernen“) */
const menuPlaylistAtom = atom<number | null>(null);
const addTargetAtom = atom<MSong | null>(null);

const MenuItem: FC<{ icon: string; children: ReactNode; onClick: () => void; danger?: boolean }> = ({ icon, children, onClick, danger }) => (
	<button type="button" className={classNames("m-menu-item", danger && "danger")} onClick={onClick}>
		<Icon name={icon} size={20} />
		<span>{children}</span>
	</button>
);

export const SongMenu: FC = () => {
	const [song, setSong] = useAtom(songMenuAtom);
	const playlistId = useAtomValue(menuPlaylistAtom);
	const setAddTarget = useSetAtom(addTargetAtom);
	const setInfoTarget = useSetAtom(infoTargetAtom);
	const eraOn = useAtomValue(eraInfoAtom);
	const autoSyncOn = useAtomValue(autoSyncEnabledAtom);
	const asDone = useAtomValue(asDoneIdsAtom);
	const setLyric = useSetAtom(isLyricPageOpenedAtom);
	const lib = useAtomValue(libraryAtom);
	const live = song ? (lib?.songs.find((s) => s.id === song.id) ?? song) : null;
	const close = () => setSong(null);
	const act = (fn: () => void) => () => {
		haptic("light");
		fn();
		close();
	};
	const artist = live?.artists.split(/\s*(?:\/|,|;|&| x | feat\.? | ft\.? )\s*/i)[0];
	return (
		<>
			<Sheet open={!!song} onClose={close}>
				{live && (
					<>
						<div className="m-sheet-head">
							<Cover song={live} size={56} radius={10} />
							<div style={{ minWidth: 0 }}>
								<div className="m-song-title">{live.name}</div>
								<div className="m-song-sub">{live.artists}</div>
								{eraOn && (live.era || live.rec || live.leak) && (
									<div className="m-info-line">
										{live.era && <EraTag era={live.era} long />}
										<span>{infoLine({ recordedAt: live.rec, leakedAt: live.leak })}</span>
									</div>
								)}
							</div>
						</div>
						<div className="m-menu-group">
							<MenuItem icon="playNext" onClick={act(() => player.playNext(live))}>
								Als Nächstes abspielen
							</MenuItem>
							<MenuItem icon="playLater" onClick={act(() => player.addToQueue(live))}>
								Zur Warteschlange hinzufügen
							</MenuItem>
						</div>
						<div className="m-menu-group">
							<MenuItem icon="plus" onClick={act(() => setAddTarget(live))}>
								Zu Playlist hinzufügen …
							</MenuItem>
							<MenuItem icon={live.fav ? "heartFill" : "heart"} onClick={act(() => toggleFavorite(live.id))}>
								{live.fav ? "Aus Lieblingssongs entfernen" : "Zu Lieblingssongs"}
							</MenuItem>
						</div>
						<div className="m-menu-group">
							{artist && (
								<MenuItem
									icon="mic"
									onClick={act(() => {
										setLyric(false);
										navigate({ kind: "artist", name: artist });
									})}
								>
									Zum Künstler: {artist}
								</MenuItem>
							)}
							{live.album && (
								<MenuItem
									icon="wave"
									onClick={act(() => {
										setLyric(false);
										navigate({ kind: "album", name: live.album });
									})}
								>
									Zum Album: {live.album}
								</MenuItem>
							)}
							{eraOn && live.era && (
								<MenuItem
									icon="sparkles"
									onClick={act(() => {
										setLyric(false);
										navigate({ kind: "era", name: live.era ?? "" });
									})}
								>
									Zur Ära: {live.era}
								</MenuItem>
							)}
							{eraOn && (
								<MenuItem icon="timer" onClick={act(() => setInfoTarget(live))}>
									Ära & Leak-Infos bearbeiten
								</MenuItem>
							)}
							{autoSyncOn && (
								<MenuItem
									icon="sparkles"
									onClick={act(() => {
										if ((live.lyric || asDone.has(live.id)) && !confirm(`„${live.name}“ hat schon Lyrics. Mit Auto-Sync neu erzeugen und ersetzen?`)) return;
										queueAutoSync([live]);
										setLyric(false);
										navigate({ kind: "autosync" });
									})}
								>
									Lyrics erzeugen (Auto-Sync)
								</MenuItem>
							)}
							{playlistId !== null && (
								<MenuItem icon="close" danger onClick={act(() => removeFromPlaylist(playlistId, live.id))}>
									Aus dieser Playlist entfernen
								</MenuItem>
							)}
						</div>
					</>
				)}
			</Sheet>
			<AddToPlaylistSheet />
			<SongInfoSheet />
		</>
	);
};

const AddToPlaylistSheet: FC = () => {
	const [song, setSong] = useAtom(addTargetAtom);
	const lib = useAtomValue(libraryAtom);
	const close = () => setSong(null);
	return (
		<Sheet open={!!song} onClose={close} tall>
			<div className="m-sheet-title">Zu Playlist hinzufügen</div>
			<button
				type="button"
				className="m-menu-item accent"
				onClick={() => {
					const name = prompt("Name der neuen Playlist");
					if (name?.trim() && song) createPlaylist(name.trim(), [song.id]);
					close();
				}}
			>
				<Icon name="plus" size={20} /> <span>Neue Playlist …</span>
			</button>
			<div className="m-sheet-list">
				{lib?.playlists.map((p) => (
					<button
						type="button"
						key={p.id}
						className="m-menu-item with-cover"
						onClick={() => {
							if (song) addToPlaylist(p.id, [song.id]);
							haptic("success");
							close();
						}}
					>
						<MosaicCover songIds={p.songIds} size={44} radius={8} />
						<span>{p.name}</span>
						{song && p.songIds.includes(song.id) && <Icon name="check" size={18} style={{ color: "var(--accent-9)" }} />}
					</button>
				))}
			</div>
		</Sheet>
	);
};

// ---------------------------------------------------------------------------
// Warteschlange (ziehen = sortieren, nach links wischen = entfernen)
// ---------------------------------------------------------------------------

const fmtTotal = (sec: number) => {
	const m = Math.round(sec / 60);
	return m >= 60 ? `${Math.floor(m / 60)} Std. ${m % 60} Min.` : `${m} Min.`;
};

type RowDrag = { from: number; y: number; target: number; h: number; rows: HTMLElement[] };

const QueueRow: FC<{
	song: MSong;
	i: number;
	onJump: () => void;
	onRemove: () => void;
	onGrip: (e: React.TouchEvent, i: number) => void;
}> = ({ song, i, onJump, onRemove, onGrip }) => {
	const ref = useRef<HTMLDivElement>(null);
	const g = useRef<{ x: number; y: number; dx: number; mode: "?" | "h" | "v" } | null>(null);
	return (
		<div
			ref={ref}
			className="m-queue-row"
			style={{ "--i": Math.min(i, 14) } as React.CSSProperties}
			onClick={() => {
				if (g.current?.mode === "h") return;
				haptic("light");
				onJump();
			}}
			onTouchStart={(e) => {
				g.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, mode: "?" };
			}}
			onTouchMove={(e) => {
				const s = g.current;
				const el = ref.current;
				if (!s || !el) return;
				const dx = e.touches[0].clientX - s.x;
				const dy = e.touches[0].clientY - s.y;
				if (s.mode === "?" && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) s.mode = Math.abs(dx) > Math.abs(dy) * 1.3 && dx < 0 ? "h" : "v";
				if (s.mode !== "h") return;
				e.stopPropagation();
				s.dx = Math.min(0, dx);
				el.style.transition = "none";
				el.style.transform = `translateX(${s.dx}px)`;
				el.dataset.armed = s.dx < -90 ? "1" : "";
			}}
			onTouchEnd={() => {
				const s = g.current;
				const el = ref.current;
				if (!s || !el) return;
				if (s.mode === "h") {
					el.style.transition = "";
					if (s.dx < -90) {
						haptic("medium");
						el.classList.add("removing");
						setTimeout(onRemove, 260);
					} else el.style.transform = "";
				}
				setTimeout(() => (g.current = null), 0);
			}}
		>
			<div className="m-queue-row-inner">
				<Cover song={song} size={46} radius={8} />
				<div className="m-song-meta">
					<div className="m-song-title">{song.name}</div>
					<div className="m-song-sub">{song.artists}</div>
				</div>
				<div
					className="m-queue-grip"
					onTouchStart={(e) => {
						e.stopPropagation();
						onGrip(e, i);
					}}
					onClick={(e) => e.stopPropagation()}
				>
					<Icon name="grip" size={20} />
				</div>
			</div>
			<div className="m-queue-remove">
				<Icon name="trash" size={20} />
			</div>
		</div>
	);
};

export const QueueSheet: FC = () => {
	const [open, setOpen] = useAtom(queueSheetOpenAtom);
	const queue = useAtomValue(queueAtom);
	const index = useAtomValue(queueIndexAtom);
	const playing = useAtomValue(musicPlayingAtom);
	const shuffle = useAtomValue(isShuffleActiveAtom);
	const [repeat, setRepeat] = useAtom(repeatModeAtom);
	const cover = useAtomValue(musicCoverAtom);
	const listRef = useRef<HTMLDivElement>(null);
	const drag = useRef<RowDrag | null>(null);
	const current = queue[index];
	const upcoming = queue.slice(index + 1, index + 201);
	const rest = queue.length - index - 1 - upcoming.length;
	const total = queue.slice(index + 1).reduce((n, s) => n + s.duration, 0);

	// gleiche Songs mehrfach in der Liste → stabile Schlüssel je Vorkommen (Zeilen behalten beim Sortieren ihr Element)
	const seen = new Map<string, number>();
	const keys = upcoming.map((s) => {
		const n = (seen.get(s.id) ?? 0) + 1;
		seen.set(s.id, n);
		return `${s.id}#${n}`;
	});

	useEffect(() => {
		if (open) listRef.current?.scrollTo(0, 0);
	}, [open]);

	const startDrag = (e: React.TouchEvent, from: number) => {
		const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>(".m-queue-row") ?? []);
		const el = rows[from];
		if (!el) return;
		haptic("medium");
		drag.current = { from, y: e.touches[0].clientY, target: from, h: el.offsetHeight, rows };
		el.classList.add("lifted");
		for (const r of rows) if (r !== el) r.style.transition = "transform 0.22s var(--spring)";
	};
	const moveDrag = (e: React.TouchEvent) => {
		const d = drag.current;
		if (!d) return;
		e.stopPropagation();
		const dy = e.touches[0].clientY - d.y;
		const target = Math.max(0, Math.min(d.rows.length - 1, d.from + Math.round(dy / d.h)));
		d.rows[d.from].style.transform = `translateY(${dy}px) scale(1.03)`;
		if (target !== d.target) {
			d.target = target;
			haptic("select");
			d.rows.forEach((r, j) => {
				if (j === d.from) return;
				const shift = d.from < j && j <= target ? -d.h : target <= j && j < d.from ? d.h : 0;
				r.style.transform = shift ? `translateY(${shift}px)` : "";
			});
		}
	};
	const endDrag = () => {
		const d = drag.current;
		if (!d) return;
		drag.current = null;
		for (const r of d.rows) {
			r.style.transition = "none";
			r.style.transform = "";
			r.classList.remove("lifted");
		}
		requestAnimationFrame(() => {
			for (const r of d.rows) r.style.transition = "";
		});
		if (d.target !== d.from) {
			haptic("light");
			player.move(index + 1 + d.from, index + 1 + d.target);
		}
	};

	return (
		<Sheet open={open} onClose={() => setOpen(false)} tall className="m-queue">
			<div className="m-queue-bg" aria-hidden>
				{cover && <img src={cover} alt="" />}
			</div>
			{current && (
				<div className="m-queue-now">
					<div className="m-song-cover">
						<Cover song={current} size={58} radius={10} />
						<div className={classNames("m-eq-bars", playing && "on")}>
							<i />
							<i />
							<i />
						</div>
					</div>
					<div className="m-song-meta">
						<div className="m-queue-label">Läuft gerade</div>
						<div className="m-song-title">{current.name}</div>
						<div className="m-song-sub">{current.artists}</div>
					</div>
				</div>
			)}
			<div className="m-queue-modes">
				<button
					type="button"
					className={classNames("m-queue-chip", shuffle && "on")}
					onClick={() => {
						haptic("light");
						player.setShuffle(!shuffle);
					}}
				>
					<Icon name="shuffle" size={18} />
					<span>Zufall</span>
				</button>
				<button
					type="button"
					className={classNames("m-queue-chip", repeat !== RepeatMode.Off && "on")}
					onClick={() => {
						haptic("light");
						setRepeat(repeat === RepeatMode.Off ? RepeatMode.All : repeat === RepeatMode.All ? RepeatMode.One : RepeatMode.Off);
						setTimeout(() => player.saveState(), 0);
					}}
				>
					<Icon name={repeat === RepeatMode.One ? "repeatOne" : "repeat"} size={18} />
					<span>{repeat === RepeatMode.One ? "Song wiederholen" : "Wiederholen"}</span>
				</button>
			</div>
			<div className="m-queue-head">
				<div>
					<div className="m-queue-title">Als Nächstes</div>
					<div className="m-queue-sub">{upcoming.length ? `${upcoming.length + rest} Songs · ${fmtTotal(total)}` : "Nichts mehr in der Warteschlange"}</div>
				</div>
				{upcoming.length > 0 && (
					<button
						type="button"
						className="m-queue-clear"
						onClick={() => {
							haptic("medium");
							player.clearUpcoming();
						}}
					>
						Leeren
					</button>
				)}
			</div>
			<div className="m-sheet-list m-queue-list" ref={listRef} onTouchMove={moveDrag} onTouchEnd={endDrag} onTouchCancel={endDrag}>
				{upcoming.map((s, i) => (
					<QueueRow
						key={keys[i]}
						song={s}
						i={i}
						onJump={() => player.jumpTo(index + 1 + i)}
						onRemove={() => player.removeAt(index + 1 + i)}
						onGrip={startDrag}
					/>
				))}
				{rest > 0 && <div className="m-queue-hint">… und {rest} weitere</div>}
				{upcoming.length > 1 && <div className="m-queue-hint">≡ ziehen zum Sortieren · nach links wischen zum Entfernen</div>}
			</div>
		</Sheet>
	);
};

// ---------------------------------------------------------------------------
// Mini-Player (tippen = öffnen, zur Seite wischen = Song wechseln)
// ---------------------------------------------------------------------------

const MiniProgress: FC = () => {
	const pos = useAtomValue(musicPlayingPositionAtom);
	const dur = useAtomValue(musicDurationAtom);
	const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
	return (
		<div className="m-mini-progress">
			<div style={{ transform: `scaleX(${pct / 100})` }} />
		</div>
	);
};

export const MiniPlayer: FC = () => {
	const song = useAtomValue(currentSongAtom);
	const playing = useAtomValue(musicPlayingAtom);
	const setOpen = useSetAtom(isLyricPageOpenedAtom);
	const clipRef = useRef<HTMLDivElement>(null);
	const trackRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ x: number; y: number; dx: number; h: boolean } | null>(null);
	/** Von welcher Seite der nächste Song hereingleitet (bleibt an diesem Song hängen, bis der nächste kommt) */
	const enterFrom = useRef<"left" | "right" | null>(null);
	const songDir = useRef<{ id: string; dir: "left" | "right" | null }>({ id: "", dir: null });
	if (song && songDir.current.id !== song.id) {
		songDir.current = { id: song.id, dir: enterFrom.current };
		enterFrom.current = null;
	}
	const enter = songDir.current.dir;
	if (!song) return null;
	const resetTrack = (animate: boolean) => {
		const t = trackRef.current;
		if (!t) return;
		t.style.transition = animate ? "transform 0.4s var(--spring), opacity 0.3s ease" : "none";
		t.style.transform = "";
		t.style.opacity = "";
		clipRef.current?.classList.remove("dragging");
	};
	return (
		<div
			className="m-mini"
			onClick={() => {
				if (drag.current?.h) return;
				haptic("light");
				setOpen(true);
			}}
			onTouchStart={(e) => {
				drag.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, h: false };
			}}
			onTouchMove={(e) => {
				const d = drag.current;
				const t = trackRef.current;
				if (!d || !t) return;
				d.dx = e.touches[0].clientX - d.x;
				if (!d.h && Math.abs(d.dx) > 10 && Math.abs(d.dx) > Math.abs(e.touches[0].clientY - d.y)) {
					d.h = true;
					clipRef.current?.classList.add("dragging");
				}
				if (!d.h) return;
				t.style.transition = "none";
				t.style.transform = `translateX(${d.dx}px)`;
				t.style.opacity = String(Math.max(0.15, 1 - Math.abs(d.dx) / 240));
			}}
			onTouchEnd={() => {
				const d = drag.current;
				const t = trackRef.current;
				setTimeout(() => (drag.current = null), 0);
				if (!d?.h || !t) return;
				if (Math.abs(d.dx) > 70) {
					haptic("light");
					// rausgleiten lassen, dann wechseln – der neue Song kommt von der anderen Seite
					t.style.transition = "transform 0.2s cubic-bezier(0.4, 0, 1, 1), opacity 0.2s";
					t.style.transform = `translateX(${d.dx < 0 ? -110 : 110}%)`;
					t.style.opacity = "0";
					setTimeout(() => {
						enterFrom.current = d.dx < 0 ? "right" : "left";
						if (d.dx < 0) player.next();
						else player.prev();
						resetTrack(false);
					}, 190);
				} else resetTrack(true);
			}}
		>
			<div className="m-mini-clip" ref={clipRef}>
				<div className="m-mini-track" ref={trackRef}>
					<div className={classNames("m-mini-song", enter && `from-${enter}`)} key={song.id}>
						<Cover song={song} size={44} radius={10} />
						<div className="m-mini-meta">
							<div className="m-song-title">{song.name}</div>
							<div className="m-song-sub">{song.artists}</div>
						</div>
					</div>
				</div>
			</div>
			<button
				type="button"
				className="m-icon-btn big"
				onClick={(e) => {
					e.stopPropagation();
					haptic("light");
					player.toggle();
				}}
			>
				<Icon name={playing ? "pause" : "play"} size={28} />
			</button>
			<MiniProgress />
		</div>
	);
};

/** Herz neben „…“ auf der Lyrics-Seite */
export const PlayerFavorite: FC = () => {
	const song = useAtomValue(currentSongAtom);
	const map = useAtomValue(songMapAtom);
	if (!song) return null;
	const fav = !!map.get(song.id)?.fav;
	return (
		<button
			type="button"
			className={classNames("m-player-fav", fav && "on")}
			onClick={() => {
				haptic(fav ? "light" : "success");
				toggleFavorite(song.id);
			}}
		>
			<Icon name={fav ? "heartFill" : "heart"} size={20} stroke={2.2} />
		</button>
	);
};

// ---------------------------------------------------------------------------
// Vollbild-Player (AMLL)
// ---------------------------------------------------------------------------

/** Lyrics-Ansicht: großes, weichgezeichnetes Cover als Hintergrund (wie Apple Music) */
const LyricCoverBackground: FC = () => {
	const cover = useAtomValue(musicCoverAtom);
	const hideLyric = useAtomValue(hideLyricViewAtom);
	const enabled = useAtomValue(lyricsCoverBgAtom);
	// alte Ebene bleibt kurz liegen, die neue blendet darüber ein
	const [layers, setLayers] = useState<string[]>([]);
	useEffect(() => {
		if (cover) setLayers((l) => (l[l.length - 1] === cover ? l : [...l.slice(-1), cover]));
	}, [cover]);
	if (!enabled) return null;
	return (
		<div className={classNames("m-lyric-bg", !hideLyric && cover && "on")} aria-hidden>
			{layers.map((url) => (
				<img key={url} src={url} alt="" decoding="async" />
			))}
		</div>
	);
};

/**
 * Lange Titel laufen langsam durch (wie bei Apple Music/Spotify): kurz stehen, nach links gleiten,
 * kurz stehen, zurück. AMLL selbst startet die Laufschrift nur, wenn eine Maus darüberfährt.
 */
function useMarquee(root: React.RefObject<HTMLElement | null>, deps: unknown[]) {
	useEffect(() => {
		const el = root.current;
		if (!el) return;
		const anims: Animation[] = [];
		const start = () => {
			for (const a of anims.splice(0)) a.cancel();
			for (const outer of el.querySelectorAll<HTMLElement>('[class*="_textMarquee"]')) {
				const inner = outer.firstElementChild as HTMLElement | null;
				outer.classList.remove("m-marquee");
				if (!inner || !outer.clientWidth) continue;
				const dist = inner.scrollWidth - outer.clientWidth + 12;
				if (dist <= 14) continue;
				outer.classList.add("m-marquee");
				const travel = (dist / 28) * 1000;
				const pause = 2600;
				const total = pause * 2 + travel * 2;
				anims.push(
					inner.animate(
						[
							{ transform: "translateX(0)", offset: 0 },
							{ transform: "translateX(0)", offset: pause / total },
							{ transform: `translateX(${-dist}px)`, offset: (pause + travel) / total },
							{ transform: `translateX(${-dist}px)`, offset: (pause * 2 + travel) / total },
							{ transform: "translateX(0)", offset: 1 },
						],
						{ duration: total, iterations: Number.POSITIVE_INFINITY, easing: "ease-in-out" },
					),
				);
			}
		};
		const timer = window.setTimeout(start, 700);
		return () => {
			clearTimeout(timer);
			for (const a of anims) a.cancel();
		};
	}, deps);
}

const ROUTE_ICON: Record<string, string> = { headphones: "headphones", bluetooth: "headphones", airplay: "speaker", car: "car", other: "speaker" };

export const PlayerOverlay: FC = () => {
	const [opened, setOpened] = useAtom(isLyricPageOpenedAtom);
	const [queueOpen, setQueueOpen] = useAtom(queueSheetOpenAtom);
	const menuSong = useAtomValue(songMenuAtom);
	const hideLyric = useAtomValue(hideLyricViewAtom);
	const immersive = useAtomValue(immersiveCoverAtom);
	const setCoverLayout = useSetAtom(verticalCoverLayoutAtom);
	const route = useAtomValue(audioRouteAtom);
	const wrapRef = useRef<HTMLDivElement>(null);
	const [mounted, setMounted] = useState(false);
	const [airplay, setAirplay] = useState<DOMRect | null>(null);
	const drag = useRef<{ y: number; dy: number; t: number } | null>(null);
	const placeRef = useRef<() => void>(() => {});

	useEffect(() => {
		if (opened) setMounted(true);
		document.body.toggleAttribute("data-amll-lyrics-open", opened);
	}, [opened]);

	// großes Cover über den ganzen Bildschirm
	useEffect(() => setCoverLayout(immersive ? VerticalCoverLayout.ForceImmersive : VerticalCoverLayout.ForceNormal), [immersive, setCoverLayout]);

	// Listen-Knopf → Warteschlange, AirPlay-Knopf → iOS-Ausgabeauswahl (falls der echte Knopf noch nicht liegt)
	useEffect(() => {
		const el = wrapRef.current;
		if (!el) return;
		const onClick = (e: MouseEvent) => {
			const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-amll-button]");
			if (btn?.dataset.amllButton === "playlist") {
				haptic("light");
				setQueueOpen(true);
			}
			if (btn?.dataset.amllButton === "airplay") player.showAirPlay();
		};
		el.addEventListener("click", onClick);
		return () => el.removeEventListener("click", onClick);
	}, [setQueueOpen]);

	// Den echten AirPlay-Knopf von iOS genau über den Knopf der Oberfläche legen (wie in Apple Music)
	const showAirplay = opened && hideLyric && !queueOpen && !menuSong;
	useEffect(() => {
		if (!showAirplay) {
			setAirplay(null);
			if (isRealApp) VerseNative.setAirPlayButton({ visible: false }).catch(() => {});
			return;
		}
		const place = () => {
			const btn = wrapRef.current?.querySelector<HTMLElement>('[data-amll-button="airplay"]');
			if (!btn || drag.current) return;
			const r = btn.getBoundingClientRect();
			if (!r.width) return;
			setAirplay(r);
			if (isRealApp) VerseNative.setAirPlayButton({ visible: true, x: r.left, y: r.top, width: r.width, height: r.height }).catch(() => {});
		};
		placeRef.current = place;
		// erst nach der Einblend-Animation messen
		const timers = [window.setTimeout(place, 80), window.setTimeout(place, 650)];
		const ro = new ResizeObserver(place);
		if (wrapRef.current) ro.observe(wrapRef.current);
		window.addEventListener("resize", place);
		return () => {
			for (const t of timers) clearTimeout(t);
			ro.disconnect();
			window.removeEventListener("resize", place);
			placeRef.current = () => {};
		};
	}, [showAirplay]);

	const close = () => {
		haptic("light");
		setOpened(false);
	};

	// Nach unten wischen schließt den Player (obere Hälfte). Läuft in der „Capture“-Phase,
	// damit die Lyrics-Ansicht die Geste nicht verschlucken kann.
	const onTouchStart = (e: React.TouchEvent) => {
		const y = e.touches[0].clientY;
		if (y < window.innerHeight * 0.5) drag.current = { y, dy: 0, t: performance.now() };
	};
	const onTouchMove = (e: React.TouchEvent) => {
		if (!drag.current || !wrapRef.current) return;
		const dy = Math.max(0, e.touches[0].clientY - drag.current.y);
		if (dy > 8 && drag.current.dy <= 8 && isRealApp) VerseNative.setAirPlayButton({ visible: false }).catch(() => {});
		drag.current.dy = dy;
		if (dy > 8) {
			wrapRef.current.style.transition = "none";
			wrapRef.current.style.transform = `translateY(${dy}px)`;
		}
	};
	const onTouchEnd = () => {
		if (!drag.current || !wrapRef.current) return;
		const { dy, t } = drag.current;
		const fast = dy > 50 && dy / (performance.now() - t) > 0.6;
		wrapRef.current.style.transition = "";
		wrapRef.current.style.transform = "";
		drag.current = null;
		if (dy > 130 || fast) close();
		else if (dy > 8) setTimeout(() => placeRef.current(), 560);
	};

	const songId = useAtomValue(currentSongAtom)?.id;
	useMarquee(wrapRef, [songId, opened, hideLyric]);

	const external = route.kind !== "speaker";
	return (
		<div
			ref={wrapRef}
			className={classNames("m-player", opened && "opened", external && "route-ext")}
			onTouchStartCapture={onTouchStart}
			onTouchMoveCapture={onTouchMove}
			onTouchEndCapture={onTouchEnd}
		>
			{mounted && <PrebuiltLyricPlayer style={{ width: "100%", height: "100%" }} />}
			<LyricCoverBackground />
			{airplay && external && (
				<>
					<div className="m-route-icon" style={{ left: airplay.left, top: airplay.top, width: airplay.width, height: airplay.height }}>
						<Icon name={ROUTE_ICON[route.kind] ?? "airplay"} size={Math.round(airplay.width * 0.5)} />
					</div>
					<div className="m-route-name" style={{ left: airplay.left + airplay.width / 2, top: airplay.bottom - 2 }}>
						{route.name}
					</div>
				</>
			)}
		</div>
	);
};
