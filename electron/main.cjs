// Electron-Hauptprozess von Verse.
// Übernimmt alles, was im Original vom Rust/Tauri-Backend erledigt wird:
// Dateizugriff, Metadaten, Ordner-Scan, WS-Protokoll-Server, globale Tastenkürzel,
// Taskleisten-Lyrics, Screenshots, TTML-DB-Synchronisation und Erweiterungen.

const {
	app,
	BrowserWindow,
	Menu,
	ipcMain,
	dialog,
	shell,
	protocol,
	globalShortcut,
	nativeTheme,
	screen,
	session,
	desktopCapturer,
	net,
} = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const { Readable } = require("node:stream");
const { pathToFileURL } = require("node:url");

const wsServer = require("./ws-server.cjs");
const ttmlDb = require("./ttml-db.cjs");
const coverFinder = require("./cover-finder.cjs");
const discordRpc = require("./discord-rpc.cjs");
const system = require("./system-integration.cjs");
const quizSource = require("./quiz-source.cjs");
const mobileServer = require("./mobile-server.cjs");
const tailscale = require("./tailscale.cjs");
const autosync = require("./autosync.cjs");
const { createFolderWatcher } = require("./folder-watch.cjs");
const { createTranscoder } = require("./transcode.cjs");
const { trustedSender, extensionPath, mediaFilePath } = require("./security.cjs");
const { createExtensionTrust, digest } = require("./extension-trust.cjs");

const DEV_URL = !app.isPackaged && /^http:\/\/(localhost|127\.0\.0\.1):\d+\/?$/.test(process.env.VITE_DEV_SERVER_URL || "")
	? process.env.VITE_DEV_SERVER_URL : undefined;
// Separater Datenordner (z. B. für Tests): AMLL_USER_DATA=C:\pfad
if (process.env.AMLL_USER_DATA) {
	app.setPath("userData", process.env.AMLL_USER_DATA);
	// Testinstanzen dürfen nichts in die echten Dokumente schreiben (z. B. automatische Backups)
	const docs = path.join(process.env.AMLL_USER_DATA, "Documents");
	fs.mkdirSync(docs, { recursive: true });
	app.setPath("documents", docs);
} else migrateFromOldName();

// Nur ein Verse pro Datenordner: weitere Starts (z. B. Doppelklick auf eine MP3) landen im laufenden Fenster
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) app.quit();

/**
 * Die App hieß früher „AMLL Clone“. Beim ersten Start als „Verse“ werden Bibliothek,
 * Einstellungen, Erweiterungen und Backups übernommen (der alte Ordner bleibt als Sicherung erhalten).
 */
function migrateFromOldName() {
	try {
		const appData = app.getPath("appData");
		const oldDir = path.join(appData, "AMLL Clone");
		const newDir = path.join(appData, "Verse");
		if (fs.existsSync(oldDir) && !fs.existsSync(newDir)) {
			fs.cpSync(oldDir, newDir, {
				recursive: true,
				// Caches nicht mitkopieren
				filter: (src) => !/[\\/](Cache|Code Cache|GPUCache|DawnGraphiteCache|DawnWebGPUCache|GrShaderCache|GPUPersistentCache|Crashpad)([\\/]|$)/.test(src),
			});
		}
		app.setPath("userData", newDir);
		const docs = app.getPath("documents");
		const oldBackups = path.join(docs, "AMLL Clone Backups");
		const newBackups = path.join(docs, "Verse Backups");
		if (fs.existsSync(oldBackups) && !fs.existsSync(newBackups)) fs.renameSync(oldBackups, newBackups);
	} catch (e) {
		console.error("Übernahme der alten Daten fehlgeschlagen", e);
	}
}
const AUDIO_EXTS = new Set([
	".mp3", ".flac", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".m4b", ".aac",
	".alac", ".aiff", ".aif", ".ape", ".wma", ".wv", ".dsf", ".dff", ".mka",
	".webm", ".tta", ".mp2", ".mpc", ".caf", ".mp4",
]);
const LYRIC_EXTS = ["ttml", "lys", "yrc", "qrc", "eslrc", "lrc"];
const OPENABLE_EXTS = new Set([...AUDIO_EXTS, ...LYRIC_EXTS.map((e) => `.${e}`)]);

/** Dateien aus der Kommandozeile („Öffnen mit Verse“, Doppelklick im Explorer) */
function filesFromArgv(argv, cwd = process.cwd()) {
	return argv
		.slice(1)
		.filter((a) => a && !a.startsWith("--"))
		.map((a) => path.resolve(cwd, a))
		.filter((p) => {
			if (!OPENABLE_EXTS.has(path.extname(p).toLowerCase())) return false;
			try {
				return fs.statSync(p).isFile();
			} catch {
				return false;
			}
		});
}

let pendingOpenFiles = filesFromArgv(process.argv);
let rendererWantsFiles = false;
let openFilesTimer = null;
const queuedOpenFiles = [];

/** Explorer startet bei Mehrfachauswahl je Datei einen Prozess – kurz sammeln und gemeinsam abspielen */
function openFilesLater(files) {
	queuedOpenFiles.push(...files);
	clearTimeout(openFilesTimer);
	openFilesTimer = setTimeout(() => {
		const list = [...new Set(queuedOpenFiles.splice(0))];
		if (rendererWantsFiles) send("app:openFiles", list);
		else pendingOpenFiles.push(...list);
	}, 350);
}

app.on("second-instance", (_e, argv, workingDirectory) => {
	if (mainWindow) {
		if (mainWindow.isMinimized()) mainWindow.restore();
		if (!mainWindow.isVisible()) mainWindow.show();
		mainWindow.focus();
	}
	const files = filesFromArgv(argv, workingDirectory);
	if (files.length) openFilesLater(files);
});

protocol.registerSchemesAsPrivileged([
	{
		scheme: "amll-media",
		privileges: {
			standard: true,
			secure: true,
			supportFetchAPI: true,
			stream: true,
			bypassCSP: false,
			corsEnabled: true,
		},
	},
]);

/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {BrowserWindow | null} */
let taskbarWindow = null;
/** @type {BrowserWindow | null} */
let screenshotWindow = null;
const extensionWindows = new Map();
let taskbarSettings = { align: "auto", mode: "auto", theme: "auto" };
let taskbarTopmostTimer = null;

const extensionDir = () => path.join(app.getPath("userData"), "extensions");
const extensionTrust = createExtensionTrust(app.getPath("userData"));

function secureWindow(win) {
	win.webContents.on("will-navigate", (event) => event.preventDefault());
	win.webContents.setWindowOpenHandler(({ url }) => {
		if (/^https?:\/\//.test(url)) shell.openExternal(url);
		return { action: "deny" };
	});
}

function appUrl(hash = "") {
	if (DEV_URL) return `${DEV_URL}/#${hash}`;
	return `${pathToFileURL(path.join(__dirname, "..", "dist", "index.html")).href}#${hash}`;
}

function createMainWindow() {
	const startMinimized = system.startedMinimized();
	mainWindow = new BrowserWindow({
		show: !startMinimized,
		width: 1200,
		height: 800,
		minWidth: 480,
		minHeight: 360,
		frame: false,
		backgroundColor: "#00000000",
		title: "Verse",
		icon: path.join(__dirname, "icon.png"),
		webPreferences: {
			preload: path.join(__dirname, "preload.cjs"),
			sandbox: true,
			contextIsolation: true,
			nodeIntegration: false,
			// Im Hintergrund darf Windows Verse herunterstufen. Solange Musik läuft, schaltet der
			// Renderer das ab (win:setBackgroundThrottling), damit Übergänge auf die Millisekunde passen.
			backgroundThrottling: true,
			autoplayPolicy: "no-user-gesture-required",
			// keine Rechtschreibprüfung (spart Speicher und Rechenzeit beim Tippen)
			spellcheck: false,
			// kompilierten Code sofort zwischenspeichern → schnellerer Start
			v8CacheOptions: "bypassHeatCheck",
		},
	});
	mainWindow.loadURL(appUrl("/"));
	// Autostart „minimiert“: nur als Symbol in der Taskleiste
	if (startMinimized) mainWindow.minimize();
	mainWindow.on("maximize", () => send("win:maximized", true));
	mainWindow.on("unmaximize", () => send("win:maximized", false));
	mainWindow.on("enter-full-screen", () => send("win:fullscreen", true));
	mainWindow.on("leave-full-screen", () => send("win:fullscreen", false));
	mainWindow.on("closed", () => {
		mainWindow = null;
		for (const win of BrowserWindow.getAllWindows()) win.destroy();
		app.quit();
	});
	secureWindow(mainWindow);
}

// Anfragen des Handy-Servers an das Hauptfenster (dort liegt die Bibliothek in der IndexedDB)
const mobileRequests = new Map();
let mobileRequestSeq = 0;
function requestFromRenderer(method, params) {
	return new Promise((resolve, reject) => {
		if (!mainWindow || mainWindow.isDestroyed()) return reject(new Error("Verse-Fenster ist nicht bereit"));
		const id = ++mobileRequestSeq;
		const timer = setTimeout(() => {
			mobileRequests.delete(id);
			reject(new Error("Zeitüberschreitung"));
		}, 20000);
		mobileRequests.set(id, { resolve, reject, timer });
		mainWindow.webContents.send("mobile:request", id, method, params);
	});
}

// Verse-App fürs iPhone (.ipa aus dem GitHub-Build) – wird über den Handy-Server an AltStore verteilt
const iosAppDir = () => path.join(app.getPath("userData"), "ios-app");

function iosAppInfo() {
	try {
		return JSON.parse(fs.readFileSync(path.join(iosAppDir(), "app.json"), "utf8"));
	} catch {
		return null;
	}
}

async function importIosApp(file) {
	const JSZip = require("jszip");
	const data = await fs.promises.readFile(file);
	const zip = await JSZip.loadAsync(data);
	const entry = Object.keys(zip.files).find((n) => /^Payload\/[^/]+\.app\/public\/build\.json$/.test(n));
	if (!entry || !Object.keys(zip.files).some((n) => n.startsWith("Payload/"))) throw new Error("Das ist keine Verse-App-Datei.");
	const build = JSON.parse(await zip.file(entry).async("string"));
	const dir = iosAppDir();
	await fs.promises.mkdir(dir, { recursive: true });
	await fs.promises.copyFile(file, path.join(dir, "Verse.ipa"));
	const info = {
		version: String(build.version || "1.0.0"),
		build: String(build.build || "1"),
		date: String(build.date || new Date().toISOString()).slice(0, 10),
		notes: build.notes || "",
		size: data.length,
	};
	await fs.promises.writeFile(path.join(dir, "app.json"), JSON.stringify(info, null, 2));
	return info;
}

function mobileStatus() {
	const lanUrls = [];
	for (const list of Object.values(os.networkInterfaces())) {
		for (const a of list || []) if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254")) lanUrls.push(a.address);
	}
	return { running: mobileServer.running(), clients: mobileServer.clients(), lanAddresses: lanUrls };
}

let folderWatcher = null;

function send(channel, ...args) {
	if (mainWindow && !mainWindow.isDestroyed()) {
		mainWindow.webContents.send(channel, ...args);
	}
}

// ---------------------------------------------------------------------------
// Lokale Mediendateien über ein eigenes Protokoll (mit Range-Support für Seeking)
// ---------------------------------------------------------------------------

const MIME = {
	".mp3": "audio/mpeg", ".flac": "audio/flac", ".wav": "audio/wav", ".ogg": "audio/ogg",
	".oga": "audio/ogg", ".opus": "audio/ogg", ".m4a": "audio/mp4", ".m4b": "audio/mp4",
	".aac": "audio/aac", ".webm": "audio/webm", ".mka": "audio/x-matroska",
	".mp4": "video/mp4", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
	".webp": "image/webp", ".gif": "image/gif", ".aiff": "audio/aiff", ".aif": "audio/aiff",
};

function handleMediaProtocol() {
	protocol.handle("amll-media", async (request) => {
		let filePath;
		try { filePath = mediaFilePath(request.url); } catch { return new Response("Invalid path", { status: 400 }); }
		let stat;
		try {
			stat = await fsp.stat(filePath);
		} catch {
			return new Response("Not found", { status: 404 });
		}
		const type = MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
		const range = request.headers.get("range");
		if (range) {
			const m = /bytes=(\d*)-(\d*)/.exec(range);
			let start = m && m[1] ? Number.parseInt(m[1], 10) : 0;
			let end = m && m[2] ? Number.parseInt(m[2], 10) : stat.size - 1;
			if (m && !m[1] && m[2]) {
				start = Math.max(0, stat.size - Number.parseInt(m[2], 10));
				end = stat.size - 1;
			}
			end = Math.min(end, stat.size - 1);
			if (start > end || start >= stat.size) {
				return new Response(null, {
					status: 416,
					headers: { "Content-Range": `bytes */${stat.size}` },
				});
			}
			const stream = fs.createReadStream(filePath, { start, end });
			return new Response(Readable.toWeb(stream), {
				status: 206,
				headers: {
					"Content-Type": type,
					"Content-Length": String(end - start + 1),
					"Content-Range": `bytes ${start}-${end}/${stat.size}`,
					"Accept-Ranges": "bytes",
					"Access-Control-Allow-Origin": "*",
				},
			});
		}
		return new Response(Readable.toWeb(fs.createReadStream(filePath)), {
			status: 200,
			headers: {
				"Content-Type": type,
				"Content-Length": String(stat.size),
				"Accept-Ranges": "bytes",
				"Access-Control-Allow-Origin": "*",
			},
		});
	});
}

// ---------------------------------------------------------------------------
// Metadaten
// ---------------------------------------------------------------------------

let musicMetadataModule = null;
async function mm() {
	if (!musicMetadataModule) musicMetadataModule = await import("music-metadata");
	return musicMetadataModule;
}

function guessLyricFormat(text) {
	const t = text.trimStart();
	if (t.startsWith("<") && /<tt[\s>]/.test(t)) return "ttml";
	if (/^\[\d+,\d+\]/m.test(t) && /\(\d+,\d+,\d+\)/.test(t)) return "yrc";
	if (/\[\d+,\d+\]/.test(t) && /\(\d+,\d+\)/.test(t)) return "qrc";
	if (/^\[\d+\]/m.test(t) && /\(\d+,\d+\)/.test(t)) return "lys";
	if (/\[\d+:\d+[.:]\d+\][^[\n]*\[\d+:\d+[.:]\d+\]/.test(t)) return "eslrc";
	if (/\[\d+:\d+/.test(t)) return "lrc";
	return "lrc";
}

async function findSidecarLyric(filePath) {
	const dir = path.dirname(filePath);
	const base = path.basename(filePath, path.extname(filePath));
	for (const ext of LYRIC_EXTS) {
		const candidate = path.join(dir, `${base}.${ext}`);
		try {
			const text = await fsp.readFile(candidate, "utf8");
			if (text.trim()) return { lyric: text, lyricFormat: ext };
		} catch {}
	}
	return null;
}

async function readMetadata(filePath) {
	const { parseFile } = await mm();
	let meta = null;
	try {
		meta = await parseFile(filePath, { duration: true, skipCovers: false });
	} catch (e) {
		console.warn("Metadaten konnten nicht gelesen werden", filePath, e);
	}
	const common = meta?.common ?? {};
	const format = meta?.format ?? {};
	const picture = common.picture?.[0];
	let lyric = "";
	let lyricFormat = "";
	const sidecar = await findSidecarLyric(filePath);
	if (sidecar) {
		lyric = sidecar.lyric;
		lyricFormat = sidecar.lyricFormat;
	} else if (common.lyrics && common.lyrics.length > 0) {
		const l = common.lyrics[0];
		if (typeof l === "string") {
			lyric = l;
		} else if (l?.syncText?.length) {
			lyric = l.syncText
				.map((s) => {
					const ms = s.timestamp ?? 0;
					const mm2 = String(Math.floor(ms / 60000)).padStart(2, "0");
					const ss = ((ms % 60000) / 1000).toFixed(2).padStart(5, "0");
					return `[${mm2}:${ss}]${s.text}`;
				})
				.join("\n");
		} else if (l?.text) {
			lyric = l.text;
		}
		if (lyric) lyricFormat = guessLyricFormat(lyric);
	}
	const codecRaw = (format.codec || format.container || "").toString();
	let mtime = 0;
	try {
		mtime = (await fsp.stat(filePath)).mtimeMs;
	} catch {}
	return {
		mtime,
		name: common.title || path.basename(filePath, path.extname(filePath)),
		artist: (common.artists && common.artists.join("/")) || common.artist || "",
		album: common.album || "",
		duration: format.duration || 0,
		cover: picture ? new Uint8Array(picture.data) : null,
		coverMime: picture?.format || "image/jpeg",
		lyric,
		lyricFormat,
		quality: {
			codec: normalizeCodec(codecRaw, format),
			codecProfile: format.codecProfile || "",
			container: format.container || "",
			sampleRate: format.sampleRate || 0,
			bitsPerSample: format.bitsPerSample || 0,
			channels: format.numberOfChannels || 0,
			bitrate: format.bitrate || 0,
			lossless: !!format.lossless,
			sampleFormat: format.bitsPerSample ? `s${format.bitsPerSample}` : format.lossless ? "int" : "float",
		},
	};
}

function normalizeCodec(raw, format) {
	const r = raw.toLowerCase();
	if (r.includes("flac")) return "flac";
	if (r.includes("alac")) return "alac";
	if (r.includes("ape") || r.includes("monkey")) return "ape";
	if (r.includes("pcm") || r.includes("wave") || r.includes("wav")) return format.container?.toLowerCase().includes("aiff") ? "aiff" : "wav";
	if (r.includes("aiff")) return "aiff";
	if (r.includes("mpeg") || r.includes("mp3") || r.includes("layer 3")) return "mp3";
	if (r.includes("aac") || r.includes("mp4a")) return "aac";
	if (r.includes("opus")) return "opus";
	if (r.includes("vorbis")) return "vorbis";
	if (r.includes("wma") || r.includes("windows media")) return "wma";
	if (r.includes("dsd")) return "dsd";
	return r || "unknown";
}

async function scanFolder(folder, onProgress) {
	const results = [];
	async function walk(dir) {
		let entries;
		try {
			entries = await fsp.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				await walk(full);
			} else if (AUDIO_EXTS.has(path.extname(entry.name).toLowerCase())) {
				let mtime = 0;
				try {
					mtime = (await fsp.stat(full)).mtimeMs;
				} catch {}
				results.push({ path: full, mtime });
				if (results.length % 20 === 0) onProgress?.(results.length);
			}
		}
	}
	await walk(folder);
	onProgress?.(results.length);
	return results;
}

// ---------------------------------------------------------------------------
// FFmpeg-Fallback für Formate, die Chromium nicht nativ abspielt (APE, WMA, DSD, ALAC …)
// ---------------------------------------------------------------------------

function ffmpegPath() {
	let p = require("ffmpeg-static");
	if (p && app.isPackaged) p = p.replace("app.asar", "app.asar.unpacked");
	return p;
}

const transcode = createTranscoder({ cacheDir: path.join(os.tmpdir(), "verse-transcode-v2"), ffmpegPath });

// ---------------------------------------------------------------------------
// Taskleisten-Lyrics
// ---------------------------------------------------------------------------

function computeTaskbarBounds() {
	const display = screen.getPrimaryDisplay();
	const { bounds, workArea } = display;
	const width = 420;
	let height = bounds.height - workArea.height;
	let y = workArea.y + workArea.height;
	if (workArea.y > bounds.y) {
		// Taskleiste oben
		y = bounds.y;
		height = workArea.y - bounds.y;
	}
	if (height < 24) {
		// Taskleiste automatisch ausgeblendet oder seitlich → unten ein schmales Band nutzen
		height = 48;
		y = bounds.y + bounds.height - height;
	}
	let x = bounds.x + 12;
	if (taskbarSettings.align === "right") {
		x = bounds.x + bounds.width - width - 320;
	} else if (taskbarSettings.align === "auto") {
		x = bounds.x + 220;
	}
	return { x: Math.round(x), y: Math.round(y), width, height: Math.round(height) };
}

function openTaskbarWindow() {
	if (taskbarWindow && !taskbarWindow.isDestroyed()) {
		taskbarWindow.setBounds(computeTaskbarBounds());
		return;
	}
	taskbarWindow = new BrowserWindow({
		...computeTaskbarBounds(),
		frame: false,
		transparent: true,
		resizable: false,
		movable: false,
		minimizable: false,
		maximizable: false,
		skipTaskbar: true,
		focusable: false,
		alwaysOnTop: true,
		hasShadow: false,
		show: false,
		webPreferences: {
			preload: path.join(__dirname, "preload.cjs"),
			sandbox: true,
			nodeIntegration: false,
			contextIsolation: true,
			backgroundThrottling: false,
			spellcheck: false,
		},
	});
	taskbarWindow.setAlwaysOnTop(true, "screen-saver");
	taskbarWindow.setIgnoreMouseEvents(true, { forward: true });
	secureWindow(taskbarWindow);
	taskbarWindow.loadURL(appUrl("/taskbar-lyric"));
	taskbarWindow.once("ready-to-show", () => taskbarWindow?.showInactive());
	taskbarWindow.on("closed", () => {
		taskbarWindow = null;
	});
	clearInterval(taskbarTopmostTimer);
	taskbarTopmostTimer = setInterval(() => {
		if (taskbarWindow && !taskbarWindow.isDestroyed()) {
			taskbarWindow.setAlwaysOnTop(true, "screen-saver");
			taskbarWindow.moveTop();
		}
	}, 2000);
}

function closeTaskbarWindow() {
	clearInterval(taskbarTopmostTimer);
	if (taskbarWindow && !taskbarWindow.isDestroyed()) taskbarWindow.destroy();
	taskbarWindow = null;
}

// ---------------------------------------------------------------------------
// Erweiterungen
// ---------------------------------------------------------------------------

async function listExtensions() {
	await fsp.mkdir(extensionDir(), { recursive: true });
	const files = await fsp.readdir(extensionDir());
	const result = [];
	for (const fileName of files) {
		if (!fileName.endsWith(".js") && !fileName.endsWith(".js.disabled")) {
			result.push({ fileName, scriptData: "" });
			continue;
		}
		const scriptData = await fsp.readFile(path.join(extensionDir(), fileName), "utf8");
		const hash = digest(scriptData);
		result.push({ fileName, scriptData, hash, trusted: await extensionTrust.approved(fileName, hash) });
	}
	return result;
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function registerIpc() {
	const allowedAuxiliary = {
		taskbar: new Set(["taskbar:getSettings", "taskbar:state", "taskbar:requestState", "taskbar:openDevTools"]),
		screenshot: new Set(["screenshot:capture", "screenshot:getMainSize", "dialog:saveFile", "app:getVersion"]),
	};
	function authorize(event, channel) {
		if (!trustedSender(event, { windows: [mainWindow, taskbarWindow, screenshotWindow, ...extensionWindows.values()], distDir: path.join(__dirname, "..", "dist"), devUrl: DEV_URL })) {
			throw new Error("Nicht vertrauenswürdiger IPC-Absender");
		}
		if (event.sender === mainWindow?.webContents) return;
		if (event.sender === taskbarWindow?.webContents && allowedAuxiliary.taskbar.has(channel)) return;
		if (event.sender === screenshotWindow?.webContents && allowedAuxiliary.screenshot.has(channel)) return;
		if ([...extensionWindows.values()].some((w) => w.webContents === event.sender) &&
			(/^(win:|music:|extwin:)/.test(channel) || ["ext:list", "ext:checkTrust", "app:getVersion", "fs:readText", "fs:readBinary"].includes(channel))) return;
		throw new Error("Diese Funktion ist in diesem Fenster nicht freigegeben");
	}
	const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => { authorize(event, channel); return fn(event, ...args); });
	const on = (channel, fn) => ipcMain.on(channel, (event, ...args) => {
		try { authorize(event, channel); fn(event, ...args); } catch (e) { console.warn(channel, e.message); }
	});
	handle("dialog:openFiles", async (_e, options = {}) => {
		const res = await dialog.showOpenDialog(mainWindow, {
			properties: ["openFile", ...(options.multiple === false ? [] : ["multiSelections"])],
			filters: options.filters,
			title: options.title,
		});
		return res.canceled ? [] : res.filePaths;
	});
	handle("dialog:openFolder", async (_e, title) => {
		const res = await dialog.showOpenDialog(mainWindow, {
			properties: ["openDirectory"],
			title,
		});
		return res.canceled ? null : res.filePaths[0];
	});
	handle("dialog:saveFile", async (_e, defaultName, data) => {
		const res = await dialog.showSaveDialog(mainWindow, { defaultPath: defaultName });
		if (res.canceled || !res.filePath) return null;
		await fsp.writeFile(res.filePath, Buffer.from(data));
		return res.filePath;
	});

	handle("fs:readText", (_e, p) => fsp.readFile(p, "utf8"));
	handle("fs:readBinary", async (_e, p) => new Uint8Array(await fsp.readFile(p)));
	handle("fs:exists", (_e, p) => fs.existsSync(p));
	handle("fs:writeBinary", async (_e, p, data) => {
		await fsp.mkdir(path.dirname(p), { recursive: true });
		await fsp.writeFile(p, Buffer.from(data));
	});
	handle("fs:list", async (_e, dir) => {
		try {
			const names = await fsp.readdir(dir);
			const out = [];
			for (const name of names) {
				const full = path.join(dir, name);
				const st = await fsp.stat(full).catch(() => null);
				if (st?.isFile()) out.push({ name, path: full, size: st.size, mtime: st.mtimeMs });
			}
			return out;
		} catch {
			return [];
		}
	});
	handle("fs:remove", (_e, p) => fsp.rm(p, { force: true }));
	handle("app:getPath", (_e, name) => app.getPath(name));

	handle("music:readMetadata", (_e, p) => readMetadata(p));
	handle("music:scanFolder", (e, folder) =>
		scanFolder(folder, (count) => e.sender.send("music:scanProgress", folder, count)),
	);
	handle("music:transcode", (_e, p) => transcode(p));
	// Verknüpfte Ordner beobachten: bei neuen Audiodateien meldet der Hauptprozess den Ordner an das Fenster
	folderWatcher ??= createFolderWatcher({ onChange: (folder) => send("music:folderChanged", folder) });
	handle("music:watch", (_e, folders) => folderWatcher.set(folders));

	handle("shell:openPath", (_e, p) => shell.openPath(p));
	handle("shell:showItem", (_e, p) => shell.showItemInFolder(p));
	handle("shell:openExternal", (_e, url) => {
		if (/^https?:\/\//.test(url)) return shell.openExternal(url);
	});

	handle("app:getVersion", () => app.getVersion());
	handle("app:takeOpenFiles", () => {
		rendererWantsFiles = true;
		return pendingOpenFiles.splice(0);
	});

	// Windows-Integration
	handle("system:fileAssocStatus", () => system.fileAssociationStatus());
	handle("system:setFileAssoc", async (_e, enabled, labels) => {
		if (enabled) await system.registerFileAssociations(labels);
		else await system.unregisterFileAssociations();
		return system.fileAssociationStatus();
	});
	handle("system:getAutostart", () => system.getAutostart());
	handle("system:setAutostart", (_e, opts) => system.setAutostart(opts));
	handle("system:openDefaultApps", () => shell.openExternal("ms-settings:defaultapps"));

	// Frei belegbare globale Tastenkürzel; liefert die IDs, die nicht registriert werden konnten
	handle("shortcuts:setGlobal", (_e, list) => {
		globalShortcut.unregisterAll();
		const failed = [];
		for (const { id, accel } of list ?? []) {
			if (!accel) continue;
			try {
				if (!globalShortcut.register(accel, () => send("shortcut", id))) failed.push(id);
			} catch {
				failed.push(id);
			}
		}
		return failed;
	});
	handle("app:restart", () => {
		app.relaunch();
		app.exit(0);
	});

	handle("win:minimize", (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
	handle("win:toggleMaximize", (e) => {
		const w = BrowserWindow.fromWebContents(e.sender);
		if (!w) return;
		if (w.isMaximized()) w.unmaximize();
		else w.maximize();
	});
	handle("win:close", (e) => BrowserWindow.fromWebContents(e.sender)?.close());
	handle("win:isMaximized", (e) => BrowserWindow.fromWebContents(e.sender)?.isMaximized());
	handle("win:setAlwaysOnTop", (_e, enabled) => mainWindow?.setAlwaysOnTop(!!enabled));
	handle("win:setBackgroundThrottling", (e, enabled) => e.sender.setBackgroundThrottling(!!enabled));
	handle("win:toggleFullscreen", () => {
		if (!mainWindow) return false;
		mainWindow.setFullScreen(!mainWindow.isFullScreen());
		return mainWindow.isFullScreen();
	});
	handle("win:isFullscreen", () => mainWindow?.isFullScreen() ?? false);
	handle("win:openDevTools", (e) => e.sender.openDevTools({ mode: "detach" }));
	handle("win:setThemeSource", (_e, source) => {
		nativeTheme.themeSource = source;
		return nativeTheme.shouldUseDarkColors;
	});
	handle("win:shouldUseDark", () => nativeTheme.shouldUseDarkColors);
	nativeTheme.on("updated", () => {
		for (const w of BrowserWindow.getAllWindows()) {
			w.webContents.send("win:themeChanged", nativeTheme.shouldUseDarkColors);
		}
	});

	// WS-Protokoll
	handle("ws:start", (_e, addr, token) =>
		wsServer.start(addr, {
			token,
			onPayload: (payload) => send("ws:payload", payload),
			onConnected: (a) => send("ws:connected", a),
			onDisconnected: (a) => send("ws:disconnected", a),
			onError: (msg) => send("ws:error", msg),
		}),
	);
	handle("ws:stop", () => wsServer.stop());
	handle("ws:broadcast", (_e, payload) => wsServer.broadcast(payload));
	handle("ws:connections", () => wsServer.connections());

	// Taskleisten-Lyrics
	handle("taskbar:setEnabled", (_e, enabled, settings) => {
		if (settings) taskbarSettings = { ...taskbarSettings, ...settings };
		if (enabled) openTaskbarWindow();
		else closeTaskbarWindow();
	});
	handle("taskbar:settings", (_e, settings) => {
		taskbarSettings = { ...taskbarSettings, ...settings };
		if (taskbarWindow && !taskbarWindow.isDestroyed()) {
			taskbarWindow.setBounds(computeTaskbarBounds());
			taskbarWindow.webContents.send("taskbar:settings", taskbarSettings, nativeTheme.shouldUseDarkColors);
		}
	});
	handle("taskbar:getSettings", () => ({ ...taskbarSettings, systemDark: nativeTheme.shouldUseDarkColors }));
	on("taskbar:state", (_e, state) => {
		if (taskbarWindow && !taskbarWindow.isDestroyed()) {
			taskbarWindow.webContents.send("taskbar:state", state);
		}
	});
	handle("taskbar:openDevTools", () => taskbarWindow?.webContents.openDevTools({ mode: "detach" }));
	on("taskbar:requestState", () => send("taskbar:requestState"));
	screen.on("display-metrics-changed", () => {
		if (taskbarWindow && !taskbarWindow.isDestroyed()) taskbarWindow.setBounds(computeTaskbarBounds());
	});

	// Screenshot-Werkzeug
	handle("screenshot:openWindow", () => {
		if (screenshotWindow && !screenshotWindow.isDestroyed()) {
			screenshotWindow.focus();
			return;
		}
		screenshotWindow = new BrowserWindow({
			width: 900,
			height: 700,
			title: "Screenshot-Werkzeug",
			autoHideMenuBar: true,
			webPreferences: {
				preload: path.join(__dirname, "preload.cjs"),
				sandbox: true,
				nodeIntegration: false,
				contextIsolation: true,
			},
		});
		secureWindow(screenshotWindow);
	screenshotWindow.loadURL(appUrl("/screenshot"));
		screenshotWindow.on("closed", () => {
			screenshotWindow = null;
		});
	});
	handle("screenshot:getMainSize", () => {
		if (!mainWindow) return { width: 0, height: 0 };
		const [width, height] = mainWindow.getContentSize();
		const scale = screen.getDisplayMatching(mainWindow.getBounds()).scaleFactor;
		return { width: Math.round(width * scale), height: Math.round(height * scale) };
	});
	handle("screenshot:capture", async (_e, opts = {}) => {
		if (!mainWindow) throw new Error("Hauptfenster nicht verfügbar");
		const oldSize = mainWindow.getContentSize();
		const wasMax = mainWindow.isMaximized();
		const scale = screen.getDisplayMatching(mainWindow.getBounds()).scaleFactor;
		if (opts.resize && opts.width > 0 && opts.height > 0) {
			if (wasMax) mainWindow.unmaximize();
			mainWindow.setContentSize(Math.round(opts.width / scale), Math.round(opts.height / scale));
			await new Promise((r) => setTimeout(r, 800));
		}
		const image = await mainWindow.webContents.capturePage(undefined, { stayHidden: false });
		if (opts.resize && opts.recover) {
			mainWindow.setContentSize(oldSize[0], oldSize[1]);
			if (wasMax) mainWindow.maximize();
		}
		return image.toPNG().toString("base64");
	});

	// Erweiterungen
	handle("ext:dir", () => extensionDir());
	handle("ext:list", () => listExtensions());
	handle("ext:install", async (_e, files) => {
		await fsp.mkdir(extensionDir(), { recursive: true });
		for (const f of files) {
			const name = path.basename(f).replace(/\.disabled$/, "");
			await fsp.copyFile(f, extensionPath(extensionDir(), `${name}.disabled`));
			await extensionTrust.set(name, null);
			await fsp.rm(extensionPath(extensionDir(), name), { force: true });
		}
	});
	handle("ext:checkTrust", (_e, fileName, hash) => extensionTrust.check(extensionDir(), fileName, hash));
	handle("ext:setEnabled", async (_e, fileName, enabled) => {
		const from = extensionPath(extensionDir(), fileName);
		const base = fileName.replace(/\.disabled$/, "");
		if (enabled) {
			const hash = digest(await fsp.readFile(from, "utf8"));
			if (!await extensionTrust.approved(fileName, hash)) {
				const answer = await dialog.showMessageBox(mainWindow, {
					type: "warning", title: "Erweiterung freigeben", defaultId: 1, cancelId: 1,
					buttons: ["Dieser Erweiterung vertrauen", "Abbrechen"],
					message: `„${base}“ mit weitreichenden Rechten ausführen?`,
					detail: "Diese Erweiterung läuft in Verse und kann deine Bibliothek verändern sowie Dateien mit deinen Windows-Rechten lesen, schreiben und löschen. Gib sie nur frei, wenn du ihrem Inhalt und ihrer Quelle vertraust. Bei Änderungen am Skript ist eine neue Freigabe nötig.",
				});
				if (answer.response !== 0) return false;
				if (digest(await fsp.readFile(from, "utf8")) !== hash) throw new Error("Die Erweiterung wurde während der Freigabe verändert");
				await extensionTrust.set(fileName, hash);
			}
		} else await extensionTrust.set(fileName, null);
		const to = extensionPath(extensionDir(), enabled ? base : `${base}.disabled`);
		if (from !== to) await fsp.rename(from, to);
		return true;
	});
	handle("ext:remove", async (_e, fileName) => {
		await fsp.rm(extensionPath(extensionDir(), fileName));
		await extensionTrust.set(fileName, null);
	});
	handle("ext:openDir", async () => {
		await fsp.mkdir(extensionDir(), { recursive: true });
		return shell.openPath(extensionDir());
	});
	handle("extwin:create", (_e, extId, windowId, options = {}) => {
		const label = `ext-${extId}-${windowId}`;
		let win = extensionWindows.get(label);
		if (win && !win.isDestroyed()) {
			win.focus();
			return label;
		}
		win = new BrowserWindow({
			width: options.width ?? 600,
			height: options.height ?? 400,
			x: options.x,
			y: options.y,
			center: options.center ?? true,
			resizable: options.resizable ?? true,
			frame: options.decorations ?? true,
			show: options.visible ?? true,
			minWidth: options.minWidth,
			minHeight: options.minHeight,
			maxWidth: options.maxWidth,
			maxHeight: options.maxHeight,
			title: options.title ?? extId,
			autoHideMenuBar: true,
			webPreferences: {
				preload: path.join(__dirname, "preload.cjs"),
				sandbox: true,
				nodeIntegration: false,
				contextIsolation: true,
			},
		});
		secureWindow(win);
	win.loadURL(
			appUrl(`/extension-window?ext=${encodeURIComponent(extId)}&win=${encodeURIComponent(windowId)}&label=${encodeURIComponent(label)}`),
		);
		extensionWindows.set(label, win);
		win.on("closed", () => extensionWindows.delete(label));
		return label;
	});
	handle("extwin:op", (_e, label, op, args = []) => {
		const win = extensionWindows.get(label);
		if (!win || win.isDestroyed()) return false;
		switch (op) {
			case "close": win.close(); break;
			case "show": win.show(); break;
			case "hide": win.hide(); break;
			case "focus": win.focus(); break;
			case "center": win.center(); break;
			case "setTitle": win.setTitle(String(args[0])); break;
			case "setSize": win.setSize(args[0] | 0, args[1] | 0); break;
			case "setPosition": win.setPosition(args[0] | 0, args[1] | 0); break;
			case "exists": return true;
		}
		return true;
	});
	handle("extwin:list", (_e, prefix) =>
		[...extensionWindows.keys()].filter((l) => l.startsWith(prefix)),
	);

	// Automatische Cover-Suche im Internet
	handle("cover:find", (_e, query) => coverFinder.findCover(query));
	handle("cover:url", (_e, query) => coverFinder.findCoverUrl(query));

	// Handy-Server (iPhone-App über Tailscale / Heimnetz)
	on("mobile:response", (_e, id, result, error) => {
		const pending = mobileRequests.get(id);
		if (!pending) return;
		mobileRequests.delete(id);
		clearTimeout(pending.timer);
		if (error) pending.reject(new Error(error));
		else pending.resolve(result);
	});
	handle("mobile:start", async (_e, cfg) => {
		const port = Number(cfg.port) || 47800;
		await mobileServer.start({
			port,
			// Kein unverschlüsseltes WLAN: Zugriff von anderen Geräten nur über Tailscale HTTPS.
			host: "127.0.0.1",
			token: String(cfg.token || ""),
			name: os.hostname(),
			version: app.getVersion(),
			distDir: path.join(__dirname, "..", "dist"),
			cacheDir: path.join(os.tmpdir(), "verse-mobile"),
			appDir: iosAppDir(),
			ffmpegPath: ffmpegPath(),
			request: requestFromRenderer,
			// Die App merkt sich diese Adressen und nimmt zu Hause den direkten Weg
			lanUrls: () => [],
			devOrigins: process.env.VERSE_DEV_CORS === "1",
		});
		return mobileStatus();
	});
	handle("mobile:appInfo", () => iosAppInfo());
	handle("mobile:importApp", async (_e, filePath) => {
		let file = filePath;
		if (!file) {
			const r = await dialog.showOpenDialog(mainWindow, {
				title: "Verse-App (.ipa) auswählen",
				defaultPath: app.getPath("downloads"),
				filters: [{ name: "iPhone-App", extensions: ["ipa"] }],
				properties: ["openFile"],
			});
			if (r.canceled || !r.filePaths[0]) return iosAppInfo();
			file = r.filePaths[0];
		}
		return importIosApp(file);
	});
	handle("mobile:stop", () => {
		mobileServer.stop();
		return mobileStatus();
	});
	handle("mobile:status", () => mobileStatus());

	// Auto-Sync (Wort-für-Wort-Lyrics erzeugen): Python-Arbeitsprozess autosync/bridge.py
	autosync.init({
		dir: app.isPackaged ? path.join(process.resourcesPath, "autosync") : path.join(__dirname, "..", "autosync"),
		stateDir: path.join(app.getPath("userData"), "autosync"),
		onEvent: (ev) => send("autosync:event", ev),
	});
	handle("autosync:call", (_e, cmd, payload) => autosync.call(String(cmd), payload && typeof payload === "object" ? payload : {}));
	handle("autosync:status", () => autosync.status());
	handle("autosync:ensure", () => autosync.ensure().then(() => autosync.status(), () => autosync.status()));
	handle("autosync:restart", () => autosync.restart().catch(() => autosync.status()));
	handle("autosync:stop", () => autosync.stop());
	handle("autosync:logDir", () => path.join(app.getPath("userData"), "autosync", "logs"));
	handle("autosync:accuracyCopy", (_e, src, id) => autosync.accuracyCopy(String(src), String(id)));
	handle("autosync:accuracyClear", () => autosync.accuracyClear());
	handle("mobile:libraryChanged", () => mobileServer.libraryChanged());
	handle("mobile:newPin", () => mobileServer.newPin());
	handle("tailscale:status", (_e, port) => tailscale.status(Number(port) || 47800));
	handle("tailscale:serve", (_e, port) => tailscale.serve(Number(port) || 47800));
	handle("tailscale:unserve", () => tailscale.unserve());

	// Song-Quiz: Vorschauen aus dem Internet
	handle("quiz:tracks", (_e, source) => quizSource.fetchTracks(source));

	// Discord Rich Presence
	handle("discord:configure", (_e, clientId) =>
		discordRpc.configure(clientId, (status) => send("discord:status", status)),
	);
	handle("discord:setActivity", (_e, activity) => discordRpc.setActivity(activity));
	handle("discord:status", () => discordRpc.status());

	// TTML-DB
	handle("ttmldb:sync", () => ttmlDb.sync(app.getPath("userData")));
	handle("ttmldb:search", (_e, filters) => ttmlDb.search(app.getPath("userData"), filters));
	handle("ttmldb:get", (_e, file) => ttmlDb.get(app.getPath("userData"), file));
	handle("ttmldb:count", () => ttmlDb.count(app.getPath("userData")));
	handle("ttmldb:match", (_e, songs) => ttmlDb.match(app.getPath("userData"), songs));
}

app.whenReady().then(() => {
	if (!gotSingleInstanceLock) return;
	// Kein Standardmenü: dessen Kürzel (Strg+R = Neu laden, Strg+W …) würden die eigenen Tastenkürzel stören
	Menu.setApplicationMenu(null);
	handleMediaProtocol();
	registerIpc();

	// Aufnahme-Panel: getDisplayMedia liefert direkt das Hauptfenster
	session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
		try {
			const sources = await desktopCapturer.getSources({ types: ["window"] });
			const id = mainWindow?.getMediaSourceId();
			const source = sources.find((s) => s.id === id) ?? sources[0];
			callback({ video: source });
		} catch (e) {
			console.error(e);
			callback({});
		}
	});

	// Globale Tastenkürzel registriert der Renderer selbst (Einstellungen → Tastenkürzel)
	createMainWindow();
});

app.on("will-quit", () => {
	folderWatcher?.stop();
	autosync.stop();
	mobileServer.stop();
	globalShortcut.unregisterAll();
	discordRpc.shutdown();
	wsServer.stop();
});

app.on("window-all-closed", () => app.quit());
