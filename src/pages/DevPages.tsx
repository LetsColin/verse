import {
	hideLyricViewAtom,
	isLyricPageOpenedAtom,
	musicCoverAtom,
	musicCoverIsVideoAtom,
	musicLyricLinesAtom,
	musicPlayingPositionAtom,
} from "@applemusic-like-lyrics/react-full";
import { ExclamationTriangleIcon } from "@radix-ui/react-icons";
import { AlertDialog, Button, Callout, Card, Code, Flex, Heading, Select, Text, TextArea } from "@radix-ui/themes";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { type FC, useState } from "react";
import { useTranslation } from "react-i18next";
import { isRouteErrorResponse, useNavigate, useRouteError } from "react-router-dom";
import { toast } from "react-toastify";
import { PageContainer } from "../components/LibraryParts.tsx";
import { db } from "../db.ts";
import { LYRIC_FORMATS, parseLyric } from "../utils/lyric.ts";

/** Entwicklerseite: Lyrics-Spielwiese, Hintergrund-Test, Rohdaten und Datenbank-Werkzeuge */
export const AmllDevPage: FC = () => {
	const { t } = useTranslation();
	const store = useStore();
	const [lyric, setLyric] = useState("[00:01.00]Hallo Welt\n[00:04.00]Das ist eine Testzeile\n[00:08.00]Verse");
	const [format, setFormat] = useState("lrc");
	const [confirm, setConfirm] = useState(false);
	const lines = useAtomValue(musicLyricLinesAtom);
	const setOpened = useSetAtom(isLyricPageOpenedAtom);

	return (
		<PageContainer back title={t("page.amll-dev.title", "Entwicklerwerkzeuge")}>
			<Callout.Root color="orange">
				<Callout.Icon>
					<ExclamationTriangleIcon />
				</Callout.Icon>
				<Callout.Text>{t("page.amll-dev.warning", "Diese Seite ist nur für Entwicklungszwecke gedacht. Nutzung auf eigene Gefahr!")}</Callout.Text>
			</Callout.Root>

			<Heading size="4" mt="5">{t("page.amll-dev.lyricPlayground", "Lyrics-Spielwiese")}</Heading>
			<Card mt="2">
				<Flex gap="2" align="center" mb="2">
					<Select.Root value={format} onValueChange={setFormat}>
						<Select.Trigger />
						<Select.Content>
							{LYRIC_FORMATS.filter((f) => f !== "none").map((f) => (
								<Select.Item key={f} value={f}>
									{f.toUpperCase()}
								</Select.Item>
							))}
						</Select.Content>
					</Select.Root>
					<Button
						onClick={() => {
							const parsed = parseLyric(lyric, format);
							if (!parsed.hasLyrics) {
								toast.error(t("page.amll-dev.parseFailed", "Keine Zeilen erkannt"));
								return;
							}
							store.set(musicLyricLinesAtom, parsed.lyricLines);
							store.set(hideLyricViewAtom, false);
							setOpened(true);
						}}
					>
						{t("page.amll-dev.preview", "In der Lyrics-Seite anzeigen")}
					</Button>
					<Button
						variant="soft"
						onClick={() => {
							let pos = 0;
							const timer = setInterval(() => {
								pos += 50;
								store.set(musicPlayingPositionAtom, pos);
								if (pos > 60_000 || !store.get(isLyricPageOpenedAtom)) clearInterval(timer);
							}, 50);
						}}
					>
						{t("page.amll-dev.simulate", "Zeit simulieren (60 s)")}
					</Button>
				</Flex>
				<TextArea rows={8} value={lyric} onChange={(e) => setLyric(e.target.value)} style={{ fontFamily: "monospace" }} />
			</Card>

			<Heading size="4" mt="5">{t("page.amll-dev.background", "Hintergrund-Test")}</Heading>
			<Card mt="2">
				<Text as="p" size="2" color="gray">
					{t("page.amll-dev.backgroundDesc", "Setzt ein beliebiges Bild oder Video als aktuelles Cover, um die Hintergrund-Renderer zu testen.")}
				</Text>
				<Button
					variant="soft"
					onClick={async () => {
						const [file] = await window.amll.dialog.openFiles({ multiple: false });
						if (!file) return;
						const data = await window.amll.fs.readBinary(file);
						const isVideo = /\.(mp4|webm|mov)$/i.test(file);
						store.set(musicCoverAtom, URL.createObjectURL(new Blob([data as BlobPart], isVideo ? { type: "video/mp4" } : {})));
						store.set(musicCoverIsVideoAtom, isVideo);
						setOpened(true);
					}}
				>
					{t("page.amll-dev.pickImage", "Bild / Video wählen")}
				</Button>
			</Card>

			<Heading size="4" mt="5">{t("page.amll-dev.rawLines", "Aktuelle Lyrics-Rohdaten")}</Heading>
			<Card mt="2">
				<Flex gap="2" mb="2">
					<Button variant="soft" onClick={() => navigator.clipboard.writeText(JSON.stringify(lines, null, 2)).then(() => toast.success("Kopiert"))}>
						{t("page.amll-dev.copyJson", "Als JSON kopieren")}
					</Button>
					<Button variant="soft" onClick={() => window.amll.win.openDevTools()}>
						DevTools
					</Button>
				</Flex>
				<Code style={{ display: "block", maxHeight: 240, overflow: "auto", whiteSpace: "pre", userSelect: "text" }}>
					{JSON.stringify(lines.slice(0, 20), null, 2)}
				</Code>
			</Card>

			<Heading size="4" mt="5">{t("page.amll-dev.database", "Datenbank")}</Heading>
			<Card mt="2">
				<Flex gap="2" wrap="wrap">
					<Button
						variant="soft"
						onClick={async () => {
							const data = {
								playlists: await db.playlists.toArray().then((ps) => ps.map(({ playlistCover, ...p }) => p)),
								songs: await db.songs.toArray().then((ss) => ss.map(({ cover, ...s }) => s)),
							};
							const bytes = new TextEncoder().encode(JSON.stringify(data, null, 2));
							const saved = await window.amll.dialog.saveFile("verse-bibliothek.json", bytes);
							if (saved) toast.success(saved);
						}}
					>
						{t("page.amll-dev.export", "Bibliothek als JSON exportieren (ohne Cover)")}
					</Button>
					<Button color="red" variant="soft" onClick={() => setConfirm(true)}>
						{t("page.amll-dev.clear", "Gesamte Bibliothek löschen")}
					</Button>
				</Flex>
			</Card>
			<AlertDialog.Root open={confirm} onOpenChange={setConfirm}>
				<AlertDialog.Content maxWidth="420px">
					<AlertDialog.Title>{t("page.amll-dev.clearTitle", "Bibliothek wirklich löschen?")}</AlertDialog.Title>
					<AlertDialog.Description>
						{t("page.amll-dev.clearDesc", "Alle Playlists und Song-Einträge (inkl. bearbeiteter Lyrics) werden entfernt. Deine Audiodateien bleiben unangetastet.")}
					</AlertDialog.Description>
					<Flex gap="3" mt="4" justify="end">
						<AlertDialog.Cancel>
							<Button variant="soft" color="gray">{t("common.dialog.cancel", "Abbrechen")}</Button>
						</AlertDialog.Cancel>
						<AlertDialog.Action>
							<Button
								color="red"
								onClick={async () => {
									await db.playlists.clear();
									await db.songs.clear();
									localStorage.removeItem("amll-clone.playQueue");
									toast.success(t("page.amll-dev.cleared", "Bibliothek gelöscht"));
								}}
							>
								{t("page.amll-dev.clearConfirm", "Löschen")}
							</Button>
						</AlertDialog.Action>
					</Flex>
				</AlertDialog.Content>
			</AlertDialog.Root>
		</PageContainer>
	);
};

export const ErrorPage: FC = () => {
	const { t } = useTranslation();
	const error = useRouteError();
	const navigate = useNavigate();
	const message = isRouteErrorResponse(error)
		? `${error.status} ${error.statusText}`
		: error instanceof Error
			? `${error.message}\n${error.stack ?? ""}`
			: String(error);
	return (
		<PageContainer title={t("error.title", "Ein Fehler ist aufgetreten")}>
			<Text as="p">{t("error.desc0", "Bei der Ausführung ist ein Fehler aufgetreten. Versuche, die Seite neu zu laden. Wenn das Problem bestehen bleibt, melde es bitte.")}</Text>
			<Text as="p" size="2" color="gray">
				{t("error.desc1", "In den DevTools findest du genauere Fehlermeldungen.")}
			</Text>
			<Flex gap="2" my="3">
				<Button onClick={() => navigate("/")}>{t("error.backToMainPage", "Zur Startseite")}</Button>
				<Button variant="soft" onClick={() => location.reload()}>{t("error.reloadPage", "Seite neu laden")}</Button>
				<Button variant="soft" onClick={() => navigator.clipboard.writeText(message)}>{t("error.copyError", "Fehlermeldung kopieren")}</Button>
			</Flex>
			<Card>
				<Text weight="bold">{t("error.errorDetail", "Fehler")}</Text>
				<Code style={{ display: "block", whiteSpace: "pre-wrap", userSelect: "text" }}>{message}</Code>
			</Card>
		</PageContainer>
	);
};
