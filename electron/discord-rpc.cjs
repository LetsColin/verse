// Discord Rich Presence über die lokale IPC-Schnittstelle der Discord-App (Named Pipe).
// Zeigt „Hört …“ mit Titel, Interpret, Cover und Restzeit im Discord-Profil.

const net = require("node:net");
const { randomUUID } = require("node:crypto");

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

let socket = null;
let clientId = "";
let connected = false;
let user = null;
let pendingActivity = undefined; // undefined = nichts zu senden, null = löschen
let retryTimer = null;
let onStatus = () => {};
let buffer = Buffer.alloc(0);

function encode(op, data) {
	const json = Buffer.from(JSON.stringify(data), "utf8");
	const header = Buffer.alloc(8);
	header.writeInt32LE(op, 0);
	header.writeInt32LE(json.length, 4);
	return Buffer.concat([header, json]);
}

function emitStatus(error) {
	onStatus({ connected, user: user ? { name: user.global_name || user.username, id: user.id } : null, error: error || null });
}

function cleanup() {
	connected = false;
	user = null;
	buffer = Buffer.alloc(0);
	if (socket) {
		socket.removeAllListeners();
		socket.destroy();
		socket = null;
	}
}

function scheduleRetry() {
	clearTimeout(retryTimer);
	if (!clientId) return;
	retryTimer = setTimeout(() => connect(0), 15000);
}

function send(op, data) {
	if (socket && !socket.destroyed) socket.write(encode(op, data));
}

function flushActivity() {
	if (!connected || pendingActivity === undefined) return;
	send(OP.FRAME, {
		cmd: "SET_ACTIVITY",
		args: { pid: process.pid, activity: pendingActivity },
		nonce: randomUUID(),
	});
	pendingActivity = undefined;
}

function onData(chunk) {
	buffer = Buffer.concat([buffer, chunk]);
	while (buffer.length >= 8) {
		const op = buffer.readInt32LE(0);
		const len = buffer.readInt32LE(4);
		if (buffer.length < 8 + len) return;
		let data = null;
		try {
			data = JSON.parse(buffer.subarray(8, 8 + len).toString("utf8"));
		} catch {}
		buffer = buffer.subarray(8 + len);
		if (op === OP.PING) send(OP.PONG, data);
		else if (op === OP.CLOSE) {
			const msg = data?.message || "Verbindung von Discord geschlossen";
			cleanup();
			emitStatus(msg);
			scheduleRetry();
		} else if (op === OP.FRAME && data) {
			if (data.cmd === "DISPATCH" && data.evt === "READY") {
				connected = true;
				user = data.data?.user ?? null;
				emitStatus();
				flushActivity();
			} else if (data.evt === "ERROR") {
				emitStatus(data.data?.message || "Discord-Fehler");
			}
		}
	}
}

/** Versucht nacheinander discord-ipc-0 … discord-ipc-9 */
function connect(index) {
	if (!clientId || connected || (socket && index === 0)) return;
	const path = process.platform === "win32" ? `\\\\?\\pipe\\discord-ipc-${index}` : `${process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || "/tmp"}/discord-ipc-${index}`;
	const s = net.createConnection(path);
	socket = s;
	s.once("connect", () => {
		s.on("data", onData);
		send(OP.HANDSHAKE, { v: 1, client_id: clientId });
	});
	s.on("error", () => {
		if (socket !== s) return;
		cleanup();
		if (index < 9) connect(index + 1);
		else {
			emitStatus("Discord läuft nicht");
			scheduleRetry();
		}
	});
	s.on("close", () => {
		if (socket !== s || !connected) return;
		cleanup();
		emitStatus("Verbindung zu Discord getrennt");
		scheduleRetry();
	});
}

module.exports = {
	/** id leer = Discord-Status ausschalten */
	configure(id, statusCallback) {
		if (statusCallback) onStatus = statusCallback;
		id = String(id || "").trim();
		if (id === clientId) {
			if (!connected && id) connect(0);
			return;
		}
		clearTimeout(retryTimer);
		cleanup();
		clientId = id;
		if (clientId) connect(0);
		else emitStatus();
	},
	setActivity(activity) {
		pendingActivity = activity ?? null;
		flushActivity();
	},
	status() {
		return { connected, user: user ? { name: user.global_name || user.username, id: user.id } : null };
	},
	shutdown() {
		clearTimeout(retryTimer);
		if (connected) send(OP.FRAME, { cmd: "SET_ACTIVITY", args: { pid: process.pid, activity: null }, nonce: randomUUID() });
		cleanup();
	},
};
