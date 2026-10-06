import { atomWithStorage } from "jotai/utils";
import type { NavigateFunction } from "react-router-dom";

const opts = { getOnInit: true } as const;
/** „Einstellungen“ als Knopf im Umschalter oben („Verse | Auto-Sync | Song-Quiz | Einstellungen“) */
export const settingsSwitchAtom = atomWithStorage("amll-clone.settings.switch", true, undefined, opts);

/** Seiten, die über den Umschalter oben erreicht werden: „Zurück“ soll nicht dorthin führen, sondern ins Menü */
const SECTIONS = ["/autosync", "/quiz", "/settings"];

let prev: string | null = null;
let current: string | null = null;

/** Merkt sich die zuletzt besuchte Seite (wird bei jedem Seitenwechsel aufgerufen) */
export function trackPath(pathname: string) {
	if (pathname === current) return;
	prev = current;
	current = pathname;
}

/** „Zurück“: eine Seite zurück – kam man aber von Auto-Sync, Quiz oder Einstellungen, ins Menü (Startseite) */
export function goBack(navigate: NavigateFunction) {
	if (prev === null || SECTIONS.some((s) => prev?.startsWith(s))) navigate("/");
	else navigate(-1);
}
