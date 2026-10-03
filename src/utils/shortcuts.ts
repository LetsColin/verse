import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";

/**
 * Frei belegbare Tastenkürzel.
 * Kombinationen werden im Electron-Accelerator-Format gespeichert („Ctrl+Alt+P“, „Shift+Right“, „Space“),
 * damit dieselbe Zeichenkette in der App und als globales Kürzel funktioniert.
 */

export type ShortcutId =
	| "playPause"
	| "next"
	| "prev"
	| "seekForward"
	| "seekBack"
	| "volumeUp"
	| "volumeDown"
	| "mute"
	| "favorite"
	| "lyrics"
	| "spotlight"
	| "fullscreen"
	| "shuffle"
	| "repeat"
	| "karaoke";

export type ShortcutScope = "local" | "global";

export interface ShortcutDef {
	id: ShortcutId;
	label: string;
	local: string;
	global: string;
}

/** Standardbelegung (Beschriftung = deutscher Standardtext, übersetzt über shortcuts.action.<id>) */
export const SHORTCUT_DEFS: ShortcutDef[] = [
	{ id: "playPause", label: "Wiedergabe / Pause", local: "Space", global: "Ctrl+Alt+P" },
	{ id: "next", label: "Nächster Song", local: "Ctrl+Right", global: "Ctrl+Alt+Right" },
	{ id: "prev", label: "Vorheriger Song", local: "Ctrl+Left", global: "Ctrl+Alt+Left" },
	{ id: "seekForward", label: "10 Sekunden vorspulen", local: "Shift+Right", global: "" },
	{ id: "seekBack", label: "10 Sekunden zurückspulen", local: "Shift+Left", global: "" },
	{ id: "volumeUp", label: "Lauter", local: "Ctrl+Up", global: "Ctrl+Alt+Up" },
	{ id: "volumeDown", label: "Leiser", local: "Ctrl+Down", global: "Ctrl+Alt+Down" },
	{ id: "mute", label: "Stumm schalten", local: "M", global: "" },
	{ id: "favorite", label: "Lieblingssong ❤ an/aus", local: "Ctrl+H", global: "Ctrl+Alt+H" },
	{ id: "lyrics", label: "Lyrics-Seite öffnen/schließen", local: "Ctrl+L", global: "" },
	{ id: "spotlight", label: "Spotlight-Suche", local: "Ctrl+K", global: "" },
	{ id: "fullscreen", label: "Vollbild", local: "F11", global: "" },
	{ id: "shuffle", label: "Zufallswiedergabe an/aus", local: "Ctrl+S", global: "" },
	{ id: "repeat", label: "Wiederholen umschalten", local: "Ctrl+R", global: "" },
	{ id: "karaoke", label: "Karaoke an/aus", local: "", global: "" },
];

export type ShortcutOverrides = Partial<Record<ShortcutId, Partial<Record<ShortcutScope, string>>>>;

const opts = { getOnInit: true } as const;
/** Nur Abweichungen von der Standardbelegung werden gespeichert */
export const shortcutOverridesAtom = atomWithStorage<ShortcutOverrides>("amll-clone.shortcuts.bindings", {}, undefined, opts);
export const localShortcutsEnabledAtom = atomWithStorage("amll-clone.shortcuts.local", true, undefined, opts);
export const globalShortcutsEnabledAtom = atomWithStorage("amll-clone.shortcuts.global", true, undefined, opts);

export function getBinding(overrides: ShortcutOverrides, id: ShortcutId, scope: ShortcutScope): string {
	const o = overrides[id]?.[scope];
	if (o !== undefined) return o;
	return SHORTCUT_DEFS.find((d) => d.id === id)?.[scope] ?? "";
}

/** Hochzählen, um die globalen Kürzel neu zu registrieren (z. B. nach einer abgebrochenen Aufnahme) */
export const globalShortcutRefreshAtom = atom(0);

/** Während der Aufnahme eines neuen Kürzels dürfen keine Aktionen ausgelöst werden */
export const shortcutRecording = { active: false };

const KEY_NAMES: Record<string, string> = {
	" ": "Space",
	ArrowLeft: "Left",
	ArrowRight: "Right",
	ArrowUp: "Up",
	ArrowDown: "Down",
	Escape: "Escape",
	Enter: "Enter",
	Tab: "Tab",
	Backspace: "Backspace",
	Delete: "Delete",
	Insert: "Insert",
	Home: "Home",
	End: "End",
	PageUp: "PageUp",
	PageDown: "PageDown",
	"+": "Plus",
	MediaPlayPause: "MediaPlayPause",
	MediaTrackNext: "MediaNextTrack",
	MediaTrackPrevious: "MediaPreviousTrack",
	MediaStop: "MediaStop",
	AudioVolumeUp: "VolumeUp",
	AudioVolumeDown: "VolumeDown",
	AudioVolumeMute: "VolumeMute",
};

/** Tastendruck → „Ctrl+Shift+K“; null für reine Modifier-Tasten */
export function comboFromEvent(e: KeyboardEvent): string | null {
	if (["Control", "Alt", "Shift", "Meta", "AltGraph", "OS", "CapsLock", "Dead", "Unidentified"].includes(e.key)) return null;
	let key: string;
	if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
	else if (/^Numpad\d$/.test(e.code)) key = `num${e.code.slice(6)}`;
	else if (/^F\d{1,2}$/.test(e.key)) key = e.key;
	else if (KEY_NAMES[e.key]) key = KEY_NAMES[e.key];
	else if (e.key.length === 1) key = e.key.toUpperCase();
	else return null;
	const mods: string[] = [];
	if (e.ctrlKey) mods.push("Ctrl");
	if (e.altKey) mods.push("Alt");
	if (e.shiftKey && key !== "Plus") mods.push("Shift");
	if (e.metaKey) mods.push("Super");
	return [...mods, key].join("+");
}

/** Globale Kürzel brauchen einen Modifier (sonst würde z. B. „M“ überall abgefangen) */
export function isValidGlobal(combo: string): boolean {
	if (!combo) return true;
	const parts = combo.split("+");
	const key = parts[parts.length - 1];
	if (/^(Media|Volume)/.test(key) || /^F\d+$/.test(key)) return true;
	return parts.some((p) => p === "Ctrl" || p === "Alt" || p === "Super");
}

const DISPLAY: Record<string, { de: string; en: string }> = {
	Ctrl: { de: "Strg", en: "Ctrl" },
	Shift: { de: "Umschalt", en: "Shift" },
	Super: { de: "Win", en: "Win" },
	Space: { de: "Leertaste", en: "Space" },
	Left: { de: "←", en: "←" },
	Right: { de: "→", en: "→" },
	Up: { de: "↑", en: "↑" },
	Down: { de: "↓", en: "↓" },
	Escape: { de: "Esc", en: "Esc" },
	Delete: { de: "Entf", en: "Del" },
	Insert: { de: "Einfg", en: "Ins" },
	Home: { de: "Pos1", en: "Home" },
	End: { de: "Ende", en: "End" },
	PageUp: { de: "Bild ↑", en: "PgUp" },
	PageDown: { de: "Bild ↓", en: "PgDn" },
	Backspace: { de: "⌫", en: "⌫" },
	Enter: { de: "Eingabe", en: "Enter" },
	Plus: { de: "+", en: "+" },
	MediaPlayPause: { de: "⏯", en: "⏯" },
	MediaNextTrack: { de: "⏭", en: "⏭" },
	MediaPreviousTrack: { de: "⏮", en: "⏮" },
	MediaStop: { de: "⏹", en: "⏹" },
	VolumeUp: { de: "🔊+", en: "🔊+" },
	VolumeDown: { de: "🔉−", en: "🔉−" },
	VolumeMute: { de: "🔇", en: "🔇" },
};

/** „Ctrl+Alt+Right“ → ["Strg", "Alt", "→"] */
export function formatCombo(combo: string, lang: string): string[] {
	if (!combo) return [];
	const l = lang.startsWith("de") ? "de" : "en";
	return combo.split("+").map((p) => DISPLAY[p]?.[l] ?? (p.startsWith("num") ? `Num ${p.slice(3)}` : p));
}

/** Darf das Kürzel ausgelöst werden, während ein Textfeld fokussiert ist? */
export function allowedInTextField(combo: string): boolean {
	const parts = combo.split("+");
	const key = parts[parts.length - 1];
	const hasCtrlAlt = parts.includes("Ctrl") || parts.includes("Alt") || parts.includes("Super");
	if (!hasCtrlAlt && !/^F\d+$/.test(key) && !/^(Media|Volume)/.test(key)) return false;
	// Übliche Textbearbeitung nicht stören
	if (["Left", "Right", "Up", "Down", "Home", "End", "Backspace", "Delete"].includes(key)) return false;
	if (parts.includes("Ctrl") && !parts.includes("Alt") && ["A", "C", "V", "X", "Y", "Z"].includes(key)) return false;
	return true;
}
