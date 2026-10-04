/**
 * Rückblick als Story („Wrapped“): Daten + Teilen-Bild.
 * Ohne Datenbank – berechnet wird am PC (utils/wrapped.ts), angezeigt am PC und auf dem iPhone.
 */

export interface WrappedSong {
	songId: string;
	name: string;
	artists: string;
	plays: number;
	minutes: number;
}

export interface WrappedData {
	/** z. B. „2026“, „Oktober 2026“, „Gesamt“ */
	periodLabel: string;
	totalMinutes: number;
	plays: number;
	distinctSongs: number;
	/** In diesem Zeitraum zum ersten Mal gehört */
	newSongs: number;
	topSongs: WrappedSong[];
	topArtists: { name: string; minutes: number; songId: string }[];
	/** Anteile an der Hörzeit (nur Songs mit Ära) */
	topEras: { era: string; minutes: number; share: number; songId: string }[];
	/** Songfamilie mit den meisten verschiedenen gehörten Versionen */
	versionFamily?: { name: string; versions: number; minutes: number; songId: string };
	peakHour: number;
	listener: "night" | "morning" | "day" | "evening";
	streakDays: number;
	busiestDay?: { date: string; minutes: number };
	topMonth?: { label: string; minutes: number };
}

export const LISTENER_TEXT: Record<WrappedData["listener"], { emoji: string; title: string; text: string }> = {
	night: { emoji: "🦉", title: "Nachteule", text: "Deine Musik läuft vor allem spät abends." },
	morning: { emoji: "☀️", title: "Frühaufsteher", text: "Du startest am liebsten mit Musik in den Tag." },
	day: { emoji: "🎧", title: "Tagsüber-Hörer", text: "Deine Musik begleitet dich durch den Tag." },
	evening: { emoji: "🌆", title: "Feierabend-Hörer", text: "Abends drehst du richtig auf." },
};

export function listenerOf(byHour: number[]): WrappedData["listener"] {
	const peak = byHour.indexOf(Math.max(...byHour));
	if (peak >= 22 || peak < 4) return "night";
	if (peak < 10) return "morning";
	if (peak < 17) return "day";
	return "evening";
}

export const fmtNumber = (n: number) => new Intl.NumberFormat("de-DE").format(Math.round(n));

// ---------------------------------------------------------------------------
// Teilen: Bild im Story-Format (1080 × 1920)
// ---------------------------------------------------------------------------

async function loadImage(url: string): Promise<ImageBitmap | null> {
	if (!url) return null;
	try {
		const res = await fetch(url);
		if (!res.ok) return null;
		return await createImageBitmap(await res.blob());
	} catch {
		return null;
	}
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
	ctx.beginPath();
	ctx.moveTo(x + r, y);
	ctx.arcTo(x + w, y, x + w, y + h, r);
	ctx.arcTo(x + w, y + h, x, y + h, r);
	ctx.arcTo(x, y + h, x, y, r);
	ctx.arcTo(x, y, x + w, y, r);
	ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, max: number) {
	if (ctx.measureText(text).width <= max) return text;
	let t = text;
	while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
	return `${t}…`;
}

/** Zeichnet die Zusammenfassung als PNG (zum Teilen in Instagram-Story, WhatsApp …) */
export async function renderShareImage(data: WrappedData, coverFor: (songId: string) => string, userName?: string): Promise<Blob> {
	const W = 1080;
	const H = 1920;
	const canvas = document.createElement("canvas");
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Kein Zeichenbereich");
	const font = (weight: number, size: number) => `${weight} ${size}px -apple-system, "SF Pro Display", "Segoe UI", system-ui, sans-serif`;

	// Hintergrund: weichgezeichnetes Top-Cover über einem kräftigen Verlauf
	const g = ctx.createLinearGradient(0, 0, W, H);
	g.addColorStop(0, "#ff2d55");
	g.addColorStop(0.55, "#7a1fd6");
	g.addColorStop(1, "#140a2e");
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, W, H);
	const top = data.topSongs[0];
	const cover = top ? await loadImage(coverFor(top.songId)) : null;
	if (cover) {
		// Weichzeichnen ohne ctx.filter (das gibt es in iOS-Safari nicht): winzig zeichnen, glatt aufziehen
		const tiny = document.createElement("canvas");
		tiny.width = tiny.height = 24;
		const tctx = tiny.getContext("2d");
		if (tctx) {
			tctx.imageSmoothingQuality = "high";
			tctx.drawImage(cover, 0, 0, 24, 24);
			ctx.save();
			ctx.imageSmoothingEnabled = true;
			ctx.imageSmoothingQuality = "high";
			ctx.globalAlpha = 0.6;
			ctx.drawImage(tiny, -200, -200, W + 400, W + 400);
			ctx.restore();
		}
	}
	const shade = ctx.createLinearGradient(0, 0, 0, H);
	shade.addColorStop(0, "rgba(0,0,0,0.05)");
	shade.addColorStop(0.5, "rgba(0,0,0,0.35)");
	shade.addColorStop(1, "rgba(0,0,0,0.7)");
	ctx.fillStyle = shade;
	ctx.fillRect(0, 0, W, H);

	ctx.fillStyle = "#fff";
	ctx.textBaseline = "alphabetic";
	ctx.font = font(700, 44);
	ctx.globalAlpha = 0.8;
	ctx.fillText(userName ? `${userName}s Verse Rückblick` : "Mein Verse Rückblick", 90, 150);
	ctx.globalAlpha = 1;
	ctx.font = font(900, 110);
	ctx.fillText(fitText(ctx, data.periodLabel, W - 180), 90, 270);

	// großes Cover des Top-Songs
	const size = 560;
	const cx = (W - size) / 2;
	const cy = 340;
	ctx.save();
	ctx.shadowColor = "rgba(0,0,0,0.45)";
	ctx.shadowBlur = 60;
	ctx.shadowOffsetY = 24;
	roundRect(ctx, cx, cy, size, size, 36);
	ctx.fillStyle = "#222";
	ctx.fill();
	ctx.restore();
	if (cover) {
		ctx.save();
		roundRect(ctx, cx, cy, size, size, 36);
		ctx.clip();
		const s = Math.max(size / cover.width, size / cover.height);
		ctx.drawImage(cover, cx + (size - cover.width * s) / 2, cy + (size - cover.height * s) / 2, cover.width * s, cover.height * s);
		ctx.restore();
	}

	// Top-Songs
	let y = cy + size + 110;
	ctx.font = font(800, 40);
	ctx.globalAlpha = 0.75;
	ctx.fillText("TOP-SONGS", 90, y);
	ctx.globalAlpha = 1;
	y += 30;
	data.topSongs.slice(0, 5).forEach((s, i) => {
		y += 78;
		ctx.font = font(900, 54);
		ctx.globalAlpha = 0.55;
		ctx.fillText(String(i + 1), 90, y);
		ctx.globalAlpha = 1;
		ctx.font = font(700, 50);
		ctx.fillText(fitText(ctx, s.name, W - 260), 160, y);
	});

	// Kennzahlen
	y += 120;
	const stats: [string, string][] = [
		["Minuten", fmtNumber(data.totalMinutes)],
		[data.topEras[0] ? "Top-Ära" : "Songs", data.topEras[0]?.era ?? fmtNumber(data.distinctSongs)],
	];
	stats.forEach(([label, value], i) => {
		const x = 90 + i * 470;
		ctx.font = font(800, 36);
		ctx.globalAlpha = 0.7;
		ctx.fillText(label.toUpperCase(), x, y);
		ctx.globalAlpha = 1;
		// lange Werte (z. B. „Goodbye & Good Riddance“) kleiner statt abgeschnitten
		let size = 70;
		ctx.font = font(900, size);
		while (size > 38 && ctx.measureText(value).width > 430) {
			size -= 4;
			ctx.font = font(900, size);
		}
		ctx.fillText(fitText(ctx, value, 430), x, y + 80);
	});

	ctx.font = font(800, 40);
	ctx.globalAlpha = 0.85;
	ctx.fillText("Verse", 90, H - 90);
	cover?.close();
	return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Bild fehlgeschlagen"))), "image/png"));
}
