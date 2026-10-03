import {
	musicAlbumNameAtom,
	musicArtistsAtom,
	musicCoverAtom,
	musicNameAtom,
} from "@applemusic-like-lyrics/react-full";
import { createStore } from "jotai";
import { PlayQueueManager } from "./utils/queue.ts";

/** Gemeinsamer Jotai-Store (auch für Erweiterungen zugänglich) */
export const appStore = createStore();

// Die Bibliothek bringt chinesische Platzhalter mit ("未知歌曲") – leer starten
appStore.set(musicNameAtom, "");
appStore.set(musicArtistsAtom, []);
appStore.set(musicAlbumNameAtom, "");
appStore.set(musicCoverAtom, "");

export const queueManager = new PlayQueueManager(appStore);
