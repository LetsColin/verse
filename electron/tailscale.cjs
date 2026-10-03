// Tailscale: verbindet iPhone und PC – zu Hause und unterwegs, verschlüsselt, ohne offene Ports.
// „tailscale serve“ stellt den Handy-Server unter https://<pc>.<tailnet>.ts.net bereit (gültiges Zertifikat,
// nötig für Offline-Downloads und die Homescreen-App auf dem iPhone).

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

function cliPath() {
	const candidates = [
		path.join(process.env.ProgramFiles || "C:\\Program Files", "Tailscale", "tailscale.exe"),
		path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Tailscale", "tailscale.exe"),
	];
	return candidates.find((p) => fs.existsSync(p)) || null;
}

function run(args, timeout = 15000) {
	const cli = cliPath();
	if (!cli) return Promise.resolve({ ok: false, out: "", err: "nicht installiert" });
	return new Promise((resolve) => {
		execFile(cli, args, { windowsHide: true, timeout }, (error, stdout, stderr) =>
			resolve({ ok: !error, out: String(stdout || ""), err: String(stderr || error?.message || "") }),
		);
	});
}

/**
 * Zustand für die Einstellungen:
 * installed → loggedIn → https (MagicDNS + HTTPS-Zertifikate im Tailnet aktiv) → serving (Verse freigegeben)
 */
async function status(port) {
	if (!cliPath()) return { installed: false };
	const st = await run(["status", "--json"]);
	if (!st.ok && !st.out) return { installed: true, running: false, error: st.err.trim() };
	let json;
	try {
		json = JSON.parse(st.out);
	} catch {
		return { installed: true, running: false, error: "Status nicht lesbar" };
	}
	const loggedIn = json.BackendState === "Running";
	const dnsName = String(json.Self?.DNSName || "").replace(/\.$/, "");
	const https = Array.isArray(json.CertDomains) && json.CertDomains.length > 0;
	const magicDNS = !!json.CurrentTailnet?.MagicDNSEnabled;
	const peers = Object.values(json.Peer || {}).map((p) => ({
		name: p.HostName,
		os: p.OS,
		online: !!p.Online,
	}));
	let serving = false;
	if (loggedIn) {
		const sv = await run(["serve", "status", "--json"]);
		if (sv.ok && sv.out.trim()) {
			try {
				serving = JSON.stringify(JSON.parse(sv.out)).includes(`127.0.0.1:${port}`);
			} catch {}
		}
	}
	return {
		installed: true,
		running: true,
		loggedIn,
		backendState: json.BackendState,
		dnsName,
		magicDNS,
		https,
		serving,
		url: dnsName ? `https://${dnsName}` : "",
		peers,
		iphoneOnline: peers.some((p) => /ios|iphone/i.test(`${p.os} ${p.name}`) && p.online),
	};
}

/** Verse im Tailnet per HTTPS freigeben (Port 443 → lokaler Handy-Server) */
async function serve(port) {
	const r = await run(["serve", "--bg", "--https=443", `http://127.0.0.1:${port}`], 30000);
	if (!r.ok) throw new Error(r.err.trim() || "tailscale serve fehlgeschlagen");
	return true;
}

async function unserve() {
	await run(["serve", "--https=443", "off"]);
	return true;
}

module.exports = { status, serve, unserve, cliPath };
