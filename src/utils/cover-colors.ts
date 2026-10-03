import { musicCoverAtom, musicCoverIsVideoAtom } from "@applemusic-like-lyrics/react-full";
import { useAtomValue } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { type CSSProperties, useEffect, useState } from "react";

/** Akzentfarbe und Hintergrund der App passen sich dem Cover des aktuellen Songs an */
export const coverColorsEnabledAtom = atomWithStorage("amll-clone.coverColors", true, undefined, { getOnInit: true });

type RGB = [number, number, number];

function rgbToHsl([r, g, b]: RGB): [number, number, number] {
	r /= 255;
	g /= 255;
	b /= 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	if (max === min) return [0, 0, l];
	const d = max - min;
	const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
	const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
	return [h * 60, s, l];
}

const hsl = (h: number, s: number, l: number, a = 1) =>
	a === 1 ? `hsl(${h.toFixed(0)} ${(s * 100).toFixed(0)}% ${(l * 100).toFixed(0)}%)` : `hsl(${h.toFixed(0)} ${(s * 100).toFixed(0)}% ${(l * 100).toFixed(0)}% / ${a})`;

/** Relative Helligkeit (WCAG) einer HSL-Farbe */
function luminance(h: number, s: number, l: number): number {
	const k = (n: number) => (n + h / 30) % 12;
	const a = s * Math.min(l, 1 - l);
	const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
	const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
	return 0.2126 * lin(f(0)) + 0.7152 * lin(f(8)) + 0.0722 * lin(f(4));
}

/** Kräftigste häufige Farbe des Bildes (Graustufen werden ignoriert); null bei schwarz-weißen Covern */
export async function dominantColor(url: string): Promise<RGB | null> {
	const img = new Image();
	img.crossOrigin = "anonymous";
	img.src = url;
	await img.decode();
	const size = 40;
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) return null;
	ctx.drawImage(img, 0, 0, size, size);
	const data = ctx.getImageData(0, 0, size, size).data;
	const bins = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
	let total = 0;
	for (let i = 0; i < data.length; i += 4) {
		const rgb: RGB = [data[i], data[i + 1], data[i + 2]];
		const [h, s, l] = rgbToHsl(rgb);
		if (s < 0.22 || l < 0.12 || l > 0.9) continue;
		const w = s * (1 - Math.abs(l - 0.5));
		const bin = bins[Math.floor(h / 15) % 24];
		bin.w += w;
		bin.r += rgb[0] * w;
		bin.g += rgb[1] * w;
		bin.b += rgb[2] * w;
		total++;
	}
	// mindestens ~4 % farbige Pixel, sonst gilt das Cover als schwarz-weiß
	if (total < (size * size) / 25) return null;
	const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
	return [best.r / best.w, best.g / best.w, best.b / best.w];
}

/** Radix-Akzentpalette (und eigene Variablen) aus einer Farbe ableiten */
export function paletteVars(rgb: RGB, dark: boolean): CSSProperties {
	const [h, s0] = rgbToHsl(rgb);
	const s = Math.min(0.85, Math.max(0.5, s0));
	const l9 = dark ? 0.56 : 0.5;
	const vars: Record<string, string> = {
		"--accent-1": hsl(h, s, dark ? 0.07 : 0.99),
		"--accent-2": hsl(h, s, dark ? 0.09 : 0.97),
		"--accent-3": hsl(h, s, dark ? 0.14 : 0.94),
		"--accent-4": hsl(h, s, dark ? 0.18 : 0.9),
		"--accent-5": hsl(h, s, dark ? 0.22 : 0.86),
		"--accent-6": hsl(h, s, dark ? 0.27 : 0.8),
		"--accent-7": hsl(h, s, dark ? 0.33 : 0.72),
		"--accent-8": hsl(h, s, dark ? 0.42 : 0.62),
		"--accent-9": hsl(h, s, l9),
		"--accent-10": hsl(h, s, l9 + (dark ? 0.05 : -0.05)),
		"--accent-11": hsl(h, s, dark ? 0.76 : 0.38),
		"--accent-12": hsl(h, s, dark ? 0.9 : 0.18),
		"--accent-a1": hsl(h, s, l9, 0.02),
		"--accent-a2": hsl(h, s, l9, 0.05),
		"--accent-a3": hsl(h, s, l9, 0.12),
		"--accent-a4": hsl(h, s, l9, 0.18),
		"--accent-a5": hsl(h, s, l9, 0.24),
		"--accent-a6": hsl(h, s, l9, 0.3),
		"--accent-a7": hsl(h, s, l9, 0.4),
		"--accent-a8": hsl(h, s, l9, 0.55),
		"--accent-a9": hsl(h, s, l9, 0.9),
		"--accent-a10": hsl(h, s, l9, 0.95),
		"--accent-a11": hsl(h, s, dark ? 0.76 : 0.38, 0.95),
		"--accent-a12": hsl(h, s, dark ? 0.9 : 0.18, 0.97),
		// Schrift auf Akzentflächen: Weiß, außer bei hellen Farben (Gelb, Hellgrün …)
		"--accent-contrast": luminance(h, s, l9) > 0.32 ? "#111" : "#fff",
		"--accent-surface": hsl(h, s, l9, dark ? 0.12 : 0.08),
		"--accent-indicator": hsl(h, s, l9),
		"--accent-track": hsl(h, s, l9),
		"--focus-8": hsl(h, s, l9),
		"--accent": hsl(h, s, l9),
		"--cover-tint": hsl(h, s, dark ? 0.32 : 0.7, dark ? 0.28 : 0.3),
	};
	return vars as CSSProperties;
}

/** Liefert die CSS-Variablen für das aktuelle Cover (leer = Standardfarben) */
export function useCoverColorVars(dark: boolean): CSSProperties | undefined {
	const enabled = useAtomValue(coverColorsEnabledAtom);
	const cover = useAtomValue(musicCoverAtom);
	const isVideo = useAtomValue(musicCoverIsVideoAtom);
	const [rgb, setRgb] = useState<RGB | null>(null);

	useEffect(() => {
		if (!enabled || !cover || isVideo) {
			setRgb(null);
			return;
		}
		let cancelled = false;
		dominantColor(cover)
			.then((c) => !cancelled && setRgb(c))
			.catch(() => !cancelled && setRgb(null));
		return () => {
			cancelled = true;
		};
	}, [enabled, cover, isVideo]);

	return enabled && rgb ? paletteVars(rgb, dark) : undefined;
}
