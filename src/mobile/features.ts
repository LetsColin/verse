import { atomWithStorage } from "jotai/utils";
import { EQ_PRESETS } from "../audio/eq-presets.ts";

/** Schalter der iPhone-App (Einstellungen → Funktionen / Klang) */
const opts = { getOnInit: true } as const;
const flag = (key: string, init = true) => atomWithStorage(`verse-m.${key}`, init, undefined, opts);

/** Name für die Begrüßung (null = noch nicht gefragt, "" = übersprungen) */
export const userNameAtom = atomWithStorage<string | null>("verse-m.name", null, undefined, opts);

/** Versionen (OG, V2, Snippet …) in Listen zusammenfassen */
export const groupVersionsAtom = flag("groupVersions");
/** Ära & Leak-Infos anzeigen */
export const eraInfoAtom = flag("eraInfo");

/** Song in Listen wischen: rechts = als Nächstes, links = Warteschlange */
export const swipeGesturesAtom = flag("swipe");
/** Leichtes Vibrieren bei Aktionen */
export const hapticsAtom = flag("haptics");
export const songOfDayEnabledAtom = flag("songOfDay");
export const recapEnabledAtom = flag("recap");
export const quizEnabledAtom = flag("quiz");
/** Hinweis „Am PC läuft gerade …“ auf der Startseite */
export const handoffEnabledAtom = flag("handoff");
/** Live-Aktivität auf dem Sperrbildschirm (mit aktueller Lyrics-Zeile) */
export const liveActivityEnabledAtom = flag("liveActivity");
export const liveActivityLyricsAtom = flag("liveActivityLyrics");
/** Pegel in der Live-Aktivität bewegt sich zur Musik */
export const liveActivityLevelsAtom = flag("liveActivityLevels");
/** Player: großes Cover über den ganzen Bildschirm (wie Apple Music) */
export const immersiveCoverAtom = flag("immersiveCover");
/** Lyrics-Ansicht: Cover als Hintergrund */
export const lyricsCoverBgAtom = flag("lyricsCoverBg");

/** Auto-Sync auf dem iPhone: Lyrics Wort für Wort selbst erzeugen (Spracherkennung auf dem Apple-Chip) */
export const autoSyncEnabledAtom = flag("autoSync");
export interface AutoSyncPrefs {
	/** Sprache des Gesangs für die Spracherkennung */
	lang: "en-US" | "de-DE";
	/** Nur auf dem iPhone erkennen (kein Apple-Server) */
	onDeviceOnly: boolean;
	/** Songtext online suchen (LRCLIB), wenn der Song noch keine Lyrics hat */
	online: boolean;
	/** Ergebnis auch an Verse am PC senden */
	sendToPc: boolean;
}
export const autoSyncPrefsAtom = atomWithStorage<AutoSyncPrefs>(
	"verse-m.autoSyncPrefs",
	{ lang: "en-US", onDeviceOnly: true, online: true, sendToPc: true },
	undefined,
	opts,
);

export interface MobileEq {
	enabled: boolean;
	preset: string;
	preamp: number;
	gains: number[];
}
export const eqAtom = atomWithStorage<MobileEq>(
	"verse-m.eq",
	{ enabled: false, preset: "flat", preamp: 0, gains: EQ_PRESETS[0].gains },
	undefined,
	opts,
);
/** Überblenden in Sekunden (0 = aus, Songs gehen nahtlos ineinander über) */
export const crossfadeAtom = atomWithStorage("verse-m.crossfade", 0, undefined, opts);

export const FEATURE_ATOMS = [
	["name", userNameAtom],
	["groupVersions", groupVersionsAtom],
	["eraInfo", eraInfoAtom],
	["swipe", swipeGesturesAtom],
	["haptics", hapticsAtom],
	["songOfDay", songOfDayEnabledAtom],
	["recap", recapEnabledAtom],
	["quiz", quizEnabledAtom],
	["handoff", handoffEnabledAtom],
	["liveActivity", liveActivityEnabledAtom],
	["liveActivityLyrics", liveActivityLyricsAtom],
	["liveActivityLevels", liveActivityLevelsAtom],
	["immersiveCover", immersiveCoverAtom],
	["lyricsCoverBg", lyricsCoverBgAtom],
	["autoSync", autoSyncEnabledAtom],
	["autoSyncPrefs", autoSyncPrefsAtom],
	["eq", eqAtom],
	["crossfade", crossfadeAtom],
] as const;
