import { atom } from "jotai";
import { mobileStore } from "./store.ts";

export type Tab = "home" | "search" | "downloads" | "settings";
export type SmartId = "fav" | "recent" | "most" | "forgotten" | "never";
export type View =
	| { kind: "playlist"; id: number }
	| { kind: "smart"; id: SmartId }
	| { kind: "artist"; name: string }
	| { kind: "album"; name: string };

export const tabAtom = atom<Tab>("home");
/** Unterseiten je Tab (zurück = letzte entfernen) */
export const stacksAtom = atom<Record<Tab, View[]>>({ home: [], search: [], downloads: [], settings: [] });

export function navigate(view: View) {
	const tab = mobileStore.get(tabAtom);
	const stacks = mobileStore.get(stacksAtom);
	mobileStore.set(stacksAtom, { ...stacks, [tab]: [...stacks[tab], view] });
	document.querySelector(".m-scroll")?.scrollTo({ top: 0 });
}

export function goBack() {
	const tab = mobileStore.get(tabAtom);
	const stacks = mobileStore.get(stacksAtom);
	mobileStore.set(stacksAtom, { ...stacks, [tab]: stacks[tab].slice(0, -1) });
}

export function selectTab(tab: Tab) {
	const cur = mobileStore.get(tabAtom);
	// nochmal auf den aktiven Tab tippen → zurück zur Startansicht des Tabs
	if (cur === tab) mobileStore.set(stacksAtom, { ...mobileStore.get(stacksAtom), [tab]: [] });
	mobileStore.set(tabAtom, tab);
	document.querySelector(".m-scroll")?.scrollTo({ top: 0 });
}
