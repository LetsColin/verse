import { goBack } from "../utils/app-switch.ts";
import { ArrowLeftIcon, MagnifyingGlassIcon, PlayIcon, ShuffleIcon } from "@radix-ui/react-icons";
import { Button, Flex, Spinner, Text, TextField } from "@radix-ui/themes";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useLiveQuery } from "dexie-react-hooks";
import { useAtomValue } from "jotai";
import { type FC, type ReactNode, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useListKeyboard } from "../utils/useListKeyboard.ts";
import { SongRow } from "../components/LibraryParts.tsx";
import { db } from "../db.ts";
import { queueCurrentSongAtom } from "../states/appAtoms.ts";
import { queueManager } from "../store.ts";
import { formatDuration } from "../utils/hooks.ts";
import { getSmartSongs, SMART_KINDS, type SmartKind } from "../utils/stats.ts";

export const SMART_META: Record<SmartKind, { gradient: string; icon: ReactNode }> = {
	favorites: {
		gradient: "linear-gradient(135deg, #ff416c, #ff4b2b)",
		icon: <path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 8 3.3 4.5 6.9 4.5c2 0 3.6 1.1 5.1 3 1.5-1.9 3.1-3 5.1-3 3.6 0 5.5 3.5 4.2 6.8-1.8 4.6-9.3 9.2-9.3 9.2Z" fill="currentColor" />,
	},
	"recent-added": {
		gradient: "linear-gradient(135deg, #ff5f6d, #ffc371)",
		icon: <path d="M12 5v14M5 12h14" strokeWidth="2.5" strokeLinecap="round" />,
	},
	"most-played": {
		gradient: "linear-gradient(135deg, #fa2d48, #a1126a)",
		icon: <path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z" fill="currentColor" />,
	},
	"recent-played": {
		gradient: "linear-gradient(135deg, #4776e6, #8e54e9)",
		icon: (
			<>
				<circle cx="12" cy="12" r="8.5" strokeWidth="2.2" />
				<path d="M12 7.5V12l3 2" strokeWidth="2.2" strokeLinecap="round" />
			</>
		),
	},
	forgotten: {
		gradient: "linear-gradient(135deg, #11998e, #38ef7d)",
		icon: <path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />,
	},
	"never-played": {
		gradient: "linear-gradient(135deg, #f7971e, #e0457b)",
		icon: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" fill="currentColor" />,
	},
};

export function useSmartName() {
	const { t } = useTranslation();
	return (kind: SmartKind) =>
		({
			favorites: t("smart.favorites", "Lieblingssongs"),
			"recent-added": t("smart.recentAdded", "Zuletzt hinzugefügt"),
			"most-played": t("smart.mostPlayed", "Meistgespielt"),
			"recent-played": t("smart.recentPlayed", "Zuletzt gespielt"),
			forgotten: t("smart.forgotten", "Lange nicht gehört"),
			"never-played": t("smart.neverPlayed", "Noch nie gehört"),
		})[kind];
}

export const SmartCover: FC<{ kind: SmartKind; size: number | string }> = ({ kind, size }) => {
	const meta = SMART_META[kind];
	return (
		<div
			style={{
				width: size,
				aspectRatio: "1",
				borderRadius: 12,
				background: meta.gradient,
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				color: "#fff",
				flexShrink: 0,
				boxShadow: "0 2px 10px rgba(0,0,0,0.15)",
			}}
		>
			<svg width="42%" viewBox="0 0 24 24" fill="none" stroke="currentColor">
				{meta.icon}
			</svg>
		</div>
	);
};

export const SmartPlaylistPage: FC = () => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const smartName = useSmartName();
	const { kind = "recent-added" } = useParams();
	const valid = (SMART_KINDS as string[]).includes(kind) ? (kind as SmartKind) : "recent-added";
	// db.songs-Änderungen (z. B. neue Wiedergaben) aktualisieren die Liste automatisch
	const songs = useLiveQuery(() => getSmartSongs(valid), [valid]);
	const totalPlays = useLiveQuery(() => db.plays.count(), []);
	const current = useAtomValue(queueCurrentSongAtom);
	const [filter, setFilter] = useState("");
	const scrollRef = useRef<HTMLDivElement>(null);

	const filtered = useMemo(() => {
		const kw = filter.trim().toLowerCase();
		if (!songs) return [];
		return kw ? songs.filter((s) => `${s.songName} ${s.songArtists} ${s.songAlbum}`.toLowerCase().includes(kw)) : songs;
	}, [songs, filter]);

	const virtualizer = useVirtualizer({
		count: filtered.length,
		getScrollElement: () => scrollRef.current,
		estimateSize: () => 56,
		overscan: 10,
	});
	const filterRef = useRef<HTMLInputElement>(null);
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

	const descriptions: Record<SmartKind, string> = {
		favorites: t("smart.favoritesDesc", "Alle Songs, die du mit ❤ markiert hast – die neuesten zuerst"),
		"recent-added": t("smart.recentAddedDesc", "Die 100 zuletzt importierten Songs"),
		"most-played": t("smart.mostPlayedDesc", "Deine 100 am häufigsten gehörten Songs"),
		"recent-played": t("smart.recentPlayedDesc", "Was du zuletzt gehört hast"),
		forgotten: t("smart.forgottenDesc", "Songs, die du früher gehört hast, aber seit über 30 Tagen nicht mehr"),
		"never-played": t("smart.neverPlayedDesc", "Songs aus deiner Bibliothek, die du noch nie ganz gehört hast"),
	};
	const needsHistory = valid !== "recent-added" && valid !== "never-played" && valid !== "favorites" && !totalPlays;

	return (
		<div className="page-scroll" ref={scrollRef}>
			<div className="page-container">
				<Flex mt="4" mb="3">
					<Button variant="soft" onClick={() => goBack(navigate)}>
						<ArrowLeftIcon />
						{t("common.page.back", "Zurück")}
					</Button>
				</Flex>
				<Flex gap="5" mb="4" align="start" wrap="wrap">
					<SmartCover kind={valid} size="min(200px, 40vw)" />
					<Flex direction="column" gap="3" style={{ flex: 1, minWidth: 240 }}>
						<Text size="8" weight="bold" style={{ lineHeight: 1.1 }}>
							{smartName(valid)}
						</Text>
						<TextField.Root
							ref={filterRef}
							placeholder={t("page.playlist.filter", "In dieser Playlist suchen … (Strg+F, ↑/↓, Enter)")}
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
							{descriptions[valid]} · {t("page.playlist.totalMusicLabel", "{{count}} Song(s)", { count: songs?.length ?? 0 })} ·{" "}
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
					</Flex>
				</Flex>
				{songs === undefined ? (
					<Flex justify="center" mt="6">
						<Spinner size="3" />
					</Flex>
				) : songs.length === 0 ? (
					<Text as="p" color="gray" align="center" mt="6">
						{valid === "favorites"
							? t("smart.emptyFavorites", "Noch keine Lieblingssongs – klick bei einem Song auf das ♡.")
							: needsHistory
							? t("smart.emptyHistory", "Noch keine Hördaten – hör ein paar Songs, dann füllt sich diese Liste automatisch.")
							: t("smart.empty", "Hier ist gerade nichts.")}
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
										extra={
											valid === "most-played" && song.playCount ? (
												<Text size="1" color="gray" style={{ fontVariantNumeric: "tabular-nums" }}>
													{t("smart.plays", "{{count}}× gespielt", { count: song.playCount })}
												</Text>
											) : undefined
										}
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

export default SmartPlaylistPage;
