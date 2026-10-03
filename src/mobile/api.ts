// Verbindung der iPhone-App zum Verse-PC
// Web-App: läuft direkt auf dem PC-Server (gleiche Adresse, Anmeldung per Cookie).
// Native App: Adresse des PCs + geheimer Schlüssel (Authorization-Header bzw. ?k= für Bilder/Audio).

import { localSrc, nativeMode } from "./native.ts";

export class ApiError extends Error {
	constructor(
		public status: number,
		message: string,
	) {
		super(message);
	}
}

let base = "";
let token = "";

/** Native App: mit welchem PC gerade gesprochen wird */
export function setServer(url: string, key: string) {
	base = url.replace(/\/+$/, "");
	token = key;
}
export const currentServer = () => base;

const withKey = (url: string) => (nativeMode && token ? `${url}${url.includes("?") ? "&" : "?"}k=${encodeURIComponent(token)}` : url);

export async function api<T>(path: string, init: RequestInit = {}, timeout = 12000, server = base): Promise<T> {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeout);
	try {
		const headers = new Headers(init.headers);
		if (nativeMode && token) headers.set("Authorization", `Bearer ${token}`);
		const res = await fetch(`${nativeMode ? server : ""}${path}`, {
			credentials: nativeMode ? "omit" : "same-origin",
			...init,
			headers,
			signal: ctrl.signal,
		});
		if (!res.ok) {
			let msg = res.statusText;
			try {
				msg = (await res.json()).error ?? msg;
			} catch {}
			throw new ApiError(res.status, msg);
		}
		return (await res.json()) as T;
	} finally {
		clearTimeout(timer);
	}
}

export const post = <T = { ok: boolean }>(path: string, body: unknown) =>
	api<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Kopplung über den Link aus dem QR-Code (#pair=…) oder über den 6-stelligen Code */
export async function pair(secret: { token?: string; pin?: string }) {
	return post<{ ok: boolean; name: string }>("/api/pair", secret);
}

/** Native App: mit Adresse + Code koppeln, liefert den Schlüssel */
export async function pairNative(server: string, secret: { token?: string; pin?: string }) {
	const res = await fetch(`${server.replace(/\/+$/, "")}/api/pair`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ ...secret, app: true }),
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText);
	return data as { ok: boolean; name: string; token: string };
}

export const pairTokenFromHash = () => /[#&]pair=([\w-]+)/.exec(location.hash)?.[1] ?? null;

export type Quality = "original" | "high" | "low";

/** Dateiendung, die der PC für diese Qualität liefert (AVPlayer erkennt das Format daran) */
export const streamExt = (song: { ext?: string }, q: Quality) => (q === "original" ? song.ext || ".mp3" : ".m4a");

export const streamUrl = (id: string, q: Quality, ext = "") =>
	nativeMode ? withKey(`${base}/api/stream/${id}${ext}?q=${q}`) : `/api/stream/${id}?q=${q}`;

export const eventsUrl = () => (nativeMode ? withKey(`${base}/api/events`) : "/api/events");

/** Native App: Cover, die auf dem iPhone liegen (Dateiname ohne Endung → Pfad) */
export const localCovers = new Map<string, string>();

const shortHash = (s: string) => {
	let h = 5381;
	for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
	return (h >>> 0).toString(36);
};
export const coverStem = (id: string, coverV: string, size: number) => `${id}_${shortHash(coverV)}_${size}`;

export function remoteCoverUrl(song: { id: string; coverV: string }, size = 600) {
	if (!song.coverV || (nativeMode && !base)) return "";
	return withKey(`${nativeMode ? base : ""}/api/cover/${song.id}?v=${encodeURIComponent(song.coverV)}&s=${size}`);
}

export function coverUrl(song: { id: string; coverV: string } | undefined, size = 600) {
	if (!song?.coverV) return "";
	if (nativeMode && localCovers.size) {
		const local =
			localCovers.get(coverStem(song.id, song.coverV, size)) ??
			localCovers.get(coverStem(song.id, song.coverV, size > 160 ? 600 : 160)) ??
			localCovers.get(coverStem(song.id, song.coverV, size > 160 ? 160 : 600));
		if (local) return localSrc(local);
	}
	return remoteCoverUrl(song, size);
}

export const playlistCoverUrl = (pl: { id: number; coverV: string }) =>
	pl.coverV && (!nativeMode || base) ? withKey(`${nativeMode ? base : ""}/api/playlist-cover/${pl.id}?v=${encodeURIComponent(pl.coverV)}`) : "";
