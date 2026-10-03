/** Farben aus Covern (für den großen Kopfbereich von Playlists, Alben, Künstlern) */

type RGB = [number, number, number];

const cache = new Map<string, Promise<RGB | null>>();

/**
 * Mittlere Farbe eines Bildes; kräftige Pixel und der untere Rand zählen mehr,
 * damit das Cover unten sauber in die Farbe übergeht.
 */
export function coverColor(url: string): Promise<RGB | null> {
	if (!url) return Promise.resolve(null);
	let p = cache.get(url);
	if (!p) {
		p = (async () => {
			// über fetch laden: so ist das Bild für die Leinwand freigegeben (auch wenn es schon ohne CORS im Zwischenspeicher liegt)
			const res = await fetch(url);
			if (!res.ok) throw new Error(String(res.status));
			const bmp = await createImageBitmap(await res.blob());
			const n = 24;
			const canvas = document.createElement("canvas");
			canvas.width = canvas.height = n;
			const ctx = canvas.getContext("2d", { willReadFrequently: true });
			if (!ctx) return null;
			ctx.drawImage(bmp, 0, 0, n, n);
			bmp.close();
			const d = ctx.getImageData(0, 0, n, n).data;
			let r = 0;
			let g = 0;
			let b = 0;
			let w = 0;
			for (let y = 0; y < n; y++) {
				for (let x = 0; x < n; x++) {
					const i = (y * n + x) * 4;
					const mx = Math.max(d[i], d[i + 1], d[i + 2]);
					const mn = Math.min(d[i], d[i + 1], d[i + 2]);
					const sat = mx ? (mx - mn) / mx : 0;
					const wt = (0.35 + sat) * (y >= n * 0.6 ? 2.2 : 1);
					r += d[i] * wt;
					g += d[i + 1] * wt;
					b += d[i + 2] * wt;
					w += wt;
				}
			}
			return w ? ([r / w, g / w, b / w] as RGB) : null;
		})().catch(() => null);
		cache.set(url, p);
		if (cache.size > 80) cache.delete(cache.keys().next().value as string);
	}
	return p;
}

/** Erste Farbe aus einem CSS-Verlauf („linear-gradient(140deg,#ff2d55 0%, …)“) */
export function gradientColor(css: string): RGB | null {
	const m = /#([0-9a-f]{6})/i.exec(css);
	if (!m) return null;
	const v = Number.parseInt(m[1], 16);
	return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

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

/**
 * Farben für den Kopfbereich: dunkel und satt im dunklen Design (weiße Schrift),
 * hell und pastellig im hellen Design (dunkle Schrift) – so bleibt alles gut lesbar.
 */
export function heroPalette(rgb: RGB | null, dark: boolean) {
	const [h, s0, l0] = rgb ? rgbToHsl(rgb) : [345, 0.5, 0.4];
	const s = Math.min(s0, dark ? 0.62 : 0.5);
	const l = dark ? Math.max(0.1, Math.min(l0 * 0.6, 0.24)) : Math.max(0.85, Math.min(l0 + 0.45, 0.9));
	const c = (lightness: number, a = 1) => `hsl(${h.toFixed(0)} ${(s * 100).toFixed(0)}% ${(lightness * 100).toFixed(0)}% / ${a})`;
	return {
		"--hero": c(l),
		"--hero-mid": c(dark ? l * 0.55 : Math.min(0.95, l + 0.05)),
		"--hero-text": dark ? "#fff" : "#111",
		"--hero-sub": dark ? "rgba(255,255,255,0.68)" : "rgba(0,0,0,0.55)",
		"--hero-glass": dark ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.55)",
	} as Record<string, string>;
}
