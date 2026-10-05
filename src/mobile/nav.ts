import { atom } from "jotai";
import { haptic } from "./haptics.ts";
import { mobileStore } from "./store.ts";

export type Tab = "home" | "search" | "downloads" | "settings";
export type SmartId = "fav" | "recent" | "most" | "forgotten" | "never";
export type View =
	| { kind: "playlist"; id: number }
	| { kind: "smart"; id: SmartId }
	| { kind: "artist"; name: string }
	| { kind: "album"; name: string }
	| { kind: "era"; name: string }
	| { kind: "recap" }
	| { kind: "quiz" }
	| { kind: "equalizer" }
	| { kind: "autosync" };

export const tabAtom = atom<Tab>("home");
/** Unterseiten je Tab (zurück = letzte entfernen) */
export const stacksAtom = atom<Record<Tab, View[]>>({ home: [], search: [], downloads: [], settings: [] });
/** Richtung der letzten Navigation (für die Übergangs-Animation) */
export const navDirAtom = atom<"push" | "pop" | "tab">("tab");

const scrollTop = () => document.querySelector(".m-scroll")?.scrollTo({ top: 0 });

export function navigate(view: View) {
	const tab = mobileStore.get(tabAtom);
	const stacks = mobileStore.get(stacksAtom);
	mobileStore.set(navDirAtom, "push");
	mobileStore.set(stacksAtom, { ...stacks, [tab]: [...stacks[tab], view] });
	scrollTop();
}

export function goBack() {
	const tab = mobileStore.get(tabAtom);
	const stacks = mobileStore.get(stacksAtom);
	mobileStore.set(navDirAtom, "pop");
	mobileStore.set(stacksAtom, { ...stacks, [tab]: stacks[tab].slice(0, -1) });
	haptic("light");
}

export function selectTab(tab: Tab) {
	const cur = mobileStore.get(tabAtom);
	haptic("select");
	mobileStore.set(navDirAtom, "tab");
	// nochmal auf den aktiven Tab tippen → zurück zur Startansicht des Tabs
	if (cur === tab) mobileStore.set(stacksAtom, { ...mobileStore.get(stacksAtom), [tab]: [] });
	mobileStore.set(tabAtom, tab);
	scrollTop();
}
