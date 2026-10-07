const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createFolderWatcher } = require("../electron/folder-watch.cjs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("Ordner-Wächter meldet neue Audiodateien erst nach Ruhepause, ignoriert Zwischendateien", async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "verse-watch-test-"));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	await fs.mkdir(path.join(root, "sub"));
	const hits = [];
	const w = createFolderWatcher({ onChange: (f) => hits.push(f), quietMs: 400 });
	t.after(() => w.stop());
	assert.equal(w.set([root, "relativ/ungueltig", 42]), 1, "nur absolute Pfade werden beobachtet");

	await fs.writeFile(path.join(root, "download.mp3.part"), "x");
	await fs.writeFile(path.join(root, "notiz.txt"), "x");
	await sleep(900);
	assert.equal(hits.length, 0, "Zwischendateien und Nicht-Audio lösen nichts aus");

	// Datei wird noch geschrieben: mehrere Änderungen kurz hintereinander → nur eine Meldung, erst danach
	await fs.writeFile(path.join(root, "sub", "neu.mp3"), "a");
	await sleep(150);
	await fs.appendFile(path.join(root, "sub", "neu.mp3"), "b");
	await sleep(150);
	assert.equal(hits.length, 0, "während geschrieben wird, noch keine Meldung");
	await sleep(1000);
	assert.deepEqual(hits, [root]);

	assert.equal(w.set([]), 0, "Ordner lassen sich wieder abmelden");
	await fs.writeFile(path.join(root, "noch-ein.mp3"), "x");
	await sleep(900);
	assert.equal(hits.length, 1);
});

test("Nicht erreichbarer Ordner führt nicht zum Absturz", () => {
	const w = createFolderWatcher({ onChange: () => {}, quietMs: 50 });
	assert.equal(w.set([path.resolve("Z:/gibt/es/nicht/sicher")]), 0);
	w.stop();
});
