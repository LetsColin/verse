import { isLyricPageOpenedAtom } from "@applemusic-like-lyrics/react-full";
import { Cross2Icon, MagnifyingGlassIcon } from "@radix-ui/react-icons";
import classNames from "classnames";
import { useAtom, useSetAtom } from "jotai";
import { type FC, type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { db, type Playlist, type Song } from "../db.ts";
import { SmartCover, useSmartName } from "../pages/SmartPlaylistPage.tsx";
import { spotlightOpenAtom } from "../states/appAtoms.ts";
import { queueManager } from "../store.ts";
import { formatDuration, useBlobUrl } from "../utils/hooks.ts";
import { buildIndex, matchScore } from "../utils/search.ts";
import { getSmartSongs, SMART_KINDS, type SmartKind } from "../utils/stats.ts";
import { PlaylistCover } from "./LibraryParts.tsx";

type Scope =
	| { type: "playlist"; label: string; playlistId: number; songs: Song[] }
	| { type: "smart" | "artist" | "album"; label: string; songs: Song[] };

interface Item {
	key: string;
	kind: "song" | "playlist" | "smart" | "artist" | "album";
	title: string;
	subtitle: string;
	thumb: ReactNode;
	/** Enter */
	open: (e: { shiftKey: boolean; ctrlKey: boolean }) => void;
	/** Tab: innerhalb durchsuchen */
	scope?: () => Promise<Scope>;
}

interface Section {
	title: string;
	items: Item[];
	best: number;
}

const SongThumb: FC<{ song?: Song; round?: boolean }> = ({ song, round }) => {
	const url = useBlobUrl(song?.cover);
	return <div className={classNames("spot-thumb", round && "round")} style={{ backgroundImage: url ? `url(${url})` : undefined }} />;
};

export const Spotlight: FC = () => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const smartName = useSmartName();
	const [open, setOpen] = useAtom(spotlightOpenAtom);
	const setLyricOpened = useSetAtom(isLyricPageOpenedAtom);
	const [query, setQuery] = useState("");
	const [scope, setScope] = useState<Scope | null>(null);
	const [selected, setSelected] = useState(0);
	const [data, setData] = useState<{ songs: Song[]; playlists: Playlist[] } | null>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);

	// Strg+F öffnet (sofern die Seite kein eigenes Suchfeld hat); Strg+K kommt aus den Tastenkürzeln
	useEffect(() => {
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (e.defaultPrevented) return;
			const key = e.key.toLowerCase();
			if ((e.ctrlKey || e.metaKey) && key === "f" && !document.querySelector('[role="dialog"]')) {
				e.preventDefault();
				setOpen(true);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [setOpen]);

	useEffect(() => {
		// Beim Schließen die geladene Bibliothek wieder freigeben
		if (!open) {
			setData(null);
			return;
		}
		setQuery("");
		setScope(null);
		setSelected(0);
		Promise.all([db.songs.toArray(), db.playlists.toArray()]).then(([songs, playlists]) => setData({ songs, playlists }));
		setTimeout(() => inputRef.current?.focus(), 10);
	}, [open]);

	const close = () => setOpen(false);
	const goTo = (path: string) => {
		setLyricOpened(false);
		navigate(path);
		close();
	};

	const playSong = (song: Song, e: { shiftKey: boolean; ctrlKey: boolean }) => {
		if (e.shiftKey) {
			queueManager.playNext(song);
			toast(t("spotlight.queuedNext", "Als Nächstes: {{name}}", { name: song.songName }), { autoClose: 1800 });
		} else if (e.ctrlKey) {
			queueManager.addToQueue(song);
			toast(t("spotlight.queued", "Zur Warteschlange hinzugefügt: {{name}}", { name: song.songName }), { autoClose: 1800 });
		} else {
			queueManager.playNow(song);
		}
		close();
	};

	const sections = useMemo<Section[]>(() => {
		if (!data) return [];
		const q = query.trim();
		const songItem = (s: Song, list?: Song[], playlistId?: number): Item => ({
			key: `song-${s.id}`,
			kind: "song",
			title: s.songName,
			subtitle: [s.songArtists, s.songAlbum, formatDuration(s.duration)].filter(Boolean).join(" · "),
			thumb: <SongThumb song={s} />,
			open: (e) => {
				if (list && !e.shiftKey && !e.ctrlKey) {
					queueManager.setQueue(list, playlistId, list.indexOf(s));
					close();
				} else playSong(s, e);
			},
		});

		// Innerhalb einer Playlist / eines Künstlers / Albums suchen
		if (scope) {
			const matches = q
				? scope.songs
						.map((s) => ({ s, score: Math.max(matchScore(s.songName, q), matchScore(s.songArtists, q) * 0.75, matchScore(s.songAlbum, q) * 0.6) }))
						.filter((x) => x.score > 0)
						.sort((a, b) => b.score - a.score)
						.map((x) => x.s)
				: scope.songs;
			const pid = scope.type === "playlist" ? scope.playlistId : undefined;
			return [{ title: t("spotlight.inScope", "Songs in „{{name}}“", { name: scope.label }), best: 100, items: matches.slice(0, 100).map((s) => songItem(s, scope.songs, pid)) }];
		}

		const playlistItem = (p: Playlist): Item => ({
			key: `pl-${p.id}`,
			kind: "playlist",
			title: p.name,
			subtitle: t("spotlight.playlistSub", "Playlist · {{count}} Songs", { count: p.songIds.length }),
			thumb: <PlaylistCover playlist={p} size={40} style={{ borderRadius: 8 }} />,
			open: () => goTo(`/playlist/${p.id}?focus=1`),
			scope: async () => {
				const map = new Map(data.songs.map((s) => [s.id, s]));
				return { type: "playlist", label: p.name, playlistId: p.id, songs: p.songIds.map((id) => map.get(id)).filter((s): s is Song => !!s) };
			},
		});
		const smartItem = (k: SmartKind): Item => ({
			key: `smart-${k}`,
			kind: "smart",
			title: smartName(k),
			subtitle: t("spotlight.smartSub", "Intelligente Playlist"),
			thumb: <SmartCover kind={k} size={40} />,
			open: () => goTo(`/smart/${k}?focus=1`),
			scope: async () => ({ type: "smart", label: smartName(k), songs: await getSmartSongs(k) }),
		});

		if (!q) {
			const recent = [...data.songs].filter((s) => s.lastPlayed).sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).slice(0, 5);
			const out: Section[] = [];
			if (recent.length) out.push({ title: t("spotlight.recent", "Zuletzt gespielt"), best: 0, items: recent.map((s) => songItem(s)) });
			out.push({
				title: t("spotlight.playlists", "Playlists"),
				best: 0,
				items: [...[...data.playlists].sort((a, b) => b.playTime - a.playTime).map(playlistItem), ...SMART_KINDS.map(smartItem)].slice(0, 10),
			});
			return out;
		}

		const { artists, albums } = buildIndex(data.songs);
		const songs = data.songs
			.map((s) => ({
				s,
				score:
					Math.max(matchScore(s.songName, q), matchScore(s.songArtists, q) * 0.75, matchScore(s.songAlbum, q) * 0.6, matchScore(`${s.songArtists} ${s.songName}`, q) * 0.9) +
					Math.min(5, (s.playCount ?? 0) / 4) +
					(s.favoritedAt ? 3 : 0),
			}))
			.filter((x) => x.score > 5)
			.sort((a, b) => b.score - a.score)
			.slice(0, 8);
		const playlists = [
			...data.playlists.map((p) => ({ item: playlistItem(p), score: matchScore(p.name, q) })),
			...SMART_KINDS.map((k) => ({ item: smartItem(k), score: matchScore(smartName(k), q) })),
		]
			.filter((x) => x.score > 0)
			.sort((a, b) => b.score - a.score)
			.slice(0, 5);
		const artistHits = [...artists.values()]
			.map((a) => ({ a, score: matchScore(a.name, q) }))
			.filter((x) => x.score > 0)
			.sort((x, y) => y.score - x.score || y.a.songs.length - x.a.songs.length)
			.slice(0, 5);
		const albumHits = [...albums.values()]
			.map((a) => ({ a, score: Math.max(matchScore(a.name, q), matchScore(`${a.artist} ${a.name}`, q) * 0.8) }))
			.filter((x) => x.score > 0)
			.sort((x, y) => y.score - x.score)
			.slice(0, 5);

		const out: Section[] = [];
		if (songs.length) out.push({ title: t("spotlight.songs", "Songs"), best: songs[0].score, items: songs.map((x) => songItem(x.s)) });
		if (playlists.length) out.push({ title: t("spotlight.playlists", "Playlists"), best: playlists[0].score, items: playlists.map((x) => x.item) });
		if (artistHits.length)
			out.push({
				title: t("spotlight.artists", "Künstler"),
				best: artistHits[0].score,
				items: artistHits.map(({ a }) => ({
					key: `artist-${a.key}`,
					kind: "artist",
					title: a.name,
					subtitle: t("spotlight.artistSub", "Künstler · {{count}} Songs", { count: a.songs.length }),
					thumb: <SongThumb song={a.songs.find((s) => s.cover)} round />,
					open: () => goTo(`/artist/${encodeURIComponent(a.name)}?focus=1`),
					scope: async () => ({ type: "artist", label: a.name, songs: a.songs }),
				})),
			});
		if (albumHits.length)
			out.push({
				title: t("spotlight.albums", "Alben"),
				best: albumHits[0].score,
				items: albumHits.map(({ a }) => ({
					key: `album-${a.key}`,
					kind: "album",
					title: a.name,
					subtitle: t("spotlight.albumSub", "Album · {{artist}} · {{count}} Songs", { artist: a.artist, count: a.songs.length }),
					thumb: <SongThumb song={a.songs.find((s) => s.cover)} />,
					open: () => goTo(`/album/${encodeURIComponent(a.name)}?artist=${encodeURIComponent(a.artist)}&focus=1`),
					scope: async () => ({ type: "album", label: a.name, songs: a.songs }),
				})),
			});
		// Abschnitt mit dem besten Treffer zuerst (bei Gleichstand Songs vorn)
		return out.sort((a, b) => b.best - a.best);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [data, query, scope, t]);

	const items = useMemo(() => sections.flatMap((s) => s.items), [sections]);

	useEffect(() => setSelected(0), [query, scope]);
	useEffect(() => {
		listRef.current?.querySelector(".spot-item.selected")?.scrollIntoView({ block: "nearest" });
	}, [selected]);

	if (!open) return null;

	const enterScope = async (item?: Item) => {
		if (!item?.scope) return false;
		setScope(await item.scope());
		setQuery("");
		return true;
	};

	const onKeyDown = async (e: KeyboardEvent<HTMLInputElement>) => {
		switch (e.key) {
			case "ArrowDown":
				e.preventDefault();
				setSelected((s) => (items.length ? (s + 1) % items.length : 0));
				break;
			case "ArrowUp":
				e.preventDefault();
				setSelected((s) => (items.length ? (s - 1 + items.length) % items.length : 0));
				break;
			case "Enter":
				e.preventDefault();
				items[selected]?.open({ shiftKey: e.shiftKey, ctrlKey: e.ctrlKey || e.metaKey });
				break;
			case "Tab":
				e.preventDefault();
				await enterScope(items[selected]);
				break;
			case "Backspace":
				if (!query && scope) {
					e.preventDefault();
					setScope(null);
				}
				break;
			case "Escape":
				e.preventDefault();
				e.stopPropagation();
				if (scope) setScope(null);
				else close();
				break;
		}
	};

	const sel = items[selected];
	let flatIndex = -1;

	return (
		<div className="spotlight-backdrop" onMouseDown={close}>
			<div className="spotlight" onMouseDown={(e) => e.stopPropagation()}>
				<div className="spot-input">
					<MagnifyingGlassIcon width={22} height={22} />
					{scope && (
						<button type="button" className="spot-scope" onClick={() => setScope(null)} title={t("spotlight.leaveScope", "Zurück zur Gesamtsuche (Rücktaste)")}>
							{scope.label}
							<Cross2Icon />
						</button>
					)}
					<input
						ref={inputRef}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						onKeyDown={onKeyDown}
						placeholder={
							scope
								? t("spotlight.placeholderScope", "In „{{name}}“ suchen …", { name: scope.label })
								: t("spotlight.placeholder", "Songs, Playlists, Künstler, Alben …")
						}
						spellCheck={false}
					/>
				</div>
				<div className="spot-list" ref={listRef}>
					{!data && <div className="spot-empty">…</div>}
					{data && items.length === 0 && <div className="spot-empty">{t("spotlight.noResults", "Keine Treffer")}</div>}
					{sections.map((section) => (
						<div key={section.title}>
							<div className="spot-section">{section.title}</div>
							{section.items.map((item) => {
								flatIndex++;
								const idx = flatIndex;
								return (
									<div
										key={item.key}
										className={classNames("spot-item", idx === selected && "selected")}
										onMouseMove={() => idx !== selected && setSelected(idx)}
										onClick={(e) => item.open({ shiftKey: e.shiftKey, ctrlKey: e.ctrlKey })}
									>
										{item.thumb}
										<div className="spot-text">
											<div className="spot-title">{item.title}</div>
											<div className="spot-sub">{item.subtitle}</div>
										</div>
										{idx === selected && (
											<div className="spot-hint">
												{item.kind === "song" ? t("spotlight.hintPlay", "↵ abspielen") : t("spotlight.hintOpen", "↵ öffnen")}
												{item.scope && <span>{t("spotlight.hintTab", "⇥ durchsuchen")}</span>}
											</div>
										)}
									</div>
								);
							})}
						</div>
					))}
				</div>
				<div className="spot-footer">
					<span>↑↓ {t("spotlight.fNav", "auswählen")}</span>
					<span>↵ {sel?.kind === "song" ? t("spotlight.fPlay", "abspielen") : t("spotlight.fOpen", "öffnen")}</span>
					<span>⇧↵ {t("spotlight.fNext", "als Nächstes")}</span>
					<span>Strg↵ {t("spotlight.fQueue", "zur Warteschlange")}</span>
					<span>⇥ {t("spotlight.fScope", "darin suchen")}</span>
					<span>Esc {t("spotlight.fClose", "schließen")}</span>
					<span className="spot-advanced" onClick={() => goTo("/search")}>
						{t("spotlight.advanced", "Erweiterte Suche")}
					</span>
				</div>
			</div>
		</div>
	);
};
