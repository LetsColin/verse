import { useLiveQuery } from "dexie-react-hooks";
import { useAtomValue } from "jotai";
import { type FC, useEffect, useRef } from "react";
import { toast } from "react-toastify";
import { db } from "../db.ts";
import { refreshPlaylist } from "../utils/library.ts";
import { autoWatchFoldersAtom } from "../utils/folder-watch.ts";

/**
 * Hält verknüpfte Ordner aktuell: Beim Start einmal alle prüfen und danach beobachten.
 * Es werden nur neue Songs hinzugefügt – nichts wird entfernt (ein getrenntes Laufwerk soll keine Playlist leeren).
 */
export const FolderWatcher: FC = () => {
	const enabled = useAtomValue(autoWatchFoldersAtom);
	const playlists = useLiveQuery(() => db.playlists.toArray(), []);
	const folders = [...new Set((playlists ?? []).flatMap((p) => p.linkedFolders ?? []))].sort();
	const key = folders.join("|");
	const queue = useRef<Promise<void>>(Promise.resolve());
	const startedRef = useRef(false);

	/** Eine Playlist nach der anderen aktualisieren (nie gleichzeitig) und Neues melden */
	const refresh = (ids: number[], quiet: boolean) => {
		queue.current = queue.current.then(async () => {
			for (const id of ids) {
				try {
					const name = (await db.playlists.get(id))?.name ?? "";
					const r = await refreshPlaylist(id, undefined, false);
					if (r.added && !quiet) toast.info(`${r.added} neue ${r.added === 1 ? "Song" : "Songs"} in „${name}“`, { autoClose: 3500 });
					else if (r.added) toast.info(`${r.added} neue ${r.added === 1 ? "Song" : "Songs"} in „${name}“ gefunden`, { autoClose: 3500 });
				} catch (e) {
					console.warn("Ordner aktualisieren fehlgeschlagen", e);
				}
			}
		});
	};

	// beobachtete Ordner an Electron melden
	useEffect(() => {
		window.amll.music.watch(enabled ? folders : []).catch(() => {});
	}, [enabled, key]); // biome-ignore lint/correctness/useExhaustiveDependencies: key steht für folders

	// Beim Start einmal alle Playlists mit verknüpften Ordnern prüfen (Dateien, die dazukamen, während Verse zu war)
	useEffect(() => {
		if (!enabled || startedRef.current || !playlists) return;
		startedRef.current = true;
		const ids = playlists.filter((p) => (p.linkedFolders ?? []).length > 0).map((p) => p.id);
		if (ids.length) refresh(ids, true);
	}, [enabled, playlists]);

	// Meldung vom Hauptprozess: im Ordner ist etwas Neues
	useEffect(() => {
		if (!enabled) return;
		return window.amll.music.onFolderChanged(async (folder) => {
			const all = await db.playlists.toArray();
			const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();
			const ids = all.filter((p) => (p.linkedFolders ?? []).some((f) => norm(f) === norm(folder))).map((p) => p.id);
			if (ids.length) refresh(ids, false);
		});
	}, [enabled]);

	return null;
};
