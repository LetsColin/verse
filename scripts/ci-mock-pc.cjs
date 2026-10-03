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
const now = Date.now();
const song = (id, name, lyric) => ({
	id,
	filePath: "/tmp/verse-ci/t.m4a",
	name,
	artists: "Verse",
	album: "CI-Test",
	duration: 4,
	coverV: "",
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
	cover: async () => null,
	playlistCover: async () => null,
	lyrics: async () => ({ lyric: "[00:00.00]Hallo\n[00:02.00]Verse auf dem iPhone", lyricFormat: "lrc", translatedLrc: "", romanLrc: "" }),
};

server
	.start({
		port: 47811,
		host: "127.0.0.1",
		token: "citest",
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
