import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import i18n from "../i18n.ts";
import type { Song } from "../db.ts";
import type { AudioQualityInfo } from "../global";

export enum DarkMode {
	Auto = "auto",
	Light = "light",
	Dark = "dark",
}

export enum MusicContextMode {
	Local = "local",
	WSProtocol = "ws-protocol",
}

export enum BottomLyricDisplayMode {
	None = "none",
	OnlyLyricAuthors = "only-lyric-authors",
	OnlySongWriters = "only-song-writers",
	PreferLyricAuthors = "prefer-lyric-authors",
	PreferSongWriters = "prefer-song-writers",
}

const opts = { getOnInit: true } as const;
const stored = <T>(key: string, init: T) =>
	atomWithStorage<T>(`amll-clone.${key}`, init, undefined, opts);

export const darkModeAtom = stored<DarkMode>("darkMode", DarkMode.Auto);
export const autoDarkModeAtom = atom(true);
export const isDarkThemeAtom = atom((get) =>
	get(darkModeAtom) === DarkMode.Auto ? get(autoDarkModeAtom) : get(darkModeAtom) === DarkMode.Dark,
);

export const musicContextModeAtom = atom<MusicContextMode>(MusicContextMode.Local);
export const advanceLyricDynamicLyricTimeAtom = stored("advanceLyricTiming", false);

const enableMediaControlsInternal = stored("enableMediaControls", true);
export const enableMediaControlsAtom = atom(
	(get) => get(enableMediaControlsInternal),
	(_get, set, v: boolean) => set(enableMediaControlsInternal, v),
);

const alwaysOnTopInternal = stored("alwaysOnTop", false);
export const enableAlwaysOnTopAtom = atom(
	(get) => get(alwaysOnTopInternal),
	(_get, set, v: boolean) => {
		set(alwaysOnTopInternal, v);
		window.amll.win.setAlwaysOnTop(v);
	},
);

export const wsProtocolListenAddrAtom = stored("wsProtocolListenAddr", "localhost:11444");
function wsAccessToken() {
	const key = "amll-clone.wsAccessToken";
	try {
		const current = JSON.parse(localStorage.getItem(key) ?? "null");
		if (typeof current === "string" && /^[a-f0-9]{48}$/.test(current)) return current;
	} catch { /* Neuer Schlüssel bei fehlenden/ungültigen Einstellungen. */ }
	const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
	localStorage.setItem(key, JSON.stringify(token));
	return token;
}
export const wsProtocolAccessTokenAtom = stored("wsAccessToken", wsAccessToken());
export const wsProtocolConnectedAddrsAtom = atom(new Set<string>());
export const showStatJSFrameAtom = stored("showStatJSFrame", false);
export const hideNowPlayingBarAtom = atom(false);
export const playlistCardOpenedAtom = atom(false);
export const recordPanelOpenedAtom = atom(false);
export const audioQualityDialogOpenedAtom = atom(false);
/** Warteschlange auf der Lyrics-Seite (über den Listen-Button unten rechts) */
export const lyricQueueOpenedAtom = atom(false);
/** Maus über dem Cover in der Wiedergabeleiste → Lyrics-Seite schon im Hintergrund vorbereiten */
export const lyricPageWarmAtom = atom(false);
/** Spotlight-Suche (Strg+K) geöffnet */
export const spotlightOpenAtom = atom(false);
/** Mauszeiger auf der Lyrics-Seite nach kurzer Inaktivität ausblenden */
export const autoHideCursorAtom = stored("autoHideCursor", false);
/** Ob der Nutzer die Lyrics ausgeblendet hat (gilt nur für Songs, die Lyrics haben) */
export const userHideLyricAtom = stored("userHideLyric", false);

/** „Öffnen mit Verse“ ist eingerichtet – beim Start wird der Pfad zur Programmdatei aktuell gehalten */
export const fileAssocEnabledAtom = stored("fileAssoc", false);

export const enableTaskbarLyricAtom = stored("enableTaskbarLyric", false);
export const taskbarLyricThemeSettingAtom = stored<"auto" | "light" | "dark">("taskbarLyricTheme", "auto");
export const taskbarLyricAlignSettingAtom = stored<"auto" | "left" | "right">("taskbarLyricAlign", "auto");
export const taskbarLyricModeSettingAtom = stored<"auto" | "single" | "double">("taskbarLyricMode", "auto");

export const bottomLyricDisplayModeAtom = stored<BottomLyricDisplayMode>(
	"bottomLyricDisplayMode",
	BottomLyricDisplayMode.PreferSongWriters,
);
export const currentLyricAuthorsAtom = atom<string[]>([]);
export const currentSongWritersAtom = atom<string[]>([]);

/** Ausgewähltes Audio-Ausgabegerät (leer = Standard) */
export const audioOutputDeviceAtom = stored("audioOutputDevice", "");
/** Rohe Codec-Infos der aktuell geladenen Datei */
export const currentAudioInfoAtom = atom<AudioQualityInfo | null>(null);

// Update-Prüfung über GitHub Releases (optional, eigenes Repository)
export const updateRepoAtom = stored("updateRepo", "");
export const autoUpdateAtom = stored("autoUpdate", true);
export interface UpdateInfo {
	version: string;
	url: string;
	notes: string;
}
export const updateInfoAtom = atom<UpdateInfo | false>(false);
export const isCheckingUpdateAtom = atom(false);

// Wiedergabe-Warteschlange (wird vom PlayQueueManager gepflegt)
export const queuePlaylistAtom = atom<Song[]>([]);
export const queueCurrentIndexAtom = atom(-1);
export const queuePlaylistIdAtom = atom<number | null>(null);
export const queueCurrentSongAtom = atom((get) => get(queuePlaylistAtom)[get(queueCurrentIndexAtom)] ?? null);

// Sprache
const languageBaseAtom = atom(i18n.language);
export const languageAtom = atom(
	(get) => get(languageBaseAtom),
	(_get, set, lng: string) => {
		i18n.changeLanguage(lng).then(() => {
			set(languageBaseAtom, lng);
			try {
				localStorage.setItem("amll-clone.language", lng);
			} catch {}
		});
	},
);

// Bildschirmfoto-Werkzeug
export const screenshotResizeAtom = stored("screenshot.resize", false);
export const screenshotWidthAtom = stored("screenshot.width", 1920);
export const screenshotHeightAtom = stored("screenshot.height", 1080);
export const screenshotRecoverAtom = stored("screenshot.recover", true);
