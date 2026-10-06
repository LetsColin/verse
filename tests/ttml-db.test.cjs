const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const JSZip = require("jszip");

test("Lyrics-Abgleich aktualisiert bestehende Texte, entfernt gelöschte und behält alte Daten bei Fehlern", async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "verse-lyrics-test-"));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const db = path.join(root, "ttml-db");
	await fs.mkdir(path.join(db, "files"), { recursive: true });
	await fs.writeFile(path.join(db, "index.json"), JSON.stringify([{ file: "same.ttml", title: "Old" }, { file: "removed.ttml", title: "Removed" }]));
	await fs.writeFile(path.join(db, "version.json"), JSON.stringify({ commit: "new" }));
	let commit = "new", broken = false;
	const lyric = '<tt><head><amll:meta key="musicName" value="Corrected"/></head><body><p>New lyrics</p></body></tt>';
	const archive = new JSZip(); archive.file("same.ttml", lyric);
	const bytes = await archive.generateAsync({ type: "nodebuffer" });
	const requests = [];
	const fetch = async (url) => {
		requests.push(url);
		return { ok: true, json: async () => ({ commit }), arrayBuffer: async () => broken ? Buffer.from("invalid zip") : bytes };
	};
	const modulePath = path.resolve("electron/ttml-db.cjs"), localRequire = createRequire(modulePath);
	const mod = { exports: {} };
	vm.runInNewContext(await fs.readFile(modulePath, "utf8"), {
		require: (n) => n === "electron" ? { net: { fetch } } : localRequire(n), module: mod, console,
	});
	const api = mod.exports;
	assert.equal((await api.sync(root)).status, "Updated");
	assert.equal(await api.count(root), 1);
	assert.equal(await api.get(root, "same.ttml"), lyric);
	assert.equal((await api.search(root, [{ field: "title", keyword: "Corrected" }])).length, 1);
	const indexBefore = await fs.readFile(path.join(db, "index.json"), "utf8");
	const versionBefore = await fs.readFile(path.join(db, "version.json"), "utf8");
	commit = "bad-update"; broken = true;
	assert.equal((await api.sync(root)).status, "Failed");
	assert.equal(await api.get(root, "same.ttml"), lyric);
	assert.equal(await fs.readFile(path.join(db, "index.json"), "utf8"), indexBefore);
	assert.equal(await fs.readFile(path.join(db, "version.json"), "utf8"), versionBefore);
	commit = "new"; broken = false;
	assert.equal((await api.sync(root)).status, "Skipped");
});

test("Songs der Bibliothek werden Lyrics der Datenbank zugeordnet (Titel gleich, Künstler passt)", async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "verse-match-test-"));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	await fs.mkdir(path.join(root, "ttml-db"), { recursive: true });
	await fs.writeFile(
		path.join(root, "ttml-db", "index.json"),
		JSON.stringify([
			{ file: "a.ttml", title: "Lucid Dreams", artist: "Juice WRLD", authorNames: "x" },
			{ file: "b.ttml", title: "Lucid Dreams", artist: "Andere Band" },
			{ file: "c.ttml", title: "Hate Me", artist: "Ellie Goulding, Juice WRLD" },
		]),
	);
	const modulePath = path.resolve("electron/ttml-db.cjs"), localRequire = createRequire(modulePath);
	const mod = { exports: {} };
	vm.runInNewContext(await fs.readFile(modulePath, "utf8"), { require: (n) => (n === "electron" ? { net: {} } : localRequire(n)), module: mod, console });
	const found = await mod.exports.match(root, [
		{ id: "1", title: "Lucid Dreams (Forget Me)", artist: "Juice WRLD" },
		{ id: "2", title: "lucid dreams", artist: "Andere Band" },
		{ id: "3", title: "Hate Me", artist: "Juice WRLD & Ellie Goulding" },
		{ id: "4", title: "Unbekannt", artist: "Juice WRLD" },
		{ id: "5", title: "Hate Me", artist: "Jemand Ganz Anderes" },
	]);
	assert.equal(JSON.stringify(found.map((f) => [f.id, f.file])), JSON.stringify([["1", "a.ttml"], ["2", "b.ttml"], ["3", "c.ttml"]]));
});
