// Verse – Service Worker der iPhone-App
// • App selbst: zuerst Netz, sonst Offline-Kopie (damit sie auch ohne PC startet)
// • Cover: einmal geladen → aus dem Speicher (Adressen enthalten eine Version)
// • Heruntergeladene Songs: aus dem Speicher, mit Range-Antworten (Safari lädt Audio in Stücken)

const SHELL = "verse-shell-v1";
const COVERS = "verse-covers-v1";
const AUDIO = "verse-audio-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
	const url = new URL(e.request.url);
	if (url.origin !== self.location.origin || e.request.method !== "GET") return;
	const p = url.pathname;
	if (p.startsWith("/api/stream/")) return e.respondWith(audioResponse(e.request, url));
	if (p.startsWith("/api/cover/") || p.startsWith("/api/playlist-cover/")) return e.respondWith(cacheFirst(COVERS, e.request));
	if (p.startsWith("/api/")) return;
	if (p.startsWith("/assets/")) return e.respondWith(cacheFirst(SHELL, e.request));
	e.respondWith(networkFirst(SHELL, e.request));
});

async function cacheFirst(name, request) {
	const cache = await caches.open(name);
	const hit = await cache.match(request);
	if (hit) return hit;
	const res = await fetch(request);
	if (res.ok) cache.put(request, res.clone());
	return res;
}

/** Netz zuerst (mit Zeitlimit, falls der PC aus ist), sonst die gespeicherte Version */
async function networkFirst(name, request) {
	const cache = await caches.open(name);
	const key = request.mode === "navigate" ? "/" : request;
	try {
		const res = await Promise.race([
			fetch(request),
			new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000)),
		]);
		if (res.ok) cache.put(key, res.clone());
		return res;
	} catch (err) {
		const hit = (await cache.match(key, { ignoreSearch: true })) || (await cache.match("/"));
		if (hit) return hit;
		throw err;
	}
}

async function audioResponse(request, url) {
	const cache = await caches.open(AUDIO);
	const hit = await cache.match(url.pathname);
	if (!hit) return fetch(request);
	const blob = await hit.blob();
	const type = hit.headers.get("Content-Type") || "audio/mpeg";
	const range = request.headers.get("Range");
	if (!range) {
		return new Response(blob, {
			status: 200,
			headers: { "Content-Type": type, "Content-Length": String(blob.size), "Accept-Ranges": "bytes" },
		});
	}
	const m = /bytes=(\d*)-(\d*)/.exec(range);
	let start = m && m[1] ? Number.parseInt(m[1], 10) : 0;
	let end = m && m[2] ? Number.parseInt(m[2], 10) : blob.size - 1;
	if (m && !m[1] && m[2]) {
		start = blob.size - Number.parseInt(m[2], 10);
		end = blob.size - 1;
	}
	end = Math.min(end, blob.size - 1);
	if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${blob.size}` } });
	return new Response(blob.slice(start, end + 1, type), {
		status: 206,
		headers: {
			"Content-Type": type,
			"Content-Length": String(end - start + 1),
			"Content-Range": `bytes ${start}-${end}/${blob.size}`,
			"Accept-Ranges": "bytes",
		},
	});
}
