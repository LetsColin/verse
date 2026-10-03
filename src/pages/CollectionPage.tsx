import { ArrowLeftIcon, MagnifyingGlassIcon, PlayIcon, ShuffleIcon } from "@radix-ui/react-icons";
import { Button, Flex, Spinner, Text, TextField } from "@radix-ui/themes";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useLiveQuery } from "dexie-react-hooks";
import { useAtomValue } from "jotai";
import { type FC, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { PlaylistCover, SongRow } from "../components/LibraryParts.tsx";
import { db, type Playlist } from "../db.ts";
import { queueCurrentSongAtom } from "../states/appAtoms.ts";
import { queueManager } from "../store.ts";
import { formatDuration } from "../utils/hooks.ts";
import { normalize, songsOfAlbum, songsOfArtist, splitArtists } from "../utils/search.ts";
import { useListKeyboard } from "../utils/useListKeyboard.ts";

/** Künstler- bzw. Albumseite: alle passenden Songs aus der Bibliothek */
export const CollectionPage: FC<{ kind: "artist" | "album" }> = ({ kind }) => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const { name = "" } = useParams();
	const [params] = useSearchParams();
	const albumArtist = params.get("artist") ?? undefined;
	const all = useLiveQuery(() => db.songs.toArray(), []);
	const current = useAtomValue(queueCurrentSongAtom);
	const [filter, setFilter] = useState("");
	const scrollRef = useRef<HTMLDivElement>(null);
	const filterRef = useRef<HTMLInputElement>(null);

	const songs = useMemo(() => {
		if (!all) return undefined;
		const list = kind === "artist" ? songsOfArtist(all, name) : songsOfAlbum(all, name, albumArtist);
		// Künstler: meistgespielte zuerst, Album: alphabetisch
		return kind === "artist"
			? list.sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0) || a.songName.localeCompare(b.songName))
			: list.sort((a, b) => a.songName.localeCompare(b.songName));
	}, [all, kind, name, albumArtist]);

	const filtered = useMemo(() => {
		const kw = normalize(filter);
		if (!songs) return [];
		return kw ? songs.filter((s) => normalize(`${s.songName} ${s.songArtists} ${s.songAlbum}`).includes(kw)) : songs;
	}, [songs, filter]);

	const albums = useMemo(() => {
		if (kind !== "artist" || !songs) return [];
		return [...new Set(songs.map((s) => s.songAlbum).filter(Boolean))];
	}, [kind, songs]);

	const virtualizer = useVirtualizer({
		count: filtered.length,
		getScrollElement: () => scrollRef.current,
		estimateSize: () => 56,
		overscan: 10,
	});
	const { selected, setSelected } = useListKeyboard({
		count: filtered.length,
		virtualizer,
		filterRef,
		onClearFilter: () => setFilter(""),
		onActivate: (i, e) => {
			const song = filtered[i];
			if (!song) return;
			if (e.shiftKey) queueManager.playNext(song);
			else if (e.ctrlKey) queueManager.addToQueue(song);
			else queueManager.setQueue(filtered, undefined, i);
		},
	});

	const fakePlaylist = useMemo(
		() => ({ id: -1, name, songIds: (songs ?? []).map((s) => s.id), createTime: 0, updateTime: 0, playTime: 0, linkedFolders: [] }) as Playlist,
		[songs, name],
	);

	return (
		<div className="page-scroll" ref={scrollRef}>
			<div className="page-container">
				<Flex mt="4" mb="3">
					<Button variant="soft" onClick={() => navigate(-1)}>
						<ArrowLeftIcon />
						{t("common.page.back", "Zurück")}
					</Button>
				</Flex>
				<Flex gap="5" mb="4" align="start" wrap="wrap">
					<PlaylistCover playlist={fakePlaylist} size="min(200px, 40vw)" style={kind === "artist" ? { borderRadius: "50%" } : undefined} />
					<Flex direction="column" gap="3" style={{ flex: 1, minWidth: 240 }}>
						<div>
							<Text as="div" size="2" color="gray">
								{kind === "artist" ? t("collection.artist", "Künstler") : t("collection.album", "Album")}
							</Text>
							<Text size="8" weight="bold" style={{ lineHeight: 1.1 }}>
								{name}
							</Text>
							{kind === "album" && albumArtist && (
								<Text as="div" size="4" color="gray" className="hover-link" onClick={() => navigate(`/artist/${encodeURIComponent(albumArtist)}`)}>
									{albumArtist}
								</Text>
							)}
						</div>
						<TextField.Root
							ref={filterRef}
							placeholder={t("collection.filter", "Songs durchsuchen … (Strg+F, ↑/↓, Enter)")}
							value={filter}
							onChange={(e) => {
								setFilter(e.target.value);
								setSelected(-1);
							}}
						>
							<TextField.Slot>
								<MagnifyingGlassIcon />
							</TextField.Slot>
						</TextField.Root>
						<Text color="gray">
							{t("page.playlist.totalMusicLabel", "{{count}} Song(s)", { count: songs?.length ?? 0 })} ·{" "}
							{formatDuration((songs ?? []).reduce((a, s) => a + (s.duration || 0), 0))}
						</Text>
						<Flex gap="2" wrap="wrap">
							<Button disabled={!songs?.length} onClick={() => songs && queueManager.setQueue(songs)}>
								<PlayIcon />
								{t("page.playlist.playAll", "Alle abspielen")}
							</Button>
							<Button variant="soft" disabled={!songs?.length} onClick={() => songs && queueManager.setQueueShuffled(songs)}>
								<ShuffleIcon />
								{t("page.playlist.shufflePlayAll", "Zufallswiedergabe")}
							</Button>
						</Flex>
						{albums.length > 0 && (
							<Flex gap="2" wrap="wrap">
								{albums.slice(0, 12).map((a) => (
									<Button
										key={a}
										size="1"
										variant="surface"
										color="gray"
										onClick={() => navigate(`/album/${encodeURIComponent(a)}?artist=${encodeURIComponent(splitArtists(songs?.find((s) => s.songAlbum === a)?.songArtists ?? "")[0] ?? name)}`)}
									>
										{a}
									</Button>
								))}
							</Flex>
						)}
					</Flex>
				</Flex>
				{songs === undefined ? (
					<Flex justify="center" mt="6">
						<Spinner size="3" />
					</Flex>
				) : songs.length === 0 ? (
					<Text as="p" color="gray" align="center" mt="6">
						{t("collection.empty", "Keine Songs gefunden.")}
					</Text>
				) : (
					<div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
						{virtualizer.getVirtualItems().map((item) => {
							const song = filtered[item.index];
							return (
								<div
									key={song.id}
									style={{ position: "absolute", top: 0, left: 0, right: 0, height: item.size, transform: `translateY(${item.start}px)` }}
								>
									<SongRow
										song={song}
										index={item.index}
										active={current?.id === song.id}
										selected={selected === item.index}
										onPlay={() => queueManager.setQueue(filtered, undefined, item.index)}
									/>
								</div>
							);
						})}
					</div>
				)}
			</div>
		</div>
	);
};

export const ArtistPage: FC = () => <CollectionPage kind="artist" />;
export const AlbumPage: FC = () => <CollectionPage kind="album" />;
