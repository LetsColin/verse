import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { EQ_BANDS, type TransitionMode } from "../audio/engine.ts";

const opts = { getOnInit: true } as const;
const stored = <T>(key: string, init: T) => atomWithStorage<T>(`amll-clone.${key}`, init, undefined, opts);

/** Übergang zwischen Songs: normal, nahtlos (gapless) oder Überblendung */
export const transitionModeAtom = stored<TransitionMode>("transitionMode", "gapless");
export const crossfadeSecondsAtom = stored("crossfadeSeconds", 6);
/** Bei aufeinanderfolgenden Songs desselben Albums nicht überblenden, sondern nahtlos */
export const crossfadeSmartAlbumAtom = stored("crossfadeSmartAlbum", true);

/** Beim Pausieren/Fortsetzen kurz aus- bzw. einblenden statt hart zu schneiden */
export const softPauseEnabledAtom = stored("softPause", true);
export const softPauseMsAtom = stored("softPauseMs", 400);

export const eqEnabledAtom = stored("eqEnabled", false);
export const eqPreampAtom = stored("eqPreamp", 0);
export const eqGainsAtom = stored<number[]>("eqGains", EQ_BANDS.map(() => 0));
export const eqPresetAtom = stored("eqPreset", "flat");
export const equalizerOpenedAtom = atom(false);

/** Karaoke-Modus (Gesang reduzieren) – startet bewusst immer ausgeschaltet */
export const karaokeEnabledAtom = atom(false);
export const karaokeAmountAtom = stored("karaokeAmount", 0.85);

export { EQ_PRESETS, type EqPreset } from "../audio/eq-presets.ts";
