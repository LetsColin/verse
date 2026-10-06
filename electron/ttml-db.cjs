// Lokale Kopie der AMLL TTML DB (Community-Lyrics-Datenbank) inkl. Suche.
// Entspricht ttml_db/* im Original: Voll- oder inkrementelle Synchronisation vom Mirror.

const { net } = require("electron");
const path = require("node:path");
const fsp = require("node:fs/promises");
const JSZip = require("jszip");
const crypto = require("node:crypto");

const MIRROR_BASE = "https://amlldb.bikonoo.com";
let cachedIndex = null;
let cachedGeneration = null;
let syncing = null;

const dbDir = (userData) => path.join(userData, "ttml-db");
const filesDir = (userData) => path.join(dbDir(userData), "files");
const currentFilesDir = (userData) => cachedGeneration
	? path.join(dbDir(userData), "snapshots", cachedGeneration)
	: filesDir(userData);

function decodeEntities(s) {
	return s
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
		.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16)))
		.replace(/&amp;/g, "&");
}

/** Extrahiert Metadaten und Klartext aus einer TTML-Datei, ohne DOM. */
function extractEntry(file, raw) {
	const meta = {};
	for (const m of raw.matchAll(/<amll:meta\s+([^>]*?)\/?>/g)) {
		const key = /key="([^"]*)"/.exec(m[1])?.[1];
		const value = /value="([^"]*)"/.exec(m[1])?.[1];
		if (key && value !== undefined) {
			(meta[key] ??= []).push(decodeEntities(value));
		}
	}
	const lines = [];
	const bgLines = [];
	const body = raw.slice(raw.indexOf("<body"));
	for (const pm of body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)) {
		let main = "";
		let bg = "";
		const roles = [];
		const tokenRe = /<span\b([^>]*?)(\/?)>|<\/span>|<[^>]+>|([^<]+)/g;
		for (const t of pm[1].matchAll(tokenRe)) {
			if (t[0].startsWith("<span")) {
				if (t[2] === "/") continue;
				roles.push(/ttm:role="([^"]*)"/.exec(t[1])?.[1] ?? "");
			} else if (t[0] === "</span>") {
				roles.pop();
			} else if (t[3] !== undefined) {
				if (roles.some((r) => r === "x-translation" || r === "x-roman")) continue;
				const text = decodeEntities(t[3]);
				if (roles.includes("x-bg")) bg += text;
				else main += text;
			}
		}
		if (main.trim()) lines.push(main.replace(/\s+/g, " ").trim());
		if (bg.trim()) bgLines.push(bg.replace(/\s+/g, " ").trim());
	}
	const join = (k) => (meta[k] ?? []).join(", ");
	return {
		file,
		title: join("musicName"),
		artist: join("artists"),
		album: join("album"),
		authorIds: join("ttmlAuthorGithub"),
		authorNames: join("ttmlAuthorGithubLogin"),
		lyricText: lines.join("\n"),
		bgText: bgLines.join("\n"),
	};
}

async function readJson(p, fallback) {
	try {
		return JSON.parse(await fsp.readFile(p, "utf8"));
	} catch {
		return fallback;
	}
}

async function loadIndex(userData) {
	if (!cachedIndex) {
		const saved = await readJson(path.join(dbDir(userData), "index.json"), []);
		cachedIndex = Array.isArray(saved) ? saved : (saved.index ?? []);
		cachedGeneration = !Array.isArray(saved) && /^[a-f0-9-]+$/.test(saved.generation) ? saved.generation : null;
	}
	return cachedIndex;
}

async function fetchOk(url) {
	const res = await net.fetch(url);
	if (!res.ok) throw new Error(`HTTP ${res.status} bei ${url}`);
	return res;
}

async function fullSync(userData) {
	const res = await fetchOk(`${MIRROR_BASE}/raw-lyrics/raw-lyrics.zip`);
	const zip = await JSZip.loadAsync(await res.arrayBuffer());
	// Eine neue Generation bleibt unsichtbar, bis alle Dateien und der Index fertig sind.
	// So bleiben bei Netzwerk-/Schreibfehlern die bisherigen Lyrics verfügbar.
	const generation = crypto.randomUUID();
	const snapshot = path.join(dbDir(userData), "snapshots", generation);
	const temporaryIndex = path.join(dbDir(userData), `index-${generation}.json`);
	await fsp.mkdir(snapshot, { recursive: true });
	const index = [];
	const names = new Set();
	let published = false;
	try {
		for (const entry of Object.values(zip.files)) {
			if (entry.dir || !entry.name.endsWith(".ttml")) continue;
			const raw = await entry.async("string");
			const name = path.basename(entry.name);
			if (names.has(name)) throw new Error(`Doppelter Lyrics-Dateiname: ${name}`);
			names.add(name);
			await fsp.writeFile(path.join(snapshot, name), raw);
			index.push(extractEntry(name, raw));
		}
		if (index.length === 0) throw new Error("Die Lyrics-Datenbank ist leer; bisherige Daten bleiben erhalten");
		await fsp.writeFile(temporaryIndex, JSON.stringify({ generation, index }));
		await fsp.rename(temporaryIndex, path.join(dbDir(userData), "index.json"));
		const previous = cachedGeneration;
		cachedGeneration = generation;
		cachedIndex = index;
		published = true;
		// Nur von uns erzeugte Generationen entfernen; keine Pfade aus dem Download verwenden.
		if (previous && /^[a-f0-9-]+$/.test(previous)) {
			await fsp.rm(path.join(dbDir(userData), "snapshots", previous), { recursive: true, force: true }).catch(() => {});
		}
		return { status: "Updated", count: index.length, strategy: "full" };
	} finally {
		await fsp.rm(temporaryIndex, { force: true }).catch(() => {});
		if (!published) await fsp.rm(snapshot, { recursive: true, force: true }).catch(() => {});
	}
}

async function doSync(userData) {
	await fsp.mkdir(dbDir(userData), { recursive: true });
	const remoteVersion = await (await fetchOk(`${MIRROR_BASE}/raw-lyrics/version.json`)).json();
	const versionFile = path.join(dbDir(userData), "version.json");
	const localVersion = await readJson(versionFile, null);
	const index = await loadIndex(userData);
	if (!remoteVersion || typeof remoteVersion.commit !== "string" || !remoteVersion.commit) throw new Error("Ungültige Lyrics-Version");
	if (localVersion?.syncFormat === 2 && localVersion.commit === remoteVersion.commit && index.length > 0) {
		return { status: "Skipped" };
	}
	// Ein Vergleich von Dateinamen erkennt keine Korrekturen bestehender Texte.
	// Bei neuem Commit deshalb den gesamten Snapshot ersetzen (auch Änderungen/Löschungen).
	const result = await fullSync(userData);
	if (result.status === "Updated" || result.status === "Skipped") {
		const temporaryVersion = `${versionFile}.tmp`;
		await fsp.writeFile(temporaryVersion, JSON.stringify({ ...remoteVersion, syncFormat: 2 }, null, 2));
		await fsp.rename(temporaryVersion, versionFile);
	}
	return result;
}

async function sync(userData) {
	if (!syncing) {
		syncing = doSync(userData)
			.catch((e) => ({ status: "Failed", error: String(e?.message ?? e) }))
			.finally(() => {
				syncing = null;
			});
	}
	return syncing;
}

const FIELD_MAP = {
	title: "title",
	artist: "artist",
	album: "album",
	lyric_text: "lyricText",
	bg_vocal_text: "bgText",
};

async function search(userData, filters) {
	const index = await loadIndex(userData);
	const active = (filters ?? []).filter((f) => f.keyword?.trim());
	if (active.length === 0) return [];
	const results = [];
	for (const entry of index) {
		let matched = false;
		const preview = [];
		for (const f of active) {
			const field = FIELD_MAP[f.field];
			if (!field) continue;
			const kw = f.keyword.toLowerCase();
			const value = entry[field] ?? "";
			if (value.toLowerCase().includes(kw)) {
				matched = true;
				if (field === "lyricText" || field === "bgText") {
					for (const line of value.split("\n")) {
						if (line.toLowerCase().includes(kw) && preview.length < 3) preview.push(line);
					}
				}
			}
		}
		if (matched) {
			results.push({
				file_path: entry.file,
				title: entry.title,
				artist: entry.artist,
				album: entry.album,
				author: entry.authorNames,
				matched_line_preview: preview,
			});
			if (results.length >= 100) break;
		}
	}
	return results;
}

async function get(userData, file) {
	try {
		await loadIndex(userData);
		return await fsp.readFile(path.join(currentFilesDir(userData), path.basename(file)), "utf8");
	} catch {
		return null;
	}
}

const keyOf = (s) =>
	String(s || "")
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/\s*[([{].*?[)\]}]/g, " ")
		.replace(/[^\p{L}\p{N}]+/gu, "");

/** Zu Bibliotheks-Songs die passende Lyrics-Datei der Datenbank finden (gleicher Titel, Künstler passt) */
async function match(userData, songs) {
	const index = await loadIndex(userData);
	const byTitle = new Map();
	for (const e of index) {
		const k = keyOf(e.title);
		if (k) (byTitle.get(k) ?? byTitle.set(k, []).get(k)).push(e);
	}
	const out = [];
	for (const s of Array.isArray(songs) ? songs : []) {
		const cands = byTitle.get(keyOf(s.title));
		if (!cands) continue;
		const artists = String(s.artist || "").split(/\s*(?:\/|,|;|&| x | feat\.? | ft\.? )\s*/i).map(keyOf).filter(Boolean);
		const hit = cands.find((e) => {
			const ea = keyOf(e.artist);
			return !artists.length || artists.some((a) => ea.includes(a) || (ea && a.includes(ea)));
		});
		if (hit) out.push({ id: s.id, file: hit.file, title: hit.title, artist: hit.artist, author: hit.authorNames });
	}
	return out;
}

async function count(userData) {
	return (await loadIndex(userData)).length;
}

module.exports = { sync, search, get, count, match, extractEntry };
