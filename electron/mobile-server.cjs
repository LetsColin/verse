// Handy-Server: stellt Verse als Web-App fürs iPhone bereit und liefert Bibliothek, Songs, Cover und Lyrics.
// Erreichbar über Tailscale (HTTPS über „tailscale serve“) und optional im Heimnetz.
// Die native Verse-App (capacitor://localhost) meldet sich per Schlüssel im Header bzw. ?k= an;
// außerdem liegt hier die App selbst als AltStore-Quelle (/altstore/…) zum Installieren und Aktualisieren.
// Die Bibliothek selbst liegt in der IndexedDB des Hauptfensters – Anfragen dazu gehen per IPC dorthin.

const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { loopbackHost } = require("./security.cjs");

const MIME = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".webmanifest": "application/manifest+json; charset=utf-8",
	".png": "image/png",
	".jpg": "image/jpeg",
	".svg": "image/svg+xml",
	".wasm": "application/wasm",
	".woff2": "font/woff2",
	".mp3": "audio/mpeg",
	".m4a": "audio/mp4",
	".m4b": "audio/mp4",
	".mp4": "audio/mp4",
	".aac": "audio/aac",
	".wav": "audio/wav",
	".aif": "audio/aiff",
	".aiff": "audio/aiff",
	".flac": "audio/flac",
};

/** Formate, die das iPhone (Safari) direkt abspielen kann – alles andere wird nach AAC umgewandelt */
const IOS_NATIVE = new Set([".mp3", ".m4a", ".m4b", ".mp4", ".aac", ".wav", ".aif", ".aiff", ".flac"]);
const QUALITY_KBPS = { high: 256, low: 128 };

let server = null;
let options = null;
const sseClients = new Set();
let heartbeat = null;
let libraryCache = null;
const songPaths = new Map();
const coverCache = new Map();
const transcodes = new Map();
const pairAttempts = new Map();
/** 6-stelliger Code zum Koppeln (5 Minuten gültig, einmal verwendbar) */
let pin = null;

function newPin() {
	pin = { code: String(crypto.randomInt(0, 1_000_000)).padStart(6, "0"), expires: Date.now() + 5 * 60_000 };
	return { ...pin };
}

// ---------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------

function send(res, status, body, headers = {}) {
	res.writeHead(status, { "Cache-Control": "no-store", ...headers });
	res.end(body);
}

function sendJson(req, res, status, data) {
	const json = Buffer.from(JSON.stringify(data));
	const headers = { "Content-Type": MIME[".json"], "Cache-Control": "no-store" };
	if (json.length > 2048 && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
		res.writeHead(status, { ...headers, "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
		res.end(zlib.gzipSync(json));
	} else {
		res.writeHead(status, headers);
		res.end(json);
	}
}

function readBody(req, limit = 2 * 1024 * 1024) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		req.on("data", (c) => {
			size += c.length;
			if (size > limit) {
				reject(new Error("zu groß"));
				req.destroy();
			} else chunks.push(c);
		});
		req.on("end", () => {
			try {
				resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
			} catch (e) {
				reject(e);
			}
		});
		req.on("error", reject);
	});
}

function getCookie(req, name) {
	const m = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie || "");
	return m ? decodeURIComponent(m[1]) : "";
}

function safeEqual(a, b) {
	const x = Buffer.from(String(a));
	const y = Buffer.from(String(b));
	return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function requestToken(req, url) {
	const auth = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "");
	return auth?.[1] || url.searchParams.get("k") || getCookie(req, "verse_token");
}

const isAuthed = (req, url) => !!options?.token && safeEqual(requestToken(req, url), options.token);

/** Die native App läuft unter capacitor://localhost und braucht dafür CORS-Freigaben */
const APP_ORIGINS = new Set(["capacitor://localhost", "ionic://localhost"]);
function allowedOrigin(origin) {
	if (!origin) return false;
	if (APP_ORIGINS.has(origin)) return true;
	return !!options?.devOrigins && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
}

/** Datei mit Range-Unterstützung senden (Safari fragt Audio immer in Stücken an) */
async function sendFile(req, res, filePath, extraHeaders = {}) {
	let stat;
	try {
		stat = await fsp.stat(filePath);
	} catch {
		return send(res, 404, "Not found");
	}
	const type = MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
	const base = { "Content-Type": type, "Accept-Ranges": "bytes", ...extraHeaders };
	const range = req.headers.range;
	if (range) {
		const m = /bytes=(\d*)-(\d*)/.exec(range);
		let start = m?.[1] ? Number.parseInt(m[1], 10) : 0;
		let end = m?.[2] ? Number.parseInt(m[2], 10) : stat.size - 1;
		if (m && !m[1] && m[2]) {
			start = Math.max(0, stat.size - Number.parseInt(m[2], 10));
			end = stat.size - 1;
		}
		end = Math.min(end, stat.size - 1);
		if (start > end || start >= stat.size) {
			return send(res, 416, "", { "Content-Range": `bytes */${stat.size}` });
		}
		res.writeHead(206, { ...base, "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${stat.size}` });
		if (req.method === "HEAD") return res.end();
		fs.createReadStream(filePath, { start, end }).pipe(res);
		return;
	}
	res.writeHead(200, { ...base, "Content-Length": stat.size });
	if (req.method === "HEAD") return res.end();
	fs.createReadStream(filePath).pipe(res);
}

// ---------------------------------------------------------------------------
// Umwandlung für das iPhone (AAC in M4A)
// ---------------------------------------------------------------------------

function transcodeForMobile(filePath, kbps) {
	const dir = path.join(options.cacheDir, "mobile-transcode");
	fs.mkdirSync(dir, { recursive: true });
	const key = crypto.createHash("sha1").update(`${filePath}|${kbps}`).digest("hex");
	const out = path.join(dir, `${key}.m4a`);
	if (transcodes.has(out)) return transcodes.get(out);
	const task = (async () => {
		const src = await fsp.stat(filePath);
		const done = await fsp.stat(out).catch(() => null);
		if (done && done.mtimeMs >= src.mtimeMs && done.size > 0) return out;
		const tmp = `${out}.part`;
		await new Promise((resolve, reject) => {
			const proc = spawn(options.ffmpegPath, [
				"-y", "-loglevel", "error", "-i", filePath, "-vn", "-map_metadata", "-1",
				"-c:a", "aac", "-b:a", `${kbps}k`, "-movflags", "+faststart", "-f", "mp4", tmp,
			], { windowsHide: true });
			let err = "";
			proc.stderr.on("data", (d) => {
				err = (err + d).slice(-2000);
			});
			proc.on("error", reject);
			proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`FFmpeg (${code}): ${err}`))));
		});
		await fsp.rename(tmp, out);
		pruneTranscodes(dir).catch(() => {});
		return out;
	})();
	transcodes.set(out, task);
	task.then(() => transcodes.delete(out), () => transcodes.delete(out));
	return task;
}

/** Umwandlungs-Zwischenspeicher auf höchstens 3 GB begrenzen (älteste zuerst löschen) */
async function pruneTranscodes(dir) {
	const files = [];
	for (const name of await fsp.readdir(dir)) {
		if (!name.endsWith(".m4a")) continue;
		const st = await fsp.stat(path.join(dir, name)).catch(() => null);
		if (st) files.push({ p: path.join(dir, name), size: st.size, used: st.atimeMs });
	}
	let total = files.reduce((n, f) => n + f.size, 0);
	for (const f of files.sort((a, b) => a.used - b.used)) {
		if (total <= 3 * 1024 ** 3) break;
		await fsp.rm(f.p, { force: true });
		total -= f.size;
	}
}

// ---------------------------------------------------------------------------
// Bibliothek (aus dem Hauptfenster)
// ---------------------------------------------------------------------------

async function getLibrary() {
	if (libraryCache) return libraryCache;
	const lib = await options.request("library", {});
	songPaths.clear();
	for (const s of lib.songs) {
		songPaths.set(s.id, s.filePath);
		// Endung der Datei, die das iPhone bei „Original“ bekommt (nicht abspielbare Formate → AAC)
		const ext = path.extname(s.filePath || "").toLowerCase();
		s.ext = IOS_NATIVE.has(ext) ? ext : ".m4a";
		delete s.filePath;
	}
	libraryCache = lib;
	return lib;
}

async function songPath(id) {
	if (!songPaths.has(id)) {
		libraryCache = null;
		await getLibrary();
	}
	return songPaths.get(id);
}

function broadcast(event, data) {
	const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
	for (const res of sseClients) res.write(msg);
}

// ---------------------------------------------------------------------------
// Anfragen
// ---------------------------------------------------------------------------

async function handleApi(req, res, url) {
	const p = url.pathname;

	if (p === "/api/pair" && req.method === "POST") {
		const ip = req.socket.remoteAddress || "";
		const now = Date.now();
		const tries = (pairAttempts.get(ip) || []).filter((t) => now - t < 60_000);
		if (tries.length >= 10) return sendJson(req, res, 429, { error: "Zu viele Versuche" });
		tries.push(now);
		pairAttempts.set(ip, tries);
		const body = await readBody(req);
		const tokenOk = !!options.token && safeEqual(body.token || "", options.token);
		const pinOk = !!pin && pin.expires > now && safeEqual(String(body.pin || "").replace(/\D/g, ""), pin.code);
		if (!tokenOk && !pinOk) return sendJson(req, res, 403, { error: "Falscher Code" });
		if (pinOk) pin = null;
		res.writeHead(200, {
			"Content-Type": MIME[".json"],
			"Set-Cookie": `verse_token=${encodeURIComponent(options.token)}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict${req.headers["x-forwarded-proto"] === "https" ? "; Secure" : ""}`,
		});
		// Die native App speichert den Schlüssel selbst (keine Cookies zwischen App und PC)
		return res.end(JSON.stringify({ ok: true, name: options.name, ...(body.app ? { token: options.token } : {}) }));
	}

	if (!isAuthed(req, url)) return sendJson(req, res, 401, { error: "Nicht gekoppelt" });

	if (p === "/api/hello") {
		const app = readAppInfo();
		return sendJson(req, res, 200, {
			ok: true,
			name: options.name,
			version: options.version,
			lan: options.lanUrls?.() ?? [],
			// neueste Verse-App, die am PC zum Installieren bereitliegt
			app: app ? { version: app.version, build: app.build } : null,
		});
	}

	if (p === "/api/library") return sendJson(req, res, 200, await getLibrary());

	if (p === "/api/events") {
		res.writeHead(200, {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-store",
			Connection: "keep-alive",
			"X-Accel-Buffering": "no",
		});
		res.write(`event: hello\ndata: ${JSON.stringify({ version: libraryCache?.version ?? 0 })}\n\n`);
		sseClients.add(res);
		req.on("close", () => sseClients.delete(res));
		return;
	}

	let m = /^\/api\/cover\/([\w-]+)$/.exec(p);
	if (m) {
		const size = Math.min(1200, Math.max(64, Number(url.searchParams.get("s")) || 600));
		const v = url.searchParams.get("v") || "";
		const key = `${m[1]}|${v}|${size}`;
		let cover = coverCache.get(key);
		if (!cover) {
			cover = await options.request("cover", { id: m[1], size });
			if (!cover) return send(res, 404, "");
			coverCache.set(key, cover);
			if (coverCache.size > 400) coverCache.delete(coverCache.keys().next().value);
		}
		return send(res, 200, Buffer.from(cover.data), {
			"Content-Type": cover.type || "image/jpeg",
			"Cache-Control": "private, max-age=31536000, immutable",
		});
	}

	m = /^\/api\/playlist-cover\/(\d+)$/.exec(p);
	if (m) {
		const cover = await options.request("playlistCover", { id: Number(m[1]) });
		if (!cover) return send(res, 404, "");
		return send(res, 200, Buffer.from(cover.data), {
			"Content-Type": cover.type || "image/jpeg",
			"Cache-Control": "private, max-age=31536000, immutable",
		});
	}

	m = /^\/api\/lyrics\/([\w-]+)$/.exec(p);
	if (m) return sendJson(req, res, 200, (await options.request("lyrics", { id: m[1] })) ?? {});

	// /api/stream/<id> oder /api/stream/<id>.<endung> (AVPlayer erkennt das Format an der Endung)
	m = /^\/api\/stream\/([\w-]+)(?:\.\w{2,5})?$/.exec(p);
	if (m) {
		const file = await songPath(m[1]);
		if (!file) return send(res, 404, "Song nicht gefunden");
		const quality = url.searchParams.get("q") || "original";
		const ext = path.extname(file).toLowerCase();
		const kbps = QUALITY_KBPS[quality] ?? (IOS_NATIVE.has(ext) ? 0 : QUALITY_KBPS.high);
		try {
			const target = kbps ? await transcodeForMobile(file, kbps) : file;
			return await sendFile(req, res, target, { "Cache-Control": "private, max-age=86400" });
		} catch (e) {
			return send(res, 500, String(e?.message || e));
		}
	}

	// Weitere Daten für die App (Rückblick, Meilensteine, Song des Tages, Quiz, PC-Steuerung)
	m = /^\/api\/call\/(stats|milestones|songOfDay|quizPool|nowPlaying|control|wrapped|songInfo|saveLyrics)$/.exec(p);
	if (m && req.method === "POST") {
		const body = await readBody(req);
		return sendJson(req, res, 200, (await options.request(m[1], body)) ?? null);
	}

	if (req.method === "POST") {
		const body = await readBody(req);
		const actions = {
			"/api/favorite": "favorite",
			"/api/plays": "plays",
			"/api/playlist/add": "playlistAdd",
			"/api/playlist/remove": "playlistRemove",
			"/api/playlist/create": "playlistCreate",
		};
		if (actions[p]) return sendJson(req, res, 200, (await options.request(actions[p], body)) ?? { ok: true });
	}

	return sendJson(req, res, 404, { error: "Unbekannt" });
}

async function handleStatic(req, res, url) {
	let rel = decodeURIComponent(url.pathname);
	if (rel === "/" || rel === "/index.html") rel = "/mobile.html";
	const file = path.normalize(path.join(options.distDir, rel));
	const relative = path.relative(options.distDir, file);
	if (relative.startsWith("..") || path.isAbsolute(relative)) return send(res, 403, "");
	// nur die Handy-App ausliefern, nicht die Desktop-Seite
	if (rel.endsWith(".html") && rel !== "/mobile.html") return send(res, 404, "");
	const immutable = rel.startsWith("/assets/");
	return sendFile(req, res, file, {
		"Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
	});
}

// ---------------------------------------------------------------------------
// Verse-App zum Installieren (AltStore-Quelle)
// ---------------------------------------------------------------------------

function readAppInfo() {
	if (!options.appDir) return null;
	try {
		return JSON.parse(fs.readFileSync(path.join(options.appDir, "app.json"), "utf8"));
	} catch {
		return null;
	}
}

function publicBase(req) {
	const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
	const proto = req.headers["x-forwarded-proto"] || (/\.ts\.net(:\d+)?$/.test(host) ? "https" : "http");
	return `${proto}://${host}`;
}

const APP_DESCRIPTION =
	"Spielt deine Verse-Bibliothek vom PC ab – zu Hause und unterwegs (über Tailscale). Mit Lyrics, Downloads für offline und Synchronisierung von Lieblingssongs, Playlists und Hörstatistik.";

async function handleAltStore(req, res, url) {
	const p = url.pathname;
	const info = readAppInfo();
	if (p === "/altstore/Verse.ipa") {
		if (!info) return send(res, 404, "Noch keine App-Datei");
		return sendFile(req, res, path.join(options.appDir, "Verse.ipa"), { "Content-Type": "application/octet-stream" });
	}
	if (p === "/altstore/icon.png") return sendFile(req, res, path.join(options.distDir, "icon-512.png"));
	if (p === "/altstore/source.json") {
		const base = publicBase(req);
		const versions = info
			? [
					{
						version: info.version,
						buildVersion: String(info.build),
						date: info.date,
						localizedDescription: info.notes || "Neue Version von Verse",
						downloadURL: `${base}/altstore/Verse.ipa`,
						size: info.size,
						minOSVersion: "15.0",
					},
				]
			: [];
		return sendJson(req, res, 200, {
			name: `Verse auf ${options.name}`,
			subtitle: "Deine Musik vom PC",
			iconURL: `${base}/altstore/icon.png`,
			tintColor: "#E93D82",
			apps: [
				{
					name: "Verse",
					bundleIdentifier: "de.colin.verse",
					developerName: "Verse",
					subtitle: "Deine Musik vom PC – mit Lyrics",
					localizedDescription: APP_DESCRIPTION,
					iconURL: `${base}/altstore/icon.png`,
					tintColor: "#E93D82",
					category: "entertainment",
					versions,
					appPermissions: {
						entitlements: [],
						privacy: { NSLocalNetworkUsageDescription: "Verse verbindet sich mit deinem PC, um deine Musik abzuspielen." },
					},
				},
			],
			news: [],
		});
	}
	return send(res, 404, "");
}

/** Seite zum Installieren auf dem iPhone (aus dem QR-Code in Verse am PC) */
function sendInstallPage(req, res) {
	const source = `${publicBase(req)}/altstore/source.json`;
	const info = readAppInfo();
	const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
	const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Verse installieren</title><style>
body{font:17px -apple-system,system-ui,sans-serif;margin:0;padding:32px 22px;background:#111113;color:#f2f2f5;text-align:center}
img{width:96px;height:96px;border-radius:22px}h1{margin:14px 0 4px}p{color:#a0a0ab;line-height:1.45}
a.b{display:block;margin:14px auto;max-width:340px;padding:15px;border-radius:14px;background:#e93d82;color:#fff;text-decoration:none;font-weight:600}
a.s{background:#2a2a30}code{display:block;word-break:break-all;background:#1d1d22;padding:10px;border-radius:10px;font-size:13px;margin:8px auto;max-width:340px;user-select:all;-webkit-user-select:all}
ol{text-align:left;max-width:340px;margin:18px auto;color:#c9c9d1;padding-left:22px;line-height:1.5}
</style></head><body>
<img src="/altstore/icon.png" alt=""><h1>Verse fürs iPhone</h1>
<p>${info ? `Version ${esc(info.version)} (${esc(info.build)})` : "Am PC wurde noch keine App-Datei hinterlegt."}</p>
<a class="b" href="altstore://source?url=${encodeURIComponent(source)}">Quelle zu AltStore hinzufügen</a>
<ol><li>Öffnet AltStore. Falls nicht: in AltStore <b>Quellen → +</b> tippen und diese Adresse einfügen:</li></ol>
<code>${esc(source)}</code>
<ol start="2"><li>Bei Verse auf <b>Installieren</b> tippen (AltServer am PC muss laufen, gleiches WLAN).</li><li>Beim ersten Mal: <b>Einstellungen → Datenschutz &amp; Sicherheit → Entwicklermodus</b> einschalten.</li><li>Verse öffnen und den QR-Code „Verse-App koppeln“ am PC mit der Kamera scannen.</li></ol>
${info ? `<a class="b s" href="/altstore/Verse.ipa">App-Datei direkt laden (.ipa)</a>` : ""}
</body></html>`;
	send(res, 200, html, { "Content-Type": MIME[".html"] });
}

async function handle(req, res) {
	res.setHeader("Referrer-Policy", "no-referrer");
	res.setHeader("X-Content-Type-Options", "nosniff");
	if (req.headers.origin && !allowedOrigin(req.headers.origin) && req.headers.origin !== publicBase(req)) return send(res, 403, "Origin not allowed");
	const url = new URL(req.url, "http://verse.local");
	res.setHeader("X-Content-Type-Options", "nosniff");
	res.setHeader("Referrer-Policy", "no-referrer");
	const origin = req.headers.origin;
	if (allowedOrigin(origin)) {
		res.setHeader("Access-Control-Allow-Origin", origin);
		res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
		res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
		res.setHeader("Access-Control-Max-Age", "600");
		res.setHeader("Vary", "Origin");
	}
	try {
		if (req.method === "OPTIONS") return send(res, 204, "");
		if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
		if (url.pathname.startsWith("/altstore/")) return await handleAltStore(req, res, url);
		if (url.pathname === "/app" || url.pathname === "/app/") return sendInstallPage(req, res);
		if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "");
		return await handleStatic(req, res, url);
	} catch (e) {
		console.error("Handy-Server", e);
		if (!res.headersSent) send(res, 500, String(e?.message || e));
		else res.end();
	}
}

// ---------------------------------------------------------------------------
// Steuerung
// ---------------------------------------------------------------------------

function start(opts) {
	if (!loopbackHost(opts.host) || !/^[A-Za-z0-9_-]{24,}$/.test(opts.token || "")) {
		return Promise.reject(new Error("Handy-Zugang benötigt einen sicheren Schlüssel und einen lokalen HTTPS-Proxy"));
	}
	stop();
	options = opts;
	libraryCache = null;
	return new Promise((resolve, reject) => {
		server = http.createServer(handle);
		server.keepAliveTimeout = 65_000;
		server.on("error", (e) => {
			server = null;
			reject(e);
		});
		server.listen(opts.port, opts.host, () => {
			heartbeat = setInterval(() => {
				for (const res of sseClients) res.write(": ping\n\n");
			}, 25_000);
			resolve({ port: opts.port, host: opts.host });
		});
	});
}

function stop() {
	clearInterval(heartbeat);
	for (const res of sseClients) res.end();
	sseClients.clear();
	if (server) server.close();
	server = null;
}

/** Bibliothek hat sich geändert → Zwischenspeicher leeren und verbundene Handys benachrichtigen */
function libraryChanged() {
	libraryCache = null;
	coverCache.clear();
	broadcast("library", { at: Date.now() });
}

const running = () => !!server?.listening;
const clients = () => sseClients.size;

module.exports = { start, stop, libraryChanged, running, clients, newPin };
