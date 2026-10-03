import { isLyricPageOpenedAtom } from "@applemusic-like-lyrics/react-full";
import { StatusBar, Style } from "@capacitor/status-bar";
import { Theme } from "@radix-ui/themes";
import classNames from "classnames";
import { useAtomValue } from "jotai";
import { type FC, useEffect, useState } from "react";
import { ToastContainer } from "react-toastify";
import { useCoverColorVars } from "../utils/cover-colors.ts";
import { setFrameLimit } from "../utils/frame-limit.ts";
import { pair, pairTokenFromHash } from "./api.ts";
import { initNativeConnection, loadNativeServer } from "./connection.ts";
import { refreshDownloaded } from "./downloads.ts";
import { ciConfig, initNativeFiles, isRealApp, nativeMode } from "./native.ts";
import { selectTab, stacksAtom, type Tab, tabAtom } from "./nav.ts";
import { Icon, MiniPlayer, PlayerOverlay, QueueSheet, SongMenu } from "./parts.tsx";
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
import { DownloadsView, HomeView, PairView, SearchView, SettingsView, SongListView } from "./views.tsx";

function useDarkMode() {
	const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
	useEffect(() => {
		const mq = matchMedia("(prefers-color-scheme: dark)");
		const on = () => setDark(mq.matches);
		mq.addEventListener("change", on);
		return () => mq.removeEventListener("change", on);
	}, []);
	return dark;
}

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
	await player.restore();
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

	useEffect(() => {
		boot();
	}, []);
	useEffect(() => setFrameLimit(smooth ? 120 : 60), [smooth]);
	// Uhrzeit/Akku oben: hell auf dunklem Grund (dunkles Design oder Lyrics-Seite)
	useEffect(() => {
		if (isRealApp) StatusBar.setStyle({ style: dark || lyricsOpen ? Style.Dark : Style.Light }).catch(() => {});
	}, [dark, lyricsOpen]);
	// neue Bibliothek → Infos der Songs in der Warteschlange aktualisieren
	useEffect(() => player.refreshSongs(), [lib]);

	const top = stacks[tab][stacks[tab].length - 1];
	let page: React.ReactNode;
	if (top) page = <SongListView key={JSON.stringify(top)} view={top} />;
	else if (tab === "home") page = <HomeView />;
	else if (tab === "search") page = <SearchView />;
	else if (tab === "downloads") page = <DownloadsView />;
	else page = <SettingsView />;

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
						<main className="m-scroll">{page}</main>
						<MiniPlayer />
						<nav className="m-tabbar">
							{TABS.map((t) => (
								<button type="button" key={t.id} className={classNames(tab === t.id && "active")} onClick={() => selectTab(t.id)}>
									<Icon name={t.icon} size={24} />
									<span>{t.label}</span>
								</button>
							))}
						</nav>
					</>
				)}
				<PlayerOverlay />
				<SongMenu />
				<QueueSheet />
				<ToastContainer theme={dark ? "dark" : "light"} position="top-center" autoClose={2200} hideProgressBar closeOnClick className="m-toasts" />
			</div>
		</Theme>
	);
};
