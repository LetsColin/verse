const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { extensionPath } = require("./security.cjs");

const digest = (script) => crypto.createHash("sha256").update(script).digest("hex");

function createExtensionTrust(userData) {
	const store = path.join(userData, "extension-trust.json");
	let queue = Promise.resolve();
	async function read() {
		try { return JSON.parse(await fs.readFile(store, "utf8")); } catch { return {}; }
	}
	async function approved(fileName, hash) {
		return (await read())[fileName.replace(/\.disabled$/, "")] === hash;
	}
	function set(fileName, hash) {
		const task = queue.then(async () => {
			const entries = await read();
			const key = fileName.replace(/\.disabled$/, "");
			if (hash) entries[key] = hash; else delete entries[key];
			await fs.mkdir(userData, { recursive: true });
			await fs.writeFile(`${store}.tmp`, JSON.stringify(entries));
			await fs.rename(`${store}.tmp`, store);
		});
		queue = task.catch(() => {});
		return task;
	}
	async function check(dir, fileName, hash) {
		if (fileName.endsWith(".disabled")) return false;
		const script = await fs.readFile(extensionPath(dir, fileName), "utf8");
		return digest(script) === hash && approved(fileName, hash);
	}
	return { approved, set, check };
}

module.exports = { createExtensionTrust, digest };
