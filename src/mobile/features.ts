import { atomWithStorage } from "jotai/utils";
import { EQ_PRESETS } from "../audio/eq-presets.ts";

/** Schalter der iPhone-App (Einstellungen → Funktionen / Klang) */
const opts = { getOnInit: true } as const;
const flag = (key: string, init = true) => atomWithStorage(`verse-m.${key}`, init, undefined, opts);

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
	["swipe", swipeGesturesAtom],
	["haptics", hapticsAtom],
	["songOfDay", songOfDayEnabledAtom],
	["recap", recapEnabledAtom],
	["quiz", quizEnabledAtom],
	["handoff", handoffEnabledAtom],
	["liveActivity", liveActivityEnabledAtom],
	["liveActivityLyrics", liveActivityLyricsAtom],
	["eq", eqAtom],
	["crossfade", crossfadeAtom],
] as const;
