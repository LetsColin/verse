import { useVirtualizer } from "@tanstack/react-virtual";
import classNames from "classnames";
import { useAtom, useAtomValue } from "jotai";
import { type FC, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "react-toastify";
import { matchScore, splitArtists } from "../utils/search.ts";
import { pair, playlistCoverUrl } from "./api.ts";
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
import { nativeMode } from "./native.ts";
import { goBack, navigate, type SmartId, type View } from "./nav.ts";
import { Cover, Icon, MosaicCover, SongRow } from "./parts.tsx";
import { player } from "./player.ts";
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

const DAY = 86_400_000;

export const SMART: Record<SmartId, { name: string; gradient: string; pick: (songs: MSong[]) => MSong[] }> = {
	fav: {
		name: "Lieblingssongs",
		gradient: "linear-gradient(135deg,#ff375f,#ff9f43)",
		pick: (s) => s.filter((x) => x.fav).sort((a, b) => b.fav - a.fav),
	},
	recent: {
		name: "Zuletzt hinzugefügt",
		gradient: "linear-gradient(135deg,#ff6b6b,#feca57)",
		pick: (s) => [...s].sort((a, b) => b.addTime - a.addTime).slice(0, 100),
	},
	most: {
		name: "Meistgespielt",
		gradient: "linear-gradient(135deg,#e93d82,#8e2de2)",
		pick: (s) => s.filter((x) => x.playCount > 0).sort((a, b) => b.playCount - a.playCount).slice(0, 100),
	},
	forgotten: {
		name: "Lange nicht gehört",
		gradient: "linear-gradient(135deg,#11998e,#38ef7d)",
		pick: (s) => s.filter((x) => x.lastPlayed && x.lastPlayed < Date.now() - 30 * DAY).sort((a, b) => a.lastPlayed - b.lastPlayed).slice(0, 100),
	},
	never: {
		name: "Noch nie gehört",
		gradient: "linear-gradient(135deg,#f7971e,#ffd200)",
		pick: (s) => s.filter((x) => !x.playCount).sort((a, b) => b.addTime - a.addTime),
	},
};

const fmtDuration = (sec: number) => {
	const m = Math.round(sec / 60);
	return m >= 60 ? `${Math.floor(m / 60)} Std. ${m % 60} Min.` : `${m} Min.`;
};
const fmtBytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);

// ---------------------------------------------------------------------------
// Kopf einer Seite
// ---------------------------------------------------------------------------

const ConnectionPill: FC = () => {
	const conn = useAtomValue(connectionAtom);
	if (conn === "online") return null;
	return (
		<span className={classNames("m-pill", conn)}>
			{conn === "offline" ? (
				<>
					<Icon name="cloudOff" size={14} /> Offline
				</>
			) : (
				"Verbinde …"
			)}
		</span>
	);
};

export const PageHeader: FC<{ title: string; back?: boolean; right?: ReactNode }> = ({ title, back, right }) => (
	<div className="m-page-head">
		{back && (
			<button type="button" className="m-back" onClick={goBack}>
				<Icon name="back" size={22} /> Zurück
			</button>
		)}
		<div className="m-page-title-row">
			<h1 className={classNames("m-page-title", back && "small")}>{title}</h1>
			<ConnectionPill />
			{right}
		</div>
	</div>
);

// ---------------------------------------------------------------------------
// Startseite
// ---------------------------------------------------------------------------

export const HomeView: FC = () => {
	const lib = useAtomValue(libraryAtom);
	const offline = useAtomValue(offlinePlaylistsAtom);
	const downloaded = useAtomValue(downloadedAtom);
	const conn = useAtomValue(connectionAtom);
	if (!lib) return <div className="m-empty">Bibliothek wird geladen …</div>;
	const playlists = [...lib.playlists].sort((a, b) => b.updateTime - a.updateTime);
	// Ohne PC nur zeigen, was auch abspielbar ist
	const offlineOnly = conn !== "online";
	return (
		<>
			<PageHeader title="Verse" />
			<div className="m-section-title">Für dich</div>
			<div className="m-tiles">
				{(Object.keys(SMART) as SmartId[]).map((id) => (
					<button type="button" key={id} className="m-tile" onClick={() => navigate({ kind: "smart", id })}>
						<div className="m-tile-art" style={{ background: SMART[id].gradient }}>
							{id === "fav" && <Icon name="heartFill" size={34} />}
						</div>
						<span>{SMART[id].name}</span>
					</button>
				))}
				<button
					type="button"
					className="m-tile"
					onClick={() => {
						const pool = offlineOnly ? lib.songs.filter((s) => downloaded.has(s.id)) : lib.songs;
						player.playList(pool, Math.floor(Math.random() * pool.length), true);
					}}
				>
					<div className="m-tile-art" style={{ background: "linear-gradient(135deg,#4b2bd1,#e93d82)" }}>
						<Icon name="shuffle" size={34} />
					</div>
					<span>Zufallsmix</span>
				</button>
			</div>
			<div className="m-section-title">Playlists</div>
			<div className="m-list">
				{playlists.map((p) => {
					const isOffline = offline.includes(p.id);
					const missing = isOffline ? p.songIds.filter((id) => !downloaded.has(id)).length : 0;
					return (
						<button type="button" key={p.id} className="m-row" onClick={() => navigate({ kind: "playlist", id: p.id })}>
							<MosaicCover songIds={p.songIds} size={58} custom={playlistCoverUrl(p) || undefined} />
							<div className="m-row-meta">
								<div className="m-song-title">{p.name}</div>
								<div className="m-song-sub">
									{isOffline && <Icon name="downloaded" size={13} style={{ color: missing ? "var(--m-muted)" : "var(--accent-9)" }} />}
									{p.songIds.length} Songs
								</div>
							</div>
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

export const SongListView: FC<{ view: View }> = ({ view }) => {
	const lib = useAtomValue(libraryAtom);
	const map = useAtomValue(songMapAtom);
	const downloaded = useAtomValue(downloadedAtom);
	const offline = useAtomValue(offlinePlaylistsAtom);
	const progress = useAtomValue(downloadProgressAtom);
	const [filter, setFilter] = useState("");

	const { title, songs, cover, offlineKey, playlistId } = useMemo(() => {
		const all = lib?.songs ?? [];
		if (view.kind === "playlist") {
			const pl = lib?.playlists.find((p) => p.id === view.id);
			return {
				title: pl?.name ?? "Playlist",
				songs: (pl?.songIds ?? []).map((id) => map.get(id)).filter((s): s is MSong => !!s),
				cover: pl ? <MosaicCover songIds={pl.songIds} size={220} radius={14} custom={playlistCoverUrl(pl) || undefined} /> : null,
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
					<div className="m-tile-art big" style={{ background: s.gradient }}>
						{view.id === "fav" && <Icon name="heartFill" size={80} />}
					</div>
				),
				offlineKey: view.id === "fav" ? ("fav" as const) : null,
				playlistId: undefined,
			};
		}
		if (view.kind === "artist") {
			const n = view.name.toLowerCase();
			const list = all.filter((s) => splitArtists(s.artists).some((a) => a.toLowerCase() === n));
			return { title: view.name, songs: list, cover: <Cover song={list.find((s) => s.coverV)} size={220} radius={110} />, offlineKey: null, playlistId: undefined };
		}
		const list = all.filter((s) => s.album === view.name);
		return { title: view.name, songs: list, cover: <Cover song={list.find((s) => s.coverV)} size={220} radius={14} />, offlineKey: null, playlistId: undefined };
	}, [view, lib, map]);

	const shown = useMemo(() => {
		if (!filter.trim()) return songs;
		return songs.filter((s) => matchScore(`${s.name} ${s.artists} ${s.album}`, filter) > 0);
	}, [songs, filter]);

	// Liste beginnt unterhalb des Kopfbereichs → Abstand zum Scroll-Container messen
	const listRef = useRef<HTMLDivElement>(null);
	const [margin, setMargin] = useState(0);
	useLayoutEffect(() => {
		setMargin(listRef.current?.offsetTop ?? 0);
	});
	const scrollEl = () => document.querySelector(".m-scroll") as HTMLElement | null;
	const virtualizer = useVirtualizer({ count: shown.length, getScrollElement: scrollEl, estimateSize: () => 64, overscan: 8, scrollMargin: margin });

	const isOffline = offlineKey !== null && offline.includes(offlineKey);
	const missing = isOffline ? songs.filter((s) => !downloaded.has(s.id)).length : 0;
	const total = songs.reduce((n, s) => n + s.duration, 0);

	return (
		<>
			<PageHeader title="" back />
			<div className="m-hero">
				{cover}
				<h2>{title}</h2>
				<div className="m-muted">
					{songs.length} Songs · {fmtDuration(total)}
				</div>
				<div className="m-hero-actions">
					<button type="button" className="m-btn primary" disabled={!songs.length} onClick={() => player.playList(shown, 0)}>
						<Icon name="play" size={18} /> Abspielen
					</button>
					<button type="button" className="m-btn" disabled={!songs.length} onClick={() => player.playList(shown, Math.floor(Math.random() * shown.length), true)}>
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
			<div ref={listRef} style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
				{virtualizer.getVirtualItems().map((item) => {
					const song = shown[item.index];
					return (
						<div
							key={song.id}
							style={{ position: "absolute", top: 0, left: 0, right: 0, height: item.size, transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)` }}
						>
							<SongRow song={song} playlistId={playlistId} onPlay={() => player.playList(shown, item.index)} />
						</div>
					);
				})}
			</div>
		</>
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
			<div className="m-filter big">
				<Icon name="search" size={18} />
				<input autoFocus={false} placeholder="Songs, Künstler, Alben, Playlists" value={q} onChange={(e) => setQ(e.target.value)} />
				{q && (
					<button type="button" className="m-icon-btn" onClick={() => setQ("")}>
						<Icon name="close" size={16} />
					</button>
				)}
			</div>
			{results && (
				<>
					{results.playlists.length > 0 && <div className="m-section-title">Playlists</div>}
					{results.playlists.map((p) => (
						<button type="button" key={p.id} className="m-row" onClick={() => navigate({ kind: "playlist", id: p.id })}>
							<MosaicCover songIds={p.songIds} size={48} custom={playlistCoverUrl(p) || undefined} />
							<div className="m-row-meta">
								<div className="m-song-title">{p.name}</div>
								<div className="m-song-sub">Playlist · {p.songIds.length} Songs</div>
							</div>
						</button>
					))}
					{results.artists.length > 0 && <div className="m-section-title">Künstler</div>}
					{results.artists.map(([name, s]) => (
						<button type="button" key={name} className="m-row" onClick={() => navigate({ kind: "artist", name })}>
							<Cover song={s} size={48} radius={24} />
							<div className="m-row-meta">
								<div className="m-song-title">{name}</div>
								<div className="m-song-sub">Künstler</div>
							</div>
						</button>
					))}
					{results.albums.length > 0 && <div className="m-section-title">Alben</div>}
					{results.albums.map(([name, s]) => (
						<button type="button" key={name} className="m-row" onClick={() => navigate({ kind: "album", name })}>
							<Cover song={s} size={48} />
							<div className="m-row-meta">
								<div className="m-song-title">{name}</div>
								<div className="m-song-sub">Album · {s.artists}</div>
							</div>
						</button>
					))}
					{results.songs.length > 0 && <div className="m-section-title">Songs</div>}
					{results.songs.map((s, i) => (
						<SongRow key={s.id} song={s} onPlay={() => player.playList(results.songs, i)} />
					))}
					{!results.songs.length && !results.artists.length && !results.albums.length && !results.playlists.length && (
						<div className="m-empty">Nichts gefunden.</div>
					)}
				</>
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
			<div className="m-card">
				<div className="m-row-between">
					<span>{downloaded.size} Songs auf dem iPhone</span>
					{storage && <span className="m-muted">{fmtBytes(storage.used)}</span>}
				</div>
				{progress.running && (
					<>
						<div className="m-progress">
							<div style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
						</div>
						<div className="m-muted small">
							Lädt {progress.done + 1} von {progress.total}
							{progress.current ? `: ${progress.current}` : ""}
						</div>
					</>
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
						{pl ? <MosaicCover songIds={pl.songIds} size={48} /> : <div className="m-tile-art small" style={{ background: SMART.fav.gradient }} />}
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

const QualityPicker: FC<{ value: string; onChange: (v: "original" | "high" | "low") => void }> = ({ value, onChange }) => (
	<div className="m-segment">
		{(
			[
				["original", "Original"],
				["high", "Hoch"],
				["low", "Datensparen"],
			] as const
		).map(([v, label]) => (
			<button type="button" key={v} className={value === v ? "on" : ""} onClick={() => onChange(v)}>
				{label}
			</button>
		))}
	</div>
);

export const SettingsView: FC = () => {
	const conn = useAtomValue(connectionAtom);
	const name = useAtomValue(serverNameAtom);
	const pending = useAtomValue(pendingCountAtom);
	const [quality, setQuality] = useAtom(streamQualityAtom);
	const [dlQuality, setDlQuality] = useAtom(downloadQualityAtom);
	const [smooth, setSmooth] = useAtom(smoothAnimationsAtom);
	const active = useAtomValue(activeServerAtom);
	const appBuild = useAtomValue(appBuildAtom);
	const pcBuild = useAtomValue(pcAppBuildAtom);
	const updateReady = !!appBuild && !!pcBuild && Number(pcBuild.build) > Number(appBuild.build);
	const standalone =
		nativeMode || (navigator as Navigator & { standalone?: boolean }).standalone || matchMedia("(display-mode: standalone)").matches;
	return (
		<>
			<PageHeader title="Einstellungen" />
			<div className="m-card">
				<div className="m-row-between">
					<b>{name || "Verse-PC"}</b>
					<span className={classNames("m-pill", conn)}>
						{conn === "online" ? "Verbunden" : conn === "offline" ? "Offline" : conn === "unpaired" ? "Nicht gekoppelt" : "Verbinde …"}
					</span>
				</div>
				{nativeMode && active && conn === "online" && (
					<div className="m-muted small">
						{/^https:/.test(active) ? "Über Tailscale" : "Im Heimnetz"} · {active.replace(/^https?:\/\//, "")}
					</div>
				)}
				{nativeMode && conn === "offline" && (
					<div className="m-muted small">PC aus oder Tailscale getrennt – Verse verbindet sich von selbst, sobald er wieder erreichbar ist.</div>
				)}
				<div className="m-muted small">
					{pending > 0 ? `${pending} Änderungen werden übertragen, sobald der PC erreichbar ist.` : "Alles synchronisiert."}
				</div>
				<button
					type="button"
					className="m-btn small"
					onClick={() => {
						connectEvents();
						loadLibrary().then(() => flushPending());
						syncDownloads();
					}}
				>
					Jetzt synchronisieren
				</button>
			</div>

			<div className="m-section-title">Streaming-Qualität</div>
			<div className="m-card">
				<QualityPicker value={quality} onChange={setQuality} />
				<div className="m-muted small">Original = Datei wie am PC. „Datensparen“ (AAC 128 kbit/s) für mobile Daten.</div>
			</div>
			<div className="m-section-title">Download-Qualität</div>
			<div className="m-card">
				<QualityPicker value={dlQuality} onChange={setDlQuality} />
				<div className="m-muted small">Gilt für neue Downloads. „Hoch“ (AAC 256 kbit/s) spart Platz bei verlustfreien Dateien.</div>
			</div>

			<div className="m-section-title">Darstellung</div>
			<div className="m-card">
				<label className="m-row-between">
					<span>Flüssigere Lyrics (120 Hz)</span>
					<input type="checkbox" checked={smooth} onChange={(e) => setSmooth(e.target.checked)} />
				</label>
				<div className="m-muted small">Aus = 60 Bilder pro Sekunde, schont den Akku.</div>
			</div>

			{!standalone && (
				<>
					<div className="m-section-title">Als App installieren</div>
					<div className="m-card">
						<p>
							Tippe in Safari auf <b>Teilen</b> (Quadrat mit Pfeil) und dann auf <b>„Zum Home-Bildschirm“</b>. Danach startet Verse wie eine
							normale App – mit Downloads und Sperrbildschirm-Steuerung.
						</p>
					</div>
				</>
			)}

			{nativeMode && conn !== "unpaired" && (
				<>
					<div className="m-section-title">Verse-App</div>
					<div className="m-card">
						<div className="m-row-between">
							<span>Version</span>
							<span className="m-muted">{appBuild ? `${appBuild.version} (${appBuild.build})` : "–"}</span>
						</div>
						{updateReady && (
							<div className="m-muted small">
								<b>Neue Version {pcBuild?.version} ({pcBuild?.build}) bereit.</b> Öffne AltStore und tippe bei Verse auf „Aktualisieren“.
							</div>
						)}
						<button
							type="button"
							className="m-btn small danger"
							onClick={() => {
								if (confirm("Verbindung zum PC trennen? Downloads bleiben erhalten.")) forgetServer();
							}}
						>
							Mit anderem PC koppeln
						</button>
					</div>
				</>
			)}
		</>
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
			<img src="/icon-192.png" alt="" width={84} height={84} style={{ borderRadius: 20 }} />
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
			<img src="/icon-192.png" alt="" width={84} height={84} style={{ borderRadius: 20 }} />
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
