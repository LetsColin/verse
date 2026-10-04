const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { createTranscoder } = require("../electron/transcode.cjs");

test("Audio-Cache unterscheidet Quellen/Änderungen und veröffentlicht nur vollständige Dateien", async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), "verse-transcode-test-"));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	let calls = 0, fail = false;
	const spawnProcess = (_exe, args, options) => {
		calls++;
		assert.equal(options.windowsHide, true);
		const proc = new EventEmitter(); proc.stderr = new EventEmitter();
		setImmediate(async () => {
			await fs.writeFile(args.at(-1), "encoded");
			proc.emit("close", fail ? 1 : 0);
		});
		return proc;
	};
	const cacheDir = path.join(root, "cache");
	const transcode = createTranscoder({ cacheDir, ffmpegPath: () => "fake", spawnProcess });
	const a = path.join(root, "AAAA"), b = path.join(root, "BBBB");
	await fs.mkdir(a); await fs.mkdir(b);
	const name = "VeryLongSharedSongFilename".repeat(5) + ".wma";
	const first = path.join(a, name), second = path.join(b, name);
	await fs.writeFile(first, "first"); await fs.writeFile(second, "second");
	const [one, duplicate] = await Promise.all([transcode(first), transcode(first)]);
	assert.equal(one, duplicate); assert.equal(calls, 1);
	assert.notEqual(await transcode(second), one);
	await fs.writeFile(first, "changed contents");
	assert.notEqual(await transcode(first), one);
	await fs.writeFile(first, "failed replacement"); fail = true;
	await assert.rejects(transcode(first), /FFmpeg/);
	assert.equal((await fs.readdir(cacheDir)).some((n) => n.includes(".part.")), false);
	fail = false;
	const retry = await transcode(first);
	assert.equal(await fs.readFile(retry, "utf8"), "encoded");
});
