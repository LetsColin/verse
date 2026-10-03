import { isLyricPageOpenedAtom, musicPlayingAtom, PrebuiltLyricPlayer } from "@applemusic-like-lyrics/react-full";
import classNames from "classnames";
import { atom, useAtom, useAtomValue, useSetAtom } from "jotai";
import { type CSSProperties, type FC, type ReactNode, useEffect, useRef, useState } from "react";
import { coverUrl } from "./api.ts";
import { downloadedAtom } from "./downloads.ts";
import { currentSongAtom, player, queueAtom, queueIndexAtom, queueSheetOpenAtom, songMenuAtom } from "./player.ts";
import { addToPlaylist, createPlaylist, libraryAtom, type MSong, removeFromPlaylist, songMapAtom, toggleFavorite } from "./store.ts";
import { navigate } from "./nav.ts";

// ---------------------------------------------------------------------------
// Symbole (schlank, ohne zusätzliche Bibliothek)
// ---------------------------------------------------------------------------

export const Icon: FC<{ name: string; size?: number; style?: CSSProperties }> = ({ name, size = 22, style }) => {
	const p: Record<string, ReactNode> = {
		play: <path d="M7 4.5v15l13-7.5z" fill="currentColor" />,
		pause: (
			<g fill="currentColor">
				<rect x="6" y="4.5" width="4.2" height="15" rx="1.2" />
				<rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2" />
			</g>
		),
		next: <path d="M3.5 5.5v13l8.5-6.5zm9 0v13l8.5-6.5z" fill="currentColor" />,
		shuffle: <path d="M16 4l4 3.5-4 3.5M4 7.5h4.5c4 0 5 9 9 9H20M16 13l4 3.5-4 3.5M4 16.5h4.5c1.2 0 2.1-.8 2.9-1.8M20 7.5h-2.5c-1.3 0-2.3.9-3.1 2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />,
		heart: <path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 8 3.3 4.5 6.9 4.5c2 0 3.6 1.1 5.1 3 1.5-1.9 3.1-3 5.1-3 3.6 0 5.5 3.5 4.2 6.8-1.8 4.6-9.3 9.2-9.3 9.2Z" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />,
		heartFill: <path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 8 3.3 4.5 6.9 4.5c2 0 3.6 1.1 5.1 3 1.5-1.9 3.1-3 5.1-3 3.6 0 5.5 3.5 4.2 6.8-1.8 4.6-9.3 9.2-9.3 9.2Z" fill="currentColor" />,
		more: (
			<g fill="currentColor">
				<circle cx="5.5" cy="12" r="1.8" />
				<circle cx="12" cy="12" r="1.8" />
				<circle cx="18.5" cy="12" r="1.8" />
			</g>
		),
		back: <path d="M15 4.5 7.5 12l7.5 7.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />,
		home: <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z" fill="currentColor" />,
		search: <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zm9.5 16-4.8-4.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />,
		download: <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />,
		downloaded: (
			<g>
				<circle cx="12" cy="12" r="9" fill="currentColor" />
				<path d="M12 7.5v7m0 0-3-3m3 3 3-3" fill="none" stroke="var(--m-bg)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
			</g>
		),
		settings: <path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8zm8.2 4.8-1.6-.9a6.9 6.9 0 0 0 0-1l1.6-.9-1.7-3-1.7.7a7 7 0 0 0-.9-.5L15.6 6h-3.4l-.3 1.8-.9.5-1.7-.7-1.7 3 1.6.9v1l-1.6.9 1.7 3 1.7-.7.9.5.3 1.8h3.4l.3-1.8.9-.5 1.7.7z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />,
		queue: <path d="M4 6h12M4 11h12M4 16h7m6-2v6m0 0 3-2-3-2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />,
		plus: <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />,
		close: <path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />,
		cloudOff: <path d="M3 3l18 18M8.5 7.6A5.5 5.5 0 0 1 17 10a4 4 0 0 1 2.7 6.9M16 18H7a4 4 0 0 1-.9-7.9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />,
	};
	return (
		<svg width={size} height={size} viewBox="0 0 24 24" style={style} aria-hidden>
			{p[name]}
		</svg>
	);
};

// ---------------------------------------------------------------------------
// Cover
// ---------------------------------------------------------------------------

export const Cover: FC<{ song?: MSong; size: number; radius?: number; px?: number; className?: string }> = ({ song, size, radius = 6, px, className }) => {
	const [failed, setFailed] = useState(false);
	const url = coverUrl(song, px ?? (size > 90 ? 600 : 160));
	return (
		<div className={classNames("m-cover", className)} style={{ width: size, height: size, borderRadius: radius }}>
			{url && !failed ? <img src={url} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} /> : <span>♪</span>}
		</div>
	);
};

/** Playlist-Cover: eigenes Bild oder Mosaik aus den ersten Songs */
export const MosaicCover: FC<{ songIds: string[]; size: number; radius?: number; custom?: string }> = ({ songIds, size, radius = 8, custom }) => {
	const map = useAtomValue(songMapAtom);
	if (custom)
		return (
			<div className="m-cover" style={{ width: size, height: size, borderRadius: radius }}>
				<img src={custom} alt="" loading="lazy" />
			</div>
		);
	const songs = songIds.map((id) => map.get(id)).filter((s): s is MSong => !!s?.coverV);
	const unique = songs.filter((s, i) => songs.findIndex((x) => x.coverV === s.coverV) === i).slice(0, 4);
	if (unique.length < 4) return <Cover song={unique[0]} size={size} radius={radius} />;
	return (
		<div className="m-cover mosaic" style={{ width: size, height: size, borderRadius: radius }}>
			{unique.map((s) => (
				<img key={s.id} src={coverUrl(s, size > 120 ? 300 : 160)} alt="" loading="lazy" />
			))}
		</div>
	);
};

// ---------------------------------------------------------------------------
// Songzeile
// ---------------------------------------------------------------------------

export const SongRow: FC<{ song: MSong; onPlay: () => void; playlistId?: number }> = ({ song, onPlay, playlistId }) => {
	const current = useAtomValue(currentSongAtom);
	const downloaded = useAtomValue(downloadedAtom).has(song.id);
	const setMenu = useSetAtom(songMenuAtom);
	const setMenuContext = useSetAtom(menuPlaylistAtom);
	const timer = useRef(0);
	const openMenu = () => {
		setMenuContext(playlistId ?? null);
		setMenu(song);
	};
	return (
		<div
			className={classNames("m-song", current?.id === song.id && "active")}
			onClick={onPlay}
			onContextMenu={(e) => {
				e.preventDefault();
				openMenu();
			}}
			onTouchStart={() => {
				timer.current = window.setTimeout(openMenu, 550);
			}}
			onTouchEnd={() => clearTimeout(timer.current)}
			onTouchMove={() => clearTimeout(timer.current)}
		>
			<Cover song={song} size={48} />
			<div className="m-song-meta">
				<div className="m-song-title">{song.name}</div>
				<div className="m-song-sub">
					{downloaded && <Icon name="downloaded" size={13} style={{ color: "var(--m-muted)", flexShrink: 0 }} />}
					<span>{song.artists}</span>
				</div>
			</div>
			{song.fav ? <Icon name="heartFill" size={15} style={{ color: "var(--accent-9)" }} /> : null}
			<button
				type="button"
				className="m-icon-btn"
				onClick={(e) => {
					e.stopPropagation();
					openMenu();
				}}
			>
				<Icon name="more" />
			</button>
		</div>
	);
};

// ---------------------------------------------------------------------------
// Unteres Blatt (Aktionsmenü)
// ---------------------------------------------------------------------------

export const Sheet: FC<{ open: boolean; onClose: () => void; children: ReactNode; tall?: boolean }> = ({ open, onClose, children, tall }) => {
	const [visible, setVisible] = useState(open);
	useEffect(() => {
		if (open) setVisible(true);
		else {
			const t = setTimeout(() => setVisible(false), 250);
			return () => clearTimeout(t);
		}
	}, [open]);
	if (!visible) return null;
	return (
		<div className={classNames("m-sheet-wrap", open && "open")} onClick={onClose}>
			<div className={classNames("m-sheet", tall && "tall")} onClick={(e) => e.stopPropagation()}>
				<div className="m-sheet-grip" />
				{children}
			</div>
		</div>
	);
};

/** In welcher Playlist das Menü geöffnet wurde („Aus Playlist entfernen“) */
const menuPlaylistAtom = atom<number | null>(null);
const addTargetAtom = atom<MSong | null>(null);

export const SongMenu: FC = () => {
	const [song, setSong] = useAtom(songMenuAtom);
	const playlistId = useAtomValue(menuPlaylistAtom);
	const setAddTarget = useSetAtom(addTargetAtom);
	const setLyric = useSetAtom(isLyricPageOpenedAtom);
	const lib = useAtomValue(libraryAtom);
	const live = song ? (lib?.songs.find((s) => s.id === song.id) ?? song) : null;
	const close = () => setSong(null);
	const act = (fn: () => void) => () => {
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
							<Cover song={live} size={52} />
							<div style={{ minWidth: 0 }}>
								<div className="m-song-title">{live.name}</div>
								<div className="m-song-sub">{live.artists}</div>
							</div>
						</div>
						<button type="button" className="m-menu-item" onClick={act(() => player.playNext(live))}>
							Als Nächstes abspielen
						</button>
						<button type="button" className="m-menu-item" onClick={act(() => player.addToQueue(live))}>
							Zur Warteschlange hinzufügen
						</button>
						<button type="button" className="m-menu-item" onClick={act(() => setAddTarget(live))}>
							Zu Playlist hinzufügen …
						</button>
						<button type="button" className="m-menu-item" onClick={act(() => toggleFavorite(live.id))}>
							{live.fav ? "Aus Lieblingssongs entfernen" : "Zu Lieblingssongs ❤"}
						</button>
						{artist && (
							<button
								type="button"
								className="m-menu-item"
								onClick={act(() => {
									setLyric(false);
									navigate({ kind: "artist", name: artist });
								})}
							>
								Zum Künstler: {artist}
							</button>
						)}
						{live.album && (
							<button
								type="button"
								className="m-menu-item"
								onClick={act(() => {
									setLyric(false);
									navigate({ kind: "album", name: live.album });
								})}
							>
								Zum Album: {live.album}
							</button>
						)}
						{playlistId !== null && (
							<button type="button" className="m-menu-item danger" onClick={act(() => removeFromPlaylist(playlistId, live.id))}>
								Aus dieser Playlist entfernen
							</button>
						)}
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
				className="m-menu-item"
				onClick={() => {
					const name = prompt("Name der neuen Playlist");
					if (name?.trim() && song) createPlaylist(name.trim(), [song.id]);
					close();
				}}
			>
				<Icon name="plus" size={18} /> Neue Playlist …
			</button>
			<div className="m-sheet-list">
				{lib?.playlists.map((p) => (
					<button
						type="button"
						key={p.id}
						className="m-menu-item with-cover"
						onClick={() => {
							if (song) addToPlaylist(p.id, [song.id]);
							close();
						}}
					>
						<MosaicCover songIds={p.songIds} size={40} radius={6} />
						<span>{p.name}</span>
						{song && p.songIds.includes(song.id) && <span className="m-muted">✓</span>}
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
		if (open) setTimeout(() => listRef.current?.querySelector(".active")?.scrollIntoView({ block: "center" }), 50);
	}, [open]);
	const upcoming = queue.slice(index, index + 200);
	return (
		<Sheet open={open} onClose={() => setOpen(false)} tall>
			<div className="m-sheet-title">Als Nächstes</div>
			<div className="m-sheet-list" ref={listRef}>
				{upcoming.map((s, i) => (
					<div key={`${s.id}-${index + i}`} className={classNames("m-song", i === 0 && "active")} onClick={() => player.jumpTo(index + i)}>
						<Cover song={s} size={42} />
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
// Mini-Player und Vollbild-Player (AMLL)
// ---------------------------------------------------------------------------

export const MiniPlayer: FC = () => {
	const song = useAtomValue(currentSongAtom);
	const playing = useAtomValue(musicPlayingAtom);
	const setOpen = useSetAtom(isLyricPageOpenedAtom);
	if (!song) return null;
	return (
		<div className="m-mini" onClick={() => setOpen(true)}>
			<Cover song={song} size={42} radius={6} />
			<div className="m-mini-meta">
				<div className="m-song-title">{song.name}</div>
				<div className="m-song-sub">{song.artists}</div>
			</div>
			<button
				type="button"
				className="m-icon-btn big"
				onClick={(e) => {
					e.stopPropagation();
					player.toggle();
				}}
			>
				<Icon name={playing ? "pause" : "play"} size={26} />
			</button>
			<button
				type="button"
				className="m-icon-btn big"
				onClick={(e) => {
					e.stopPropagation();
					player.next();
				}}
			>
				<Icon name="next" size={26} />
			</button>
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
		<button type="button" className="m-player-fav" onClick={() => toggleFavorite(song.id)}>
			<Icon name={fav ? "heartFill" : "heart"} size={22} />
		</button>
	);
};

export const PlayerOverlay: FC = () => {
	const [opened, setOpened] = useAtom(isLyricPageOpenedAtom);
	const setQueueOpen = useSetAtom(queueSheetOpenAtom);
	const wrapRef = useRef<HTMLDivElement>(null);
	const [mounted, setMounted] = useState(false);
	const drag = useRef<{ y: number; dy: number } | null>(null);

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

	// Nach unten wischen (oberer Bereich) schließt den Player
	const onTouchStart = (e: React.TouchEvent) => {
		const y = e.touches[0].clientY;
		if (y < window.innerHeight * 0.45) drag.current = { y, dy: 0 };
	};
	const onTouchMove = (e: React.TouchEvent) => {
		if (!drag.current || !wrapRef.current) return;
		const dy = Math.max(0, e.touches[0].clientY - drag.current.y);
		drag.current.dy = dy;
		wrapRef.current.style.transform = `translateY(${dy}px)`;
	};
	const onTouchEnd = () => {
		if (!drag.current || !wrapRef.current) return;
		const close = drag.current.dy > 120;
		wrapRef.current.style.transform = "";
		drag.current = null;
		if (close) setOpened(false);
	};

	return (
		<div
			ref={wrapRef}
			className={classNames("m-player", opened && "opened")}
			onTouchStart={onTouchStart}
			onTouchMove={onTouchMove}
			onTouchEnd={onTouchEnd}
		>
			{mounted && <PrebuiltLyricPlayer style={{ width: "100%", height: "100%" }} />}
		</div>
	);
};
