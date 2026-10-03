import {
	isLyricPageOpenedAtom,
	musicDurationAtom,
	musicPlayingAtom,
	musicPlayingPositionAtom,
	PrebuiltLyricPlayer,
} from "@applemusic-like-lyrics/react-full";
import classNames from "classnames";
import { atom, useAtom, useAtomValue, useSetAtom } from "jotai";
import { type FC, type ReactNode, useEffect, useRef, useState } from "react";
import { coverUrl } from "./api.ts";
import { downloadedAtom } from "./downloads.ts";
import { swipeGesturesAtom } from "./features.ts";
import { haptic } from "./haptics.ts";
import { Icon } from "./icons.tsx";
import { navigate } from "./nav.ts";
import { currentSongAtom, player, queueAtom, queueIndexAtom, queueSheetOpenAtom, songMenuAtom } from "./player.ts";
import { addToPlaylist, createPlaylist, libraryAtom, type MSong, removeFromPlaylist, songMapAtom, toggleFavorite } from "./store.ts";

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

export const SongRow: FC<{ song: MSong; onPlay: () => void; playlistId?: number }> = ({ song, onPlay, playlistId }) => {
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
		if (wrapRef.current) wrapRef.current.dataset.armed = "";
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
				className={classNames("m-song", isCurrent && "active")}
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
					<div className="m-song-title">{song.name}</div>
					<div className="m-song-sub">
						{downloaded && <Icon name="downloaded" size={13} style={{ color: "var(--m-muted)", flexShrink: 0 }} />}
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

// ---------------------------------------------------------------------------
// Unteres Blatt (zum Schließen nach unten ziehen)
// ---------------------------------------------------------------------------

export const Sheet: FC<{ open: boolean; onClose: () => void; children: ReactNode; tall?: boolean }> = ({ open, onClose, children, tall }) => {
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
				className={classNames("m-sheet", tall && "tall")}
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
// Warteschlange
// ---------------------------------------------------------------------------

export const QueueSheet: FC = () => {
	const [open, setOpen] = useAtom(queueSheetOpenAtom);
	const queue = useAtomValue(queueAtom);
	const index = useAtomValue(queueIndexAtom);
	const listRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (open) setTimeout(() => listRef.current?.querySelector(".active")?.scrollIntoView({ block: "center" }), 60);
	}, [open]);
	const upcoming = queue.slice(index, index + 200);
	return (
		<Sheet open={open} onClose={() => setOpen(false)} tall>
			<div className="m-sheet-title">Als Nächstes</div>
			<div className="m-sheet-list" ref={listRef}>
				{upcoming.map((s, i) => (
					<div
						key={`${s.id}-${index + i}`}
						className={classNames("m-song", i === 0 && "active")}
						onClick={() => {
							haptic("light");
							player.jumpTo(index + i);
						}}
					>
						<Cover song={s} size={44} />
						<div className="m-song-meta">
							<div className="m-song-title">{s.name}</div>
							<div className="m-song-sub">{s.artists}</div>
						</div>
						{i > 0 && (
							<button
								type="button"
								className="m-icon-btn"
								onClick={(e) => {
									e.stopPropagation();
									player.removeAt(index + i);
								}}
							>
								<Icon name="close" size={18} />
							</button>
						)}
					</div>
				))}
				{queue.length - index > 200 && <div className="m-muted" style={{ padding: 12 }}>… und {queue.length - index - 200} weitere</div>}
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
	const ref = useRef<HTMLDivElement>(null);
	const drag = useRef<{ x: number; dx: number; h: boolean } | null>(null);
	if (!song) return null;
	return (
		<div
			ref={ref}
			className="m-mini"
			onClick={() => {
				if (drag.current?.h) return;
				haptic("light");
				setOpen(true);
			}}
			onTouchStart={(e) => {
				drag.current = { x: e.touches[0].clientX, dx: 0, h: false };
			}}
			onTouchMove={(e) => {
				const d = drag.current;
				if (!d || !ref.current) return;
				d.dx = e.touches[0].clientX - d.x;
				if (Math.abs(d.dx) > 12) d.h = true;
				const meta = ref.current.querySelector<HTMLElement>(".m-mini-meta");
				if (d.h && meta) meta.style.transform = `translateX(${d.dx * 0.5}px)`;
			}}
			onTouchEnd={() => {
				const d = drag.current;
				const meta = ref.current?.querySelector<HTMLElement>(".m-mini-meta");
				if (meta) meta.style.transform = "";
				if (d?.h && Math.abs(d.dx) > 70) {
					haptic("light");
					if (d.dx < 0) player.next();
					else player.prev();
				}
				setTimeout(() => (drag.current = null), 0);
			}}
		>
			<Cover song={song} size={44} radius={10} />
			<div className="m-mini-meta" key={song.id}>
				<div className="m-song-title">{song.name}</div>
				<div className="m-song-sub">{song.artists}</div>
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
			<button
				type="button"
				className="m-icon-btn big"
				onClick={(e) => {
					e.stopPropagation();
					haptic("light");
					player.next();
				}}
			>
				<Icon name="next" size={28} />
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
			<Icon name={fav ? "heartFill" : "heart"} size={22} />
		</button>
	);
};

// ---------------------------------------------------------------------------
// Vollbild-Player (AMLL)
// ---------------------------------------------------------------------------

export const PlayerOverlay: FC = () => {
	const [opened, setOpened] = useAtom(isLyricPageOpenedAtom);
	const setQueueOpen = useSetAtom(queueSheetOpenAtom);
	const wrapRef = useRef<HTMLDivElement>(null);
	const [mounted, setMounted] = useState(false);
	const drag = useRef<{ y: number; dy: number; t: number } | null>(null);

	useEffect(() => {
		if (opened) setMounted(true);
		document.body.toggleAttribute("data-amll-lyrics-open", opened);
	}, [opened]);

	// Listen-Knopf → Warteschlange, AirPlay-Knopf → iOS-Ausgabeauswahl
	useEffect(() => {
		const el = wrapRef.current;
		if (!el) return;
		const onClick = (e: MouseEvent) => {
			const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-amll-button]");
			if (btn?.dataset.amllButton === "playlist") setQueueOpen(true);
			if (btn?.dataset.amllButton === "airplay") player.showAirPlay();
		};
		el.addEventListener("click", onClick);
		return () => el.removeEventListener("click", onClick);
	}, [setQueueOpen]);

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
	};

	return (
		<div
			ref={wrapRef}
			className={classNames("m-player", opened && "opened")}
			onTouchStartCapture={onTouchStart}
			onTouchMoveCapture={onTouchMove}
			onTouchEndCapture={onTouchEnd}
		>
			<button type="button" className="m-player-close" onClick={close} aria-label="Schließen">
				<Icon name="chevronDown" size={22} stroke={2.4} />
			</button>
			{mounted && <PrebuiltLyricPlayer style={{ width: "100%", height: "100%" }} />}
		</div>
	);
};
