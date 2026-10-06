// Auto-Sync in Verse: startet den Python-Arbeitsprozess (autosync/bridge.py) und spricht mit ihm.
//
// Verbindung über eine lokale TCP-Verbindung (nur 127.0.0.1, zufälliger Port, geheimer Schlüssel) statt stdin:
// unter Windows blockiert ein wartender Lesevorgang auf stdin Python-Bibliotheken, die beim Laden die Konsole abfragen.
// Der Prozess bleibt zwischen den Läufen bestehen (schneller Start, Modelle bleiben kurz geladen).
const { spawn, execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

const LOCAL = process.env.LOCALAPPDATA || "";
const GPU_ENV = path.join(LOCAL, "TTML-AutoSync", "gpu-env");

let opts = { dir: "", stateDir: "", onEvent: () => {} };
let worker = null; // { proc, socket, kind, python, ready: Promise }
let status = { state: "stopped", kind: null, python: null, error: null };
let nextId = 1;
const pending = new Map();

function setStatus(patch) {
	status = { ...status, ...patch };
	opts.onEvent({ t: "status", status });
}

/** Python der Grafikkarten-Umgebung (in der alten App über „Grafikkarte einrichten“ angelegt) */
function gpuPython() {
	const py = path.join(GPU_ENV, "Scripts", "python.exe");
	return fs.existsSync(py) && fs.existsSync(path.join(GPU_ENV, "gpu.json")) ? py : null;
}

/** uv suchen: erst im PATH, dann an den üblichen Installationsorten (auch winget) */
function findUv() {
	try {
		const out = execFileSync("where", ["uv"], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
		const first = out.split(/\r?\n/).find((l) => l.trim());
		if (first) return first.trim();
	} catch {}
	const home = process.env.USERPROFILE || "";
	const cands = [
		path.join(home, ".local", "bin", "uv.exe"),
		path.join(home, ".cargo", "bin", "uv.exe"),
		path.join(LOCAL, "Programs", "uv", "uv.exe"),
		path.join(LOCAL, "Microsoft", "WinGet", "Links", "uv.exe"),
	];
	try {
		const pk = path.join(LOCAL, "Microsoft", "WinGet", "Packages");
		for (const d of fs.readdirSync(pk)) if (d.startsWith("astral-sh.uv")) cands.push(path.join(pk, d, "uv.exe"));
	} catch {}
	return cands.find((c) => fs.existsSync(c)) || null;
}

/** Womit gestartet wird: Grafikkarten-Umgebung, sonst uv (richtet beim ersten Mal alles selbst ein) */
function launcher() {
	const bridge = path.join(opts.dir, "bridge.py");
	const gpu = gpuPython();
	if (gpu) return { kind: "gpu", cmd: gpu, args: [bridge], python: gpu };
	const uv = findUv();
	if (uv) return { kind: "uv", cmd: uv, args: ["run", "--script", bridge], python: uv };
	return null;
}

function onLine(line) {
	let msg;
	try {
		msg = JSON.parse(line);
	} catch {
		return;
	}
	if (msg.t === "reply") {
		const p = pending.get(msg.id);
		if (!p) return;
		pending.delete(msg.id);
		if (msg.ok) p.resolve(msg.data);
		else p.reject(new Error(msg.error || "Fehler"));
		return;
	}
	if (msg.t === "ready") setStatus({ state: "ready", python: msg.python, gpuEnv: !!msg.gpuEnv });
	opts.onEvent(msg);
}

function failAll(reason) {
	for (const p of pending.values()) p.reject(new Error(reason));
	pending.clear();
}

/** Arbeitsprozess starten (falls nicht schon läuft); wartet, bis er verbunden ist */
function ensure() {
	if (worker) return worker.ready;
	const how = launcher();
	if (!how) {
		setStatus({ state: "missing", kind: null, error: "uv wurde nicht gefunden" });
		return Promise.reject(new Error("uv fehlt"));
	}
	const token = crypto.randomBytes(24).toString("hex");
	const server = net.createServer();
	const w = { proc: null, socket: null, kind: how.kind, server };
	worker = w;
	setStatus({ state: "starting", kind: how.kind, python: how.python, error: null });

	w.ready = new Promise((resolve, reject) => {
		let done = false;
		const fail = (err) => {
			if (done) return;
			done = true;
			reject(err);
		};
		server.on("connection", (sock) => {
			if (w.socket) return sock.destroy(); // nur eine Verbindung
			let buf = "";
			let authed = false;
			sock.setEncoding("utf8");
			sock.on("data", (chunk) => {
				buf += chunk;
				let i;
				while ((i = buf.indexOf("\n")) >= 0) {
					const line = buf.slice(0, i).trim();
					buf = buf.slice(i + 1);
					if (!authed) {
						if (line !== token) return sock.destroy();
						authed = true;
						w.socket = sock;
						server.close(); // keine weiteren Verbindungen annehmen
						done = true;
						resolve();
						continue;
					}
					if (line) onLine(line);
				}
			});
			sock.on("close", () => {
				if (w.socket === sock) stopped("Verbindung zum Auto-Sync-Prozess beendet");
			});
			sock.on("error", () => {});
		});
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address();
			const env = {
				...process.env,
				AUTOSYNC_PORT: String(port),
				AUTOSYNC_TOKEN: token,
				AUTOSYNC_STATE: opts.stateDir,
				PYTHONIOENCODING: "utf-8",
				PYTHONUNBUFFERED: "1",
			};
			let proc;
			try {
				proc = spawn(how.cmd, how.args, { cwd: opts.dir, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
			} catch (e) {
				fail(e);
				stopped(String(e?.message || e));
				return;
			}
			w.proc = proc;
			// Ausgaben außerhalb des Protokolls (uv-Einrichtung, C-Bibliotheken) als Rohtext ins Protokoll
			const raw = (data) => {
				const s = data.toString("utf8");
				if (s.trim()) opts.onEvent({ t: "raw", s });
			};
			proc.stdout.on("data", raw);
			proc.stderr.on("data", raw);
			proc.on("error", (e) => {
				fail(e);
				stopped(String(e?.message || e));
			});
			proc.on("exit", (code) => {
				fail(new Error(`Auto-Sync-Prozess beendet (Code ${code})`));
				stopped(code ? `Auto-Sync-Prozess beendet (Code ${code})` : null);
			});
		});
	});
	return w.ready;
}

function stopped(error) {
	const w = worker;
	if (!w) return;
	worker = null;
	try {
		w.server.close();
	} catch {}
	try {
		w.socket?.destroy();
	} catch {}
	try {
		if (w.proc && w.proc.exitCode === null) w.proc.kill();
	} catch {}
	failAll(error || "Auto-Sync-Prozess beendet");
	setStatus({ state: error ? "error" : "stopped", error: error || null });
	opts.onEvent({ t: "exit", error: error || null });
}

/** Befehl an den Arbeitsprozess; liefert dessen Antwort */
async function call(cmd, payload = {}) {
	await ensure();
	const w = worker;
	if (!w?.socket) throw new Error("Auto-Sync-Prozess nicht verbunden");
	const id = nextId++;
	return new Promise((resolve, reject) => {
		pending.set(id, { resolve, reject });
		w.socket.write(`${JSON.stringify({ ...payload, cmd, id })}\n`);
	});
}

function stop() {
	const w = worker;
	if (!w) return;
	try {
		w.socket?.write(`${JSON.stringify({ cmd: "quit" })}\n`);
	} catch {}
	setTimeout(() => {
		if (worker === w) stopped(null);
	}, 1500);
}

async function restart() {
	stop();
	await new Promise((r) => setTimeout(r, 1700));
	return ensure().then(() => status);
}

function init(o) {
	opts = { ...opts, ...o };
}

/**
 * Genauigkeits-Test: Kopie eines Songs im Verse-Ordner anlegen, damit die erzeugte TTML nicht im Musikordner landet.
 * Pfad und Änderungsdatum bleiben je Song gleich → der Zwischenspeicher von Auto-Sync gilt auch beim nächsten Test.
 */
function accuracyDir() {
	return path.join(opts.stateDir, "accuracy");
}
function accuracyCopy(src, id) {
	if (!/^[\w-]{1,64}$/.test(String(id)) || !path.isAbsolute(src)) throw new Error("Ungültige Angaben");
	const from = fs.statSync(src);
	if (!from.isFile()) throw new Error("Keine Datei");
	const dir = path.join(accuracyDir(), String(id));
	const dest = path.join(dir, path.basename(src));
	const have = fs.existsSync(dest) ? fs.statSync(dest) : null;
	if (!have || have.size !== from.size || Math.abs(have.mtimeMs - from.mtimeMs) > 1) {
		fs.mkdirSync(dir, { recursive: true });
		for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { force: true }); // alte Ergebnisse/Kopien
		fs.copyFileSync(src, dest);
		fs.utimesSync(dest, from.atime, from.mtime);
	}
	return dest;
}
function accuracyClear() {
	fs.rmSync(accuracyDir(), { recursive: true, force: true });
}

module.exports = { init, call, ensure, stop, restart, status: () => status, findUv, gpuPython, accuracyCopy, accuracyClear };
