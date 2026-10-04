const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

function fingerprint(file, stat) {
	return crypto.createHash("sha256").update(JSON.stringify([
		path.resolve(file), stat.size, stat.mtimeMs, stat.ctimeMs,
	])).digest("hex");
}

function createTranscoder({ cacheDir, ffmpegPath, spawnProcess = spawn }) {
	const pending = new Map();
	async function prune() {
		const entries = await fs.readdir(cacheDir);
		const files = (await Promise.all(entries.filter((n) => n.endsWith(".flac")).map(async (n) => {
			const file = path.join(cacheDir, n);
			const stat = await fs.stat(file).catch(() => null);
			return stat && !pending.has(file) ? { file, size: stat.size, at: stat.atimeMs } : null;
		}))).filter(Boolean);
		let size = files.reduce((sum, f) => sum + f.size, 0);
		for (const f of files.sort((a, b) => a.at - b.at)) {
			if (size <= 3 * 1024 ** 3) break;
			await fs.rm(f.file, { force: true });
			size -= f.size;
		}
	}
	return async function transcode(filePath) {
		const file = path.resolve(filePath);
		const source = await fs.stat(file);
		if (!source.isFile()) throw new Error("Keine Audiodatei");
		const key = fingerprint(file, source);
		const out = path.join(cacheDir, `${key}.flac`);
		if (pending.has(out)) return pending.get(out);
		const task = (async () => {
			await fs.mkdir(cacheDir, { recursive: true });
			const cached = await fs.stat(out).catch(() => null);
			if (cached?.size > 0) return out;
			const tmp = path.join(cacheDir, `${key}-${crypto.randomUUID()}.part.flac`);
			try {
				await new Promise((resolve, reject) => {
					const proc = spawnProcess(ffmpegPath(), [
						"-y", "-i", file, "-vn", "-map_metadata", "-1", "-c:a", "flac", tmp,
					], { windowsHide: true });
					let err = "";
					proc.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
					proc.once("error", reject);
					proc.once("close", (code) => code === 0 ? resolve() : reject(new Error(`FFmpeg Fehler (${code}): ${err}`)));
				});
				if (fingerprint(file, await fs.stat(file)) !== key) throw new Error("Audiodatei wurde während der Umwandlung geändert");
				if ((await fs.stat(tmp)).size === 0) throw new Error("Leere Audio-Umwandlung");
				await fs.rename(tmp, out);
				prune().catch(() => {});
				return out;
			} finally {
				await fs.rm(tmp, { force: true }).catch(() => {});
			}
		})();
		pending.set(out, task);
		task.then(() => pending.delete(out), () => pending.delete(out));
		return task;
	};
}

module.exports = { createTranscoder, fingerprint };
