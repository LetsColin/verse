import {
	Box,
	Button,
	Callout,
	Card,
	DataList,
	Flex,
	Select,
	Spinner,
	Tabs,
	Text,
	TextArea,
	TextField,
} from "@radix-ui/themes";
import { InfoCircledIcon, MagnifyingGlassIcon } from "@radix-ui/react-icons";
import { useLiveQuery } from "dexie-react-hooks";
import { type FC, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { toast } from "react-toastify";
import { PageContainer } from "../components/LibraryParts.tsx";
import { TTMLImportDialog } from "../components/TTMLImportDialog.tsx";
import { EraFields } from "../components/SongInfoTools.tsx";
import { normalizeDate, toInput } from "../utils/eras-core.ts";
import { db, type Song } from "../db.ts";
import { ExtensionInjectPoint } from "../extensions/ExtensionInjectPoint.tsx";
import { processAudioQuality } from "../contexts/LocalMusicContext.tsx";
import { queueManager } from "../store.ts";
import { errorMessage, formatDuration, useBlobUrl } from "../utils/hooks.ts";
import { guessLyricFormatFromFileName, reloadMetadataFromFile } from "../utils/library.ts";
import { LYRIC_FORMATS, parseLyric } from "../utils/lyric.ts";
import { fetchCoverForSong } from "../utils/auto-cover.ts";
import type { CoverSource } from "../db.ts";
import type { TFunction } from "i18next";

export function coverSourceName(t: TFunction, source: CoverSource) {
	switch (source) {
		case "deezer": return "Deezer";
		case "itunes": return "Apple Music / iTunes";
		case "artist": return t("autoCover.source.artist", "Künstlerfoto (Deezer)");
		case "generated": return t("autoCover.source.generated", "automatisch erzeugt");
		case "manual": return t("autoCover.source.manual", "manuell gesetzt");
		default: return t("autoCover.source.file", "aus der Audiodatei");
	}
}

function coverSourceLabel(t: TFunction, source: CoverSource, matched?: { title?: string; artist?: string; album?: string }) {
	if (source === "generated") return t("autoCover.noneFound", "Nichts gefunden – Cover wurde automatisch erzeugt");
	const what = [matched?.album || matched?.title, matched?.artist].filter(Boolean).join(" – ");
	return t("autoCover.foundVia", "Cover gefunden ({{source}}): {{what}}", { source: coverSourceName(t, source), what });
}

const BasicTab: FC<{ song: Song }> = ({ song }) => {
	const { t } = useTranslation();
	const q = processAudioQuality(song.quality);
	return (
		<DataList.Root mt="3">
			<DataList.Item>
				<DataList.Label>{t("page.song.basic.musicId", "Song-ID")}</DataList.Label>
				<DataList.Value>
					<code>{song.id}</code>
				</DataList.Value>
			</DataList.Item>
			<DataList.Item>
				<DataList.Label>{t("page.song.basic.musicFilePath", "Dateipfad")}</DataList.Label>
				<DataList.Value>
					<Flex direction="column" gap="1" align="start">
						<Text style={{ wordBreak: "break-all", userSelect: "text" }}>{song.filePath}</Text>
						<Button size="1" variant="soft" onClick={() => window.amll.shell.showItem(song.filePath)}>
							{t("page.song.basic.showInFolder", "Im Explorer anzeigen")}
						</Button>
					</Flex>
				</DataList.Value>
			</DataList.Item>
			<DataList.Item>
				<DataList.Label>{t("page.song.basic.musicDuration", "Dauer")}</DataList.Label>
				<DataList.Value>{formatDuration(song.duration)}</DataList.Value>
			</DataList.Item>
			{song.quality && (
				<>
					<DataList.Item>
						<DataList.Label>{t("amll.audioQuality.codec", "Audio-Codec")}</DataList.Label>
						<DataList.Value>
							{song.quality.codec} {q.type !== "none" && `(${q.type})`}
						</DataList.Value>
					</DataList.Item>
					<DataList.Item>
						<DataList.Label>{t("amll.audioQuality.sampleRate", "Abtastrate")}</DataList.Label>
						<DataList.Value>
							{song.quality.sampleRate} Hz{song.quality.bitsPerSample ? ` / ${song.quality.bitsPerSample} Bit` : ""}
						</DataList.Value>
					</DataList.Item>
					<DataList.Item>
						<DataList.Label>{t("amll.audioQuality.channels", "Audiokanäle")}</DataList.Label>
						<DataList.Value>{song.quality.channels}</DataList.Value>
					</DataList.Item>
				</>
			)}
		</DataList.Root>
	);
};

const MetadataTab: FC<{ song: Song }> = ({ song }) => {
	const { t } = useTranslation();
	const [name, setName] = useState(song.songName);
	const [artists, setArtists] = useState(song.songArtists);
	const [album, setAlbum] = useState(song.songAlbum);
	const [info, setInfo] = useState({ era: song.era ?? "", recorded: toInput(song.recordedAt), leaked: toInput(song.leakedAt) });
	const coverUrl = useBlobUrl(song.cover);
	const [searchingCover, setSearchingCover] = useState(false);

	useEffect(() => {
		setName(song.songName);
		setArtists(song.songArtists);
		setAlbum(song.songAlbum);
	}, [song.songName, song.songArtists, song.songAlbum]);
	useEffect(() => {
		setInfo({ era: song.era ?? "", recorded: toInput(song.recordedAt), leaked: toInput(song.leakedAt) });
	}, [song.era, song.recordedAt, song.leakedAt]);

	const save = async () => {
		if ((info.recorded.trim() && !normalizeDate(info.recorded)) || (info.leaked.trim() && !normalizeDate(info.leaked))) {
			toast.error("Datum nicht erkannt – z. B. 2018, 05.2018 oder 21.05.2018");
			return;
		}
		await db.songs.update(song.id, {
			songName: name,
			songArtists: artists,
			songAlbum: album,
			era: info.era.trim() || undefined,
			recordedAt: normalizeDate(info.recorded) || undefined,
			leakedAt: normalizeDate(info.leaked) || undefined,
		});
		queueManager.refreshSongs();
		toast.success(t("page.song.saved", "Gespeichert"));
	};

	return (
		<Flex direction="column" gap="3" mt="3">
			<Callout.Root size="1">
				<Callout.Icon>
					<InfoCircledIcon />
				</Callout.Icon>
				<Callout.Text>
					{t("page.song.metadata.overrideSafeTip", "Die Angaben auf dieser Seite werden nicht in die Originaldatei geschrieben.")}
				</Callout.Text>
			</Callout.Root>
			<Flex gap="4" wrap="wrap">
				<Flex direction="column" gap="2" align="center">
					<Box
						style={{
							width: 200,
							height: 200,
							borderRadius: 12,
							overflow: "hidden",
							background: "var(--hover)",
						}}
					>
						{coverUrl &&
							(song.coverIsVideo ? (
								<video src={coverUrl} autoPlay loop muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
							) : (
								<img src={coverUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
							))}
					</Box>
					<Button
						variant="soft"
						onClick={async () => {
							const [file] = await window.amll.dialog.openFiles({
								multiple: false,
								filters: [{ name: t("page.playlist.cover.mediaFiles", "Bild- / Videodateien"), extensions: ["jpg", "jpeg", "png", "webp", "gif", "avif", "bmp", "mp4", "webm", "mov"] }],
							});
							if (!file) return;
							const data = await window.amll.fs.readBinary(file);
							const isVideo = /\.(mp4|webm|mov)$/i.test(file);
							const mime = isVideo ? (file.toLowerCase().endsWith(".webm") ? "video/webm" : "video/mp4") : "";
							await db.songs.update(song.id, {
								cover: new Blob([data as BlobPart], mime ? { type: mime } : {}),
								coverIsVideo: isVideo,
								coverSource: "manual",
								coverUrl: undefined,
							});
						}}
					>
						{t("page.song.metadata.changeCoverToImageOrVideo", "Cover durch Bild / Video ersetzen")}
					</Button>
					<Button
						variant="soft"
						disabled={searchingCover}
						onClick={async () => {
							setSearchingCover(true);
							try {
								const result = await fetchCoverForSong(song, true);
								await db.songs.update(song.id, { cover: result.cover, coverSource: result.coverSource, coverUrl: result.coverUrl, coverIsVideo: false });
								toast.success(coverSourceLabel(t, result.coverSource, result.matched));
							} catch (e) {
								toast.error(errorMessage(e));
							}
							setSearchingCover(false);
						}}
					>
						{searchingCover ? <Spinner /> : <MagnifyingGlassIcon />}
						{t("page.song.metadata.searchCover", "Cover im Internet suchen")}
					</Button>
					{song.coverSource && song.coverSource !== "file" && (
						<Text size="1" color="gray">
							{t("page.song.metadata.coverSource", "Quelle: {{source}}", { source: coverSourceName(t, song.coverSource) })}
						</Text>
					)}
				</Flex>
				<Flex direction="column" gap="3" style={{ flex: 1, minWidth: 260 }}>
					<label>
						<Text size="2" weight="bold">{t("page.song.metadata.songName", "Titel")}</Text>
						<TextField.Root mt="1" value={name} onChange={(e) => setName(e.target.value)} />
					</label>
					<label>
						<Text size="2" weight="bold">{t("page.song.metadata.songArtists", "Interpreten")}</Text>
						<TextField.Root mt="1" value={artists} onChange={(e) => setArtists(e.target.value)} />
						<Text size="1" color="gray">{t("page.song.metadata.artistsTip", "Mehrere Interpreten mit „/“ trennen")}</Text>
					</label>
					<label>
						<Text size="2" weight="bold">{t("page.song.metadata.songAlbum", "Album")}</Text>
						<TextField.Root mt="1" value={album} onChange={(e) => setAlbum(e.target.value)} />
					</label>
					<EraFields era={info.era} recorded={info.recorded} leaked={info.leaked} onChange={(p) => setInfo((o) => ({ ...o, ...p }))} />
					<Flex gap="2" wrap="wrap">
						<Button onClick={save}>{t("common.dialog.save", "Speichern")}</Button>
						<Button
							variant="soft"
							onClick={async () => {
								try {
									await reloadMetadataFromFile(song.id);
									queueManager.refreshSongs();
									toast.success(t("page.song.metadata.reloaded", "Metadaten neu geladen"));
								} catch (e) {
									toast.error(errorMessage(e));
								}
							}}
						>
							{t("page.song.metadata.reloadMetadataFromFile", "Metadaten aus Audiodatei neu laden")}
						</Button>
					</Flex>
				</Flex>
			</Flex>
		</Flex>
	);
};

const LyricTab: FC<{ song: Song }> = ({ song }) => {
	const { t } = useTranslation();
	const [format, setFormat] = useState(song.lyricFormat || "none");
	const [lyric, setLyric] = useState(song.lyric || "");
	const [trans, setTrans] = useState(song.translatedLrc || "");
	const [roman, setRoman] = useState(song.romanLrc || "");

	useEffect(() => {
		setFormat(song.lyricFormat || "none");
		setLyric(song.lyric || "");
		setTrans(song.translatedLrc || "");
		setRoman(song.romanLrc || "");
	}, [song.lyricFormat, song.lyric, song.translatedLrc, song.romanLrc]);

	const preview = useMemo(() => parseLyric(lyric, format, trans, roman), [lyric, format, trans, roman]);

	const save = async (patch?: Partial<Song>) => {
		await db.songs.update(song.id, {
			lyricFormat: format === "none" ? "" : format,
			lyric,
			translatedLrc: trans,
			romanLrc: roman,
			...patch,
		});
		toast.success(t("page.song.saved", "Gespeichert"));
	};

	const formatLabels: Record<string, string> = {
		none: t("page.song.lyric.lyricFormat.none", "Keine Lyrics"),
		lrc: t("page.song.lyric.lyricFormat.lrc", "LyRiC-Format (LRC)"),
		eslrc: t("page.song.lyric.lyricFormat.eslrc", "ESLyric-LRC (wortgenau)"),
		yrc: t("page.song.lyric.lyricFormat.yrc", "YRC-Lyrics (NetEase)"),
		qrc: t("page.song.lyric.lyricFormat.qrc", "QRC-Lyrics (QQ Music)"),
		lys: t("page.song.lyric.lyricFormat.lys", "Lyricify Syllable"),
		ttml: t("page.song.lyric.lyricFormat.ttml", "TTML-Lyrics (Apple Music)"),
	};

	return (
		<Flex direction="column" gap="3" mt="3">
			<Flex gap="2" align="center" wrap="wrap">
				<Text size="2" weight="bold">{t("page.song.lyric.lyricFormatLabel", "Lyrics-Format")}</Text>
				<Select.Root value={format} onValueChange={setFormat}>
					<Select.Trigger />
					<Select.Content>
						{LYRIC_FORMATS.map((f) => (
							<Select.Item key={f} value={f}>
								{formatLabels[f]}
							</Select.Item>
						))}
					</Select.Content>
				</Select.Root>
				<Button
					variant="soft"
					onClick={async () => {
						const [file] = await window.amll.dialog.openFiles({
							multiple: false,
							filters: [{ name: "Lyrics", extensions: ["ttml", "lrc", "eslrc", "yrc", "qrc", "lys", "xml", "txt"] }],
						});
						if (!file) return;
						setLyric(await window.amll.fs.readText(file));
						setFormat(guessLyricFormatFromFileName(file));
					}}
				>
					{t("page.song.lyric.importFromFile", "Lyrics aus Datei importieren")}
				</Button>
				<TTMLImportDialog
					initialQuery={`${song.songName}`}
					onImport={(ttml) => {
						setLyric(ttml);
						setFormat("ttml");
						db.songs.update(song.id, { lyric: ttml, lyricFormat: "ttml" });
					}}
				/>
			</Flex>
			{format === "ttml" && (
				<Text size="1" color="gray">
					{t("page.song.lyric.ttmlLyricTip", "TTML-Lyrics können Übersetzung und Romanisierung bereits in einer einzigen Datei enthalten.")}
				</Text>
			)}
			<label className="lyric-textarea">
				<Text size="2" weight="bold">{t("page.song.lyric.lyricData", "Lyrics-Daten")}</Text>
				<TextArea mt="1" rows={12} value={lyric} onChange={(e) => setLyric(e.target.value)} disabled={format === "none"} />
			</label>
			<label className="lyric-textarea">
				<Text size="2" weight="bold">{t("page.song.lyric.translationLyricData", "Übersetzte Lyrics")}</Text>
				<Text as="div" size="1" color="gray">
					{t("page.song.lyric.translationLyricDataTip", "Füge hier Lyrics im LRC-Format ein – sie werden anhand gleicher oder ähnlicher Zeitstempel als Übersetzung zugeordnet.")}
				</Text>
				<TextArea mt="1" rows={5} value={trans} onChange={(e) => setTrans(e.target.value)} />
			</label>
			<label className="lyric-textarea">
				<Text size="2" weight="bold">{t("page.song.lyric.romanLyricData", "Romanisierte Lyrics")}</Text>
				<Text as="div" size="1" color="gray">
					{t("page.song.lyric.romanLyricDataTip", "Füge hier Lyrics im LRC-Format ein – sie werden anhand gleicher oder ähnlicher Zeitstempel als Romanisierung zugeordnet.")}
				</Text>
				<TextArea mt="1" rows={5} value={roman} onChange={(e) => setRoman(e.target.value)} />
			</label>
			<Flex gap="2" align="center">
				<Button onClick={() => save()}>{t("common.dialog.save", "Speichern")}</Button>
				<Text size="1" color={preview.hasLyrics || format === "none" ? "gray" : "red"}>
					{format === "none"
						? ""
						: preview.hasLyrics
							? t("page.song.lyric.parsedLines", "{{count}} Zeilen erkannt", { count: preview.lyricLines.length })
							: t("page.song.lyric.parseFailed", "Keine Zeilen erkannt – Format prüfen")}
				</Text>
			</Flex>
		</Flex>
	);
};

export const SongPage: FC = () => {
	const { t } = useTranslation();
	const { id } = useParams();
	const song = useLiveQuery(() => (id ? db.songs.get(id) : undefined), [id]);
	return (
		<PageContainer back title={song?.songName ?? ""}>
			{song === undefined ? (
				<Flex justify="center" mt="9">
					<Spinner size="3" />
				</Flex>
			) : (
				<Card>
					<Tabs.Root defaultValue="basic">
						<Tabs.List>
							<Tabs.Trigger value="basic">{t("page.song.basic.tabs.basic", "Allgemein")}</Tabs.Trigger>
							<Tabs.Trigger value="metadata">{t("page.song.basic.tabs.metadata", "Metadaten")}</Tabs.Trigger>
							<Tabs.Trigger value="lyric">{t("page.song.basic.tabs.lyric", "Lyrics")}</Tabs.Trigger>
						</Tabs.List>
						<Box px="2" pb="2">
							<Tabs.Content value="basic">
								<BasicTab song={song} />
							</Tabs.Content>
							<Tabs.Content value="metadata">
								<MetadataTab song={song} />
							</Tabs.Content>
							<Tabs.Content value="lyric">
								<LyricTab song={song} />
							</Tabs.Content>
						</Box>
					</Tabs.Root>
					<ExtensionInjectPoint injectPointName="page.song" />
				</Card>
			)}
		</PageContainer>
	);
};

export default SongPage;
