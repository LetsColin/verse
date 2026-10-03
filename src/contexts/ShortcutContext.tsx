import {
	isLyricPageOpenedAtom,
	musicIdAtom,
	musicPlayingPositionAtom,
	musicVolumeAtom,
	onChangeVolumeAtom,
	onCycleRepeatModeAtom,
	onPlayOrResumeAtom,
	onRequestNextSongAtom,
	onRequestPrevSongAtom,
	onSeekPositionAtom,
	onToggleShuffleAtom,
} from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useStore } from "jotai";
import { type FC, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { toggleFavorite } from "../components/Favorite.tsx";
import { MusicContextMode, musicContextModeAtom, spotlightOpenAtom } from "../states/appAtoms.ts";
import { karaokeEnabledAtom } from "../states/audioSettings.ts";
import {
	allowedInTextField,
	comboFromEvent,
	getBinding,
	globalShortcutRefreshAtom,
	globalShortcutsEnabledAtom,
	isValidGlobal,
	localShortcutsEnabledAtom,
	SHORTCUT_DEFS,
	type ShortcutId,
	shortcutOverridesAtom,
	shortcutRecording,
} from "../utils/shortcuts.ts";

type Store = ReturnType<typeof useStore>;

let volumeBeforeMute = 0.5;
/** IDs der globalen Kürzel, die ein anderes Programm bereits belegt (für die Einstellungen) */
export const globalShortcutConflicts = { ids: [] as string[], listeners: new Set<() => void>() };

function setVolume(store: Store, v: number, feedback: boolean) {
	const vol = Math.min(1, Math.max(0, Math.round(v * 100) / 100));
	store.get(onChangeVolumeAtom).onEmit?.(vol);
	if (feedback) toast(`${vol === 0 ? "🔇" : "🔊"} ${Math.round(vol * 100)} %`, { toastId: "volume", autoClose: 1000 });
}

function runShortcut(id: ShortcutId, store: Store, t: (k: string, d: string) => string, fromGlobal: boolean) {
	switch (id) {
		case "playPause":
			store.get(onPlayOrResumeAtom).onEmit?.();
			break;
		case "next":
			store.get(onRequestNextSongAtom).onEmit?.();
			break;
		case "prev":
			store.get(onRequestPrevSongAtom).onEmit?.();
			break;
		case "seekForward":
		case "seekBack": {
			const pos = store.get(musicPlayingPositionAtom);
			store.get(onSeekPositionAtom).onEmit?.(Math.max(0, pos + (id === "seekForward" ? 10000 : -10000)));
			break;
		}
		case "volumeUp":
			setVolume(store, store.get(musicVolumeAtom) + 0.05, fromGlobal);
			break;
		case "volumeDown":
			setVolume(store, store.get(musicVolumeAtom) - 0.05, fromGlobal);
			break;
		case "mute": {
			const v = store.get(musicVolumeAtom);
			if (v > 0) {
				volumeBeforeMute = v;
				setVolume(store, 0, true);
			} else setVolume(store, volumeBeforeMute || 0.5, true);
			break;
		}
		case "favorite": {
			const songId = store.get(musicIdAtom);
			if (songId) toggleFavorite(songId);
			break;
		}
		case "lyrics":
			store.set(isLyricPageOpenedAtom, !store.get(isLyricPageOpenedAtom));
			break;
		case "spotlight":
			store.set(spotlightOpenAtom, !store.get(spotlightOpenAtom));
			break;
		case "fullscreen":
			window.amll.win.toggleFullscreen();
			break;
		case "shuffle":
			store.get(onToggleShuffleAtom).onEmit?.();
			break;
		case "repeat":
			store.get(onCycleRepeatModeAtom).onEmit?.();
			break;
		case "karaoke": {
			if (store.get(musicContextModeAtom) !== MusicContextMode.Local) break;
			const on = !store.get(karaokeEnabledAtom);
			store.set(karaokeEnabledAtom, on);
			toast(on ? t("karaoke.on", "🎤 Karaoke an") : t("karaoke.off", "Karaoke aus"), { toastId: "karaoke", autoClose: 1200 });
			break;
		}
	}
}

const isEditable = (el: EventTarget | null) => {
	const n = el as HTMLElement | null;
	if (!n) return false;
	return n.tagName === "INPUT" || n.tagName === "TEXTAREA" || n.tagName === "SELECT" || n.isContentEditable;
};

/** Elemente, bei denen Leertaste/Pfeile ihre eigene Bedeutung haben */
const isInteractive = (el: EventTarget | null) =>
	!!(el as HTMLElement | null)?.closest?.(
		'button, a, [role="switch"], [role="checkbox"], [role="slider"], [role="menuitem"], [role="menuitemcheckbox"], [role="option"], [role="tab"], [role="radio"], [role="combobox"]',
	);

/** Tastenkürzel in der App (frei belegbar) und globale Tastenkürzel über den Hauptprozess */
export const ShortcutContext: FC = () => {
	const { t } = useTranslation();
	const store = useStore();
	const overrides = useAtomValue(shortcutOverridesAtom);
	const localEnabled = useAtomValue(localShortcutsEnabledAtom);
	const globalEnabled = useAtomValue(globalShortcutsEnabledAtom);
	const refresh = useAtomValue(globalShortcutRefreshAtom);

	// In der App
	useEffect(() => {
		if (!localEnabled) return;
		const bindings = SHORTCUT_DEFS.map((d) => ({ id: d.id, combo: getBinding(overrides, d.id, "local") })).filter((b) => b.combo);
		const onKey = (e: KeyboardEvent) => {
			if (shortcutRecording.active) return;
			const combo = comboFromEvent(e);
			if (!combo) return;
			const hit = bindings.find((b) => b.combo === combo);
			if (!hit) return;
			if (isEditable(e.target) && !allowedInTextField(combo)) return;
			const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
			if (plain && isInteractive(e.target) && /^(Space|Enter|Left|Right|Up|Down)$/.test(combo.replace(/^Shift\+/, ""))) return;
			// Offene Dialoge/Menüs behalten Pfeiltasten und Leertaste für sich
			if (plain && document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]') && !/^F\d+$/.test(combo)) return;
			if (e.repeat && !["volumeUp", "volumeDown", "seekForward", "seekBack"].includes(hit.id)) {
				e.preventDefault();
				return;
			}
			e.preventDefault();
			e.stopPropagation();
			runShortcut(hit.id, store, t, false);
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, [localEnabled, overrides, store, t]);

	// Global (auch wenn Verse im Hintergrund ist)
	useEffect(() => {
		const list = globalEnabled
			? SHORTCUT_DEFS.map((d) => ({ id: d.id, accel: getBinding(overrides, d.id, "global") })).filter((b) => b.accel && isValidGlobal(b.accel))
			: [];
		window.amll.shortcuts.setGlobal(list).then((failed) => {
			globalShortcutConflicts.ids = failed;
			for (const l of globalShortcutConflicts.listeners) l();
		});
	}, [globalEnabled, overrides, refresh]);

	useEffect(
		() =>
			window.amll.onShortcut((id) => {
				if (shortcutRecording.active) return;
				runShortcut(id as ShortcutId, store, t, true);
			}),
		[store, t],
	);

	return null;
};
