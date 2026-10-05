import { useVirtualizer } from "@tanstack/react-virtual";
import classNames from "classnames";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { type CSSProperties, type FC, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "react-toastify";
import { matchScore, splitArtists } from "../utils/search.ts";
import { coverUrl, pair, playlistCoverUrl } from "./api.ts";
import { coverColor, gradientColor, heroPalette } from "./colors.ts";
import { dateValue, eraColors, eraHue } from "../utils/eras-core.ts";
import { flattenGroups, groupVersions, type VersionRow } from "../utils/versions-core.ts";
import { activeServerAtom, appBuildAtom, forgetServer, pairWithPin, pcAppBuildAtom, reconnect } from "./connection.ts";
import {
	downloadedAtom,
	downloadProgressAtom,
	downloadsSupported,
	removeAllDownloads,
	setPlaylistOffline,
	storageAtom,
	syncDownloads,
} from "./downloads.ts";
import {
	autoSyncEnabledAtom,
	crossfadeAtom,
	eqAtom,
	eraInfoAtom,
	groupVersionsAtom,
	handoffEnabledAtom,
	hapticsAtom,
	immersiveCoverAtom,
	liveActivityEnabledAtom,
	liveActivityLevelsAtom,
	liveActivityLyricsAtom,
	lyricsCoverBgAtom,
	quizEnabledAtom,
	recapEnabledAtom,
	songOfDayEnabledAtom,
	swipeGesturesAtom,
	userNameAtom,
} from "./features.ts";
import { asBusyAtom } from "./autosync.ts";
import { haptic } from "./haptics.ts";
import { isRealApp, nativeMode } from "./native.ts";
import { navigate, type SmartId, type View } from "./nav.ts";
import { Cover, Icon, MosaicCover, MVersionBadge, SongRow } from "./parts.tsx";
import { continueFromPc, pcNowAtom, pcNowDismissedAtom, reasonText, sendToPc, songOfDayAtom } from "./pcdata.ts";
import { currentSongAtom, player } from "./player.ts";
import {
	connectionAtom,
	connectEvents,
	downloadQualityAtom,
	flushPending,
	libraryAtom,
	loadLibrary,
	type MSong,
	offlinePlaylistsAtom,
	pendingCountAtom,
	serverNameAtom,
	smoothAnimationsAtom,
	songMapAtom,
	streamQualityAtom,
} from "./store.ts";
import { Group, PageHeader, Row, Segment, Switch, SwitchRow, useDarkMode } from "./ui.tsx";

export { PageHeader } from "./ui.tsx";

const DAY = 86_400_000;

export const SMART: Record<SmartId, { name: string; gradient: string; icon: string; pick: (songs: MSong[]) => MSong[] }> = {
	fav: {
		name: "Lieblingssongs",
		gradient: "linear-gradient(140deg,#ff2d55 0%,#ff6a3d 100%)",
		icon: "heartFill",
		pick: (s) => s.filter((x) => x.fav).sort((a, b) => b.fav - a.fav),
	},
	recent: {
		name: "Zuletzt hinzugefügt",
		gradient: "linear-gradient(140deg,#ff9f0a 0%,#ffd60a 100%)",
		icon: "plus",
		pick: (s) => [...s].sort((a, b) => b.addTime - a.addTime).slice(0, 100),
	},
	most: {
		name: "Meistgespielt",
		gradient: "linear-gradient(140deg,#bf5af2 0%,#5e5ce6 100%)",
		icon: "chart",
		pick: (s) => s.filter((x) => x.playCount > 0).sort((a, b) => b.playCount - a.playCount).slice(0, 100),
	},
	forgotten: {
		name: "Lange nicht gehört",
		gradient: "linear-gradient(140deg,#30d158 0%,#40c8e0 100%)",
		icon: "refresh",
		pick: (s) => s.filter((x) => x.lastPlayed && x.lastPlayed < Date.now() - 30 * DAY).sort((a, b) => a.lastPlayed - b.lastPlayed).slice(0, 100),
	},
	never: {
		name: "Noch nie gehört",
		gradient: "linear-gradient(140deg,#0a84ff 0%,#40c8e0 100%)",
		icon: "sparkles",
		pick: (s) => s.filter((x) => !x.playCount).sort((a, b) => b.addTime - a.addTime),
	},
};

const fmtDuration = (sec: number) => {
	const m = Math.round(sec / 60);
	return m >= 60 ? `${Math.floor(m / 60)} Std. ${m % 60} Min.` : `${m} Min.`;
};
const fmtBytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);

const greeting = () => {
	const h = new Date().getHours();
	return h < 5 ? "Gute Nacht" : h < 11 ? "Guten Morgen" : h < 17 ? "Hallo" : h < 22 ? "Guten Abend" : "Gute Nacht";
};

// ---------------------------------------------------------------------------
// Startseite
// ---------------------------------------------------------------------------

/** „Am PC läuft gerade …“ → hier weiterhören */
const PcNowBanner: FC = () => {
	const enabled = useAtomValue(handoffEnabledAtom);
	const now = useAtomValue(pcNowAtom);
	const [dismissed, setDismissed] = useAtom(pcNowDismissedAtom);
	const map = useAtomValue(songMapAtom);
	const current = useAtomValue(currentSongAtom);
	const [busy, setBusy] = useState(false);
	const song = now?.songId ? map.get(now.songId) : undefined;
	if (!enabled || !now?.playing || !song || dismissed === song.id) return null;
	return (
		<div className="m-handoff">
			<Cover song={song} size={46} radius={10} />
			<div className="m-handoff-meta">
				<div className="m-handoff-label">
					<Icon name="laptop" size={13} /> Läuft gerade am PC
				</div>
				<div className="m-song-title">{song.name}</div>
			</div>
			<button
				type="button"
				className="m-btn primary small"
				disabled={busy}
				onClick={async () => {
					setBusy(true);
					await continueFromPc();
					setBusy(false);
				}}
			>
				{current?.id === song.id ? "Übernehmen" : "Hier hören"}
			</button>
			<button type="button" className="m-icon-btn" onClick={() => setDismissed(song.id)} aria-label="Ausblenden">
				<Icon name="close" size={16} />
			</button>
		</div>
	);
};

const SongOfDayCard: FC = () => {
	const enabled = useAtomValue(songOfDayEnabledAtom);
	const sod = useAtomValue(songOfDayAtom);
	const map = useAtomValue(songMapAtom);
	const song = sod ? map.get(sod.songId) : undefined;
	if (!enabled || !sod || !song) return null;
	return (
		<div
			className="m-sod"
			onClick={() => {
				haptic("light");
				player.playList([song], 0);
			}}
		>
			<div className="m-sod-bg">
				<Cover song={song} size={300} px={300} radius={0} />
			</div>
			<div className="m-sod-content">
				<Cover song={song} size={92} radius={14} />
				<div className="m-sod-meta">
					<div className="m-sod-label">
						<Icon name="sparkles" size={13} /> Song des Tages
					</div>
					<div className="m-sod-title">{song.name}</div>
					<div className="m-sod-sub">{song.artists}</div>
					<div className="m-sod-reason">{reasonText(sod)}</div>
				</div>
				<div className="m-sod-play">
					<Icon name="play" size={22} />
				</div>
			</div>
		</div>
	);
};

const Tile: FC<{ name: string; gradient: string; icon: string; onClick: () => void }> = ({ name, gradient, icon, onClick }) => (
	<button
		type="button"
		className="m-tile"
		onClick={() => {
			haptic("light");
			onClick();
		}}
	>
		<div className="m-tile-art" style={{ background: gradient }}>
			<Icon name={icon} size={30} stroke={2.2} />
		</div>
		<span>{name}</span>
	</button>
);

export const HomeView: FC = () => {
	const lib = useAtomValue(libraryAtom);
	const offline = useAtomValue(offlinePlaylistsAtom);
	const downloaded = useAtomValue(downloadedAtom);
	const conn = useAtomValue(connectionAtom);
	const recap = useAtomValue(recapEnabledAtom);
	const quiz = useAtomValue(quizEnabledAtom);
	const userName = useAtomValue(userNameAtom)?.trim();
	if (!lib)
		return (
			<>
				<PageHeader title="Verse" />
				<div className="m-skeleton-list">
					{Array.from({ length: 6 }, (_, i) => (
						<div key={i} className="m-skeleton" />
					))}
				</div>
			</>
		);
	const playlists = [...lib.playlists].sort((a, b) => b.updateTime - a.updateTime);
	// Ohne PC nur zeigen, was auch abspielbar ist
	const offlineOnly = conn !== "online";
	return (
		<>
			<PageHeader title="Verse" sub={userName ? `${greeting()}, ${userName}` : greeting()} />
			<PcNowBanner />
			<SongOfDayCard />
			<div className="m-section-title">Für dich</div>
			<div className="m-tiles">
				{(Object.keys(SMART) as SmartId[]).map((id) => (
					<Tile key={id} name={SMART[id].name} gradient={SMART[id].gradient} icon={SMART[id].icon} onClick={() => navigate({ kind: "smart", id })} />
				))}
				<Tile
					name="Zufallsmix"
					gradient="linear-gradient(140deg,#5e5ce6 0%,#ff2d55 100%)"
					icon="shuffle"
					onClick={() => {
						const pool = offlineOnly ? lib.songs.filter((s) => downloaded.has(s.id)) : lib.songs;
						player.playList(pool, Math.floor(Math.random() * pool.length), true);
					}}
				/>
			</div>
			{(recap || quiz) && (
				<div className="m-feature-cards">
					{recap && (
						<button type="button" className="m-feature-card recap" onClick={() => navigate({ kind: "recap" })}>
							<Icon name="chart" size={22} />
							<b>Rückblick</b>
							<span>Statistik & Meilensteine</span>
						</button>
					)}
					{quiz && (
						<button type="button" className="m-feature-card quiz" onClick={() => navigate({ kind: "quiz" })}>
							<Icon name="quiz" size={22} />
							<b>Song-Quiz</b>
							<span>Erkennst du den Song?</span>
						</button>
					)}
				</div>
			)}
			<div className="m-section-title">Playlists</div>
			<div className="m-list">
				{playlists.map((p) => {
					const isOffline = offline.includes(p.id);
					const missing = isOffline ? p.songIds.filter((id) => !downloaded.has(id)).length : 0;
					return (
						<button
							type="button"
							key={p.id}
							className="m-row"
							onClick={() => {
								haptic("light");
								navigate({ kind: "playlist", id: p.id });
							}}
						>
							<MosaicCover songIds={p.songIds} size={60} radius={12} custom={playlistCoverUrl(p) || undefined} />
							<div className="m-row-meta">
								<div className="m-song-title">{p.name}</div>
								<div className="m-song-sub">
									{isOffline && <Icon name="downloaded" size={13} style={{ color: missing ? "var(--m-muted)" : "var(--accent-9)" }} />}
									{p.songIds.length} Songs
								</div>
							</div>
							<Icon name="chevronRight" size={18} stroke={2.4} className="m-row-chevron" />
						</button>
					);
				})}
			</div>
		</>
	);
};

// ---------------------------------------------------------------------------
// Songliste (Playlist, intelligente Playlist, Künstler, Album)
// ---------------------------------------------------------------------------

type ListView = Extract<View, { kind: "playlist" | "smart" | "artist" | "album" | "era" }>;

export const SongListView: FC<{ view: View }> = ({ view: anyView }) => {
	const view = anyView as ListView;
	const lib = useAtomValue(libraryAtom);
	const map = useAtomValue(songMapAtom);
	const downloaded = useAtomValue(downloadedAtom);
	const offline = useAtomValue(offlinePlaylistsAtom);
	const progress = useAtomValue(downloadProgressAtom);
	const [filter, setFilter] = useState("");

	// Breite des großen Covers (ganze Bildschirmbreite)
	const W = Math.min(window.innerWidth, 640);
	const { title, songs, cover, colorFrom, offlineKey, playlistId } = useMemo(() => {
		const all = lib?.songs ?? [];
		if (view.kind === "playlist") {
			const pl = lib?.playlists.find((p) => p.id === view.id);
			const list = (pl?.songIds ?? []).map((id) => map.get(id)).filter((s): s is MSong => !!s);
			const custom = pl ? playlistCoverUrl(pl) : "";
			const first = list.find((s) => s.coverV);
			return {
				title: pl?.name ?? "Playlist",
				songs: list,
				cover: pl ? <MosaicCover songIds={pl.songIds} size={W} radius={0} custom={custom || undefined} /> : null,
				colorFrom: custom || coverUrl(first, 160),
				offlineKey: view.id as number | "fav",
				playlistId: view.id,
			};
		}
		if (view.kind === "smart") {
			const s = SMART[view.id];
			return {
				title: s.name,
				songs: s.pick(all),
				cover: (
					<div className="m-tile-art hero" style={{ background: s.gradient }}>
						<Icon name={s.icon} size={W * 0.34} stroke={1.6} />
					</div>
				),
				colorFrom: s.gradient,
				offlineKey: view.id === "fav" ? ("fav" as const) : null,
				playlistId: undefined,
			};
		}
		if (view.kind === "era") {
			const [c1, c2] = eraColors(view.name);
			const gradient = `linear-gradient(140deg,${c1} 0%,${c2} 100%)`;
			return {
				title: view.name,
				songs: all
					.filter((s) => s.era === view.name)
					.sort((a, b) => (dateValue(a.rec) || 9e15) - (dateValue(b.rec) || 9e15) || a.name.localeCompare(b.name)),
				cover: (
					<div className="m-tile-art hero m-era-art" style={{ background: gradient }}>
						<span className="m-era-art-kicker">Ära</span>
						<span className="m-era-art-name">{view.name}</span>
					</div>
				),
				colorFrom: gradient,
				offlineKey: null,
				playlistId: undefined,
			};
		}
		const list =
			view.kind === "artist"
				? all.filter((s) => splitArtists(s.artists).some((a) => a.toLowerCase() === view.name.toLowerCase()))
				: all.filter((s) => s.album === view.name);
		const c = list.find((s) => s.coverV);
		return {
			title: view.name,
			songs: list,
			cover: <Cover song={c} size={W} radius={0} px={600} />,
			colorFrom: coverUrl(c, 160),
			offlineKey: null,
			playlistId: undefined,
		};
	}, [view, lib, map, W]);

	// Farbe des Covers → sauberer Verlauf unter dem Bild
	const dark = useDarkMode();
	const [rgb, setRgb] = useState<[number, number, number] | null>(null);
	useEffect(() => {
		if (colorFrom.startsWith("linear-gradient")) {
			setRgb(gradientColor(colorFrom));
			return;
		}
		let cancelled = false;
		coverColor(colorFrom).then((c) => !cancelled && setRgb(c));
		return () => {
			cancelled = true;
		};
	}, [colorFrom]);
	const palette = heroPalette(rgb, dark);

	// Kopfbereich beginnt hinter der (durchsichtigen) Leiste ganz oben
	const [navH, setNavH] = useState(0);
	useLayoutEffect(() => {
		const nav = document.querySelector<HTMLElement>(".m-hero-page .m-navbar");
		if (nav) setNavH(nav.offsetHeight);
	}, []);

	// Cover bewegt sich langsamer als die Liste und dehnt sich beim Herunterziehen (statt einer Lücke oben)
	const artRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const scroller = document.querySelector<HTMLElement>(".m-scroll");
		const art = artRef.current;
		if (!scroller || !art) return;
		const on = () => {
			const st = scroller.scrollTop;
			if (st < 0) art.style.transform = `translateY(${st}px) scale(${1 + -st / W})`;
			else if (st < W) art.style.transform = `translateY(${st * 0.4}px)`;
		};
		on();
		scroller.addEventListener("scroll", on, { passive: true });
		return () => scroller.removeEventListener("scroll", on);
	}, [W]);

	const eraOn = useAtomValue(eraInfoAtom);
	const grouping = useAtomValue(groupVersionsAtom);
	const [eraFilter, setEraFilter] = useState<string | null>(null);
	const eras = useMemo(() => {
		if (!eraOn || view.kind === "era") return [];
		const count = new Map<string, number>();
		for (const s of songs) if (s.era) count.set(s.era, (count.get(s.era) ?? 0) + 1);
		return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([e]) => e);
	}, [songs, eraOn, view.kind]);
	const filteredSongs = useMemo(() => {
		let list = songs;
		if (eraFilter) list = list.filter((s) => s.era === eraFilter);
		if (filter.trim()) list = list.filter((s) => matchScore(`${s.name} ${s.artists} ${s.album} ${s.era ?? ""}`, filter) > 0);
		return list;
	}, [songs, filter, eraFilter]);
	// Versionen (OG, V2, Snippet …) als ein Eintrag – aufklappbar
	const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
	const rows = useMemo<VersionRow<MSong>[]>(() => {
		if (!grouping) return filteredSongs.map((s) => ({ kind: "song", item: s, group: { key: s.id, main: s, versions: [s] } }));
		const groups = groupVersions(filteredSongs, (s) => ({ title: s.name, artists: s.artists, plays: s.playCount }));
		return flattenGroups(groups, expanded);
	}, [filteredSongs, grouping, expanded]);
	const shown = useMemo(() => rows.map((r) => r.item), [rows]);
	const toggleGroup = (key: string) =>
		setExpanded((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});

	// Liste beginnt unterhalb des Kopfbereichs → Abstand zum Scroll-Container messen
	const listRef = useRef<HTMLDivElement>(null);
	const [margin, setMargin] = useState(0);
	useLayoutEffect(() => {
		const el = listRef.current;
		const scroller = document.querySelector(".m-scroll");
		if (!el || !scroller) return;
		setMargin(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop);
	});
	const scrollEl = () => document.querySelector(".m-scroll") as HTMLElement | null;
	const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: scrollEl, estimateSize: () => 66, overscan: 8, scrollMargin: margin });

	const isOffline = offlineKey !== null && offline.includes(offlineKey);
	const missing = isOffline ? songs.filter((s) => !downloaded.has(s.id)).length : 0;
	const total = songs.reduce((n, s) => n + s.duration, 0);

	return (
		<div className="m-hero-page" style={{ ...palette, "--hero-w": `${W}px` } as CSSProperties}>
			<PageHeader title={title} back large={false} hero={W - 120} />
			<div className="m-hero-bg" aria-hidden />
			<div className="m-hero" style={{ marginTop: -navH }}>
				<div className="m-hero-art" ref={artRef}>
					{cover}
				</div>
				<div className="m-hero-info">
					<h2>{title}</h2>
					<div className="m-hero-sub">
						{songs.length} Songs · {fmtDuration(total)}
					</div>
				</div>
				<div className="m-hero-actions">
					<button type="button" className="m-btn hero-primary" disabled={!songs.length} onClick={() => player.playList(shown, 0)}>
						<Icon name="play" size={18} /> Abspielen
					</button>
					<button
						type="button"
						className="m-btn hero-glass"
						disabled={!songs.length}
						onClick={() => player.playList(shown, Math.floor(Math.random() * shown.length), true)}
					>
						<Icon name="shuffle" size={18} /> Zufällig
					</button>
				</div>
				{offlineKey !== null && (
					<button
						type="button"
						className={classNames("m-download-toggle", isOffline && "on")}
						onClick={() => {
							if (!downloadsSupported()) {
								toast.info("Downloads gehen nur über die Tailscale-Adresse (https).");
								return;
							}
							haptic(isOffline ? "light" : "success");
							setPlaylistOffline(offlineKey, !isOffline);
						}}
					>
						<Icon name={isOffline ? "downloaded" : "download"} size={18} />
						{isOffline
							? missing
								? progress.running
									? `Lädt … ${progress.done}/${progress.total}`
									: `${missing} Songs fehlen noch`
								: "Auf dem iPhone gespeichert"
							: "Aufs iPhone laden"}
					</button>
				)}
			</div>
			{songs.length > 12 && (
				<div className="m-filter">
					<Icon name="search" size={16} />
					<input placeholder="In der Liste suchen" value={filter} onChange={(e) => setFilter(e.target.value)} />
				</div>
			)}
			{eras.length > 0 && (
				<div className="m-era-chips">
					<button type="button" className={classNames(!eraFilter && "on")} onClick={() => setEraFilter(null)}>
						Alle
					</button>
					{eras.map((e) => (
						<button
							type="button"
							key={e}
							className={classNames(eraFilter === e && "on")}
							style={{ "--era-hue": eraHue(e) } as CSSProperties}
							onClick={() => {
								haptic("select");
								setEraFilter(eraFilter === e ? null : e);
							}}
						>
							{e}
						</button>
					))}
				</div>
			)}
			<div ref={listRef} style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
				{virtualizer.getVirtualItems().map((item) => {
					const row = rows[item.index];
					const song = row.item;
					return (
						<div
							key={`${row.kind}-${song.id}`}
							style={{ position: "absolute", top: 0, left: 0, right: 0, height: item.size, transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)` }}
						>
							<SongRow
								song={song}
								playlistId={playlistId}
								child={row.kind === "version"}
								version={<MVersionBadge row={row} expanded={expanded.has(row.group.key)} onToggle={() => toggleGroup(row.group.key)} />}
								onPlay={() => player.playList(shown, item.index)}
							/>
						</div>
					);
				})}
			</div>
		</div>
	);
};

// ---------------------------------------------------------------------------
// Suche
// ---------------------------------------------------------------------------

export const SearchView: FC = () => {
	const lib = useAtomValue(libraryAtom);
	const [q, setQ] = useState("");
	const results = useMemo(() => {
		if (!lib || !q.trim()) return null;
		const songs = lib.songs
			.map((s) => ({ s, score: Math.max(matchScore(s.name, q) * 1.2, matchScore(`${s.name} ${s.artists}`, q), matchScore(s.album, q) * 0.6) }))
			.filter((x) => x.score > 0)
			.sort((a, b) => b.score - a.score)
			.slice(0, 50)
			.map((x) => x.s);
		const artists = new Map<string, MSong>();
		const albums = new Map<string, MSong>();
		for (const s of lib.songs) {
			for (const a of splitArtists(s.artists)) if (matchScore(a, q) > 0 && !artists.has(a)) artists.set(a, s);
			if (s.album && matchScore(s.album, q) > 0 && !albums.has(s.album)) albums.set(s.album, s);
		}
		const playlists = lib.playlists.filter((p) => matchScore(p.name, q) > 0);
		return { songs, artists: [...artists.entries()].slice(0, 8), albums: [...albums.entries()].slice(0, 8), playlists };
	}, [lib, q]);

	return (
		<>
			<PageHeader title="Suchen" />
			<div className="m-filter big sticky">
				<Icon name="search" size={18} />
				<input autoFocus={false} placeholder="Songs, Künstler, Alben, Playlists" value={q} onChange={(e) => setQ(e.target.value)} />
				{q && (
					<button type="button" className="m-icon-btn" onClick={() => setQ("")}>
						<Icon name="close" size={16} />
					</button>
				)}
			</div>
			{!results && lib && (
				<div className="m-empty">
					<Icon name="search" size={40} stroke={1.6} />
					<div>{lib.songs.length.toLocaleString("de-DE")} Songs durchsuchen</div>
				</div>
			)}
			{results && (
				<div className="m-fade-in">
					{results.artists.length > 0 && <div className="m-section-title">Künstler</div>}
					{results.artists.length > 0 && (
						<div className="m-artists">
							{results.artists.map(([name, s]) => (
								<button type="button" key={name} className="m-artist" onClick={() => navigate({ kind: "artist", name })}>
									<Cover song={s} size={76} radius={38} />
									<span>{name}</span>
								</button>
							))}
						</div>
					)}
					{results.playlists.length > 0 && <div className="m-section-title">Playlists</div>}
					{results.playlists.map((p) => (
						<button type="button" key={p.id} className="m-row" onClick={() => navigate({ kind: "playlist", id: p.id })}>
							<MosaicCover songIds={p.songIds} size={50} custom={playlistCoverUrl(p) || undefined} />
							<div className="m-row-meta">
								<div className="m-song-title">{p.name}</div>
								<div className="m-song-sub">Playlist · {p.songIds.length} Songs</div>
							</div>
							<Icon name="chevronRight" size={18} stroke={2.4} className="m-row-chevron" />
						</button>
					))}
					{results.albums.length > 0 && <div className="m-section-title">Alben</div>}
					{results.albums.map(([name, s]) => (
						<button type="button" key={name} className="m-row" onClick={() => navigate({ kind: "album", name })}>
							<Cover song={s} size={50} />
							<div className="m-row-meta">
								<div className="m-song-title">{name}</div>
								<div className="m-song-sub">Album · {s.artists}</div>
							</div>
							<Icon name="chevronRight" size={18} stroke={2.4} className="m-row-chevron" />
						</button>
					))}
					{results.songs.length > 0 && <div className="m-section-title">Songs</div>}
					{results.songs.map((s, i) => (
						<SongRow key={s.id} song={s} onPlay={() => player.playList(results.songs, i)} />
					))}
					{!results.songs.length && !results.artists.length && !results.albums.length && !results.playlists.length && (
						<div className="m-empty">Nichts gefunden.</div>
					)}
				</div>
			)}
		</>
	);
};

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

export const DownloadsView: FC = () => {
	const lib = useAtomValue(libraryAtom);
	const offline = useAtomValue(offlinePlaylistsAtom);
	const downloaded = useAtomValue(downloadedAtom);
	const progress = useAtomValue(downloadProgressAtom);
	const storage = useAtomValue(storageAtom);
	const map = useAtomValue(songMapAtom);
	const songs = useMemo(() => [...downloaded].map((id) => map.get(id)).filter((s): s is MSong => !!s), [downloaded, map]);

	if (!downloadsSupported())
		return (
			<>
				<PageHeader title="Downloads" />
				<div className="m-card">
					<b>Downloads brauchen die sichere Verbindung.</b>
					<p className="m-muted">Öffne Verse über die Tailscale-Adresse (https://…ts.net). Über die Heimnetz-Adresse kann das iPhone nichts speichern.</p>
				</div>
			</>
		);

	return (
		<>
			<PageHeader title="Downloads" />
			<div className="m-card m-dl-card">
				<div className="m-dl-stat">
					<b>{downloaded.size}</b>
					<span>Songs auf dem iPhone</span>
				</div>
				{storage && (
					<div className="m-dl-stat">
						<b>{fmtBytes(storage.used)}</b>
						<span>belegt</span>
					</div>
				)}
				{progress.running && (
					<div className="m-dl-progress">
						<div className="m-progress">
							<div style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
						</div>
						<div className="m-muted small">
							Lädt {progress.done + 1} von {progress.total}
							{progress.current ? `: ${progress.current}` : ""}
						</div>
					</div>
				)}
				{!progress.running && progress.failed > 0 && <div className="m-muted small">{progress.failed} Songs konnten nicht geladen werden.</div>}
			</div>
			<div className="m-section-title">Gespeicherte Playlists</div>
			{offline.length === 0 && <div className="m-empty small">Öffne eine Playlist und tippe auf „Aufs iPhone laden“. Neue Songs am PC kommen dann automatisch dazu.</div>}
			{offline.map((id) => {
				const pl = id === "fav" ? null : lib?.playlists.find((p) => p.id === id);
				const name = id === "fav" ? "Lieblingssongs" : (pl?.name ?? "Gelöschte Playlist");
				return (
					<div key={String(id)} className="m-row">
						{pl ? (
							<MosaicCover songIds={pl.songIds} size={50} />
						) : (
							<div className="m-tile-art small" style={{ background: SMART.fav.gradient }}>
								<Icon name="heartFill" size={20} />
							</div>
						)}
						<div className="m-row-meta" onClick={() => navigate(id === "fav" ? { kind: "smart", id: "fav" } : { kind: "playlist", id })}>
							<div className="m-song-title">{name}</div>
						</div>
						<button type="button" className="m-btn small" onClick={() => setPlaylistOffline(id, false)}>
							Entfernen
						</button>
					</div>
				);
			})}
			{songs.length > 0 && (
				<>
					<div className="m-section-title">Songs</div>
					{songs.slice(0, 300).map((s, i) => (
						<SongRow key={s.id} song={s} onPlay={() => player.playList(songs, i)} />
					))}
				</>
			)}
			{downloaded.size > 0 && (
				<button
					type="button"
					className="m-btn danger wide"
					onClick={() => {
						if (confirm("Alle Downloads vom iPhone löschen?")) removeAllDownloads();
					}}
				>
					Alle Downloads löschen
				</button>
			)}
		</>
	);
};

// ---------------------------------------------------------------------------
// Einstellungen
// ---------------------------------------------------------------------------

const QUALITIES = [
	["original", "Original"],
	["high", "Hoch"],
	["low", "Datensparen"],
] as const;

export const SettingsView: FC = () => {
	const conn = useAtomValue(connectionAtom);
	const name = useAtomValue(serverNameAtom);
	const pending = useAtomValue(pendingCountAtom);
	const [quality, setQuality] = useAtom(streamQualityAtom);
	const [dlQuality, setDlQuality] = useAtom(downloadQualityAtom);
	const [smooth, setSmooth] = useAtom(smoothAnimationsAtom);
	const [crossfade, setCrossfade] = useAtom(crossfadeAtom);
	const eq = useAtomValue(eqAtom);
	const autoSyncOn = useAtomValue(autoSyncEnabledAtom);
	const asBusy = useAtomValue(asBusyAtom);
	const active = useAtomValue(activeServerAtom);
	const appBuild = useAtomValue(appBuildAtom);
	const pcBuild = useAtomValue(pcAppBuildAtom);
	const current = useAtomValue(currentSongAtom);
	const setDismissed = useSetAtom(pcNowDismissedAtom);
	const updateReady = !!appBuild && !!pcBuild && Number(pcBuild.build) > Number(appBuild.build);
	const standalone =
		nativeMode || (navigator as Navigator & { standalone?: boolean }).standalone || matchMedia("(display-mode: standalone)").matches;
	const sync = () => {
		haptic("light");
		if (nativeMode) {
			reconnect().then(() => syncDownloads());
			return;
		}
		connectEvents();
		loadLibrary().then(() => flushPending());
		syncDownloads();
	};
	return (
		<>
			<PageHeader title="Einstellungen" />

			<div className="m-pc-card">
				<div className="m-pc-icon">
					<Icon name="laptop" size={26} />
				</div>
				<div className="m-pc-meta">
					<b>{name || "Verse-PC"}</b>
					<span className={classNames("m-pc-status", conn)}>
						<i />
						{conn === "online"
							? nativeMode && active
								? /^https:/.test(active)
									? "Verbunden über Tailscale"
									: "Verbunden im Heimnetz"
								: "Verbunden"
							: conn === "offline"
								? "Offline – verbindet sich von selbst"
								: conn === "unpaired"
									? "Nicht gekoppelt"
									: "Verbinde …"}
					</span>
					<span className="m-muted small">{pending > 0 ? `${pending} Änderungen warten auf den PC` : "Alles synchronisiert"}</span>
				</div>
				<button type="button" className="m-icon-btn round" onClick={sync} aria-label="Jetzt synchronisieren">
					<Icon name="refresh" size={19} />
				</button>
			</div>
			{nativeMode && conn === "unpaired" && <PairForm />}

			<Group title="Profil">
				<NameRow />
			</Group>

			<Group title="Am anderen Gerät weiterhören">
				<Row
					icon="laptop"
					color="blue"
					label="Vom PC übernehmen"
					sub="PC pausieren, hier an derselben Stelle weiter"
					onClick={() => {
						setDismissed(null);
						continueFromPc();
					}}
					chevron
				/>
				<Row icon="phone" color="indigo" label="Am PC weiterhören" sub={current ? current.name : "Gerade läuft nichts"} onClick={current ? sendToPc : undefined} chevron={!!current} />
				<SwitchRow atom={handoffEnabledAtom} icon="sparkles" color="purple" label="Hinweis auf der Startseite" sub="Zeigt, was gerade am PC läuft" />
			</Group>

			<Group title="Klang">
				<Row
					icon="sliders"
					color="pink"
					label="Equalizer"
					right={<span className="m-grow-value">{eq.enabled ? "An" : "Aus"}</span>}
					onClick={() => navigate({ kind: "equalizer" })}
					chevron
				/>
				<Row
					icon="wave"
					color="orange"
					label="Überblenden"
					sub={crossfade ? `${crossfade} Sekunden` : "Aus – Songs gehen nahtlos ineinander über"}
					right={<Switch checked={crossfade > 0} onChange={(v) => setCrossfade(v ? 6 : 0)} />}
				/>
				{crossfade > 0 && (
					<div className="m-grow slider">
						<input
							type="range"
							min={1}
							max={12}
							step={1}
							value={crossfade}
							onChange={(e) => setCrossfade(Number(e.target.value))}
							style={{ "--p": `${((crossfade - 1) / 11) * 100}%` } as React.CSSProperties}
						/>
					</div>
				)}
			</Group>

			<Group title="Streaming-Qualität" footer="Original = Datei wie am PC. „Datensparen“ (AAC 128 kbit/s) für mobile Daten.">
				<div className="m-grow">
					<Segment value={quality} options={QUALITIES} onChange={setQuality} />
				</div>
			</Group>
			<Group title="Download-Qualität" footer="Gilt für neue Downloads. „Hoch“ (AAC 256 kbit/s) spart Platz bei verlustfreien Dateien.">
				<div className="m-grow">
					<Segment value={dlQuality} options={QUALITIES} onChange={setDlQuality} />
				</div>
			</Group>

			<Group title="Funktionen">
				<SwitchRow atom={songOfDayEnabledAtom} icon="sparkles" color="yellow" label="Song des Tages" />
				<SwitchRow atom={recapEnabledAtom} icon="chart" color="green" label="Rückblick & Meilensteine" />
				<SwitchRow atom={quizEnabledAtom} icon="quiz" color="purple" label="Song-Quiz" />
				<SwitchRow atom={swipeGesturesAtom} icon="hand" color="teal" label="Wischgesten" sub="Song nach rechts = als Nächstes, nach links = Warteschlange" />
				{isRealApp && <SwitchRow atom={hapticsAtom} icon="vibrate" color="gray" label="Vibration bei Aktionen" />}
				{isRealApp && (
					<SwitchRow atom={liveActivityEnabledAtom} icon="lockScreen" color="indigo" label="Live-Aktivität" sub="Song und Fortschritt auf dem Sperrbildschirm" />
				)}
				{isRealApp && <SwitchRow atom={liveActivityLyricsAtom} icon="mic" color="red" label="Lyrics in der Live-Aktivität" sub="Aktuelle Zeile mitlesen" />}
				{isRealApp && (
					<SwitchRow atom={liveActivityLevelsAtom} icon="wave" color="pink" label="Pegel in der Live-Aktivität" sub="Balken bewegen sich zur Musik" />
				)}
			</Group>

			<Group title="Auto-Sync" footer="Lyrics Wort für Wort direkt auf dem iPhone erzeugen – mit der Spracherkennung auf dem Apple-Chip.">
				<SwitchRow atom={autoSyncEnabledAtom} icon="sparkles" color="purple" label="Auto-Sync" sub="Im Song-Menü: „Lyrics erzeugen“" />
				{autoSyncOn && (
					<Row
						icon="mic"
						color="pink"
						label="Auto-Sync öffnen"
						sub={asBusy ? "Läuft gerade …" : "Songs ohne Lyrics, Einstellungen"}
						onClick={() => navigate({ kind: "autosync" })}
						chevron
					/>
				)}
			</Group>

			<Group title="Versionen & Ären">
				<SwitchRow atom={groupVersionsAtom} icon="queue" color="teal" label="Versionen zusammenfassen" sub="OG, V2, Snippet … als ein Eintrag zum Aufklappen" />
				<SwitchRow atom={eraInfoAtom} icon="sparkles" color="indigo" label="Ära & Leak-Infos" sub="Ära-Kennzeichen, Filter und Ära-Seiten" />
			</Group>

			<Group title="Darstellung">
				<SwitchRow atom={immersiveCoverAtom} icon="sparkles" color="orange" label="Großes Cover im Player" sub="Cover über den ganzen Bildschirm, wie in Apple Music" />
				<SwitchRow atom={lyricsCoverBgAtom} icon="mic" color="purple" label="Cover hinter den Lyrics" sub="Weichgezeichnetes Cover als Hintergrund" />
				<Row icon="gauge" color="blue" label="Flüssigere Lyrics (120 Hz)" sub="Aus = 60 Bilder pro Sekunde, schont den Akku" right={<Switch checked={smooth} onChange={setSmooth} />} />
			</Group>

			{isRealApp && (
				<Group title="Siri & Kurzbefehle" footer="Funktioniert auch in der Kurzbefehle-App und auf dem Sperrbildschirm.">
					<Row icon="mic" color="gray" label="„Hey Siri, spiel Lieblingssongs in Verse“" />
					<Row icon="mic" color="gray" label="„Hey Siri, Zufallsmix in Verse“" />
					<Row icon="mic" color="gray" label="„Hey Siri, spiel einen Song in Verse“" sub="Siri fragt dann nach dem Titel" />
				</Group>
			)}

			{!standalone && (
				<Group title="Als App installieren">
					<div className="m-grow">
						<p className="m-muted small" style={{ margin: 0 }}>
							Tippe in Safari auf <b>Teilen</b> (Quadrat mit Pfeil) und dann auf <b>„Zum Home-Bildschirm“</b>.
						</p>
					</div>
				</Group>
			)}

			{nativeMode && conn !== "unpaired" && (
				<Group title="Verse-App" footer={updateReady ? `Neue Version ${pcBuild?.version} (${pcBuild?.build}) bereit – mit Sideloadly installieren.` : undefined}>
					<Row icon="phone" color="gray" label="Version" right={<span className="m-grow-value">{appBuild ? `${appBuild.version} (${appBuild.build})` : "–"}</span>} />
					<Row
						icon="close"
						color="red"
						label="Mit anderem PC koppeln"
						danger
						onClick={() => {
							if (confirm("Verbindung zum PC trennen? Downloads bleiben erhalten.")) forgetServer();
						}}
					/>
				</Group>
			)}
			<div className="m-footer-space" />
		</>
	);
};

/** Name für die Begrüßung ändern */
const NameRow: FC = () => {
	const [name, setName] = useAtom(userNameAtom);
	return (
		<Row
			icon="user"
			color="blue"
			label="Dein Name"
			right={<span className="m-grow-value">{name?.trim() || "–"}</span>}
			chevron
			onClick={() => {
				const v = prompt("Wie heißt du?", name ?? "");
				if (v !== null) setName(v.trim().slice(0, 30));
			}}
		/>
	);
};

/** Beim ersten Start: nach dem Namen fragen (für „Guten Abend, …“) */
export const WelcomeName: FC = () => {
	const [name, setName] = useAtom(userNameAtom);
	const [value, setValue] = useState("");
	const [closing, setClosing] = useState(false);
	if (name !== null && !closing) return null;
	const done = (v: string) => {
		haptic(v ? "success" : "light");
		setClosing(true);
		setTimeout(() => {
			setName(v.trim().slice(0, 30));
			setClosing(false);
		}, 380);
	};
	return (
		<div className={classNames("m-welcome", closing && "closing")}>
			<div className="m-welcome-card">
				<img src="/icon-192.png" alt="" width={84} height={84} className="m-pair-icon" />
				<h1>Willkommen bei Verse</h1>
				<p className="m-muted">Wie dürfen wir dich nennen?</p>
				<form
					className="m-pair-form"
					onSubmit={(e) => {
						e.preventDefault();
						if (value.trim()) done(value);
					}}
				>
					<input
						className="m-input center"
						placeholder="Dein Name"
						value={value}
						maxLength={30}
						autoComplete="given-name"
						enterKeyHint="done"
						onChange={(e) => setValue(e.target.value)}
					/>
					<button type="submit" className="m-btn primary wide" disabled={!value.trim()}>
						Weiter
					</button>
				</form>
				<button type="button" className="m-link" onClick={() => done("")}>
					Überspringen
				</button>
			</div>
		</div>
	);
};

// ---------------------------------------------------------------------------
// Koppeln
// ---------------------------------------------------------------------------

/** Native App: Adresse + Code eingeben (falls der QR-Code nicht geht) */
const PairForm: FC = () => {
	const [address, setAddress] = useState("");
	const [pin, setPin] = useState("");
	const [busy, setBusy] = useState(false);
	const submit = async () => {
		setBusy(true);
		try {
			const name = await pairWithPin(address, pin);
			haptic("success");
			toast.success(`Mit „${name}“ verbunden`);
		} catch (e) {
			toast.error((e as { status?: number }).status === 403 ? "Der Code stimmt nicht oder ist abgelaufen." : "PC nicht erreichbar. Ist Tailscale an?");
		}
		setBusy(false);
	};
	return (
		<div className="m-pair-form">
			<input
				className="m-input"
				placeholder="Adresse, z. B. mein-pc.tail1234.ts.net"
				autoCapitalize="off"
				autoCorrect="off"
				spellCheck={false}
				inputMode="url"
				value={address}
				onChange={(e) => setAddress(e.target.value)}
			/>
			<input
				className="m-pin"
				inputMode="numeric"
				autoComplete="one-time-code"
				maxLength={6}
				placeholder="000000"
				value={pin}
				onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
				onKeyDown={(e) => e.key === "Enter" && pin.length === 6 && address && submit()}
			/>
			<button type="button" className="m-btn primary wide" disabled={pin.length !== 6 || !address.trim() || busy} onClick={submit}>
				Verbinden
			</button>
		</div>
	);
};

const NativePairView: FC = () => {
	const [manual, setManual] = useState(false);
	return (
		<div className="m-pair">
			<img src="/icon-192.png" alt="" width={92} height={92} className="m-pair-icon" />
			<h1>Willkommen bei Verse</h1>
			<p className="m-muted">
				Öffne am PC in Verse <b>Einstellungen → Handy</b> und scanne den QR-Code für die <b>Verse-App</b> mit der Kamera deines iPhones. Verse
				verbindet sich dann von selbst – zu Hause und unterwegs.
			</p>
			<p className="m-muted small">Tailscale muss auf dem iPhone verbunden sein.</p>
			{manual ? (
				<PairForm />
			) : (
				<button type="button" className="m-btn wide" onClick={() => setManual(true)}>
					Adresse und Code eingeben
				</button>
			)}
		</div>
	);
};

export const PairView: FC<{ onPaired: () => void }> = ({ onPaired }) => {
	if (nativeMode) return <NativePairView />;
	return <WebPairView onPaired={onPaired} />;
};

const WebPairView: FC<{ onPaired: () => void }> = ({ onPaired }) => {
	const [pin, setPin] = useState("");
	const [busy, setBusy] = useState(false);
	const submit = async () => {
		setBusy(true);
		try {
			await pair({ pin });
			onPaired();
		} catch {
			toast.error("Der Code stimmt nicht oder ist abgelaufen.");
		}
		setBusy(false);
	};
	return (
		<div className="m-pair">
			<img src="/icon-192.png" alt="" width={92} height={92} className="m-pair-icon" />
			<h1>Mit Verse verbinden</h1>
			<p className="m-muted">
				Öffne am PC in Verse <b>Einstellungen → Handy</b> und tippe auf „Code anzeigen“. Gib den 6-stelligen Code hier ein.
			</p>
			<input
				className="m-pin"
				inputMode="numeric"
				autoComplete="one-time-code"
				maxLength={6}
				placeholder="000000"
				value={pin}
				onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
				onKeyDown={(e) => e.key === "Enter" && pin.length === 6 && submit()}
			/>
			<button type="button" className="m-btn primary wide" disabled={pin.length !== 6 || busy} onClick={submit}>
				Verbinden
			</button>
		</div>
	);
};
