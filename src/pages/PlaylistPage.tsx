import { goBack } from "../utils/app-switch.ts";
import {
	ArrowLeftIcon,
	GearIcon,
	MagnifyingGlassIcon,
	PlayIcon,
	PlusIcon,
	ReloadIcon,
	ShuffleIcon,
} from "@radix-ui/react-icons";
import {
	AlertDialog,
	Button,
	Card,
	DataList,
	Dialog,
	Flex,
	IconButton,
	ScrollArea,
	Spinner,
	Text,
	TextField,
} from "@radix-ui/themes";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useLiveQuery } from "dexie-react-hooks";
import { useAtomValue } from "jotai";
import { type FC, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useListKeyboard } from "../utils/useListKeyboard.ts";
import { toast } from "react-toastify";
import { PlaylistCover, SongRow } from "../components/LibraryParts.tsx";
import { EraSelect, SongInfoDialog, useEraFilter, useVersionRows, VersionBadge } from "../components/SongInfoTools.tsx";
import { db, type Playlist, type Song } from "../db.ts";
import { ExtensionInjectPoint } from "../extensions/ExtensionInjectPoint.tsx";
import { queueCurrentSongAtom } from "../states/appAtoms.ts";
import { queueManager } from "../store.ts";
import { errorMessage, formatDuration } from "../utils/hooks.ts";
import {
	AUDIO_EXTENSIONS,
	addSongsToPlaylist,
	type ImportFailure,
	importFiles,
	linkFolder,
	refreshPlaylist,
	unlinkFolder,
} from "../utils/library.ts";

const PlaylistSettingsDialog: FC<{ playlist: Playlist }> = ({ playlist }) => {
	const { t } = useTranslation();
	const [name, setName] = useState(playlist.name);
	const [linking, setLinking] = useState<number | null>(null);
	const [confirmFolder, setConfirmFolder] = useState<string | null>(null);

	return (
		<Dialog.Root onOpenChange={(v) => v && setName(playlist.name)}>
			<Dialog.Trigger>
				<Button variant="soft">
					<GearIcon />
					{t("page.playlist.settings.label", "Einstellungen")}
				</Button>
			</Dialog.Trigger>
			<Dialog.Content maxWidth="560px">
				<Dialog.Title>{t("page.playlist.settings.title", "Playlist-Einstellungen")}</Dialog.Title>
				<Flex direction="column" gap="4">
					<label>
						<Text size="2" weight="bold">
							{t("page.playlist.settings.name", "Name der Playlist")}
						</Text>
						<Flex gap="2" mt="1">
							<TextField.Root style={{ flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} />
							<Button
								disabled={!name.trim() || name === playlist.name}
								onClick={() => db.playlists.update(playlist.id, { name: name.trim(), updateTime: Date.now() })}
							>
								{t("common.dialog.save", "Speichern")}
							</Button>
						</Flex>
					</label>
					<div>
						<Text size="2" weight="bold">
							{t("page.playlist.settings.cover", "Playlist-Cover")}
						</Text>
						<Flex gap="3" mt="1" align="center">
							<PlaylistCover playlist={playlist} size={96} />
							<Flex direction="column" gap="2">
								<Button
									variant="soft"
									onClick={async () => {
										const [file] = await window.amll.dialog.openFiles({
											multiple: false,
											filters: [{ name: t("page.playlist.cover.mediaFiles", "Bilddateien"), extensions: ["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"] }],
										});
										if (!file) return;
										const data = await window.amll.fs.readBinary(file);
										await db.playlists.update(playlist.id, { playlistCover: new Blob([data as BlobPart]) });
									}}
								>
									{t("page.playlist.cover.uploadCoverImage", "Eigenes Cover hochladen")}
								</Button>
								<Button
									variant="soft"
									color="gray"
									disabled={!playlist.playlistCover}
									onClick={() => db.playlists.update(playlist.id, { playlistCover: undefined })}
								>
									{t("page.playlist.cover.changeCoverToAuto", "Automatisches Cover verwenden")}
								</Button>
							</Flex>
						</Flex>
					</div>
					<div>
						<Flex justify="between" align="center">
							<Text size="2" weight="bold">
								{t("page.playlist.settings.linkedFolders", "Verknüpfte Ordner")}
							</Text>
							<Button
								size="1"
								variant="soft"
								disabled={linking !== null}
								onClick={async () => {
									const folder = await window.amll.dialog.openFolder(t("page.playlist.settings.selectFolder", "Ordner zum Verknüpfen auswählen"));
									if (!folder) return;
									setLinking(0);
									try {
										const res = await linkFolder(playlist.id, folder, setLinking);
										toast.success(t("page.playlist.settings.linkFolderSuccess", "Verknüpft: {{imported}} Songs importiert, {{failed}} fehlgeschlagen", res));
									} catch (e) {
										toast.error(t("page.playlist.settings.linkFolderFailed", "Verknüpfen fehlgeschlagen: {{error}}", { error: errorMessage(e) }));
									}
									setLinking(null);
								}}
							>
								<PlusIcon />
								{t("page.playlist.settings.addFolder", "Ordner verknüpfen")}
							</Button>
						</Flex>
						{linking !== null && (
							<Text as="p" size="1" color="gray">
								<Spinner style={{ display: "inline-block" }} /> {t("page.playlist.settings.scanningProgress", "Scanne … {{count}} Songs gefunden", { count: linking })}
							</Text>
						)}
						<Flex direction="column" gap="1" mt="2">
							{(playlist.linkedFolders ?? []).length === 0 && (
								<Text size="1" color="gray">
									{t("page.playlist.settings.noLinkedFolders", "Keine Ordner mit dieser Playlist verknüpft")}
								</Text>
							)}
							{(playlist.linkedFolders ?? []).map((f) => (
								<Card key={f} size="1">
									<Flex align="center" gap="2">
										<Text size="1" style={{ flex: 1, wordBreak: "break-all" }}>
											{f}
										</Text>
										<Button size="1" variant="soft" onClick={() => window.amll.shell.openPath(f)}>
											{t("page.playlist.settings.openFolder", "Öffnen")}
										</Button>
										<Button size="1" variant="soft" color="red" onClick={() => setConfirmFolder(f)}>
											{t("page.playlist.settings.removeFolder", "Entfernen")}
										</Button>
									</Flex>
								</Card>
							))}
						</Flex>
					</div>
					<div>
						<Text size="2" weight="bold">
							{t("page.playlist.settings.playlistInfo", "Playlist-Info")}
						</Text>
						<DataList.Root mt="2" size="1">
							<DataList.Item>
								<DataList.Label>{t("page.playlist.settings.songCount", "Anzahl Songs")}</DataList.Label>
								<DataList.Value>{playlist.songIds.length}</DataList.Value>
							</DataList.Item>
							<DataList.Item>
								<DataList.Label>{t("page.playlist.settings.createdAt", "Erstellt am")}</DataList.Label>
								<DataList.Value>{new Date(playlist.createTime).toLocaleString()}</DataList.Value>
							</DataList.Item>
							<DataList.Item>
								<DataList.Label>{t("page.playlist.settings.updatedAt", "Aktualisiert am")}</DataList.Label>
								<DataList.Value>{new Date(playlist.updateTime).toLocaleString()}</DataList.Value>
							</DataList.Item>
						</DataList.Root>
					</div>
				</Flex>
				<Flex justify="end" mt="4">
					<Dialog.Close>
						<Button variant="soft" color="gray">
							{t("common.dialog.close", "Schließen")}
						</Button>
					</Dialog.Close>
				</Flex>
				<AlertDialog.Root open={confirmFolder !== null} onOpenChange={(v) => !v && setConfirmFolder(null)}>
					<AlertDialog.Content maxWidth="440px">
						<AlertDialog.Title>{t("page.playlist.settings.confirmRemoveFolderTitle", "Verknüpften Ordner entfernen")}</AlertDialog.Title>
						<AlertDialog.Description size="2">
							{t(
								"page.playlist.settings.confirmRemoveFolderDescription",
								"Soll dieser Ordner wirklich entfernt werden? Songs, die über den Ordner-Scan hinzugefügt wurden, werden aus der Playlist entfernt. Manuell hinzugefügte Songs bleiben erhalten.",
							)}
						</AlertDialog.Description>
						<Flex gap="3" mt="4" justify="end">
							<AlertDialog.Cancel>
								<Button variant="soft" color="gray">
									{t("common.dialog.cancel", "Abbrechen")}
								</Button>
							</AlertDialog.Cancel>
							<AlertDialog.Action>
								<Button
									color="red"
									onClick={async () => {
										if (!confirmFolder) return;
										try {
											await unlinkFolder(playlist.id, confirmFolder);
											toast.success(t("page.playlist.settings.unlinkFolderSuccess", "Verknüpfter Ordner entfernt"));
										} catch (e) {
											toast.error(t("page.playlist.settings.unlinkFolderFailed", "Entfernen fehlgeschlagen: {{error}}", { error: errorMessage(e) }));
										}
									}}
								>
									{t("page.playlist.settings.removeFolder", "Entfernen")}
								</Button>
							</AlertDialog.Action>
						</Flex>
					</AlertDialog.Content>
				</AlertDialog.Root>
			</Dialog.Content>
		</Dialog.Root>
	);
};

export const PlaylistPage: FC = () => {
	const { t } = useTranslation();
	const { id } = useParams();
	const navigate = useNavigate();
	const playlistId = Number(id);
	const playlist = useLiveQuery(() => db.playlists.get(playlistId), [playlistId]);
	const songs = useLiveQuery(
		async () => {
			if (!playlist) return undefined;
			return (await db.songs.bulkGet(playlist.songIds)).filter((s): s is Song => !!s);
		},
		[playlist],
	);
	const current = useAtomValue(queueCurrentSongAtom);
	const [filter, setFilter] = useState("");
	const [failed, setFailed] = useState<ImportFailure[]>([]);
	const [refreshing, setRefreshing] = useState(false);
	const scrollRef = useRef<HTMLDivElement>(null);

	const { eras, era, setEra, filtered: byEra } = useEraFilter(songs);
	const filtered = useMemo(() => {
		const kw = filter.trim().toLowerCase();
		if (!byEra) return [];
		if (!kw) return byEra;
		return byEra.filter((s) => `${s.songName} ${s.songArtists} ${s.songAlbum} ${s.era ?? ""}`.toLowerCase().includes(kw));
	}, [byEra, filter]);
	// Versionen zusammengefasst; abgespielt wird, was sichtbar ist
	const { rows, toggle, expanded } = useVersionRows(filtered);
	const visible = useMemo(() => rows.map((r) => r.item), [rows]);
	const totalDuration = useMemo(() => (songs ?? []).reduce((a, s) => a + (s.duration || 0), 0), [songs]);

	const virtualizer = useVirtualizer({
		count: rows.length,
		getScrollElement: () => scrollRef.current,
		estimateSize: () => 56,
		overscan: 10,
	});
	const filterRef = useRef<HTMLInputElement>(null);
	const { selected, setSelected } = useListKeyboard({
		count: rows.length,
		virtualizer,
		filterRef,
		onClearFilter: () => setFilter(""),
		onActivate: (i, e) => {
			const song = rows[i]?.item;
			if (!song || !playlist) return;
			if (e.shiftKey) queueManager.playNext(song);
			else if (e.ctrlKey) queueManager.addToQueue(song);
			else queueManager.setQueue(visible, playlist.id, i);
		},
	});

	if (playlist === undefined && songs === undefined) {
		return (
			<Flex align="center" justify="center" height="100%">
				<Spinner size="3" />
			</Flex>
		);
	}
	if (!playlist) {
		return (
			<Flex align="center" justify="center" height="100%">
				<Text>{t("page.playlist.notFound", "Playlist nicht gefunden")}</Text>
			</Flex>
		);
	}

	const addFromDisk = async () => {
		const files = await window.amll.dialog.openFiles({
			filters: [
				{ name: t("page.playlist.addLocalMusic.filterName", "Audiodateien"), extensions: AUDIO_EXTENSIONS },
				{ name: t("page.playlist.addLocalMusic.allFiles", "Alle Dateien"), extensions: ["*"] },
			],
		});
		if (files.length === 0) return;
		const toastId = toast.loading(
			t("page.playlist.addLocalMusic.toast.parsingMusicMetadata", "Metadaten werden gelesen ({{current}} / {{total}})", { current: 0, total: files.length }),
		);
		const res = await importFiles(files, {
			onProgress: (current, total) =>
				toast.update(toastId, {
					render: t("page.playlist.addLocalMusic.toast.parsingMusicMetadata", "Metadaten werden gelesen ({{current}} / {{total}})", { current, total }),
				}),
		});
		await addSongsToPlaylist(playlist.id, res.songIds);
		const ok = res.songIds.length;
		const bad = res.failed.length;
		toast.update(toastId, {
			isLoading: false,
			autoClose: 4000,
			type: bad === 0 ? "success" : ok === 0 ? "error" : "warning",
			render:
				bad === 0
					? t("page.playlist.addLocalMusic.toast.success", "{{count}} Song(s) hinzugefügt", { count: ok })
					: ok === 0
						? t("page.playlist.addLocalMusic.toast.allFailed", "{{count}} Songs konnten nicht hinzugefügt werden", { count: bad })
						: t("page.playlist.addLocalMusic.toast.partiallyFailed", "{{succeed}} Songs hinzugefügt, {{errored}} fehlgeschlagen", { succeed: ok, errored: bad }),
		});
		if (bad > 0) setFailed(res.failed);
	};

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
					<PlaylistCover playlist={playlist} size="min(200px, 40vw)" />
					<Flex direction="column" gap="3" style={{ flex: 1, minWidth: 240 }}>
						<Text size="8" weight="bold" style={{ lineHeight: 1.1 }}>
							{playlist.name}
						</Text>
						<TextField.Root
							ref={filterRef}
							size="2"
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
							{t("page.playlist.totalMusicLabel", "{{count}} Song(s)", { count: playlist.songIds.length })} · {formatDuration(totalDuration)}
						</Text>
						<Flex gap="2" wrap="wrap">
							<Button onClick={() => queueManager.setQueue(visible, playlist.id)} disabled={!visible.length}>
								<PlayIcon />
								{t("page.playlist.playAll", "Alle abspielen")}
							</Button>
							<Button variant="soft" onClick={() => queueManager.setQueueShuffled(visible, playlist.id)} disabled={!visible.length}>
								<ShuffleIcon />
								{t("page.playlist.shufflePlayAll", "Zufallswiedergabe")}
							</Button>
							<Button variant="soft" onClick={addFromDisk}>
								<PlusIcon />
								{t("page.playlist.addLocalMusic.label", "Musik von der Festplatte hinzufügen")}
							</Button>
							{(playlist.linkedFolders ?? []).length > 0 && (
								<Button
									variant="soft"
									disabled={refreshing}
									onClick={async () => {
										setRefreshing(true);
										try {
											const r = await refreshPlaylist(playlist.id);
											const parts = [
												r.added && t("page.playlist.refresh.added", "{{count}} neu", { count: r.added }),
												r.updated && t("page.playlist.refresh.updated", "{{count}} geändert", { count: r.updated }),
												r.removed && t("page.playlist.refresh.removed", "{{count}} entfernt", { count: r.removed }),
											].filter(Boolean);
											if (parts.length === 0) {
												toast.info(t("page.playlist.refresh.upToDate", "Playlist ist bereits aktuell"));
											} else {
												toast.success(t("page.playlist.refresh.changed", "Playlist aktualisiert: {{changes}}", { changes: parts.join(" · ") }));
											}
											queueManager.refreshSongs();
										} catch (e) {
											toast.error(t("page.playlist.refresh.failed", "Aktualisieren fehlgeschlagen: {{error}}", { error: errorMessage(e) }));
										}
										setRefreshing(false);
									}}
								>
									{refreshing ? <Spinner /> : <ReloadIcon />}
									{refreshing
										? t("page.playlist.refresh.loading", "Wird aktualisiert …")
										: t("page.playlist.refresh.label", "Aktualisieren")}
								</Button>
							)}
							<EraSelect eras={eras} value={era} onChange={setEra} />
							<SongInfoDialog songs={filtered} />
							<PlaylistSettingsDialog playlist={playlist} />
							<ExtensionInjectPoint injectPointName="page.playlist.actions" />
						</Flex>
					</Flex>
				</Flex>
				<div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
					{virtualizer.getVirtualItems().map((item) => {
						const row = rows[item.index];
						const song = row.item;
						return (
							<div
								key={`${row.kind}-${song.id}`}
								style={{ position: "absolute", top: 0, left: 0, right: 0, height: item.size, transform: `translateY(${item.start}px)` }}
							>
								<SongRow
									song={song}
									index={item.index}
									playlistId={playlist.id}
									active={current?.id === song.id}
									selected={selected === item.index}
									child={row.kind === "version"}
									version={<VersionBadge row={row} expanded={expanded.has(row.group.key)} onToggle={() => toggle(row.group.key)} />}
									onPlay={() => queueManager.setQueue(visible, playlist.id, item.index)}
								/>
							</div>
						);
					})}
				</div>
			</div>
			<Dialog.Root open={failed.length > 0} onOpenChange={(v) => !v && setFailed([])}>
				<Dialog.Content maxWidth="600px">
					<Dialog.Title>{t("page.playlist.addLocalMusic.dialog.failedTitle", "Einige Songs konnten nicht importiert werden")}</Dialog.Title>
					<Text size="2">
						{t("page.playlist.addLocalMusic.dialog.failedDescription", "Die folgenden {{count}} Dateien konnten nicht hinzugefügt werden:", { count: failed.length })}
					</Text>
					<ScrollArea style={{ maxHeight: 300 }} mt="2">
						{failed.map((f) => (
							<Text as="div" size="1" key={f.path} mb="1">
								<b>{f.path}</b>: {f.error}
							</Text>
						))}
					</ScrollArea>
					<Flex justify="end" mt="3">
						<Dialog.Close>
							<IconButton variant="soft" style={{ width: "auto", padding: "0 12px" }}>
								{t("common.dialog.close", "Schließen")}
							</IconButton>
						</Dialog.Close>
					</Flex>
				</Dialog.Content>
			</Dialog.Root>
		</div>
	);
};

export default PlaylistPage;
