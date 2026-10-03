import { App as CapApp } from "@capacitor/app";
import { atom } from "jotai";
import { toast } from "react-toastify";
import { ApiError, api, currentServer, pairNative, setServer } from "./api.ts";
import { setSourcesChangedHandler, syncDownloads } from "./downloads.ts";
import { kvGet, kvSet } from "./mdb.ts";
import { isRealApp } from "./native.ts";
import { player } from "./player.ts";
import {
	connectEvents,
	connectionAtom,
	eventsClosed,
	flushPending,
	libraryAtom,
	loadLibrary,
	mobileStore,
	serverNameAtom,
	setVisibleHandler,
} from "./store.ts";

/**
 * Native App: verbindet sich von selbst mit dem PC.
 * Gemerkt werden alle bekannten Wege (Tailscale-Adresse, Heimnetz-Adressen) und der Schlüssel.
 * Beim Start, beim Zurückkehren in die App und alle 15 s (solange offline) werden alle Wege
 * gleichzeitig versucht – der schnellste gewinnt.
 */

interface ServerConfig {
	servers: string[];
	token: string;
	name: string;
}

interface Hello {
	ok: boolean;
	name: string;
	version: string;
	lan?: string[];
	app?: { version: string; build: string } | null;
}

const store = mobileStore;
const LS_KEY = "verse-m.server";
let config: ServerConfig | null = null;

/** Adresse, über die gerade verbunden ist (für die Einstellungen) */
export const activeServerAtom = atom("");
/** Diese App-Version und die neueste, die am PC bereitliegt */
export const appBuildAtom = atom<{ version: string; build: string } | null>(null);
export const pcAppBuildAtom = atom<{ version: string; build: string } | null>(null);

async function saveConfig() {
	if (!config) return;
	await kvSet("server", config);
	try {
		localStorage.setItem(LS_KEY, JSON.stringify(config));
	} catch {}
}

async function loadConfig(): Promise<ServerConfig | null> {
	const fromFile = await kvGet<ServerConfig>("server");
	if (fromFile?.token) return fromFile;
	try {
		const raw = localStorage.getItem(LS_KEY);
		if (raw) return JSON.parse(raw) as ServerConfig;
	} catch {}
	return null;
}

const normalize = (address: string) => {
	let a = address.trim().replace(/\/+$/, "");
	if (!/^https?:\/\//i.test(a)) a = (/^[\d.]+(:\d+)?$/.test(a) || a.endsWith(".local") ? "http://" : "https://") + a;
	return a;
};

// ---------------------------------------------------------------------------
// Verbinden
// ---------------------------------------------------------------------------

let connecting: Promise<boolean> | null = null;

export function reconnect(): Promise<boolean> {
	if (connecting) return connecting;
	connecting = (async () => {
		if (!config?.token) {
			store.set(connectionAtom, "unpaired");
			return false;
		}
		if (store.get(connectionAtom) !== "online") store.set(connectionAtom, "connecting");
		let unauthorized = 0;
		const tries = config.servers.map((url) =>
			api<Hello>("/api/hello", {}, 5000, url).then(
				(hello) => ({ url, hello }),
				(e) => {
					if (e instanceof ApiError && e.status === 401) unauthorized++;
					throw e;
				},
			),
		);
		let winner: { url: string; hello: Hello };
		try {
			winner = await Promise.any(tries);
		} catch {
			// Schlüssel am PC zurückgesetzt („Alle Geräte abmelden“) → neu koppeln
			store.set(connectionAtom, unauthorized > 0 && unauthorized === config.servers.length ? "unpaired" : "offline");
			return false;
		}
		const changed = winner.url !== currentServer();
		setServer(winner.url, config.token);
		store.set(activeServerAtom, winner.url);
		store.set(serverNameAtom, winner.hello.name);
		store.set(pcAppBuildAtom, winner.hello.app ?? null);
		// Heimnetz-Adressen merken (falls am PC eingeschaltet) – Tailscale-Adresse bleibt vorne
		const known = new Set(config.servers);
		const lan = (winner.hello.lan ?? []).filter((u) => !known.has(u));
		if (lan.length || config.name !== winner.hello.name) {
			config = { ...config, servers: [...config.servers, ...lan].slice(0, 8), name: winner.hello.name };
			saveConfig();
		}
		await loadLibrary();
		connectEvents();
		flushPending();
		if (changed) player.refreshSources();
		return store.get(connectionAtom) === "online";
	})().finally(() => {
		connecting = null;
	});
	return connecting;
}

// ---------------------------------------------------------------------------
// Koppeln
// ---------------------------------------------------------------------------

async function pairWith(server: string, secret: { token?: string; pin?: string }) {
	const url = normalize(server);
	const res = await pairNative(url, secret);
	const others = (config?.servers ?? []).filter((u) => u !== url);
	config = { servers: [url, ...(config?.token === res.token ? others : [])], token: res.token, name: res.name };
	await saveConfig();
	setServer(url, res.token);
	store.set(serverNameAtom, res.name);
	await reconnect();
	if (store.get(libraryAtom)) player.restore();
	return res.name;
}

/** QR-Code am PC: verse://pair?u=<Adresse>&t=<Schlüssel> */
export async function handleOpenUrl(raw: string) {
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		return;
	}
	if (u.protocol !== "verse:" || u.hostname !== "pair") return;
	const server = u.searchParams.get("u");
	const token = u.searchParams.get("t");
	if (!server || !token) return;
	try {
		const name = await pairWith(server, { token });
		toast.success(`Mit „${name}“ verbunden`);
	} catch (e) {
		toast.error(e instanceof ApiError && e.status === 403 ? "Der QR-Code ist nicht mehr gültig." : "PC nicht erreichbar – ist Tailscale an?");
	}
}

/** Koppeln von Hand: Adresse + 6-stelliger Code */
export const pairWithPin = (address: string, pin: string) => pairWith(address, { pin });

/** Verbindung vergessen (zum neu Koppeln) */
export async function forgetServer() {
	config = null;
	await kvSet("server", null);
	try {
		localStorage.removeItem(LS_KEY);
	} catch {}
	setServer("", "");
	store.set(connectionAtom, "unpaired");
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

let retryTimer: number | undefined;

/** Gemerkten PC laden (vor dem Wiederherstellen der Warteschlange, damit die Adressen stimmen) */
export async function loadNativeServer() {
	config = await loadConfig();
	if (config?.token) setServer(config.servers[0] ?? "", config.token);
	else store.set(connectionAtom, "unpaired");
}

export async function initNativeConnection() {
	fetch("/build.json")
		.then((r) => r.json())
		.then((b) => store.set(appBuildAtom, b))
		.catch(() => {});

	setSourcesChangedHandler(() => player.refreshSources());

	const onVisible = () => {
		player.resync?.();
		if (store.get(connectionAtom) !== "online" || eventsClosed()) reconnect();
		else
			loadLibrary().then(() => {
				flushPending();
				syncDownloads();
			});
	};
	setVisibleHandler(onVisible);

	// Solange offline: regelmäßig nach dem PC sehen (nur wenn die App offen ist)
	clearInterval(retryTimer);
	retryTimer = window.setInterval(() => {
		const c = store.get(connectionAtom);
		if (document.visibilityState === "visible" && (c === "offline" || (c === "online" && eventsClosed()))) reconnect();
	}, 15000);
	window.addEventListener("online", () => reconnect());

	if (isRealApp) {
		CapApp.addListener("appUrlOpen", (e) => handleOpenUrl(e.url));
		const launch = await CapApp.getLaunchUrl().catch(() => undefined);
		if (launch?.url) await handleOpenUrl(launch.url);
	} else {
		// Browser-Nachbildung: Kopplungslink als #verse=<verse://…>
		const m = /#verse=(.+)$/.exec(location.hash);
		if (m) {
			await handleOpenUrl(decodeURIComponent(m[1]));
			history.replaceState(null, "", location.pathname + location.search);
		}
	}
	if (config?.token) await reconnect();
}
