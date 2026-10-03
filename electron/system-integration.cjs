// Windows-Integration: „Öffnen mit Verse“ im Explorer und Autostart mit Windows.
// Alles liegt unter HKEY_CURRENT_USER – keine Administratorrechte nötig, jederzeit wieder entfernbar.

const { app } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { execFile } = require("node:child_process");

/** Für Tests umlenkbar, z. B. VERSE_REG_ROOT=HKEY_CURRENT_USER\Software\VerseTest\Classes */
const ROOT = process.env.VERSE_REG_ROOT || "HKEY_CURRENT_USER\\Software\\Classes";
const PROG_ID = "Verse.AudioFile";
const EXTENSIONS = [
	".mp3", ".flac", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".aac", ".alac", ".aiff", ".aif",
	".ape", ".wma", ".wv", ".dsf", ".dff", ".mka", ".tta", ".mpc",
];

const exeName = () => path.basename(process.execPath);
/** Im Entwicklungsmodus (electron .) muss der App-Pfad mitgegeben werden */
const baseArgs = () => (process.defaultApp && process.argv[1] ? [path.resolve(process.argv[1])] : []);
const quote = (s) => `"${s}"`;
const openCommand = () => [process.execPath, ...baseArgs()].map(quote).join(" ") + ' "%1"';
const regString = (s) => `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function run(cmd, args) {
	return new Promise((resolve) => {
		execFile(cmd, args, { windowsHide: true }, (error, stdout) => resolve({ ok: !error, stdout: String(stdout ?? "") }));
	});
}

async function importReg(lines) {
	const file = path.join(os.tmpdir(), `verse-${process.pid}-${Date.now()}.reg`);
	const text = `Windows Registry Editor Version 5.00\r\n\r\n${lines.join("\r\n")}\r\n`;
	fs.writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]));
	const r = await run("reg.exe", ["import", file]);
	fs.rmSync(file, { force: true });
	return r.ok;
}

async function registerFileAssociations(labels = {}) {
	if (process.platform !== "win32") return false;
	const playLabel = labels.play || "Mit Verse abspielen";
	const typeName = labels.typeName || "Audiodatei (Verse)";
	const icon = `${quote(process.execPath)},0`;
	const cmd = openCommand();
	const lines = [
		`[${ROOT}\\${PROG_ID}]`,
		`@=${regString(typeName)}`,
		`"FriendlyTypeName"=${regString(typeName)}`,
		"",
		`[${ROOT}\\${PROG_ID}\\DefaultIcon]`,
		`@=${regString(icon)}`,
		"",
		`[${ROOT}\\${PROG_ID}\\shell\\open]`,
		`@=${regString(playLabel)}`,
		`"MultiSelectModel"="Player"`,
		"",
		`[${ROOT}\\${PROG_ID}\\shell\\open\\command]`,
		`@=${regString(cmd)}`,
		"",
		`[${ROOT}\\Applications\\${exeName()}]`,
		`"FriendlyAppName"="Verse"`,
		"",
		`[${ROOT}\\Applications\\${exeName()}\\DefaultIcon]`,
		`@=${regString(icon)}`,
		"",
		`[${ROOT}\\Applications\\${exeName()}\\shell\\open\\command]`,
		`@=${regString(cmd)}`,
		"",
		`[${ROOT}\\Applications\\${exeName()}\\SupportedTypes]`,
		...EXTENSIONS.map((e) => `"${e}"=""`),
		"",
		// Rechtsklick auf jede Audiodatei → „Mit Verse abspielen“
		`[${ROOT}\\SystemFileAssociations\\audio\\shell\\Verse]`,
		`@=${regString(playLabel)}`,
		`"Icon"=${regString(icon)}`,
		`"MultiSelectModel"="Player"`,
		"",
		`[${ROOT}\\SystemFileAssociations\\audio\\shell\\Verse\\command]`,
		`@=${regString(cmd)}`,
		"",
	];
	for (const ext of EXTENSIONS) {
		lines.push(`[${ROOT}\\${ext}\\OpenWithProgids]`, `"${PROG_ID}"=hex(0):`, "");
	}
	return importReg(lines);
}

async function unregisterFileAssociations() {
	if (process.platform !== "win32") return false;
	await Promise.all([
		run("reg.exe", ["delete", `${ROOT}\\${PROG_ID}`, "/f"]),
		run("reg.exe", ["delete", `${ROOT}\\Applications\\${exeName()}`, "/f"]),
		run("reg.exe", ["delete", `${ROOT}\\SystemFileAssociations\\audio\\shell\\Verse`, "/f"]),
		...EXTENSIONS.map((ext) => run("reg.exe", ["delete", `${ROOT}\\${ext}\\OpenWithProgids`, "/v", PROG_ID, "/f"])),
	]);
	return true;
}

/** Ist „Öffnen mit Verse“ eingerichtet – und zeigt es auf diese Programmdatei? */
async function fileAssociationStatus() {
	if (process.platform !== "win32") return { registered: false, current: false };
	const r = await run("reg.exe", ["query", `${ROOT}\\${PROG_ID}\\shell\\open\\command`, "/ve"]);
	if (!r.ok) return { registered: false, current: false };
	return { registered: true, current: r.stdout.toLowerCase().includes(process.execPath.toLowerCase()) };
}

// ---------------------------------------------------------------------------
// Autostart
// ---------------------------------------------------------------------------

const loginArgs = (minimized) => [...baseArgs(), "--autostart", ...(minimized ? ["--minimized"] : [])];

function getAutostart() {
	for (const minimized of [true, false]) {
		const s = app.getLoginItemSettings({ path: process.execPath, args: loginArgs(minimized) });
		if (s.openAtLogin) return { enabled: true, minimized };
	}
	return { enabled: false, minimized: false };
}

function setAutostart({ enabled, minimized }) {
	for (const m of [true, false]) {
		app.setLoginItemSettings({ openAtLogin: false, path: process.execPath, args: loginArgs(m) });
	}
	if (enabled) app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: loginArgs(!!minimized) });
	return getAutostart();
}

/** Wurde Verse von Windows beim Anmelden minimiert gestartet? */
const startedMinimized = (argv = process.argv) => argv.includes("--autostart") && argv.includes("--minimized");

module.exports = {
	EXTENSIONS,
	registerFileAssociations,
	unregisterFileAssociations,
	fileAssociationStatus,
	getAutostart,
	setAutostart,
	startedMinimized,
};
