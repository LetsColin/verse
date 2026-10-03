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

export interface EqPreset {
	id: string;
	name: string;
	preamp: number;
	gains: number[];
}

/** Presets: Verstärkung in dB für 31 Hz … 16 kHz */
export const EQ_PRESETS: EqPreset[] = [
	{ id: "flat", name: "Neutral", preamp: 0, gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
	{ id: "bass", name: "Bass-Boost", preamp: -3, gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
	{ id: "bass-strong", name: "Bass-Boost (stark)", preamp: -5, gains: [10, 9, 7, 3, 0, 0, 0, 0, 0, 0] },
	{ id: "hiphop", name: "Hip-Hop", preamp: -3, gains: [5, 4, 1, 3, -1, -1, 1, -1, 2, 3] },
	{ id: "pop", name: "Pop", preamp: -2, gains: [-1, 1, 3, 4, 3, 0, -1, -1, 1, 2] },
	{ id: "rock", name: "Rock", preamp: -3, gains: [4, 3, -1, -2, -1, 1, 3, 4, 4, 4] },
	{ id: "electronic", name: "Elektronisch", preamp: -3, gains: [5, 4, 1, 0, -2, 2, 1, 1, 4, 5] },
	{ id: "vocal", name: "Gesang", preamp: -2, gains: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1] },
	{ id: "acoustic", name: "Akustik", preamp: -2, gains: [4, 3, 2, 1, 2, 2, 3, 3, 2, 1] },
	{ id: "treble", name: "Höhen-Boost", preamp: -3, gains: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6] },
	{ id: "loudness", name: "Loudness", preamp: -3, gains: [6, 4, 0, 0, -2, 0, -1, -3, 4, 2] },
	{ id: "night", name: "Nachtmodus (leise)", preamp: 0, gains: [3, 2, 1, 0, 0, 0, 0, 1, 1, 0] },
];
