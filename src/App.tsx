import { isLyricPageOpenedAtom, musicIdAtom } from "@applemusic-like-lyrics/react-full";
import { Theme } from "@radix-ui/themes";
import classNames from "classnames";
import { useAtomValue, useStore } from "jotai";
import type { TFunction } from "i18next";
import { type FC, lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { createHashRouter, Outlet, RouterProvider, useLocation } from "react-router-dom";
import { ToastContainer, toast } from "react-toastify";
import { NowPlayingBar } from "./components/NowPlayingBar.tsx";
import { Spotlight } from "./components/Spotlight.tsx";
import { DiscordPresence } from "./contexts/DiscordPresence.tsx";
import { PlayTracker } from "./contexts/PlayTracker.tsx";
import { TitleBar } from "./components/TitleBar.tsx";
import { initAutoSync } from "./autosync/state.ts";
import { trackPath } from "./utils/app-switch.ts";
import { FolderWatcher } from "./contexts/FolderWatcher.tsx";
import { syncTTMLDB } from "./components/TTMLImportDialog.tsx";
import { LocalMusicContext } from "./contexts/LocalMusicContext.tsx";
import {
	LyricVisibilityGuard,
	MediaSessionContext,
	StatsComponent,
	TaskbarLyricBridge,
	ThemeManager,
} from "./contexts/SystemContexts.tsx";
import { WSProtocolMusicContext } from "./contexts/WSProtocolMusicContext.tsx";
import { ShortcutContext } from "./contexts/ShortcutContext.tsx";
import { MilestoneWatcher } from "./components/Milestones.tsx";
import { MobileBridge } from "./contexts/MobileBridge.tsx";
import { useCoverColorVars } from "./utils/cover-colors.ts";
import { lyricMaxFpsAtom, setFrameLimit } from "./utils/frame-limit.ts";
import { db } from "./db.ts";
import { ExtensionInjectPoint } from "./extensions/ExtensionInjectPoint.tsx";
import {
	autoUpdateAtom,
	fileAssocEnabledAtom,
	isDarkThemeAtom,
	MusicContextMode,
	musicContextModeAtom,
	showStatJSFrameAtom,
	updateInfoAtom,
	updateRepoAtom,
} from "./states/appAtoms.ts";
import { queueManager } from "./store.ts";
import { guessLyricFormatFromFileName, importFiles, AUDIO_EXTENSIONS } from "./utils/library.ts";
import { checkForUpdate } from "./utils/update.ts";
import { maybeAutoBackup } from "./utils/backup.ts";
import {
	autoCoverEnabledAtom,
	autoCoverProgressAtom,
	isAutoCoverRunning,
	needsCover,
	runAutoCover,
} from "./utils/auto-cover.ts";
import { useLiveQuery } from "dexie-react-hooks";
import { AmllDevPage, ErrorPage } from "./pages/DevPages.tsx";
import { MainPage } from "./pages/MainPage.tsx";

const AMLLWrapper = lazy(() => import("./components/AMLLWrapper.tsx"));
const ExtensionContext = lazy(() => import("./extensions/ExtensionContext.tsx"));
const PlaylistPage = lazy(() => import("./pages/PlaylistPage.tsx"));
const SongPage = lazy(() => import("./pages/SongPage.tsx"));
const SearchPage = lazy(() => import("./pages/SearchPage.tsx"));
const SettingsPage = lazy(() => import("./pages/SettingsPage.tsx"));
const StatsPage = lazy(() => import("./pages/StatsPage.tsx"));
const QuizPage = lazy(() => import("./pages/QuizPage.tsx"));
const SmartPlaylistPage = lazy(() => import("./pages/SmartPlaylistPage.tsx"));
const ArtistPage = lazy(() => import("./pages/CollectionPage.tsx").then((m) => ({ default: m.ArtistPage })));
const AutoSyncPage = lazy(() => import("./pages/AutoSyncPage.tsx"));
const AlbumPage = lazy(() => import("./pages/CollectionPage.tsx").then((m) => ({ default: m.AlbumPage })));
const EraPage = lazy(() => import("./pages/CollectionPage.tsx").then((m) => ({ default: m.EraPage })));
const WSRecvPage = lazy(() => import("./pages/WSPages.tsx").then((m) => ({ default: m.WSRecvPage })));
const WSSendPage = lazy(() => import("./pages/WSPages.tsx").then((m) => ({ default: m.WSSendPage })));

const LYRIC_EXTS = ["ttml", "lrc", "eslrc", "yrc", "qrc", "lys"];

type Store = ReturnType<typeof useStore>;

/** Audiodateien abspielen bzw. eine Lyrics-Datei dem aktuellen Song zuordnen (Drag & Drop, „Öffnen mit Verse“) */
async function openPaths(paths: string[], store: Store, t: TFunction) {
	const ext = (p: string) => p.split(".").pop()?.toLowerCase() ?? "";
	const lyricFile = paths.find((p) => LYRIC_EXTS.includes(ext(p)));
	const audio = paths.filter((p) => AUDIO_EXTENSIONS.includes(ext(p)));
	if (lyricFile && audio.length === 0) {
		const id = store.get(musicIdAtom);
		if (!id || !(await db.songs.get(id))) {
			toast.warn(t("drop.noSong", "Es wird gerade kein lokaler Song abgespielt."));
			return;
		}
		await db.songs.update(id, {
			lyric: await window.amll.fs.readText(lyricFile),
			lyricFormat: guessLyricFormatFromFileName(lyricFile),
		});
		toast.success(t("drop.lyricApplied", "Lyrics für den aktuellen Song übernommen"));
		return;
	}
	if (audio.length === 0) return;
	const res = await importFiles(audio);
	const songs = (await db.songs.bulkGet(res.songIds)).filter((s) => !!s);
	if (songs.length) queueManager.setQueue(songs as never);
	if (res.failed.length) toast.error(t("drop.failed", "{{count}} Datei(en) konnten nicht gelesen werden", { count: res.failed.length }));
}

/** Dateien, mit denen Verse gestartet wurde oder die per „Öffnen mit“ hinzukommen */
const OpenWithContext: FC = () => {
	const { t } = useTranslation();
	const store = useStore();
	useEffect(() => {
		const off = window.amll.app.onOpenFiles((files) => openPaths(files, store, t));
		// kurz warten, bis die Warteschlange wiederhergestellt ist – sonst würde sie den Song überschreiben
		const timer = setTimeout(() => {
			window.amll.app.takeOpenFiles().then((files) => {
				if (files.length) openPaths(files, store, t);
			});
		}, 1200);
		return () => {
			off();
			clearTimeout(timer);
		};
	}, [store, t]);
	return null;
};

/** Audiodateien direkt abspielen / Lyrics-Datei auf den aktuellen Song ziehen */
const DropZone: FC = () => {
	const { t } = useTranslation();
	const store = useStore();
	const [dragging, setDragging] = useState(false);
	useEffect(() => {
		let depth = 0;
		// Auf der Auto-Sync-Seite landen abgelegte Dateien in deren Liste (die Seite kümmert sich selbst darum)
		const onAutoSync = () => window.location.hash.startsWith("#/autosync");
		const onEnter = (e: DragEvent) => {
			if (!e.dataTransfer?.types.includes("Files") || onAutoSync()) return;
			depth++;
			setDragging(true);
		};
		const onLeave = () => {
			depth = Math.max(0, depth - 1);
			if (depth === 0) setDragging(false);
		};
		const onOver = (e: DragEvent) => e.preventDefault();
		const onDrop = async (e: DragEvent) => {
			e.preventDefault();
			depth = 0;
			setDragging(false);
			if (onAutoSync()) return;
			const paths = [...(e.dataTransfer?.files ?? [])].map((f) => window.amll.getPathForFile(f)).filter(Boolean);
			await openPaths(paths, store, t);
		};
		window.addEventListener("dragenter", onEnter);
		window.addEventListener("dragleave", onLeave);
		window.addEventListener("dragover", onOver);
		window.addEventListener("drop", onDrop);
		return () => {
			window.removeEventListener("dragenter", onEnter);
			window.removeEventListener("dragleave", onLeave);
			window.removeEventListener("dragover", onOver);
			window.removeEventListener("drop", onDrop);
		};
	}, [store, t]);
	return dragging ? <div className="drop-hint">{t("drop.hint", "Audio- oder Lyrics-Dateien hier ablegen")}</div> : null;
};

/** Beim Start: TTML DB aktualisieren und optional nach Updates suchen */
const StartupTasks: FC = () => {
	const store = useStore();
	useEffect(() => {
		syncTTMLDB(true);
		// Nach einem Update/Umzug zeigt „Öffnen mit Verse“ evtl. noch auf die alte Programmdatei
		if (store.get(fileAssocEnabledAtom)) {
			window.amll.system.fileAssocStatus().then((st) => {
				if (st.registered && !st.current) window.amll.system.setFileAssoc(true);
			});
		}
		const repo = store.get(updateRepoAtom);
		if (repo && store.get(autoUpdateAtom)) {
			window.amll.app.getVersion().then((v) =>
				checkForUpdate(repo, v)
					.then((info) => store.set(updateInfoAtom, info))
					.catch(() => {}),
			);
		}
	}, [store]);
	return null;
};

/** Automatisches Backup, sobald das eingestellte Intervall abgelaufen ist */
const AutoBackupContext: FC = () => {
	const { t } = useTranslation();
	useEffect(() => {
		const run = () =>
			maybeAutoBackup()
				.then((r) => r && toast.success(t("backup.autoDone", "Automatisches Backup erstellt"), { autoClose: 2500 }))
				.catch((e) => console.warn("Automatisches Backup fehlgeschlagen", e));
		const first = setTimeout(run, 2 * 60 * 1000);
		const timer = setInterval(run, 6 * 60 * 60 * 1000);
		return () => {
			clearTimeout(first);
			clearInterval(timer);
		};
	}, [t]);
	return null;
};

/** Sucht im Hintergrund Cover für alle Songs, die keins haben (auch nach jedem Import) */
const AutoCoverContext: FC = () => {
	const { t } = useTranslation();
	const enabled = useAtomValue(autoCoverEnabledAtom);
	const running = useAtomValue(autoCoverProgressAtom).running;
	const songCount = useLiveQuery(() => db.songs.count(), []);
	const progress = useAtomValue(autoCoverProgressAtom);

	useEffect(() => {
		if (!enabled || running || !songCount) return;
		const timer = setTimeout(async () => {
			if (isAutoCoverRunning()) return;
			const missing = await db.songs.filter(needsCover).count();
			if (missing === 0) return;
			const r = await runAutoCover("missing");
			const parts = [
				r.found && t("autoCover.summary.found", "{{count}} gefunden", { count: r.found }),
				r.artist && t("autoCover.summary.artist", "{{count}} Künstlerfotos", { count: r.artist }),
				r.generated && t("autoCover.summary.generated", "{{count}} erzeugt", { count: r.generated }),
			].filter(Boolean);
			if (parts.length) {
				const render = t("autoCover.summary.done", "Cover ergänzt: {{parts}}", { parts: parts.join(" · ") });
				if (toast.isActive("auto-cover")) {
					toast.update("auto-cover", { render, type: "success", isLoading: false, autoClose: 4000 });
				} else {
					toast.success(render);
				}
			} else {
				toast.dismiss("auto-cover");
			}
		}, 2500);
		return () => clearTimeout(timer);
	}, [enabled, running, songCount, t]);

	// Fortschritt bei größeren Durchläufen als dezente Meldung oben rechts
	useEffect(() => {
		if (!progress.running || progress.total < 3) return;
		const text = t("autoCover.progress", "Suche fehlende Cover … {{done}} / {{total}}", { ...progress });
		if (toast.isActive("auto-cover")) toast.update("auto-cover", { render: text });
		else toast.loading(text, { toastId: "auto-cover" });
	}, [progress, t]);

	return null;
};

const RootLayout: FC = () => {
	useEffect(() => initAutoSync(), []);
	const location = useLocation();
	trackPath(location.pathname);
	const lyricOpened = useAtomValue(isLyricPageOpenedAtom);
	const mode = useAtomValue(musicContextModeAtom);
	const showStats = useAtomValue(showStatJSFrameAtom);
	const isDark = useAtomValue(isDarkThemeAtom);
	const coverVars = useCoverColorVars(isDark);
	const maxFps = useAtomValue(lyricMaxFpsAtom);
	useEffect(() => setFrameLimit(maxFps), [maxFps]);

	return (
		<Theme
			appearance={isDark ? "dark" : "light"}
			accentColor="crimson"
			panelBackground="solid"
			hasBackground={false}
			style={coverVars}
			data-cover-colors={coverVars ? "" : undefined}
		>
			<div className="cover-glow" />
			{mode === MusicContextMode.Local && <LocalMusicContext key="local" />}
			{mode === MusicContextMode.Local && <PlayTracker />}
			{mode === MusicContextMode.WSProtocol && <WSProtocolMusicContext key="ws" />}
			<LyricVisibilityGuard />
			<MediaSessionContext />
			<ShortcutContext />
			<OpenWithContext />
			<MilestoneWatcher />
			<MobileBridge />
			<FolderWatcher />
			<ThemeManager />
			<TaskbarLyricBridge />
			<StartupTasks />
			<AutoCoverContext />
			<AutoBackupContext />
			<DiscordPresence />
			{showStats && <StatsComponent />}
			<Suspense>
				<ExtensionContext />
			</Suspense>
			<ExtensionInjectPoint injectPointName="context" hideErrorCallout />
			<TitleBar />
			<div className={classNames("app-body", lyricOpened && "amll-opened")}>
				<Suspense>
					<Outlet />
				</Suspense>
			</div>
			<NowPlayingBar />
			<Spotlight />
			<DropZone />
			<Suspense>
				<AMLLWrapper />
			</Suspense>
			<ToastContainer
				theme={isDark ? "dark" : "light"}
				position="top-right"
				autoClose={2500}
				hideProgressBar
				newestOnTop
				closeOnClick
				pauseOnFocusLoss={false}
				className="amll-toasts"
			/>
		</Theme>
	);
};

const router = createHashRouter([
	{
		path: "/",
		element: <RootLayout />,
		errorElement: <ErrorPage />,
		children: [
			{ index: true, element: <MainPage />, errorElement: <ErrorPage /> },
			{ path: "settings", element: <SettingsPage />, errorElement: <ErrorPage /> },
			{ path: "search", element: <SearchPage />, errorElement: <ErrorPage /> },
			{ path: "playlist/:id", element: <PlaylistPage />, errorElement: <ErrorPage /> },
			{ path: "song/:id", element: <SongPage />, errorElement: <ErrorPage /> },
			{ path: "stats", element: <StatsPage />, errorElement: <ErrorPage /> },
			{ path: "quiz", element: <QuizPage />, errorElement: <ErrorPage /> },
			{ path: "smart/:kind", element: <SmartPlaylistPage />, errorElement: <ErrorPage /> },
			{ path: "artist/:name", element: <ArtistPage />, errorElement: <ErrorPage /> },
			{ path: "album/:name", element: <AlbumPage />, errorElement: <ErrorPage /> },
			{ path: "era/:name", element: <EraPage />, errorElement: <ErrorPage /> },
			{ path: "autosync", element: <AutoSyncPage />, errorElement: <ErrorPage /> },
			{ path: "amll-dev", element: <AmllDevPage />, errorElement: <ErrorPage /> },
			{ path: "ws/recv", element: <WSRecvPage />, errorElement: <ErrorPage /> },
			{ path: "ws/send", element: <WSSendPage />, errorElement: <ErrorPage /> },
		],
	},
]);

export const App: FC = () => <RouterProvider router={router} />;
