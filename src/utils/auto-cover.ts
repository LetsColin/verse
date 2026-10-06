import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { db, type Song } from "../db.ts";
import { appStore } from "../store.ts";

// ---------------------------------------------------------------------------
// Einstellungen & Fortschritt
// ---------------------------------------------------------------------------

const opts = { getOnInit: true } as const;
export const autoCoverEnabledAtom = atomWithStorage("amll-clone.autoCover", true, undefined, opts);
export const autoCoverArtistFallbackAtom = atomWithStorage("amll-clone.autoCoverArtist", true, undefined, opts);
/** Je Künstler 5–10 verschiedene Bilder abwechselnd statt immer demselben Foto */
export const autoCoverMultiArtistAtom = atomWithStorage("amll-clone.autoCoverMulti", true, undefined, opts);

export interface AutoCoverProgress {
	running: boolean;
	done: number;
	total: number;
	found: number;
	artist: number;
	generated: number;
}
export const autoCoverProgressAtom = atom<AutoCoverProgress>({
	running: false,
	done: 0,
	total: 0,
	found: 0,
	artist: 0,
	generated: 0,
});

/** Kein Cover oder ein offensichtlich kaputtes (manche Dateien enthalten nur ein paar Byte) */
export const needsCover = (s: Song) => !s.cover || s.cover.size < 1024;

// ---------------------------------------------------------------------------
// Generiertes Cover (wenn nichts gefunden wird)
// ---------------------------------------------------------------------------

function hashString(s: string) {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
	const words = text.split(/\s+/);
	const lines: string[] = [];
	let line = "";
	for (const word of words) {
		const test = line ? `${line} ${word}` : word;
		if (ctx.measureText(test).width > maxWidth && line) {
			lines.push(line);
			line = word;
			if (lines.length === maxLines) break;
		} else {
			line = test;
		}
	}
	if (lines.length < maxLines && line) lines.push(line);
	if (lines.length === maxLines && words.join(" ") !== lines.join(" ")) {
		let last = lines[maxLines - 1];
		while (ctx.measureText(`${last}…`).width > maxWidth && last.length > 1) last = last.slice(0, -1);
		lines[maxLines - 1] = `${last}…`;
	}
	return lines;
}

/** Erzeugt ein Cover im Apple-Music-Stil: weicher Farbverlauf aus dem Titel abgeleitet + Titel/Interpret */
export async function generateCover(title: string, artist: string): Promise<Blob> {
	const size = 800;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
	const seed = hashString(`${artist}|${title}`);
	const hue = seed % 360;
	const hue2 = (hue + 40 + (seed >> 9) % 80) % 360;
	const hue3 = (hue + 180 + (seed >> 17) % 60) % 360;

	ctx.fillStyle = `hsl(${hue}, 65%, 22%)`;
	ctx.fillRect(0, 0, size, size);
	const blobs: [number, number, number, string][] = [
		[0.2, 0.25, 0.75, `hsla(${hue2}, 85%, 55%, 0.9)`],
		[0.85, 0.35, 0.6, `hsla(${hue3}, 80%, 50%, 0.75)`],
		[0.45, 0.9, 0.7, `hsla(${hue}, 90%, 45%, 0.85)`],
	];
	for (const [x, y, r, color] of blobs) {
		const g = ctx.createRadialGradient(x * size, y * size, 0, x * size, y * size, r * size);
		g.addColorStop(0, color);
		g.addColorStop(1, "transparent");
		ctx.fillStyle = g;
		ctx.fillRect(0, 0, size, size);
	}
	// leichtes Rauschen gegen Banding
	const noise = ctx.getImageData(0, 0, size, size);
	for (let i = 0; i < noise.data.length; i += 4) {
		const n = (Math.random() - 0.5) * 10;
		noise.data[i] += n;
		noise.data[i + 1] += n;
		noise.data[i + 2] += n;
	}
	ctx.putImageData(noise, 0, 0);
	// dunkler Verlauf unten für lesbaren Text
	const shade = ctx.createLinearGradient(0, size * 0.45, 0, size);
	shade.addColorStop(0, "rgba(0,0,0,0)");
	shade.addColorStop(1, "rgba(0,0,0,0.55)");
	ctx.fillStyle = shade;
	ctx.fillRect(0, 0, size, size);

	const font = '"SF Pro Display", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
	ctx.fillStyle = "#fff";
	ctx.textBaseline = "alphabetic";
	ctx.shadowColor = "rgba(0,0,0,0.35)";
	ctx.shadowBlur = 18;
	ctx.font = `800 76px ${font}`;
	const lines = wrapText(ctx, title || "Unbekannter Titel", size - 112, 3);
	let y = size - 70 - (artist ? 56 : 0) - (lines.length - 1) * 84;
	for (const line of lines) {
		ctx.fillText(line, 56, y);
		y += 84;
	}
	if (artist) {
		ctx.font = `500 40px ${font}`;
		ctx.globalAlpha = 0.85;
		ctx.fillText(wrapText(ctx, artist, size - 112, 1)[0] ?? "", 56, size - 66);
		ctx.globalAlpha = 1;
	}
	return new Promise((resolve, reject) =>
		canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Canvas-Export fehlgeschlagen"))), "image/jpeg", 0.92),
	);
}

// ---------------------------------------------------------------------------
// Cover für einen Song beschaffen
// ---------------------------------------------------------------------------

export async function fetchCoverForSong(song: Song, allowArtist = true) {
	const found = await window.amll.cover
		.find({
			title: song.songName,
			artist: song.songArtists,
			album: song.songAlbum,
			allowArtist,
			multiArtist: appStore.get(autoCoverMultiArtistAtom),
			seed: song.id,
		})
		.catch(() => null);
	if (found) {
		return {
			cover: new Blob([found.data as BlobPart], { type: found.mime }),
			coverSource: found.source,
			coverUrl: found.url,
			matched: found.matched,
		} as const;
	}
	return {
		cover: await generateCover(song.songName, song.songArtists.split(/\s*[/,;]\s*/).join(", ")),
		coverSource: "generated",
		coverUrl: "",
		matched: undefined,
	} as const;
}

// ---------------------------------------------------------------------------
// Hintergrunddienst: alle Songs ohne Cover nacheinander versorgen
// ---------------------------------------------------------------------------

let running: Promise<AutoCoverProgress> | null = null;

export const isAutoCoverRunning = () => running !== null;

/**
 * @param mode "missing" = nur Songs ohne Cover, "retry" = zusätzlich generierte Cover erneut im Internet suchen,
 *             "reshuffle" = Songs mit Künstlerbild neu auf die verschiedenen Bilder des Künstlers verteilen
 */
export function runAutoCover(mode: "missing" | "retry" | "reshuffle" = "missing"): Promise<AutoCoverProgress> {
	if (running) return running;
	running = (async () => {
		const allowArtist = appStore.get(autoCoverArtistFallbackAtom);
		const songs = await db.songs
			.filter((s) =>
				mode === "reshuffle"
					? s.coverSource === "artist"
					: needsCover(s) || (mode === "retry" && (s.coverSource === "generated" || s.coverSource === "artist")),
			)
			.toArray();
		const progress: AutoCoverProgress = { running: true, done: 0, total: songs.length, found: 0, artist: 0, generated: 0 };
		appStore.set(autoCoverProgressAtom, { ...progress });
		let index = 0;
		const worker = async () => {
			while (index < songs.length) {
				const song = songs[index++];
				try {
					const fresh = await db.songs.get(song.id);
					// inzwischen manuell gesetzt/gelöscht → überspringen
					if (!fresh || (!needsCover(fresh) && mode === "missing")) continue;
					if (mode === "reshuffle" && fresh.coverSource !== "artist") continue;
					const result = await fetchCoverForSong(fresh, allowArtist);
					// Neu verteilen: nur durch ein anderes Künstlerbild ersetzen (nie durch ein gefundenes/generiertes Cover)
					if (mode === "reshuffle" && result.coverSource !== "artist") continue;
					// Bei "retry" ein bereits vorhandenes Künstlerfoto nicht durch ein generiertes ersetzen
					if (mode === "retry" && !needsCover(fresh) && result.coverSource === "generated") continue;
					if (mode === "retry" && fresh.coverSource === "artist" && result.coverSource === "artist" && result.coverUrl === fresh.coverUrl) continue;
					await db.songs.update(song.id, { cover: result.cover, coverSource: result.coverSource, coverUrl: result.coverUrl, coverIsVideo: false });
					if (result.coverSource === "generated") progress.generated++;
					else if (result.coverSource === "artist") progress.artist++;
					else progress.found++;
				} catch (e) {
					console.warn("Automatisches Cover fehlgeschlagen", song.songName, e);
				} finally {
					progress.done++;
					appStore.set(autoCoverProgressAtom, { ...progress });
				}
			}
		};
		await Promise.all([worker(), worker(), worker()]);
		progress.running = false;
		appStore.set(autoCoverProgressAtom, { ...progress });
		return progress;
	})().finally(() => {
		running = null;
	});
	return running;
}
