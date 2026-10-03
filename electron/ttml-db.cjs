// Lokale Kopie der AMLL TTML DB (Community-Lyrics-Datenbank) inkl. Suche.
// Entspricht ttml_db/* im Original: Voll- oder inkrementelle Synchronisation vom Mirror.

const { net } = require("electron");
const path = require("node:path");
const fsp = require("node:fs/promises");
const JSZip = require("jszip");

const MIRROR_BASE = "https://amlldb.bikonoo.com";
const INCREMENTAL_THRESHOLD = 200;
const CONCURRENT_WORKERS = 20;

let cachedIndex = null;
let syncing = null;

const dbDir = (userData) => path.join(userData, "ttml-db");
const filesDir = (userData) => path.join(dbDir(userData), "files");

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
	if (!cachedIndex) cachedIndex = await readJson(path.join(dbDir(userData), "index.json"), []);
	return cachedIndex;
}

async function saveIndex(userData, index) {
	cachedIndex = index;
	await fsp.writeFile(path.join(dbDir(userData), "index.json"), JSON.stringify(index));
}

async function fetchOk(url) {
	const res = await net.fetch(url);
	if (!res.ok) throw new Error(`HTTP ${res.status} bei ${url}`);
	return res;
}

async function fullSync(userData) {
	const res = await fetchOk(`${MIRROR_BASE}/raw-lyrics/raw-lyrics.zip`);
	const zip = await JSZip.loadAsync(await res.arrayBuffer());
	await fsp.rm(filesDir(userData), { recursive: true, force: true });
	await fsp.mkdir(filesDir(userData), { recursive: true });
	const index = [];
	for (const entry of Object.values(zip.files)) {
		if (entry.dir || !entry.name.endsWith(".ttml")) continue;
		const raw = await entry.async("string");
		const name = path.basename(entry.name);
		await fsp.writeFile(path.join(filesDir(userData), name), raw);
		index.push(extractEntry(name, raw));
	}
	if (index.length === 0) return { status: "Empty", count: 0, strategy: "full" };
	await saveIndex(userData, index);
	return { status: "Updated", count: index.length, strategy: "full" };
}

async function incrementalSync(userData, index) {
	const res = await fetchOk(`${MIRROR_BASE}/metadata/raw-lyrics-index.jsonl`);
	const text = await res.text();
	const remote = new Set();
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			remote.add(JSON.parse(line).rawLyricFile);
		} catch {}
	}
	const local = new Set(index.map((e) => e.file));
	const toDownload = [...remote].filter((f) => !local.has(f));
	if (toDownload.length > INCREMENTAL_THRESHOLD) throw new Error("Zu viele neue Dateien");
	if (toDownload.length === 0) return { status: "Skipped", count: 0, strategy: "incremental" };
	await fsp.mkdir(filesDir(userData), { recursive: true });
	const added = [];
	let cursor = 0;
	const worker = async () => {
		while (cursor < toDownload.length) {
			const name = toDownload[cursor++];
			try {
				const raw = await (await fetchOk(`${MIRROR_BASE}/raw-lyrics/${name}`)).text();
				await fsp.writeFile(path.join(filesDir(userData), name), raw);
				added.push(extractEntry(name, raw));
			} catch (e) {
				console.warn("Download fehlgeschlagen", name, e.message);
			}
		}
	};
	await Promise.all(Array.from({ length: CONCURRENT_WORKERS }, worker));
	if (added.length === 0) return { status: "Empty", count: 0, strategy: "incremental" };
	await saveIndex(userData, [...index, ...added]);
	return { status: "Updated", count: added.length, strategy: "incremental" };
}

async function doSync(userData) {
	await fsp.mkdir(dbDir(userData), { recursive: true });
	const remoteVersion = await (await fetchOk(`${MIRROR_BASE}/raw-lyrics/version.json`)).json();
	const versionFile = path.join(dbDir(userData), "version.json");
	const localVersion = await readJson(versionFile, null);
	const index = await loadIndex(userData);
	if (localVersion?.commit === remoteVersion.commit && index.length > 0) {
		return { status: "Skipped" };
	}
	let result;
	if (index.length === 0) {
		result = await fullSync(userData);
	} else {
		try {
			result = await incrementalSync(userData, index);
		} catch (e) {
			console.warn("Inkrementelle Synchronisation fehlgeschlagen, nutze Vollsync:", e.message);
			result = await fullSync(userData);
		}
	}
	if (result.status === "Updated" || result.status === "Skipped") {
		await fsp.writeFile(versionFile, JSON.stringify(remoteVersion, null, 2));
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
		return await fsp.readFile(path.join(filesDir(userData), path.basename(file)), "utf8");
	} catch {
		return null;
	}
}

async function count(userData) {
	return (await loadIndex(userData)).length;
}

module.exports = { sync, search, get, count, extractEntry };
