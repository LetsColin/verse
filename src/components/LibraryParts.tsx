import { goBack } from "../utils/app-switch.ts";
import { ArrowLeftIcon, DotsHorizontalIcon, PlusIcon } from "@radix-ui/react-icons";
import {
	Button,
	Dialog,
	DropdownMenu,
	Flex,
	IconButton,
	Progress,
	SegmentedControl,
	Text,
	TextField,
} from "@radix-ui/themes";
import classNames from "classnames";
import { EraChip } from "./SongInfoTools.tsx";
import { addLibrarySongs } from "../autosync/state.ts";
import { useLiveQuery } from "dexie-react-hooks";
import { type CSSProperties, type FC, type PropsWithChildren, type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { db, type Playlist, type Song } from "../db.ts";
import { queueManager } from "../store.ts";
import { errorMessage, formatDuration, useBlobUrl } from "../utils/hooks.ts";
import { createPlaylist, linkFolder, removeSongFromPlaylist } from "../utils/library.ts";
import { FavoriteButton } from "./Favorite.tsx";
import { splitArtists } from "../utils/search.ts";

export const PageContainer: FC<PropsWithChildren<{ title?: ReactNode; back?: boolean; actions?: ReactNode }>> = ({
	title,
	back,
	actions,
	children,
}) => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	return (
		<div className="page-scroll">
			<div className="page-container">
				{(title || back || actions) && (
					<Flex align="center" gap="3" mt="4" mb="3" wrap="wrap">
						{back && (
							<Button variant="soft" onClick={() => goBack(navigate)}>
								<ArrowLeftIcon />
								{t("common.page.back", "Zurück")}
							</Button>
						)}
						<Text as="div" size="7" weight="bold" style={{ flex: 1, minWidth: 0 }}>
							{title}
						</Text>
						{actions}
					</Flex>
				)}
				{children}
			</div>
		</div>
	);
};

// ---------------------------------------------------------------------------

const CoverImg: FC<{ blob?: Blob }> = ({ blob }) => {
	const url = useBlobUrl(blob);
	return url ? <img src={url} alt="" draggable={false} /> : <div style={{ background: "var(--hover)" }} />;
};

export const PlaylistCover: FC<{ playlist: Playlist; size?: number | string; style?: CSSProperties }> = ({
	playlist,
	size = 80,
	style,
}) => {
	const firstSongs = useLiveQuery(
		async () => (playlist.playlistCover ? [] : (await db.songs.bulkGet(playlist.songIds.slice(0, 16))).filter((s): s is Song => !!s?.cover).slice(0, 4)),
		[playlist.playlistCover, playlist.songIds.slice(0, 16).join(",")],
	);
	const own = useBlobUrl(playlist.playlistCover);
	const box: CSSProperties = { width: size, ...style };
	if (own) {
		return (
			<div className="playlist-cover single" style={box}>
				<img src={own} alt="" draggable={false} />
			</div>
		);
	}
	const songs = firstSongs ?? [];
	if (songs.length === 0) {
		return (
			<div className="playlist-cover" style={box}>
				<div className="placeholder">
					<svg width="40%" viewBox="0 0 24 24" fill="currentColor">
						<path d="M9 17.5a2.5 2.5 0 1 1-2.5-2.5c.4 0 .9.1 1.2.3V5.8l10-2.3v11a2.5 2.5 0 1 1-1.2-2.1V7.1L9 8.8v8.7Z" />
					</svg>
				</div>
			</div>
		);
	}
	if (songs.length < 4) {
		return (
			<div className="playlist-cover single" style={box}>
				<CoverImg blob={songs[0].cover} />
			</div>
		);
	}
	return (
		<div className="playlist-cover" style={box}>
			{songs.map((s) => (
				<CoverImg key={s.id} blob={s.cover} />
			))}
		</div>
	);
};

// ---------------------------------------------------------------------------

export const PlaylistCard: FC<{ playlist: Playlist }> = ({ playlist }) => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const play = async (shuffle: boolean) => {
		const songs = (await db.songs.bulkGet(playlist.songIds)).filter((s): s is Song => !!s);
		if (shuffle) queueManager.setQueueShuffled(songs, playlist.id);
		else queueManager.setQueue(songs, playlist.id);
	};
	return (
		<div className="playlist-card" onClick={() => navigate(`/playlist/${playlist.id}`)}>
			<PlaylistCover playlist={playlist} size={80} />
			<Flex direction="column" style={{ flex: 1, minWidth: 0 }}>
				<Text weight="bold" size="4" truncate>
					{playlist.name}
				</Text>
				<Text size="2" color="gray">
					{t("page.main.playlistCard.songCount", "{{count}} Songs", { count: playlist.songIds.length })}
				</Text>
				<Text size="1" color="gray">
					{t("page.main.playlistCard.createTime", "Erstellt am {{date}}", {
						date: new Date(playlist.createTime).toLocaleString(),
					})}
				</Text>
			</Flex>
			<DropdownMenu.Root>
				<DropdownMenu.Trigger onClick={(e) => e.stopPropagation()}>
					<IconButton variant="ghost" color="gray">
						<DotsHorizontalIcon />
					</IconButton>
				</DropdownMenu.Trigger>
				<DropdownMenu.Content onClick={(e) => e.stopPropagation()}>
					<DropdownMenu.Item onClick={() => play(false)}>
						{t("page.main.playlistMenu.play", "Diese Playlist abspielen")}
					</DropdownMenu.Item>
					<DropdownMenu.Item onClick={() => play(true)}>
						{t("page.main.playlistMenu.playShuffled", "Diese Playlist zufällig abspielen")}
					</DropdownMenu.Item>
					<DropdownMenu.Separator />
					<DropdownMenu.Item color="red" onClick={() => db.playlists.delete(playlist.id)}>
						{t("page.main.playlistMenu.delete", "Löschen")}
					</DropdownMenu.Item>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		</div>
	);
};

// ---------------------------------------------------------------------------

export const NewPlaylistButton: FC = () => {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const [mode, setMode] = useState<"empty" | "folder">("empty");
	const [folder, setFolder] = useState<string | null>(null);
	const [scanning, setScanning] = useState<number | null>(null);

	useEffect(() => {
		if (open) {
			setName("");
			setFolder(null);
			setScanning(null);
		}
	}, [open]);

	const create = async () => {
		const title = name.trim() || folder?.split(/[\\/]/).pop() || t("newPlaylist.dialog.defaultName", "Neue Playlist");
		const id = await createPlaylist(title);
		if (mode === "folder" && folder) {
			setScanning(0);
			try {
				const res = await linkFolder(id, folder, setScanning);
				toast.success(
					t("newPlaylist.dialog.scanSuccess", "{{imported}} Songs importiert, {{failed}} fehlgeschlagen", res),
				);
			} catch (e) {
				toast.error(t("newPlaylist.dialog.scanFailed", "Scan fehlgeschlagen: {{error}}", { error: errorMessage(e) }));
			}
		}
		setOpen(false);
	};

	return (
		<Dialog.Root open={open} onOpenChange={(v) => scanning === null && setOpen(v)}>
			<Dialog.Trigger>
				<Button variant="soft">
					<PlusIcon />
					{t("newPlaylist.buttonLabel", "Neue Playlist")}
				</Button>
			</Dialog.Trigger>
			<Dialog.Content maxWidth="460px">
				<Dialog.Title>{t("newPlaylist.dialog.title", "Neue Playlist")}</Dialog.Title>
				<Flex direction="column" gap="3">
					<SegmentedControl.Root value={mode} onValueChange={(v) => setMode(v as "empty" | "folder")}>
						<SegmentedControl.Item value="empty">{t("newPlaylist.mode.empty", "Leere Playlist")}</SegmentedControl.Item>
						<SegmentedControl.Item value="folder">{t("newPlaylist.mode.folder", "Aus Ordner")}</SegmentedControl.Item>
					</SegmentedControl.Root>
					<label>
						<Text size="2" weight="bold">
							{t("newPlaylist.dialog.name", "Name der Playlist")}
						</Text>
						<TextField.Root
							mt="1"
							autoFocus
							placeholder={t("newPlaylist.dialog.namePlaceholder", "Titel der Playlist")}
							value={name}
							onChange={(e) => setName(e.target.value)}
							onKeyDown={(e) => e.key === "Enter" && mode === "empty" && create()}
						/>
					</label>
					{mode === "folder" && (
						<Flex direction="column" gap="2">
							<Button
								variant="soft"
								onClick={async () => setFolder(await window.amll.dialog.openFolder(t("newPlaylist.dialog.selectFolder", "Ordner zum Scannen auswählen")))}
							>
								{t("newPlaylist.dialog.selectFolder", "Ordner zum Scannen auswählen")}
							</Button>
							{folder && (
								<Text size="1" color="gray">
									{folder}
								</Text>
							)}
							<Text size="1" color="gray">
								{t("newPlaylist.dialog.folderHint", "Der Ordner wird mit der Playlist verknüpft und kann später über „Aktualisieren“ neu eingelesen werden.")}
							</Text>
						</Flex>
					)}
					{scanning !== null && (
						<Flex direction="column" gap="1">
							<Text size="2">{t("newPlaylist.dialog.scanningProgress", "Scanne … {{count}} Songs gefunden", { count: scanning })}</Text>
							<Progress />
						</Flex>
					)}
				</Flex>
				<Flex gap="3" mt="4" justify="end">
					<Dialog.Close disabled={scanning !== null}>
						<Button variant="soft" color="gray">
							{t("common.dialog.cancel", "Abbrechen")}
						</Button>
					</Dialog.Close>
					<Button onClick={create} disabled={scanning !== null || (mode === "folder" && !folder)}>
						{t("common.dialog.confirm", "Bestätigen")}
					</Button>
				</Flex>
			</Dialog.Content>
		</Dialog.Root>
	);
};

// ---------------------------------------------------------------------------

export const SongRow: FC<{
	song: Song;
	index?: number;
	active?: boolean;
	/** per Tastatur ausgewählt */
	selected?: boolean;
	playlistId?: number;
	onPlay: () => void;
	extra?: ReactNode;
	/** Versionen-Knopf bzw. Versions-Name (bei aufgeklappten Versionen) */
	version?: ReactNode;
	/** Zeile ist eine Version unter einem Song (eingerückt) */
	child?: boolean;
}> = ({ song, index, active, selected, playlistId, onPlay, extra, version, child }) => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const cover = useBlobUrl(song.cover);
	return (
		<div className={classNames("song-row", active && "active", selected && "selected", child && "version-child")} onDoubleClick={onPlay}>
			{index !== undefined && (
				<Text size="1" color="gray" style={{ width: 28, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
					{index + 1}
				</Text>
			)}
			<div className="thumb" style={{ backgroundImage: cover ? `url(${cover})` : undefined }} />
			<div className="meta">
				<div className="song-name with-tags">
					<span className="name-text">{song.songName || t("page.playlist.music.unknownSongName", "Unbekannter Song {{id}}", { id: song.id })}</span>
					{version}
					<EraChip era={song.era} short />
				</div>
				<div className="song-sub">
					{splitArtists(song.songArtists).map((a, i) => (
						<span key={a}>
							{i > 0 && ", "}
							<span className="hover-link" onClick={(e) => { e.stopPropagation(); navigate(`/artist/${encodeURIComponent(a)}`); }}>
								{a}
							</span>
						</span>
					))}
					{song.songAlbum && (
						<>
							{" — "}
							<span
								className="hover-link"
								onClick={(e) => {
									e.stopPropagation();
									navigate(`/album/${encodeURIComponent(song.songAlbum)}?artist=${encodeURIComponent(splitArtists(song.songArtists)[0] ?? "")}`);
								}}
							>
								{song.songAlbum}
							</span>
						</>
					)}
				</div>
			</div>
			{extra}
			{song.lyricFormat && song.lyric ? (
				<Text size="1" color="gray" style={{ textTransform: "uppercase", opacity: 0.7 }}>
					{song.lyricFormat}
				</Text>
			) : null}
			<FavoriteButton songId={song.id} subtle size={16} />
			<span className="duration">{formatDuration(song.duration)}</span>
			<DropdownMenu.Root>
				<DropdownMenu.Trigger>
					<IconButton variant="ghost" color="gray" size="1">
						<DotsHorizontalIcon />
					</IconButton>
				</DropdownMenu.Trigger>
				<DropdownMenu.Content>
					<DropdownMenu.Item onClick={onPlay}>{t("page.playlist.music.dropdown.playMusic", "Abspielen")}</DropdownMenu.Item>
					<DropdownMenu.Item onClick={() => queueManager.playNext(song)}>
						{t("page.playlist.music.dropdown.playNext", "Als Nächstes abspielen")}
					</DropdownMenu.Item>
					<DropdownMenu.Item onClick={() => queueManager.addToQueue(song)}>
						{t("page.playlist.music.dropdown.addToQueue", "Zur Warteschlange hinzufügen")}
					</DropdownMenu.Item>
					<DropdownMenu.Separator />
					<DropdownMenu.Item
						onClick={() => {
							addLibrarySongs([song]);
							navigate("/autosync");
						}}
					>
						{t("page.playlist.music.dropdown.autosync", "Mit Auto-Sync synchronisieren")}
					</DropdownMenu.Item>
					<DropdownMenu.Item onClick={() => navigate(`/song/${song.id}`)}>
						{t("page.playlist.music.dropdown.editMusicOverrideData", "Song-Überschreibungsdaten bearbeiten")}
					</DropdownMenu.Item>
					<DropdownMenu.Item onClick={() => window.amll.shell.showItem(song.filePath)}>
						{t("page.playlist.music.dropdown.showInFolder", "Im Explorer anzeigen")}
					</DropdownMenu.Item>
					{playlistId !== undefined && (
						<>
							<DropdownMenu.Separator />
							<DropdownMenu.Item color="red" onClick={() => removeSongFromPlaylist(playlistId, song.id)}>
								{t("page.playlist.music.dropdown.removeFromPlaylist", "Aus Playlist entfernen")}
							</DropdownMenu.Item>
						</>
					)}
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		</div>
	);
};
