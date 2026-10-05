import { isLyricPageOpenedAtom } from "@applemusic-like-lyrics/react-full";
import { StatusBar, Style } from "@capacitor/status-bar";
import { Theme } from "@radix-ui/themes";
import classNames from "classnames";
import { useAtomValue } from "jotai";
import { type FC, useEffect, useState } from "react";
import { cssTransition, ToastContainer } from "react-toastify";
import { useCoverColorVars } from "../utils/cover-colors.ts";
import { setFrameLimit } from "../utils/frame-limit.ts";
import { pair, pairTokenFromHash } from "./api.ts";
import { initCommands } from "./commands.ts";
import { initNativeConnection, loadNativeServer } from "./connection.ts";
import { refreshDownloaded } from "./downloads.ts";
import { ciConfig, initNativeFiles, isRealApp, nativeMode } from "./native.ts";
import { handoffEnabledAtom } from "./features.ts";
import { navDirAtom, selectTab, stacksAtom, type Tab, tabAtom, type View } from "./nav.ts";
import { Icon, MiniPlayer, PlayerOverlay, QueueSheet, SongMenu } from "./parts.tsx";
import { loadSongOfDay, refreshPcNow } from "./pcdata.ts";
import { currentSongAtom, player } from "./player.ts";
import {
	connectEvents,
	connectionAtom,
	libraryAtom,
	loadCachedLibrary,
	loadLibrary,
	mobileStore,
	restoreNativeSettings,
	serverNameAtom,
	smoothAnimationsAtom,
} from "./store.ts";
import { heroTopAtom, useDarkMode } from "./ui.tsx";
import { DownloadsView, HomeView, PairView, SearchView, SettingsView, SongListView, WelcomeName } from "./views.tsx";
import { EqualizerView, QuizView, RecapView } from "./views2.tsx";
import { AutoSyncView } from "./views3.tsx";
import { loadAutoSyncState } from "./autosync.ts";

/** Hinweise gleiten wie iOS-Mitteilungen von oben herein */
const iosBanner = cssTransition({ enter: "m-toast-in", exit: "m-toast-out", collapseDuration: 260 });

const TABS: { id: Tab; icon: string; label: string }[] = [
	{ id: "home", icon: "home", label: "Start" },
	{ id: "search", icon: "search", label: "Suchen" },
	{ id: "downloads", icon: "download", label: "Downloads" },
	{ id: "settings", icon: "settings", label: "Einstellungen" },
];

/** Native App: gespeicherten Stand zeigen, dann den PC suchen */
async function bootNative() {
	await initNativeFiles();
	await restoreNativeSettings();
	await loadNativeServer();
	await loadCachedLibrary();
	await refreshDownloaded().catch(() => {});
	loadAutoSyncState();
	await player.restore();
	initCommands();
	await initNativeConnection();
	player.collectPlays?.();
	if (ciConfig) import("./ci-test.ts").then((m) => m.runCiTest(ciConfig!.server, ciConfig!.token));
}

/** Start: koppeln (falls nötig), gespeicherte Bibliothek zeigen, mit dem PC verbinden */
async function boot() {
	if (nativeMode) return bootNative();
	await loadCachedLibrary();
	const token = pairTokenFromHash();
	if (token) {
		try {
			const r = await pair({ token });
			mobileStore.set(serverNameAtom, r.name);
			// Im Safari den Link stehen lassen: „Zum Home-Bildschirm“ übernimmt ihn, die installierte App koppelt sich dann selbst
			const standalone = (navigator as Navigator & { standalone?: boolean }).standalone || matchMedia("(display-mode: standalone)").matches;
			if (standalone) history.replaceState(null, "", "/");
		} catch {}
	}
	await loadLibrary();
	loadAutoSyncState();
	await player.restore();
	refreshDownloaded();
	if (mobileStore.get(connectionAtom) !== "unpaired") connectEvents();
	try {
		const hello = await fetch("/api/hello", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null));
		if (hello?.name) mobileStore.set(serverNameAtom, hello.name);
	} catch {}
}

export const MobileApp: FC = () => {
	const dark = useDarkMode();
	const conn = useAtomValue(connectionAtom);
	const lib = useAtomValue(libraryAtom);
	const tab = useAtomValue(tabAtom);
	const stacks = useAtomValue(stacksAtom);
	const current = useAtomValue(currentSongAtom);
	const smooth = useAtomValue(smoothAnimationsAtom);
	const coverVars = useCoverColorVars(dark);
	const lyricsOpen = useAtomValue(isLyricPageOpenedAtom);
	const heroTop = useAtomValue(heroTopAtom);

	useEffect(() => {
		boot();
	}, []);
	useEffect(() => setFrameLimit(smooth ? 120 : 60), [smooth]);
	// Uhrzeit/Akku oben: hell auf dunklem Grund (dunkles Design oder Lyrics-Seite)
	useEffect(() => {
		if (isRealApp) StatusBar.setStyle({ style: dark || lyricsOpen || heroTop ? Style.Dark : Style.Light }).catch(() => {});
	}, [dark, lyricsOpen, heroTop]);
	// neue Bibliothek → Infos der Songs in der Warteschlange aktualisieren
	useEffect(() => player.refreshSongs(), [lib]);

	const handoff = useAtomValue(handoffEnabledAtom);
	const navDir = useAtomValue(navDirAtom);

	// Song des Tages und „Am PC läuft gerade …“ aktuell halten
	useEffect(() => {
		if (conn === "online") loadSongOfDay();
	}, [conn]);
	useEffect(() => {
		if (!handoff || conn !== "online") return;
		refreshPcNow();
		const timer = setInterval(() => document.visibilityState === "visible" && refreshPcNow(), 20000);
		const onVis = () => document.visibilityState === "visible" && refreshPcNow();
		document.addEventListener("visibilitychange", onVis);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", onVis);
		};
	}, [handoff, conn]);

	const stack = stacks[tab];
	const top = stack[stack.length - 1];
	const page = top ? renderView(top) : tab === "home" ? <HomeView /> : tab === "search" ? <SearchView /> : tab === "downloads" ? <DownloadsView /> : <SettingsView />;
	const pageKey = `${tab}:${top ? JSON.stringify(top) : "root"}:${stack.length}`;
	const tabIndex = TABS.findIndex((t) => t.id === tab);

	return (
		<Theme appearance={dark ? "dark" : "light"} accentColor="crimson" panelBackground="solid" style={coverVars} hasBackground={false}>
			<div className={classNames("m-app", current && "has-mini")}>
				{conn === "unpaired" && !lib ? (
					<PairView
						onPaired={() => {
							loadLibrary().then(() => {
								player.restore();
								connectEvents();
							});
						}}
					/>
				) : (
					<>
						<div className="m-ambient" />
						<div className="m-content">
							<main className="m-scroll">
								<div key={pageKey} className={classNames("m-page", `m-anim-${navDir}`)}>
									{page}
								</div>
							</main>
						</div>
						<MiniPlayer />
						<nav className="m-tabbar">
							<div className="m-tab-indicator" style={{ transform: `translateX(${tabIndex * 100}%)` }} />
							{TABS.map((t) => (
								<button type="button" key={t.id} className={classNames(tab === t.id && "active")} onClick={() => selectTab(t.id)}>
									<Icon name={t.id === "home" && tab === "home" ? "homeFill" : t.icon} size={23} stroke={tab === t.id ? 2.3 : 2} />
									<span>{t.label}</span>
								</button>
							))}
						</nav>
					</>
				)}
				{conn !== "unpaired" && lib && <WelcomeName />}
				<PlayerOverlay />
				<SongMenu />
				<QueueSheet />
				<ToastContainer
					theme={dark ? "dark" : "light"}
					position="top-center"
					autoClose={1800}
					hideProgressBar
					pauseOnHover={false}
					pauseOnFocusLoss={false}
					closeOnClick
					closeButton={false}
					icon={false}
					newestOnTop
					limit={2}
					draggable
					draggableDirection="y"
					draggablePercent={30}
					transition={iosBanner}
					className="m-toasts"
				/>
			</div>
		</Theme>
	);
};

function renderView(view: View) {
	if (view.kind === "recap") return <RecapView />;
	if (view.kind === "quiz") return <QuizView />;
	if (view.kind === "equalizer") return <EqualizerView />;
	if (view.kind === "autosync") return <AutoSyncView />;
	return <SongListView view={view} />;
}
