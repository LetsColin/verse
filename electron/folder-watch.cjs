// Beobachtet verknüpfte Musikordner: meldet einen Ordner, sobald dort neue/geänderte Audiodateien auftauchen.
// Gemeldet wird erst nach einer Ruhepause – Dateien, die noch geschrieben werden (Downloads, Kopieren), sind dann fertig.
const fs = require("node:fs");
const path = require("node:path");

const AUDIO_EXTS = new Set([".mp3", ".flac", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".m4b", ".aac", ".wma", ".ape", ".aiff", ".aif", ".alac", ".mka", ".webm", ".dsf", ".dff"]);
const MAX_FOLDERS = 50;

/**
 * @param {{ onChange: (folder: string) => void, quietMs?: number, watch?: typeof fs.watch }} o
 */
function createFolderWatcher({ onChange, quietMs = 8000, watch = fs.watch }) {
	/** @type {Map<string, { watcher: fs.FSWatcher, timer: NodeJS.Timeout | null }>} */
	const active = new Map();

	function close(entry) {
		if (entry.timer) clearTimeout(entry.timer);
		try {
			entry.watcher.close();
		} catch {}
	}

	function start(folder) {
		let watcher;
		try {
			watcher = watch(folder, { recursive: true, persistent: false }, (_event, filename) => {
				// nur Audiodateien interessieren (Zwischendateien wie .part oder .tmp ignorieren); ohne Dateinamen sicherheitshalber melden
				if (filename && !AUDIO_EXTS.has(path.extname(String(filename)).toLowerCase())) return;
				const entry = active.get(folder);
				if (!entry) return;
				if (entry.timer) clearTimeout(entry.timer);
				entry.timer = setTimeout(() => {
					entry.timer = null;
					onChange(folder);
				}, quietMs);
			});
		} catch {
			return; // Ordner nicht erreichbar (Laufwerk fehlt …) – wird beim nächsten set() erneut versucht
		}
		watcher.on("error", () => {
			const entry = active.get(folder);
			if (entry) {
				close(entry);
				active.delete(folder);
			}
		});
		active.set(folder, { watcher, timer: null });
	}

	return {
		/** Beobachtete Ordner ersetzen (nur absolute Pfade, höchstens 50) */
		set(folders) {
			const want = new Set(
				(Array.isArray(folders) ? folders : [])
					.filter((f) => typeof f === "string" && path.isAbsolute(f))
					.slice(0, MAX_FOLDERS),
			);
			for (const [folder, entry] of active) {
				if (!want.has(folder)) {
					close(entry);
					active.delete(folder);
				}
			}
			for (const folder of want) if (!active.has(folder)) start(folder);
			return active.size;
		},
		stop() {
			for (const entry of active.values()) close(entry);
			active.clear();
		},
		/** nur für Tests */
		count: () => active.size,
	};
}

module.exports = { createFolderWatcher, AUDIO_EXTS };
