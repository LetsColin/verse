// Sucht passende Cover im Internet: Deezer (schnell, großzügiges Limit) → iTunes → Künstlerfoto
// (je Künstler 5–10 verschiedene Bilder aus Deezer + Wikipedia, abwechselnd verwendet).
// Läuft im Hauptprozess, damit keine CORS-Beschränkungen gelten.

const { net } = require("electron");

const albumCache = new Map();
const artistCache = new Map();
let deezerQueue = Promise.resolve();
let lastItunes = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Kleinbuchstaben, ohne Akzente, ohne Klammerzusätze wie (feat. …) / [Remastered] / - Remix-Hinweise */
function normalize(s) {
	return String(s || "")
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/\s*[([{].*?[)\]}]/g, " ")
		.replace(/\s+-\s+(remaster(ed)?|live|radio edit|single version|explicit|clean).*$/i, "")
		.replace(/\b(feat|ft|featuring)\.?\s.*$/i, "")
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}

function firstArtist(artist) {
	return String(artist || "").split(/\s*(?:\/|,|;|&| x | feat\.? | ft\.? )\s*/i)[0].trim();
}

function similar(a, b) {
	if (!a || !b) return false;
	if (a === b) return true;
	const [short, long] = a.length < b.length ? [a, b] : [b, a];
	return long.includes(short) && short.length / long.length >= 0.6;
}

function artistMatches(wanted, found) {
	const w = normalize(wanted);
	const f = normalize(found);
	return !!w && !!f && (w === f || f.includes(w) || w.includes(f));
}

async function getJson(url) {
	const res = await net.fetch(url, { headers: { "User-Agent": "Verse/1.0" } });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json();
}

/** Deezer-Anfragen hintereinander mit kleiner Pause (Limit: 50 Anfragen / 5 s) */
function deezer(path) {
	const task = deezerQueue.then(async () => {
		for (let attempt = 0; attempt < 4; attempt++) {
			const data = await getJson(`https://api.deezer.com/${path}`);
			if (data?.error?.code === 4) {
				await sleep(2000 * (attempt + 1)); // Quota überschritten → kurz warten
				continue;
			}
			await sleep(120);
			return data;
		}
		return null;
	});
	deezerQueue = task.catch(() => {});
	return task;
}

async function itunes(term, entity) {
	const wait = lastItunes + 3100 - Date.now(); // ca. 20 Anfragen pro Minute erlaubt
	if (wait > 0) await sleep(wait);
	lastItunes = Date.now();
	return getJson(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=${entity}&limit=10&country=DE`);
}

async function download(url) {
	const res = await net.fetch(url);
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const mime = res.headers.get("content-type") || "image/jpeg";
	if (!mime.startsWith("image/")) throw new Error("Kein Bild");
	return { data: new Uint8Array(await res.arrayBuffer()), mime };
}

async function findOnDeezer(title, artist, album) {
	const nt = normalize(title);
	const na = album ? normalize(album) : "";
	const data = await deezer(`search?q=${encodeURIComponent(`${artist} ${title}`.trim())}&limit=15`);
	const tracks = data?.data ?? [];
	const exact = tracks.filter((t) => artistMatches(artist, t.artist?.name) && similar(nt, normalize(t.title)));
	// Bewertung: gleiches Album > exakter Titel > keine Remix-/Live-/Karaoke-Ausgabe > Deezer-Ranking
	const score = (t) =>
		(na && similar(na, normalize(t.album?.title)) ? 4 : 0) +
		(normalize(t.title) === nt ? 2 : 0) +
		(/remix|mixes|karaoke|live|instrumental|tribute|cover/i.test(t.album?.title ?? "") ? 0 : 1);
	const best = exact.map((t, i) => ({ t, s: score(t) - i * 0.01 })).sort((a, b) => b.s - a.s)[0]?.t;
	if (best?.album?.cover_xl) {
		return { url: best.album.cover_xl, source: "deezer", matched: { title: best.title, artist: best.artist?.name, album: best.album?.title } };
	}
	return null;
}

async function findAlbumOnDeezer(artist, album) {
	const key = `${normalize(artist)}|${normalize(album)}`;
	if (albumCache.has(key)) return albumCache.get(key);
	const data = await deezer(`search/album?q=${encodeURIComponent(`${artist} ${album}`)}&limit=10`);
	const hit = (data?.data ?? []).find((a) => artistMatches(artist, a.artist?.name) && similar(normalize(album), normalize(a.title)));
	const result = hit?.cover_xl ? { url: hit.cover_xl, source: "deezer", matched: { album: hit.title, artist: hit.artist?.name } } : null;
	albumCache.set(key, result);
	return result;
}

async function findOnItunes(title, artist) {
	const data = await itunes(`${artist} ${title}`, "song");
	const nt = normalize(title);
	const hit = (data?.results ?? []).find((r) => artistMatches(artist, r.artistName) && similar(nt, normalize(r.trackName)));
	if (hit?.artworkUrl100) {
		return {
			url: hit.artworkUrl100.replace(/\/\d+x\d+bb\./, "/1000x1000bb."),
			source: "itunes",
			matched: { title: hit.trackName, artist: hit.artistName, album: hit.collectionName },
		};
	}
	return null;
}

const WIKI_UA = { "User-Agent": "Verse/1.1 (lokaler Musikplayer; Künstlerbilder)" };
const PHOTO_MIN = 5; // mindestens so viele Bilder je Künstler (mit Album-Covern aufgefüllt)
const PHOTO_MAX = 10;

async function wikiJson(url) {
	const res = await net.fetch(url, { headers: WIKI_UA });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json();
}

/** Fotos der Wikipedia-Seite des Künstlers (frei lizenzierte Bilder, keine Logos/Unterschriften/Cover) */
async function wikipediaPhotos(artist) {
	const wanted = normalize(artist);
	const found = await wikiJson(
		`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(`${artist} musician`)}&srlimit=4&format=json`,
	);
	const hit = (found?.query?.search ?? []).find((r) => normalize(r.title) === wanted);
	if (!hit) return [];
	const title = encodeURIComponent(hit.title.replace(/ /g, "_"));
	const summary = await wikiJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${title}`);
	// nur Seiten über Musiker (nicht über gleichnamige Orte, Filme …)
	if (summary?.type === "disambiguation" || !/rapper|singer|musician|band|dj\b|producer|songwriter|duo|group|vocalist|composer|artist/i.test(`${summary?.description ?? ""} ${summary?.extract ?? ""}`.slice(0, 400))) return [];
	const media = await wikiJson(`https://en.wikipedia.org/api/rest_v1/page/media-list/${title}`);
	const out = [];
	for (const item of media?.items ?? []) {
		if (item.type !== "image") continue;
		const file = String(item.title || "").replace(/^File:/i, "");
		if (!/\.(jpe?g|png|webp)$/i.test(file)) continue;
		if (/signature|logo|icon|flag|map|chart|cover|album|single|poster|discography|stamp|grave|mausoleum|memorial/i.test(file)) continue;
		out.push(`https://en.wikipedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=1000`);
	}
	return out;
}

/** Alben-Cover des Künstlers bei Deezer (zum Auffüllen, wenn es zu wenige Fotos gibt) */
async function deezerAlbumCovers(artistId) {
	const data = await deezer(`artist/${artistId}/albums?limit=30`);
	const seen = new Set();
	const out = [];
	for (const a of data?.data ?? []) {
		if (!a.cover_xl || /\/cover\/\//.test(a.cover_xl) || /remix|karaoke|tribute|instrumental|live/i.test(a.title)) continue;
		const key = normalize(a.title);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(a.cover_xl);
	}
	return out;
}

const artistPicturesCache = new Map();

/** 5–10 verschiedene Bilder eines Künstlers: Deezer-Foto + Wikipedia-Fotos (+ Alben-Cover, falls zu wenige) */
function findArtistPictures(artist) {
	const key = normalize(artist);
	if (!artistPicturesCache.has(key)) {
		const task = (async () => {
			const main = await findArtistPicture(artist);
			const urls = main ? [main.url] : [];
			try {
				for (const u of await wikipediaPhotos(artist)) if (urls.length < PHOTO_MAX && !urls.includes(u)) urls.push(u);
			} catch (e) {
				console.warn("Wikipedia-Fotos fehlgeschlagen:", e.message);
			}
			if (urls.length < PHOTO_MIN && main?.id) {
				try {
					for (const u of await deezerAlbumCovers(main.id)) if (urls.length < PHOTO_MIN && !urls.includes(u)) urls.push(u);
				} catch (e) {
					console.warn("Alben-Cover fehlgeschlagen:", e.message);
				}
			}
			return urls.map((url) => ({ url, source: "artist", matched: { artist: main?.name ?? artist } }));
		})();
		artistPicturesCache.set(key, task);
		// leere Ergebnisse (z. B. kein Netz) nicht merken
		task.then((r) => r.length || artistPicturesCache.delete(key), () => artistPicturesCache.delete(key));
	}
	return artistPicturesCache.get(key);
}

function hashString(s) {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}

/** Eines der Bilder des Künstlers – je Song ein anderes (gleicher Song → gleiches Bild); die übrigen als Reserve */
async function pickArtistPicture(artist, seed) {
	const all = await findArtistPictures(artist);
	if (!all.length) return null;
	const start = hashString(String(seed)) % all.length;
	const order = all.map((_, i) => all[(start + i) % all.length]);
	return { ...order[0], fallbacks: order.slice(1).map((o) => o.url), count: all.length };
}

async function findArtistPicture(artist) {
	const key = normalize(artist);
	if (artistCache.has(key)) return artistCache.get(key);
	const data = await deezer(`search/artist?q=${encodeURIComponent(artist)}&limit=5`);
	const hit = (data?.data ?? []).find((a) => artistMatches(artist, a.name));
	// Deezer liefert für Künstler ohne Foto einen leeren Platzhalter (".../artist//...")
	const url = hit?.picture_xl && !/\/artist\/\//.test(hit.picture_xl) ? hit.picture_xl : null;
	const result = url ? { url, source: "artist", id: hit.id, name: hit.name, matched: { artist: hit.name } } : null;
	artistCache.set(key, result);
	return result;
}

/** Sucht die Bild-URL (ohne Download) */
async function locateCover(q) {
	let title = String(q.title || "").trim();
	let artist = firstArtist(q.artist);
	// Dateinamen wie "Interpret - Titel" aufteilen, wenn kein Interpret bekannt ist
	if (!artist && title.includes(" - ")) {
		const [a, ...rest] = title.split(" - ");
		artist = a.trim();
		title = rest.join(" - ").trim();
	}
	if (!title) return null;
	const cleanTitle = title.replace(/\s*[([{].*?[)\]}]/g, "").trim() || title;
	const steps = [];
	if (artist) {
		if (q.album) steps.push(() => findAlbumOnDeezer(artist, q.album));
		steps.push(() => findOnDeezer(cleanTitle, artist, q.album));
		if (q.useItunes !== false) steps.push(() => findOnItunes(cleanTitle, artist));
		if (q.allowArtist !== false) steps.push(() => (q.multiArtist ? pickArtistPicture(artist, q.seed ?? `${title}|${q.album ?? ""}`) : findArtistPicture(artist)));
	} else {
		steps.push(async () => {
			const data = await deezer(`search?q=${encodeURIComponent(cleanTitle)}&limit=5`);
			const hit = (data?.data ?? []).find((t) => similar(normalize(cleanTitle), normalize(t.title)));
			return hit?.album?.cover_xl ? { url: hit.album.cover_xl, source: "deezer", matched: { title: hit.title, artist: hit.artist?.name } } : null;
		});
	}
	for (const step of steps) {
		try {
			const found = await step();
			if (found) return found;
		} catch (e) {
			console.warn("Cover-Suche fehlgeschlagen:", e.message);
		}
	}
	return null;
}

/**
 * @param {{title: string, artist: string, album?: string, allowArtist?: boolean, useItunes?: boolean, multiArtist?: boolean, seed?: string}} q
 */
async function findCover(q) {
	const found = await locateCover(q);
	if (!found) return null;
	// Bild laden; klappt es nicht (z. B. Wikipedia gerade nicht erreichbar), das nächste Bild des Künstlers nehmen
	for (const url of [found.url, ...(found.fallbacks ?? [])].slice(0, 4)) {
		try {
			const img = await download(url);
			return { ...img, url, source: found.source, matched: found.matched, count: found.count };
		} catch (e) {
			console.warn("Cover-Download fehlgeschlagen:", e.message);
		}
	}
	return null;
}

const urlCache = new Map();
/** Nur die URL (für Discord), mit Cache */
async function findCoverUrl(q) {
	const key = `${normalize(q.artist)}|${normalize(q.title)}|${normalize(q.album)}`;
	if (urlCache.has(key)) return urlCache.get(key);
	const found = await locateCover({ ...q, useItunes: q.useItunes ?? true });
	const url = found?.url ?? null;
	urlCache.set(key, url);
	return url;
}

module.exports = { findCover, findCoverUrl, normalize };
