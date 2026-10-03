import "@radix-ui/themes/styles.css";
import "react-toastify/dist/ReactToastify.css";
import "./styles.css";
import "./i18n.ts";
import { Theme } from "@radix-ui/themes";
import { Provider, useAtomValue } from "jotai";
import { type FC, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { ToastContainer } from "react-toastify";
import { isDarkThemeAtom } from "./states/appAtoms.ts";
import { ThemeManager } from "./contexts/SystemContexts.tsx";
import { appStore, queueManager } from "./store.ts";
import { db } from "./db.ts";
import * as library from "./utils/library.ts";
import { audioEngine } from "./audio/engine.ts";
import * as amllStates from "@applemusic-like-lyrics/react-full";
import { parseLyric } from "./utils/lyric.ts";
import { LyricPageFavorite } from "./components/Favorite.tsx";
import * as backup from "./utils/backup.ts";

// Herz-Button neben „…“ auf der Lyrics-Seite (Platzhalter per patch-package in react-full)
(globalThis as Record<string, unknown>).__AMLL_FAVORITE_SLOT__ = LyricPageFavorite;

// Für DevTools und Erweiterungs-Entwicklung: window.__AMLL_DEBUG__
(window as unknown as Record<string, unknown>).__AMLL_DEBUG__ = { appStore, queueManager, db, library, audioEngine, amllStates, parseLyric, backup };

const App = lazy(() => import("./App.tsx").then((m) => ({ default: m.App })));
const TaskbarLyricApp = lazy(() => import("./windows/TaskbarLyricApp.tsx").then((m) => ({ default: m.TaskbarLyricApp })));
const ScreenshotApp = lazy(() => import("./windows/ScreenshotApp.tsx").then((m) => ({ default: m.ScreenshotApp })));
const ExtensionWindowApp = lazy(() => import("./windows/ExtensionWindowApp.tsx").then((m) => ({ default: m.ExtensionWindowApp })));

/** Rahmen für Nebenfenster (Screenshot, Erweiterungen) mit Design-Einstellungen */
const SubWindow: FC<{ children: React.ReactNode }> = ({ children }) => {
	const isDark = useAtomValue(isDarkThemeAtom);
	return (
		<Theme appearance={isDark ? "dark" : "light"} accentColor="crimson">
			<ThemeManager />
			{children}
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

const route = location.hash.replace(/^#/, "").split("?")[0];

let root: React.ReactNode;
if (route.startsWith("/taskbar-lyric")) {
	root = <TaskbarLyricApp />;
} else if (route.startsWith("/screenshot")) {
	root = (
		<SubWindow>
			<ScreenshotApp />
		</SubWindow>
	);
} else if (route.startsWith("/extension-window")) {
	root = (
		<SubWindow>
			<ExtensionWindowApp />
		</SubWindow>
	);
} else {
	root = <App />;
}

createRoot(document.getElementById("root") as HTMLElement).render(
	<>
		<Provider store={appStore}>
			<Suspense>{root}</Suspense>
		</Provider>
	</>,
);
