import { HamburgerMenuIcon, MagnifyingGlassIcon } from "@radix-ui/react-icons";
import { Badge, Box, Button, DropdownMenu, Flex, IconButton, Kbd, Spinner, Text } from "@radix-ui/themes";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useLiveQuery } from "dexie-react-hooks";
import { useAtomValue, useSetAtom } from "jotai";
import { type FC, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { NewPlaylistButton, PlaylistCard } from "../components/LibraryParts.tsx";
import { db } from "../db.ts";
import { ExtensionInjectPoint } from "../extensions/ExtensionInjectPoint.tsx";
import { spotlightOpenAtom, updateInfoAtom } from "../states/appAtoms.ts";
import { SmartCover, useSmartName } from "./SmartPlaylistPage.tsx";
import { SMART_KINDS } from "../utils/stats.ts";
import { SongOfTheDay } from "../components/SongOfTheDay.tsx";
import { quizTileEnabledAtom } from "../utils/quiz.ts";
import { formatCombo, getBinding, localShortcutsEnabledAtom, shortcutOverridesAtom } from "../utils/shortcuts.ts";

/** „Für dich“: intelligente Playlists + Rückblick */
const ForYouRow: FC = () => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const smartName = useSmartName();
	const songCount = useLiveQuery(() => db.songs.count(), []);
	const quizTile = useAtomValue(quizTileEnabledAtom);
	if (!songCount) return null;
	return (
		<Box mb="4">
			<Text as="div" size="5" weight="bold" mb="2">
				{t("page.main.forYou", "Für dich")}
			</Text>
			<Flex gap="4" style={{ overflowX: "auto", paddingBottom: 6 }}>
				<button type="button" className="smart-tile" onClick={() => navigate("/stats")}>
					<div
						style={{
							width: 130,
							aspectRatio: "1",
							borderRadius: 12,
							background: "linear-gradient(135deg, #1f1c2c, #fa2d48)",
							display: "flex",
							alignItems: "flex-end",
							gap: 6,
							padding: "26px 22px",
							boxShadow: "0 2px 10px rgba(0,0,0,0.15)",
						}}
					>
						{[38, 62, 46, 80, 58].map((h, i) => (
							<div key={i} style={{ flex: 1, height: `${h}%`, background: "rgba(255,255,255,0.9)", borderRadius: "4px 4px 0 0" }} />
						))}
					</div>
					<Text as="div" size="2" weight="bold" mt="2">
						{t("stats.title", "Dein Rückblick")}
					</Text>
				</button>
				{quizTile && (
					<button type="button" className="smart-tile" onClick={() => navigate("/quiz")}>
						<div className="quiz-tile">
							<span className="q">?</span>
							<span className="notes">♪ ♫</span>
						</div>
						<Text as="div" size="2" weight="bold" mt="2">
							{t("quiz.title", "Song-Quiz")}
						</Text>
					</button>
				)}
				{SMART_KINDS.map((kind) => (
					<button type="button" key={kind} className="smart-tile" onClick={() => navigate(`/smart/${kind}`)}>
						<SmartCover kind={kind} size={130} />
						<Text as="div" size="2" weight="bold" mt="2">
							{smartName(kind)}
						</Text>
					</button>
				))}
			</Flex>
		</Box>
	);
};

export const MainPage: FC = () => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const playlists = useLiveQuery(() => db.playlists.orderBy("createTime").toArray(), []);
	const updateInfo = useAtomValue(updateInfoAtom);
	const setSpotlight = useSetAtom(spotlightOpenAtom);
	const { i18n } = useTranslation();
	const shortcutsOn = useAtomValue(localShortcutsEnabledAtom);
	const spotlightKey = formatCombo(getBinding(useAtomValue(shortcutOverridesAtom), "spotlight", "local"), i18n.language).join(" ");
	const parentRef = useRef<HTMLDivElement>(null);
	const virtualizer = useVirtualizer({
		count: playlists?.length ?? 0,
		getScrollElement: () => parentRef.current,
		estimateSize: () => 105,
		overscan: 5,
	});

	return (
		<div className="page-scroll" ref={parentRef}>
			<div className="page-container">
				<Flex align="center" wrap="wrap" mt="5" mb="3" gap="2">
					<Text size="8" weight="bold" style={{ flex: 1 }}>
						Verse
						{updateInfo && (
							<Badge ml="2" radius="full" color="indigo" style={{ cursor: "pointer", verticalAlign: "middle" }} onClick={() => navigate("/settings#about")}>
								{t("page.main.updateAvailableTag", "Update verfügbar")}
							</Badge>
						)}
					</Text>
					<Flex gap="2" wrap="wrap">
						<ExtensionInjectPoint injectPointName="page.main.sidebar.before" />
						<Button variant="soft" onClick={() => setSpotlight(true)}>
							<MagnifyingGlassIcon />
							{t("page.main.search", "Suchen")}
							{shortcutsOn && spotlightKey && <Kbd size="1">{spotlightKey}</Kbd>}
						</Button>
						<NewPlaylistButton />
						<DropdownMenu.Root>
							<DropdownMenu.Trigger>
								<IconButton variant="soft">
									<HamburgerMenuIcon />
								</IconButton>
							</DropdownMenu.Trigger>
							<DropdownMenu.Content>
								<ExtensionInjectPoint injectPointName="page.main.menu.top" />
								<DropdownMenu.Sub>
									<DropdownMenu.SubTrigger>{t("page.main.menu.enterWSProtocolMode", "WS-Protokoll-Modus starten")}</DropdownMenu.SubTrigger>
									<DropdownMenu.SubContent>
										<DropdownMenu.Item onClick={() => navigate("/ws/recv")}>
											{t("page.main.menu.asWSProtocolReceiver", "Als WS-Protokoll-Empfänger")}
										</DropdownMenu.Item>
										<DropdownMenu.Item onClick={() => navigate("/ws/send")}>
											{t("page.main.menu.asWSProtocolSender", "Als WS-Protokoll-Sender")}
										</DropdownMenu.Item>
									</DropdownMenu.SubContent>
								</DropdownMenu.Sub>
								<DropdownMenu.Item onClick={() => navigate("/settings")}>{t("page.main.menu.settings", "Einstellungen")}</DropdownMenu.Item>
								<ExtensionInjectPoint injectPointName="page.main.menu.bottom" />
							</DropdownMenu.Content>
						</DropdownMenu.Root>
						<ExtensionInjectPoint injectPointName="page.main.sidebar.after" />
					</Flex>
				</Flex>
				<ExtensionInjectPoint injectPointName="page.main.top" />
				<SongOfTheDay />
				<ForYouRow />
				{!!playlists?.length && (
					<Text as="div" size="5" weight="bold" mb="1">
						{t("page.main.playlists", "Playlists")}
					</Text>
				)}
				{playlists === undefined ? (
					<Flex direction="column" gap="2" justify="center" align="center" height="60vh">
						<Spinner size="3" />
						{t("page.main.loadingPlaylist", "Playlists werden geladen")}
					</Flex>
				) : playlists.length === 0 ? (
					<Text as="div" align="center" mt="9" color="gray">
						{t("page.main.noPlaylistTip", "Hier ist noch nichts – erstelle doch eine Playlist!")}
					</Text>
				) : (
					<div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
						{virtualizer.getVirtualItems().map((item) => (
							<div
								key={item.key}
								style={{
									position: "absolute",
									top: 0,
									left: 0,
									width: "100%",
									height: item.size,
									padding: "4px 0",
									transform: `translateY(${item.start}px)`,
								}}
							>
								<PlaylistCard playlist={playlists[item.index]} />
							</div>
						))}
					</div>
				)}
				<ExtensionInjectPoint injectPointName="page.main.bottom" />
			</div>
		</div>
	);
};

export default MainPage;
