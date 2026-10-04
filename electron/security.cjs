const path = require("node:path");
const { pathToFileURL } = require("node:url");

function trustedSender(event, { windows, distDir, devUrl }) {
	const frame = event.senderFrame;
	if (!frame || frame !== event.sender.mainFrame) return false;
	if (!windows.some((win) => win && !win.isDestroyed() && win.webContents === event.sender)) return false;
	try {
		const actual = new URL(frame.url);
		const expected = new URL(devUrl || pathToFileURL(path.join(distDir, "index.html")).href);
		return actual.protocol === expected.protocol && actual.host === expected.host && actual.pathname === expected.pathname;
	} catch { return false; }
}

function extensionPath(dir, fileName) {
	if (typeof fileName !== "string" || !/^[^\\/\x00:]+\.js(?:\.disabled)?$/.test(fileName) || path.basename(fileName) !== fileName) {
		throw new Error("Ungültiger Erweiterungs-Dateiname");
	}
	return path.join(dir, fileName);
}

function loopbackHost(host) {
	return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

function mediaFilePath(requestUrl) {
	const url = new URL(requestUrl);
	const file = url.searchParams.get("p") || "";
	if (url.protocol !== "amll-media:" || url.hostname !== "local" || !path.isAbsolute(file)) throw new Error("Ungültiger Medienpfad");
	return file;
}

module.exports = { trustedSender, extensionPath, loopbackHost, mediaFilePath };
