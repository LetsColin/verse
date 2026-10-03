import { Cross2Icon, TrashIcon } from "@radix-ui/react-icons";
import { Flex, IconButton, Text, Tooltip } from "@radix-ui/themes";
import { useVirtualizer } from "@tanstack/react-virtual";
import classNames from "classnames";
import { useAtomValue } from "jotai";
import { type FC, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Song } from "../db.ts";
import { queueCurrentIndexAtom, queuePlaylistAtom } from "../states/appAtoms.ts";
import { queueManager } from "../store.ts";
import { formatDuration, useBlobUrl } from "../utils/hooks.ts";

const QueueRow: FC<{
	song: Song;
	index: number;
	active: boolean;
	dragOver: boolean;
	onDragStart: () => void;
	onDragEnter: () => void;
	onDrop: () => void;
}> = ({ song, index, active, dragOver, onDragStart, onDragEnter, onDrop }) => {
	const cover = useBlobUrl(song.cover);
	return (
		<div
			className={classNames("song-row", active && "active", dragOver && "drag-over")}
			draggable
			onDragStart={onDragStart}
			onDragEnter={onDragEnter}
			onDragOver={(e) => e.preventDefault()}
			onDrop={onDrop}
			onDoubleClick={() => queueManager.playAt(index)}
		>
			<div className="thumb" style={{ backgroundImage: cover ? `url(${cover})` : undefined }} />
			<div className="meta">
				<div className="song-name">{song.songName}</div>
				<div className="song-sub">{song.songArtists}</div>
			</div>
			<span className="duration">{formatDuration(song.duration)}</span>
			<IconButton size="1" variant="ghost" color="gray" onClick={() => queueManager.removeSong(song.id)}>
				<Cross2Icon />
			</IconButton>
		</div>
	);
};

export const NowPlaylistCard: FC<{ variant?: "lyric" }> = ({ variant }) => {
	const { t } = useTranslation();
	const list = useAtomValue(queuePlaylistAtom);
	const current = useAtomValue(queueCurrentIndexAtom);
	const parentRef = useRef<HTMLDivElement>(null);
	const [dragFrom, setDragFrom] = useState<number | null>(null);
	const [dragOver, setDragOver] = useState<number | null>(null);
	const virtualizer = useVirtualizer({
		count: list.length,
		getScrollElement: () => parentRef.current,
		estimateSize: () => 56,
		overscan: 8,
	});

	useEffect(() => {
		if (current >= 0) virtualizer.scrollToIndex(current, { align: "center" });
		// nur beim Öffnen zum aktuellen Song springen
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	return (
		<div className={classNames("queue-card", variant === "lyric" && "lyric")}>
			<Flex align="center" justify="between" p="3" pb="2">
				<Text weight="bold" size="4">
					{t("playbar.playlist.title", "Aktuelle Warteschlange")}
				</Text>
				<Flex align="center" gap="2">
					<Text size="1" color="gray">
						{t("playbar.playlist.count", "{{count}} Songs", { count: list.length })}
					</Text>
					<Tooltip content={t("playbar.playlist.clear", "Warteschlange leeren")}>
						<IconButton size="1" variant="soft" color="red" onClick={() => queueManager.clear()}>
							<TrashIcon />
						</IconButton>
					</Tooltip>
				</Flex>
			</Flex>
			<div className="queue-list" ref={parentRef}>
				{list.length === 0 && (
					<Text as="div" align="center" color="gray" mt="6">
						{t("playbar.playlist.empty", "Die Warteschlange ist leer")}
					</Text>
				)}
				<div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
					{virtualizer.getVirtualItems().map((item) => {
						const song = list[item.index];
						return (
							<div
								key={`${song.id}-${item.index}`}
								style={{ position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${item.start}px)` }}
							>
								<QueueRow
									song={song}
									index={item.index}
									active={item.index === current}
									dragOver={dragOver === item.index && dragFrom !== item.index}
									onDragStart={() => setDragFrom(item.index)}
									onDragEnter={() => setDragOver(item.index)}
									onDrop={() => {
										if (dragFrom !== null) queueManager.move(dragFrom, item.index);
										setDragFrom(null);
										setDragOver(null);
									}}
								/>
							</div>
						);
					})}
				</div>
			</div>
		</div>
	);
};
