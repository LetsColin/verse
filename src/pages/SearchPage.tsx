import { Cross2Icon, MagnifyingGlassIcon } from "@radix-ui/react-icons";
import { Badge, Box, Card, Flex, Heading, Text, TextField } from "@radix-ui/themes";
import { useLiveQuery } from "dexie-react-hooks";
import { useAtomValue } from "jotai";
import { type FC, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageContainer, PlaylistCard, SongRow } from "../components/LibraryParts.tsx";
import { db } from "../db.ts";
import { queueCurrentSongAtom } from "../states/appAtoms.ts";
import { queueManager } from "../store.ts";

type FilterType = "songName" | "artistName" | "albumName" | "lyricContent" | "playlistName";
interface Filter {
	type: FilterType;
	keyword: string;
}

export const SearchPage: FC = () => {
	const { t } = useTranslation();
	const [keyword, setKeyword] = useState("");
	const [filters, setFilters] = useState<Filter[]>([]);
	const [focused, setFocused] = useState(false);
	const current = useAtomValue(queueCurrentSongAtom);
	const songs = useLiveQuery(() => db.songs.toArray(), []);
	const playlists = useLiveQuery(() => db.playlists.toArray(), []);

	const labels: Record<FilterType, (k: string) => string> = {
		songName: (k) => t("page.search.filter.songName", "Titel: {{keyword}}", { keyword: k }),
		artistName: (k) => t("page.search.filter.artistName", "Interpret: {{keyword}}", { keyword: k }),
		albumName: (k) => t("page.search.filter.albumName", "Album: {{keyword}}", { keyword: k }),
		lyricContent: (k) => t("page.search.filter.lyricContent", "Lyrics: {{keyword}}", { keyword: k }),
		playlistName: (k) => t("page.search.filter.playlistName", "Playlist: {{keyword}}", { keyword: k }),
	};
	const candidates: Record<FilterType, (k: string) => string> = {
		songName: (k) => t("page.search.filter.candidate.songName", "Titel enthält „{{keyword}}“", { keyword: k }),
		artistName: (k) => t("page.search.filter.candidate.artistName", "Interpret enthält „{{keyword}}“", { keyword: k }),
		albumName: (k) => t("page.search.filter.candidate.albumName", "Album enthält „{{keyword}}“", { keyword: k }),
		lyricContent: (k) => t("page.search.filter.candidate.lyricContent", "Lyrics enthalten „{{keyword}}“", { keyword: k }),
		playlistName: (k) => t("page.search.filter.candidate.playlistName", "Playlist-Name enthält „{{keyword}}“", { keyword: k }),
	};

	const addFilter = (type: FilterType) => {
		if (!keyword.trim()) return;
		setFilters((f) => [...f, { type, keyword: keyword.trim() }]);
		setKeyword("");
	};

	const kw = keyword.trim().toLowerCase();
	const songFilters = filters.filter((f) => f.type !== "playlistName");
	const playlistFilters = filters.filter((f) => f.type === "playlistName");

	const songResults = useMemo(() => {
		if (!songs || (!kw && songFilters.length === 0)) return [];
		return songs
			.filter((s) => {
				const name = s.songName.toLowerCase();
				const artist = s.songArtists.toLowerCase();
				const album = s.songAlbum.toLowerCase();
				for (const f of songFilters) {
					const k = f.keyword.toLowerCase();
					if (f.type === "songName" && !name.includes(k)) return false;
					if (f.type === "artistName" && !artist.includes(k)) return false;
					if (f.type === "albumName" && !album.includes(k)) return false;
					if (f.type === "lyricContent" && !`${s.lyric} ${s.translatedLrc ?? ""}`.toLowerCase().includes(k)) return false;
				}
				if (kw) return name.includes(kw) || artist.includes(kw) || album.includes(kw);
				return true;
			})
			.slice(0, 500);
	}, [songs, kw, songFilters]);

	const playlistResults = useMemo(() => {
		if (!playlists || songFilters.length > 0 || (!kw && playlistFilters.length === 0)) return [];
		return playlists.filter((p) => {
			const n = p.name.toLowerCase();
			return playlistFilters.every((f) => n.includes(f.keyword.toLowerCase())) && (!kw || n.includes(kw));
		});
	}, [playlists, kw, playlistFilters, songFilters.length]);

	return (
		<PageContainer back title={t("page.search.title", "Suche")}>
			<Box position="relative">
				<TextField.Root
					size="3"
					autoFocus
					placeholder={t("page.search.filter.placeholder", "Nach Playlists, Titeln, Interpreten und mehr suchen …")}
					value={keyword}
					onChange={(e) => setKeyword(e.target.value)}
					onFocus={() => setFocused(true)}
					onBlur={() => setTimeout(() => setFocused(false), 150)}
					onKeyDown={(e) => {
						if (e.key === "Backspace" && !keyword && filters.length) setFilters((f) => f.slice(0, -1));
					}}
				>
					<TextField.Slot>
						<MagnifyingGlassIcon />
					</TextField.Slot>
				</TextField.Root>
				{focused && kw && (
					<Card style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, zIndex: 10 }}>
						{(Object.keys(candidates) as FilterType[]).map((type) => (
							<Box key={type} className="song-row" onMouseDown={() => addFilter(type)} style={{ cursor: "pointer" }}>
								<Text size="2">{candidates[type](keyword.trim())}</Text>
							</Box>
						))}
					</Card>
				)}
			</Box>
			{filters.length > 0 && (
				<Flex gap="2" mt="2" wrap="wrap">
					{filters.map((f, i) => (
						<Badge key={`${f.type}-${f.keyword}-${i}`} size="2" style={{ cursor: "pointer" }} onClick={() => setFilters((fs) => fs.filter((_, j) => j !== i))}>
							{labels[f.type](f.keyword)}
							<Cross2Icon />
						</Badge>
					))}
				</Flex>
			)}
			{(kw || filters.length > 0) && (
				<>
					<Heading size="4" mt="5" mb="2">
						{t("page.search.searchPlaylistResultAmount", "{{amount}} Playlists gefunden", { amount: playlistResults.length })}
					</Heading>
					{playlistResults.length === 0 ? (
						<Text color="gray" size="2">{t("page.search.noPlaylistResult", "Keine Playlists gefunden!")}</Text>
					) : (
						playlistResults.map((p) => <PlaylistCard key={p.id} playlist={p} />)
					)}
					<Heading size="4" mt="5" mb="2">
						{t("page.search.searchSongResultAmount", "{{amount}} Songs gefunden", { amount: songResults.length })}
					</Heading>
					{songResults.length === 0 ? (
						<Text color="gray" size="2">{t("page.search.noSongResult", "Keine Songs gefunden!")}</Text>
					) : (
						songResults.map((s, i) => (
							<SongRow
								key={s.id}
								song={s}
								active={current?.id === s.id}
								onPlay={() => queueManager.setQueue(songResults, undefined, i)}
							/>
						))
					)}
				</>
			)}
		</PageContainer>
	);
};

export default SearchPage;
