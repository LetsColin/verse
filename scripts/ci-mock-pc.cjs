// Nur für den automatischen Test auf GitHub: spielt „Verse am PC“ mit einem Testsong,
// damit die App im iPhone-Simulator koppeln, die Bibliothek laden und streamen kann.
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

// jede Anfrage protokollieren (Schlüssel ausgeblendet)
const createServer = http.createServer;
http.createServer = (handler) =>
	createServer((req, res) => {
		console.log(new Date().toISOString(), req.method, req.url.replace(/k=[^&]+/, "k=…"), req.headers.origin || "");
		handler(req, res);
	});

const server = require("../electron/mobile-server.cjs");
const zlib = require("node:zlib");

// Testcover (PNG mit Farbverlauf), damit auch Cover-Funktionen getestet werden (Live-Aktivität, Kontrollzentrum)
function testCover(size = 300) {
	const crcTable = Array.from({ length: 256 }, (_, n) => {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		return c >>> 0;
	});
	const crc32 = (b) => {
		let crc = 0xffffffff;
		for (const x of b) crc = crcTable[(crc ^ x) & 0xff] ^ (crc >>> 8);
		return (crc ^ 0xffffffff) >>> 0;
	};
	const chunk = (type, data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const td = Buffer.concat([Buffer.from(type), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(td));
		return Buffer.concat([len, td, crc]);
	};
	const raw = Buffer.alloc((size * 3 + 1) * size);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const o = y * (size * 3 + 1) + 1 + x * 3;
			raw[o] = 230 - (x * 160) / size;
			raw[o + 1] = 60 + (y * 120) / size;
			raw[o + 2] = 120 + ((x + y) * 60) / size;
		}
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(size, 0);
	ihdr.writeUInt32BE(size, 4);
	ihdr[8] = 8;
	ihdr[9] = 2;
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const COVER = testCover();
const now = Date.now();
const song = (id, name, lyric) => ({
	id,
	filePath: "/tmp/verse-ci/t.m4a",
	name,
	artists: "Verse",
	album: "CI-Test",
	duration: 4,
	coverV: "cv1",
	fav: 0,
	playCount: 0,
	lastPlayed: 0,
	addTime: now,
	lyric,
	lossless: false,
});

const handlers = {
	library: async () => ({
		version: now,
		songs: [song("song1", "Testsong eins", true), song("song2", "Testsong zwei", false)],
		playlists: [{ id: 1, name: "CI Playlist", songIds: ["song1", "song2"], updateTime: now, coverV: "" }],
	}),
	cover: async () => ({ data: COVER, type: "image/png" }),
	playlistCover: async () => null,
	lyrics: async () => ({ lyric: "[00:00.00]Hallo\n[00:02.00]Verse auf dem iPhone", lyricFormat: "lrc", translatedLrc: "", romanLrc: "" }),
};

server
	.start({
		port: 47811,
		host: "127.0.0.1",
		token: "ci-test-token-0123456789-abcdefghij",
		name: "CI-PC",
		version: "ci",
		distDir: path.join(__dirname, "..", "dist-ios"),
		cacheDir: path.join(os.tmpdir(), "verse-ci-cache"),
		appDir: null,
		ffmpegPath: null,
		request: async (method, params) => {
			console.log("request", method, JSON.stringify(params));
			return handlers[method] ? handlers[method](params) : { ok: true };
		},
		lanUrls: () => [],
	})
	.then(() => console.log("Mock-PC läuft auf 127.0.0.1:47811"));
