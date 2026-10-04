// AMLL WebSocket Protocol Server (kompatibel zu BinaryV1 und HybridV2).
// Protokoll-Spezifikation: https://github.com/amll-dev/amll-player/tree/main/packages/ws-protocol

const { WebSocketServer } = require("ws");
const { loopbackHost } = require("./security.cjs");
const crypto = require("node:crypto");

let server = null;
let retryTimer = null;
/** @type {Map<string, {ws: import("ws").WebSocket, protocol: "unknown"|"v1"|"v2"}>} */
const conns = new Map();

// ---------------------------------------------------------------------------
// Binäres V1-Format
// ---------------------------------------------------------------------------

class Reader {
	constructor(buf) {
		this.buf = Buffer.from(buf);
		this.pos = 0;
	}
	u8() {
		return this.buf.readUInt8(this.pos++);
	}
	u16() {
		const v = this.buf.readUInt16LE(this.pos);
		this.pos += 2;
		return v;
	}
	u32() {
		const v = this.buf.readUInt32LE(this.pos);
		this.pos += 4;
		return v;
	}
	u64() {
		const v = this.buf.readBigUInt64LE(this.pos);
		this.pos += 8;
		return Number(v);
	}
	f64() {
		const v = this.buf.readDoubleLE(this.pos);
		this.pos += 8;
		return v;
	}
	str() {
		const end = this.buf.indexOf(0, this.pos);
		if (end < 0) throw new Error("NullString ohne Terminator");
		const s = this.buf.toString("utf8", this.pos, end);
		this.pos = end + 1;
		return s;
	}
	bytes() {
		const n = this.u32();
		const b = new Uint8Array(this.buf.subarray(this.pos, this.pos + n));
		this.pos += n;
		return b;
	}
	vec(fn) {
		const n = this.u32();
		const out = [];
		for (let i = 0; i < n; i++) out.push(fn());
		return out;
	}
}

class Writer {
	constructor() {
		this.parts = [];
	}
	u16(v) {
		const b = Buffer.alloc(2);
		b.writeUInt16LE(v);
		this.parts.push(b);
	}
	u64(v) {
		const b = Buffer.alloc(8);
		b.writeBigUInt64LE(BigInt(Math.max(0, Math.round(v))));
		this.parts.push(b);
	}
	f64(v) {
		const b = Buffer.alloc(8);
		b.writeDoubleLE(v);
		this.parts.push(b);
	}
	done() {
		return Buffer.concat(this.parts);
	}
}

function readLyricLine(r) {
	const startTime = r.u64();
	const endTime = r.u64();
	const words = r.vec(() => ({
		startTime: r.u64(),
		endTime: r.u64(),
		word: r.str(),
		romanWord: "",
	}));
	const translatedLyric = r.str();
	const romanLyric = r.str();
	const flag = r.u8();
	return {
		startTime,
		endTime,
		words,
		translatedLyric,
		romanLyric,
		isBG: (flag & 1) !== 0,
		isDuet: (flag & 2) !== 0,
	};
}

/** V1-Binärnachricht → V2-Payload (wie `From<v1::Body> for v2::Payload`) */
function parseV1(data) {
	const r = new Reader(data);
	const magic = r.u16();
	const state = (value) => ({ type: "state", value });
	const command = (value) => ({ type: "command", value });
	switch (magic) {
		case 0: return { type: "ping" };
		case 1: return { type: "pong" };
		case 2: {
			const musicId = r.str();
			const musicName = r.str();
			const albumId = r.str();
			const albumName = r.str();
			const artists = r.vec(() => ({ id: r.str(), name: r.str() }));
			const duration = r.u64();
			return state({ update: "setMusic", musicId, musicName, albumId, albumName, artists, duration });
		}
		case 3: return state({ update: "setCover", source: "uri", url: r.str() });
		case 4: return state({ update: "setCover", source: "data", image: { mimeType: null, data: r.bytes() } });
		case 5: return state({ update: "progress", progress: r.u64() });
		case 6: return state({ update: "volume", volume: r.f64() });
		case 7: return state({ update: "paused" });
		case 8: return state({ update: "resumed" });
		case 9: return state({ update: "audioData", data: r.bytes() });
		case 10: return state({ update: "setLyric", format: "structured", lines: r.vec(() => readLyricLine(r)) });
		case 11: return state({ update: "setLyric", format: "ttml", data: r.str() });
		case 12: return command({ command: "pause" });
		case 13: return command({ command: "resume" });
		case 14: return command({ command: "forwardSong" });
		case 15: return command({ command: "backwardSong" });
		case 16: return command({ command: "setVolume", volume: r.f64() });
		case 17: return command({ command: "seekPlayProgress", progress: r.u64() });
		default: throw new Error(`Unbekannte V1 Magic Number: ${magic}`);
	}
}

/** V2-Payload → V1-Binärnachricht (verlustbehaftet, nur für Befehle/Heartbeat nötig) */
function toV1(payload) {
	const w = new Writer();
	if (payload.type === "ping") w.u16(0);
	else if (payload.type === "pong") w.u16(1);
	else if (payload.type === "command") {
		const c = payload.value;
		switch (c.command) {
			case "pause": w.u16(12); break;
			case "resume": w.u16(13); break;
			case "forwardSong": w.u16(14); break;
			case "backwardSong": w.u16(15); break;
			case "setVolume": w.u16(16); w.f64(c.volume); break;
			case "seekPlayProgress": w.u16(17); w.u64(c.progress); break;
			default: return null; // Repeat/Shuffle gibt es in V1 nicht
		}
	} else return null;
	return w.done();
}

/** BinaryV2 → V2-Payload */
function parseBinaryV2(data) {
	const r = new Reader(data);
	const magic = r.u16();
	if (magic === 0) return { type: "state", value: { update: "audioData", data: r.bytes() } };
	if (magic === 1) {
		return { type: "state", value: { update: "setCover", source: "data", image: { mimeType: null, data: r.bytes() } } };
	}
	throw new Error(`Unbekannte BinaryV2 Magic Number: ${magic}`);
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

function parseAddr(addr) {
	const s = String(addr || "").trim();
	const idx = s.lastIndexOf(":");
	if (idx < 0) return { host: s || "127.0.0.1", port: 11444 };
	let host = s.slice(0, idx).replace(/^\[|\]$/g, "") || "127.0.0.1";
	// "localhost" würde unter Node evtl. nur auf ::1 (IPv6) lauschen
	if (host === "localhost") host = "127.0.0.1";
	const port = Number.parseInt(s.slice(idx + 1), 10) || 11444;
	return { host, port };
}

function start(addr, handlers) {
	stop();
	if (!addr) return;
	const { host, port } = parseAddr(addr);
	if (!loopbackHost(host) || port < 1 || port > 65535 || !/^[a-f0-9]{48}$/.test(handlers.token || "")) {
		handlers.onError?.("Der unverschlüsselte WS-Empfänger ist nur lokal erreichbar. Verwende 127.0.0.1:11444.");
		return;
	}
	const tryListen = () => {
		const wss = new WebSocketServer({ host, port, maxPayload: 8 * 1024 * 1024,
			verifyClient: ({ req }) => {
				try {
					const url = new URL(req.url, "http://localhost");
					const value = Buffer.from(url.searchParams.get("token") || "");
					const expected = Buffer.from(handlers.token);
					return value.length === expected.length && crypto.timingSafeEqual(value, expected);
				} catch { return false; }
			},
		});
		wss.on("error", (err) => {
			handlers.onError?.(`WebSocket-Server ${host}:${port} konnte nicht gestartet werden: ${err.message}`);
			try { wss.close(); } catch {}
			if (server === wss) server = null;
			retryTimer = setTimeout(tryListen, 1000);
		});
		wss.on("connection", (ws, req) => {
			const remote = `${req.socket.remoteAddress}:${req.socket.remotePort}`;
			const info = { ws, protocol: "unknown" };
			conns.set(remote, info);
			handlers.onConnected?.(remote);
			ws.on("message", (data, isBinary) => {
				try {
					if (info.protocol === "unknown") {
						if (isBinary) {
							info.protocol = "v1";
						} else {
							const msg = JSON.parse(data.toString());
							if (msg?.type === "initialize") {
								info.protocol = "v2";
								return;
							}
							ws.close();
							return;
						}
					}
					let payload;
					if (info.protocol === "v1") {
						if (!isBinary) return;
						payload = parseV1(data);
					} else if (isBinary) {
						payload = parseBinaryV2(data);
					} else {
						payload = JSON.parse(data.toString());
					}
					if (payload.type === "ping") {
						sendTo(info, { type: "pong" });
						return;
					}
					handlers.onPayload?.(payload);
				} catch (e) {
					console.error("Fehler beim Verarbeiten einer WS-Nachricht", e);
				}
			});
			ws.on("close", () => {
				conns.delete(remote);
				handlers.onDisconnected?.(remote);
			});
			ws.on("error", () => {});
		});
		server = wss;
	};
	tryListen();
}

function sendTo(info, payload) {
	if (info.ws.readyState !== 1) return;
	if (info.protocol === "v2") info.ws.send(JSON.stringify(payload));
	else if (info.protocol === "v1") {
		const bin = toV1(payload);
		if (bin) info.ws.send(bin);
	}
}

function broadcast(payload) {
	for (const info of conns.values()) sendTo(info, payload);
}

function stop() {
	clearTimeout(retryTimer);
	for (const info of conns.values()) {
		try { info.ws.close(); } catch {}
	}
	conns.clear();
	if (server) {
		try { server.close(); } catch {}
		server = null;
	}
}

function connections() {
	return [...conns.keys()];
}

module.exports = { start, stop, broadcast, connections, parseV1, toV1 };
