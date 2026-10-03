import type { UpdateInfo } from "../states/appAtoms.ts";

function compareVersions(a: string, b: string): number {
	const pa = a.replace(/^v/, "").split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
	const pb = b.replace(/^v/, "").split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const d = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (d !== 0) return d;
	}
	return 0;
}

/** Prüft das neueste GitHub-Release des angegebenen Repositories */
export async function checkForUpdate(repo: string, currentVersion: string): Promise<UpdateInfo | false> {
	const clean = repo.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
	if (!/^[\w.-]+\/[\w.-]+$/.test(clean)) throw new Error("Ungültiges Repository-Format (erwartet: besitzer/repo)");
	const res = await fetch(`https://api.github.com/repos/${clean}/releases/latest`, {
		headers: { Accept: "application/vnd.github+json" },
	});
	if (res.status === 404) return false;
	if (!res.ok) throw new Error(`GitHub API: HTTP ${res.status}`);
	const data = await res.json();
	const version = String(data.tag_name ?? "");
	if (!version || compareVersions(version, currentVersion) <= 0) return false;
	const exe = (data.assets ?? []).find((a: { name: string }) => /\.exe$/i.test(a.name));
	return {
		version: version.replace(/^v/, ""),
		url: exe?.browser_download_url ?? data.html_url,
		notes: String(data.body ?? ""),
	};
}
