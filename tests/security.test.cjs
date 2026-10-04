const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { trustedSender, extensionPath, mediaFilePath } = require("../electron/security.cjs");
const { createExtensionTrust, digest } = require("../electron/extension-trust.cjs");

test("Medienpfade bewahren Prozentzeichen, Unicode und wörtliches %20", () => {
	for (const name of ["100%.mp3", "Track%20live.mp3", "Grüße & #?.mp3"]) {
		const file = path.resolve(name);
		assert.equal(mediaFilePath(`amll-media://local/?p=${encodeURIComponent(file)}`), file);
	}
	assert.throws(() => mediaFilePath("amll-media://local/?p=relative.mp3"));
	assert.throws(() => mediaFilePath(`https://local/?p=${encodeURIComponent(path.resolve("x"))}`));
});

test("IPC akzeptiert nur das Hauptframe eines registrierten App-Fensters", () => {
	const distDir = path.resolve("dist");
	const frame = { url: pathToFileURL(path.join(distDir, "index.html")).href + "#/settings" };
	const sender = { mainFrame: frame };
	const window = { isDestroyed: () => false, webContents: sender };
	const config = { distDir, windows: [window] };
	assert.equal(trustedSender({ sender, senderFrame: frame }, config), true);
	assert.equal(trustedSender({ sender, senderFrame: { ...frame } }, config), false);
	assert.equal(trustedSender({ sender, senderFrame: frame }, { ...config, windows: [] }), false);
	frame.url = "https://evil.example/index.html";
	assert.equal(trustedSender({ sender, senderFrame: frame }, config), false);
});

test("Erweiterungs-Pfade verlassen den Erweiterungsordner nicht", () => {
	for (const name of ["../x.js", "..\\x.js", "C:\\x.js", "x.js:stream", "x.js/evil", "x.txt"]) assert.throws(() => extensionPath("extensions", name));
	assert.equal(extensionPath("extensions", "example.js.disabled"), path.join("extensions", "example.js.disabled"));
});

test("Erweiterungsfreigabe gilt nur für den genehmigten Inhalt und ist widerrufbar", async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "verse-trust-test-"));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const ext = path.join(root, "extensions");
	await fs.mkdir(ext);
	const file = path.join(ext, "example.js");
	await fs.writeFile(file, "original");
	const trust = createExtensionTrust(root), hash = digest("original");
	assert.equal(await trust.check(ext, "example.js", hash), false);
	await trust.set("example.js", hash);
	assert.equal(await trust.check(ext, "example.js", hash), true);
	await fs.writeFile(file, "modified");
	assert.equal(await trust.check(ext, "example.js", hash), false);
	await trust.set("example.js", null);
	assert.equal(await trust.approved("example.js", hash), false);
});
