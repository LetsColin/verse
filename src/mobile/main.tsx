import "@radix-ui/themes/styles.css";
import "react-toastify/dist/ReactToastify.css";
import "@applemusic-like-lyrics/core/style.css";
import "@applemusic-like-lyrics/react-full/style.css";
import "./mobile.css";
import "../i18n.ts";
import { Provider } from "jotai";
import { createRoot } from "react-dom/client";
import { MobileApp } from "./App.tsx";
import { PlayerFavorite } from "./parts.tsx";
import { mobileStore } from "./store.ts";
import { nativeMode } from "./native.ts";
import { player } from "./player.ts";
import * as downloads from "./downloads.ts";

// Herz neben „…“ auf der Lyrics-Seite (Platzhalter per patch-package in react-full)
(globalThis as Record<string, unknown>).__AMLL_FAVORITE_SLOT__ = PlayerFavorite;

// Für Fehlersuche (Safari-Webinspektor): window.__VERSE_M__
(window as unknown as Record<string, unknown>).__VERSE_M__ = { player, store: mobileStore, downloads };

// Offline-Fähigkeit (nur über https bzw. localhost möglich)
if (!nativeMode && "serviceWorker" in navigator && window.isSecureContext) {
	navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("Service Worker", e));
}

createRoot(document.getElementById("root") as HTMLElement).render(
	<Provider store={mobileStore}>
		<MobileApp />
	</Provider>,
);
