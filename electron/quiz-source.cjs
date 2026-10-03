// Songs für das Song-Quiz, die nicht aus der eigenen Bibliothek stammen:
// 30-Sekunden-Vorschauen der öffentlichen Deezer-API (ohne Konto/Schlüssel).

const { net } = require("electron");

const API = "https://api.deezer.com";

async function getJson(url) {
	const res = await net.fetch(url, { headers: { "User-Agent": "Verse/1.0" } });
	if (!res.ok) throw new Error(`Deezer antwortet mit ${res.status}`);
	const json = await res.json();
	if (json.error) throw new Error(json.error.message || "Deezer-Fehler");
	return json;
}

const toTrack = (t) => ({
	id: `dz-${t.id}`,
	title: t.title_short || t.title,
	artist: t.artist?.name ?? "",
	album: t.album?.title ?? "",
	cover: t.album?.cover_xl || t.album?.cover_big || t.album?.cover_medium || "",
	preview: t.preview,
	link: t.link,
	duration: 30,
});

async function findArtist(name) {
	const r = await getJson(`${API}/search/artist?q=${encodeURIComponent(name)}&limit=1`);
	const a = r.data?.[0];
	if (!a) throw new Error(`Künstler „${name}“ nicht gefunden`);
	return a;
}

async function artistTop(id, limit = 100) {
	const r = await getJson(`${API}/artist/${id}/top?limit=${limit}`);
	return r.data ?? [];
}

/**
 * @param {{ kind: "chart", genre?: number } | { kind: "artist", name: string, related?: boolean }} source
 */
async function fetchTracks(source) {
	let raw = [];
	if (source.kind === "chart") {
		raw = (await getJson(`${API}/chart/${Number(source.genre) || 0}/tracks?limit=100`)).data ?? [];
	} else if (source.kind === "artist") {
		const artist = await findArtist(source.name);
		raw = await artistTop(artist.id);
		if (source.related) {
			const related = (await getJson(`${API}/artist/${artist.id}/related?limit=6`)).data ?? [];
			const more = await Promise.all(related.slice(0, 6).map((a) => artistTop(a.id, 15).catch(() => [])));
			raw = raw.concat(...more);
		}
	}
	const seen = new Set();
	return raw
		.filter((t) => t.preview && t.readable !== false)
		.map(toTrack)
		.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
}

module.exports = { fetchTracks };
