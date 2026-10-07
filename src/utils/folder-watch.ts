import { atomWithStorage } from "jotai/utils";

/** Verknüpfte Ordner beobachten: neue Songs landen von selbst in der Playlist (beim Start und sobald eine Datei dazukommt) */
export const autoWatchFoldersAtom = atomWithStorage("amll-clone.watchFolders", true, undefined, { getOnInit: true });
