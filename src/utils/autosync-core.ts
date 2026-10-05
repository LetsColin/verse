/**
 * Auto-Sync ohne PC (iPhone): Songtext + erkannte Wörter (Spracherkennung von iOS) + Lautstärkeverlauf → Wort-Zeiten → TTML.
 * Gemeinsam für die iPhone-App und die Tests – ohne Abhängigkeiten, nur Rechnen.
 *
 * Ablauf wie beim Auto-Sync am PC, nur einfacher: Die erkannten Wörter werden dem Songtext zugeordnet
 * (Ausrichtung mit unscharfem Wortvergleich). Zugeordnete Wörter bekommen ihre gehörte Zeit („Anker“),
 * alle anderen werden zwischen den Ankern verteilt – bevorzugt dorthin, wo es laut ist (Gesang).
 */

/** Von der Spracherkennung gehörtes Wort: Text, Start und Dauer in Sekunden */
export interface HeardWord {
	t: string;
	s: number;
	d: number;
	c?: number;
}
/** Zeile des Songtexts (mit Zeit, falls er aus einer LRC-Datei stammt) */
export interface SourceLine {
	text: string;
	time?: number;
}
export interface SyncWord {
	text: string;
	start: number;
	end: number;
	/** Zeit stammt direkt aus der Spracherkennung */
	anchored: boolean;
}
export interface SyncLine {
	words: SyncWord[];
	/** Hintergrundgesang (Wörter in Klammern) */
	bg: SyncWord[];
}
export type SyncMode = "speech" | "lines" | "beat" | "heard";
export interface SyncResult {
	lines: SyncLine[];
	/** Wörter mit gehörter Zeit / alle Wörter */
	matched: number;
	total: number;
	/** 0–100: Anteil der Wörter, die die Spracherkennung bestätigt hat (bei „lines“/„beat“ geschätzt) */
	quality: number;
	/** speech = Spracherkennung, lines = nur Zeilen-Zeiten aus LRC, beat = nur Lautstärke, heard = ohne Songtext */
	mode: SyncMode;
	/** Zeilen ohne ein einziges gehörtes Wort (unsicher) */
	unsure: number[];
	/** Zeilen-Zeiten der LRC wurden um so viele Sekunden verschoben (andere Songversion) */
	shift: number;
	/** Anteil der Songtext-Wörter, die genau so gehört wurden (prüft, ob ein Online-Text zum Song passt) */
	textMatch: number;
}

// ---------------------------------------------------------------------------
// Songtext lesen
// ---------------------------------------------------------------------------

const LRC_TAG = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

/** LRC oder reiner Text → Zeilen. Abschnitte wie „[Chorus]“ und LRC-Kopfzeilen fallen weg; leere LRC-Zeilen bleiben als Pausen-Markierung (text = ""). */
export function parseLyricsText(text: string): SourceLine[] {
	const out: SourceLine[] = [];
	for (const raw of text.replace(/\r/g, "").split("\n")) {
		let s = raw.trim();
		if (!s) continue;
		if (/^\[[a-z#]+:[^\]]*\]$/i.test(s)) continue; // [ar:…] [ti:…] [length:…]
		const times: number[] = [];
		s = s.replace(LRC_TAG, (_, m: string, sec: string) => {
			times.push(Number(m) * 60 + Number(sec.replace(":", ".")));
			return "";
		});
		s = s.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, "").trim(); // Wort-Zeiten aus erweitertem LRC
		if (/^\[[^\]]*\]$/.test(s) || /^\([^)]*\)$/.test(s) && !/\w/.test(s)) continue;
		if (!s && !times.length) continue;
		if (times.length) for (const t of times) out.push({ text: s, time: t });
		else if (s) out.push({ text: s });
	}
	if (out.length && out.every((l) => l.time !== undefined)) out.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
	// Pausen-Markierungen nur behalten, wenn alle Zeilen Zeiten haben
	return out.some((l) => l.time === undefined && l.text) ? out.filter((l) => l.text).map((l) => ({ text: l.text })) : out;
}

/** Wörter einer Zeile; Wörter in Klammern sind Hintergrundgesang (ist die ganze Zeile in Klammern, zählt sie als Hauptgesang) */
export function splitWords(text: string): { text: string; bg: boolean }[] {
	const out: { text: string; bg: boolean }[] = [];
	let depth = 0;
	for (const raw of text.split(/\s+/)) {
		if (!raw) continue;
		const opens = (raw.match(/[([]/g) ?? []).length;
		const closes = (raw.match(/[)\]]/g) ?? []).length;
		const word = raw.replace(/[()[\]]/g, "");
		if (word) out.push({ text: word, bg: depth > 0 || opens > 0 });
		depth = Math.max(0, depth + opens - closes);
	}
	if (out.length && out.every((w) => w.bg)) for (const w of out) w.bg = false;
	return out;
}

/** Wort zum Vergleichen: klein, ohne Akzente und Satzzeichen */
export const normWord = (w: string) =>
	w
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^\p{L}\p{N}]/gu, "");

/** Ungefähre Silbenzahl (Vokalgruppen) – längere Wörter bekommen mehr Zeit */
export const syllables = (w: string) => Math.max(1, (normWord(w).match(/[aeiouyäöü]+/g) ?? []).length);

// ---------------------------------------------------------------------------
// Wortvergleich und Ausrichtung
// ---------------------------------------------------------------------------

const levRow: number[] = [];
function levenshtein(a: string, b: string) {
	for (let j = 0; j <= b.length; j++) levRow[j] = j;
	for (let i = 1; i <= a.length; i++) {
		let prev = levRow[0];
		levRow[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const cur = levRow[j];
			levRow[j] = Math.min(levRow[j] + 1, levRow[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = cur;
		}
	}
	return levRow[b.length];
}

/** Ähnlichkeit zweier normalisierter Wörter (0–1) */
export function wordSim(a: string, b: string): number {
	if (!a || !b) return 0;
	if (a === b) return 1;
	const [short, long] = a.length < b.length ? [a, b] : [b, a];
	if (short.length >= 3 && long.startsWith(short)) return 0.8; // „runnin“ / „running“
	return Math.max(0, 1 - levenshtein(a, b) / long.length);
}

const MATCH_MIN = 0.6;

/**
 * Globale Ausrichtung (Needleman-Wunsch) zwischen Songtext-Wörtern und gehörten Wörtern.
 * Liefert Paare [Songtext-Index, gehört-Index, Ähnlichkeit]; `allowed` kann Paare ausschließen (Zeitfenster).
 */
export function alignWords(lyr: string[], heard: string[], allowed?: (i: number, j: number) => boolean): [number, number, number][] {
	const n = lyr.length;
	const m = heard.length;
	if (!n || !m) return [];
	const W = m + 1;
	const score = new Float32Array((n + 1) * W);
	const back = new Uint8Array((n + 1) * W); // 1 = diagonal, 2 = Songtext-Wort ausgelassen, 3 = gehörtes Wort ausgelassen
	const GAP_L = -0.35; // Wort im Songtext, aber nicht gehört (häufig: Musik übertönt)
	const GAP_H = -0.25; // gehört, aber nicht im Songtext (Ad-libs, Fehlerkennung)
	for (let i = 1; i <= n; i++) {
		score[i * W] = i * GAP_L;
		back[i * W] = 2;
	}
	for (let j = 1; j <= m; j++) {
		score[j] = j * GAP_H;
		back[j] = 3;
	}
	for (let i = 1; i <= n; i++) {
		for (let j = 1; j <= m; j++) {
			let s = wordSim(lyr[i - 1], heard[j - 1]);
			if (s > 0 && allowed && !allowed(i - 1, j - 1)) s = 0;
			const diag = score[(i - 1) * W + j - 1] + (s >= MATCH_MIN ? 0.5 + s : -1);
			const up = score[(i - 1) * W + j] + GAP_L;
			const left = score[i * W + j - 1] + GAP_H;
			if (diag >= up && diag >= left) {
				score[i * W + j] = diag;
				back[i * W + j] = 1;
			} else if (up >= left) {
				score[i * W + j] = up;
				back[i * W + j] = 2;
			} else {
				score[i * W + j] = left;
				back[i * W + j] = 3;
			}
		}
	}
	const pairs: [number, number, number][] = [];
	let i = n;
	let j = m;
	while (i > 0 && j > 0) {
		const b = back[i * W + j];
		if (b === 1) {
			const s = wordSim(lyr[i - 1], heard[j - 1]);
			if (s >= MATCH_MIN && (!allowed || allowed(i - 1, j - 1))) pairs.push([i - 1, j - 1, s]);
			i--;
			j--;
		} else if (b === 2) i--;
		else j--;
	}
	return pairs.reverse();
}

// ---------------------------------------------------------------------------
// Gesang finden (aus dem Lautstärkeverlauf)
// ---------------------------------------------------------------------------

function percentile(sorted: number[], p: number) {
	if (!sorted.length) return 0;
	return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)))];
}

/** Wo ist es „laut“ (vermutlich Gesang)? Liefert pro Rahmen true/false */
export function voicedMask(env: ArrayLike<number>): Uint8Array {
	const n = env.length;
	const smooth = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		let s = 0;
		let c = 0;
		for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) {
			s += env[k];
			c++;
		}
		smooth[i] = s / c;
	}
	const sorted = Array.from(smooth).sort((a, b) => a - b);
	const lo = percentile(sorted, 0.3);
	const hi = percentile(sorted, 0.9);
	const thr = lo + 0.3 * (hi - lo);
	const mask = new Uint8Array(n);
	for (let i = 0; i < n; i++) mask[i] = smooth[i] > thr ? 1 : 0;
	return mask;
}

class Timeline {
	private mask: Uint8Array | null;
	private rate: number;
	constructor(mask: Uint8Array | null, rate: number) {
		this.mask = mask;
		this.rate = rate;
	}

	/** Gesangs-Zeit zwischen t0 und t1 (Sekunden) */
	private voiced(t0: number, t1: number) {
		if (!this.mask) return t1 - t0;
		let v = 0;
		const a = Math.max(0, Math.floor(t0 * this.rate));
		const b = Math.min(this.mask.length, Math.ceil(t1 * this.rate));
		for (let i = a; i < b; i++) v += this.mask[i];
		return v / this.rate;
	}

	/**
	 * Verteilt Wörter (Gewichte) auf [t0, t1]: Startzeiten der Wörter und Ende des letzten.
	 * Bevorzugt laute Abschnitte; ist dort kaum Gesang zu erkennen, gleichmäßig.
	 */
	place(t0: number, t1: number, weights: number[]): number[] {
		const total = weights.reduce((a, b) => a + b, 0) || 1;
		const span = Math.max(0, t1 - t0);
		const cum = [0];
		for (const w of weights) cum.push(cum[cum.length - 1] + w / total);
		const v = this.mask ? this.voiced(t0, t1) : 0;
		if (!this.mask || v < 0.25 * span || span < 0.4) return cum.map((f) => t0 + f * span);
		// Rahmen für Rahmen laufen, bis die gewünschte Gesangszeit erreicht ist
		const out: number[] = [];
		const step = 1 / this.rate;
		let t = t0;
		let acc = 0;
		for (const f of cum) {
			const want = f * v;
			while (acc + 1e-9 < want && t < t1) {
				const i = Math.floor(t * this.rate);
				if (this.mask[i]) acc += step;
				t += step;
			}
			// am Anfang eines lauten Abschnitts beginnen (nicht in der Stille davor)
			let s = t;
			if (f < 1) while (s < t1 && !this.mask[Math.floor(s * this.rate)]) s += step;
			out.push(Math.min(t1, s));
		}
		out[out.length - 1] = t1;
		return out;
	}

	/** Erster und letzter lauter Moment */
	bounds(duration: number): [number, number] {
		if (!this.mask) return [0, duration];
		let a = this.mask.indexOf(1);
		let b = this.mask.lastIndexOf(1);
		if (a < 0) [a, b] = [0, this.mask.length - 1];
		return [a / this.rate, Math.min(duration, (b + 1) / this.rate)];
	}
}

// ---------------------------------------------------------------------------
// Synchronisieren
// ---------------------------------------------------------------------------

interface Token {
	text: string;
	norm: string;
	bg: boolean;
	line: number;
	weight: number;
	start?: number;
	end?: number;
	anchored: boolean;
}

const median = (xs: number[]) => {
	if (!xs.length) return 0;
	const s = [...xs].sort((a, b) => a - b);
	return s[Math.floor(s.length / 2)];
};

export interface SyncInput {
	/** Songtext (leer = nur das Gehörte verwenden) */
	lines: SourceLine[];
	heard: HeardWord[];
	/** Lautstärke des Gesangsbereichs, 0–1, `rate` Werte pro Sekunde */
	env?: ArrayLike<number> | null;
	rate?: number;
	duration: number;
}

/** Zeilen nur aus dem Gehörten (kein Songtext gefunden): neue Zeile bei Pausen oder nach 9 Wörtern */
function linesFromHeard(heard: HeardWord[]): SyncLine[] {
	const lines: SyncLine[] = [];
	let cur: SyncWord[] = [];
	for (let k = 0; k < heard.length; k++) {
		const h = heard[k];
		const prev = heard[k - 1];
		if (cur.length && (cur.length >= 9 || (prev && h.s - (prev.s + prev.d) > 0.7))) {
			lines.push({ words: cur, bg: [] });
			cur = [];
		}
		cur.push({ text: h.t, start: h.s, end: h.s + Math.max(0.08, h.d), anchored: true });
	}
	if (cur.length) lines.push({ words: cur, bg: [] });
	return lines;
}

export function syncLyrics(input: SyncInput): SyncResult {
	const rate = input.rate ?? 50;
	const duration = Math.max(1, input.duration);
	const tl = new Timeline(input.env && input.env.length > 10 ? voicedMask(input.env) : null, rate);
	const heard = input.heard
		.filter((h) => normWord(h.t))
		.map((h) => ({ ...h, n: normWord(h.t) }))
		.sort((a, b) => a.s - b.s);

	const src = input.lines.filter((l) => l.text.trim() || l.time !== undefined);
	const textLines = src.filter((l) => l.text.trim());
	if (!textLines.length) {
		const lines = linesFromHeard(heard);
		const n = lines.reduce((a, l) => a + l.words.length, 0);
		return { lines, matched: n, total: n, quality: n ? 60 : 0, mode: "heard", unsure: [], shift: 0, textMatch: 0 };
	}

	// Zeilen-Zeiten (LRC) und deren Pausen-Markierungen
	let timed = textLines.every((l) => l.time !== undefined);
	const lineTimes = textLines.map((l) => l.time ?? 0);
	const lineLimit = textLines.map((l) => {
		// Ende einer Zeile = nächste Zeile oder Pausen-Markierung
		const after = src.filter((x) => (x.time ?? -1) > (l.time ?? 0));
		return after.length ? Math.min(...after.map((x) => x.time ?? duration)) : duration;
	});

	const tokens: Token[] = [];
	textLines.forEach((l, li) => {
		for (const w of splitWords(l.text)) tokens.push({ text: w.text, norm: normWord(w.text), bg: w.bg, line: li, weight: syllables(w.text), anchored: false });
	});
	const lyrNorm = tokens.map((t) => t.norm);
	const heardNorm = heard.map((h) => h.n);

	// 1) Ausrichtung ohne Zeitfenster → passt die LRC zeitlich zum Gehörten (gleiche Songversion)?
	let pairs = alignWords(lyrNorm, heardNorm);
	let shift = 0;
	if (timed && heard.length) {
		const diffs: number[] = [];
		for (const [i, j] of pairs) {
			const li = tokens[i].line;
			if (tokens.findIndex((t) => t.line === li) === i) diffs.push(heard[j].s - lineTimes[li]);
		}
		if (diffs.length >= 3) {
			const off = median(diffs);
			const mad = median(diffs.map((d) => Math.abs(d - off)));
			if (mad > 1.5) timed = false; // Zeiten passen nicht zum Gesang → nur den Text verwenden
			else if (Math.abs(off) > 0.4) shift = off;
		}
		if (timed) {
			for (let k = 0; k < lineTimes.length; k++) {
				lineTimes[k] += shift;
				lineLimit[k] += shift;
			}
			// 2) erneut mit Zeitfenster je Zeile (verhindert Zuordnungen zu Wiederholungen an falscher Stelle)
			pairs = alignWords(lyrNorm, heardNorm, (i, j) => {
				const li = tokens[i].line;
				return heard[j].s >= lineTimes[li] - 2.5 && heard[j].s <= lineLimit[li] + 2.5;
			});
		}
	}

	// kurze Wörter („a“, „i“) nur mit Nachbar-Treffer als Anker (sonst Zufallstreffer)
	const pairOf = new Map(pairs.map(([i, j, s]) => [i, { j, s }]));
	let exact = 0;
	for (const [i, j, s] of pairs) {
		if (s === 1) exact++;
		const t = tokens[i];
		if (t.norm.length <= 2 && !(pairOf.get(i - 1)?.j === j - 1 || pairOf.get(i + 1)?.j === j + 1)) continue;
		t.start = heard[j].s;
		t.end = heard[j].s + Math.max(0.08, heard[j].d);
		t.anchored = true;
	}
	const anchoredCount = tokens.filter((t) => t.anchored).length;
	const mode: SyncMode = anchoredCount ? "speech" : timed ? "lines" : "beat";

	// Wortdauer für Schätzungen
	const durs = tokens.filter((t) => t.anchored).map((t) => ((t.end ?? 0) - (t.start ?? 0)) / t.weight);
	const perSyl = Math.min(0.45, Math.max(0.12, durs.length >= 5 ? median(durs) : 0.22));

	// 3) Zeitfenster jeder Zeile
	const nLines = textLines.length;
	const lineStart = new Array<number>(nLines).fill(Number.NaN);
	const lineEnd = new Array<number>(nLines).fill(Number.NaN);
	const byLine = Array.from({ length: nLines }, (_, li) => tokens.filter((t) => t.line === li));
	const [vStart, vEnd] = tl.bounds(duration);

	if (timed) {
		for (let li = 0; li < nLines; li++) {
			const ws = byLine[li];
			const first = ws.find((t) => t.anchored);
			const lead = first ? ws.indexOf(first) : -1;
			// gehörter Anfang ist genauer als die LRC-Zeit, wenn er dicht dabei liegt
			lineStart[li] = first && lead === 0 && Math.abs((first.start ?? 0) - lineTimes[li]) < 2 ? (first.start ?? lineTimes[li]) : lineTimes[li];
			const last = [...ws].reverse().find((t) => t.anchored);
			const sylLeft = last ? ws.slice(ws.indexOf(last) + 1).reduce((a, t) => a + t.weight, 0) : ws.reduce((a, t) => a + t.weight, 0);
			const natural = (last?.end ?? lineStart[li]) + sylLeft * perSyl * 1.3 + 0.3;
			lineEnd[li] = Math.max(lineStart[li] + 0.3, Math.min(lineLimit[li], natural, last ? Number.POSITIVE_INFINITY : lineStart[li] + 8));
		}
	} else {
		for (let li = 0; li < nLines; li++) {
			const ws = byLine[li];
			const a = ws.findIndex((t) => t.anchored);
			if (a < 0) continue;
			let b = ws.length - 1;
			while (!ws[b].anchored) b--;
			const sylBefore = ws.slice(0, a).reduce((x, t) => x + t.weight, 0);
			const sylAfter = ws.slice(b + 1).reduce((x, t) => x + t.weight, 0);
			lineStart[li] = (ws[a].start ?? 0) - sylBefore * perSyl;
			lineEnd[li] = (ws[b].end ?? 0) + sylAfter * perSyl;
		}
		// Zeilen ohne Anker: Lücken zwischen bekannten Zeilen auffüllen
		let li = 0;
		while (li < nLines) {
			if (!Number.isNaN(lineStart[li])) {
				li++;
				continue;
			}
			let k = li;
			while (k < nLines && Number.isNaN(lineStart[k])) k++;
			const from = li > 0 ? lineEnd[li - 1] + 0.15 : vStart;
			const to = k < nLines ? lineStart[k] - 0.15 : vEnd;
			const group = byLine.slice(li, k).map((ws) => ws.reduce((x, t) => x + t.weight, 0) + 1);
			const ts = tl.place(Math.min(from, to - 0.3 * group.length), Math.max(to, from + 0.3 * group.length), group);
			for (let x = li; x < k; x++) {
				lineStart[x] = ts[x - li];
				lineEnd[x] = Math.max(ts[x - li] + 0.3, ts[x - li + 1] - 0.1);
			}
			li = k;
		}
		// Überlappungen glätten (geschätzte Ränder dürfen nicht in die Nachbarzeile ragen)
		for (let x = 1; x < nLines; x++) {
			if (lineStart[x] < lineEnd[x - 1]) {
				const firstA = byLine[x].find((t) => t.anchored)?.start;
				const lastA = [...byLine[x - 1]].reverse().find((t) => t.anchored)?.end;
				const mid = Math.max(lastA ?? lineStart[x], Math.min(firstA ?? lineEnd[x - 1], (lineStart[x] + lineEnd[x - 1]) / 2));
				lineEnd[x - 1] = Math.max(lastA ?? 0, Math.min(lineEnd[x - 1], mid));
				lineStart[x] = Math.min(firstA ?? Number.POSITIVE_INFINITY, Math.max(lineStart[x], mid));
			}
		}
	}

	// 4) Wörter ohne Anker innerhalb ihrer Zeile verteilen
	for (let li = 0; li < nLines; li++) {
		const ws = byLine[li];
		let k = 0;
		while (k < ws.length) {
			if (ws[k].anchored) {
				k++;
				continue;
			}
			let e = k;
			while (e < ws.length && !ws[e].anchored) e++;
			const from = k > 0 ? (ws[k - 1].end ?? lineStart[li]) : lineStart[li];
			const to = e < ws.length ? (ws[e].start ?? lineEnd[li]) : lineEnd[li];
			const weights = ws.slice(k, e).map((t) => t.weight);
			const a = Math.min(from, to);
			const b = Math.max(to, a + 0.12 * weights.length);
			const ts = tl.place(a, b, weights);
			for (let x = k; x < e; x++) {
				const t = ws[x];
				t.start = ts[x - k];
				const slot = ts[x - k + 1] - t.start;
				t.end = t.start + Math.max(0.08, Math.min(slot, 0.25 + t.weight * perSyl * 1.4));
			}
			k = e;
		}
	}

	// 5) Reihenfolge absichern: Wörter laufen nie rückwärts, jedes Wort hat eine Mindestdauer
	let prevStart = -1;
	for (const t of tokens) {
		let s = Math.max(0, t.start ?? 0);
		if (s < prevStart + 0.02) s = prevStart + 0.02;
		t.start = Math.min(s, duration);
		t.end = Math.max(t.start + 0.05, Math.min(t.end ?? t.start + 0.3, duration + 1));
		prevStart = t.start;
	}
	for (let k = 0; k < tokens.length - 1; k++) {
		const t = tokens[k];
		const next = tokens[k + 1];
		if (!t.bg && !next.bg && (t.end ?? 0) > (next.start ?? 0)) t.end = Math.max((t.start ?? 0) + 0.05, next.start ?? 0);
	}

	const lines: SyncLine[] = byLine
		.map((ws) => {
			const conv = (t: Token): SyncWord => ({ text: t.text, start: t.start ?? 0, end: t.end ?? 0, anchored: t.anchored });
			return { words: ws.filter((t) => !t.bg).map(conv), bg: ws.filter((t) => t.bg).map(conv) };
		})
		.filter((l) => l.words.length || l.bg.length);
	const unsure = mode === "speech" ? byLine.map((ws, li) => (ws.length && !ws.some((t) => t.anchored) ? li : -1)).filter((x) => x >= 0) : [];
	const quality =
		mode === "speech"
			? Math.round((100 * anchoredCount) / Math.max(1, tokens.length))
			: mode === "lines"
				? 40
				: 15;
	return {
		lines,
		matched: anchoredCount,
		total: tokens.length,
		quality,
		mode,
		unsure,
		shift,
		textMatch: tokens.length ? exact / tokens.length : 0,
	};
}

// ---------------------------------------------------------------------------
// TTML (wie Auto-Sync am PC: AMLL-Format, Hintergrundgesang als x-bg)
// ---------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function fmtTime(t: number) {
	const ms = Math.max(0, Math.round(t * 1000));
	const m = Math.floor(ms / 60000);
	const s = (ms % 60000) / 1000;
	return `${String(m).padStart(2, "0")}:${s.toFixed(3).padStart(6, "0")}`;
}

export function toTTML(lines: SyncLine[], title = "", artist = ""): string {
	const all = lines.flatMap((l) => [...l.words, ...l.bg]);
	if (!all.length) return "";
	const first = Math.min(...all.map((w) => w.start));
	const last = Math.max(...all.map((w) => w.end));
	let x =
		'<?xml version="1.0" encoding="UTF-8"?>\n' +
		'<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" ' +
		'xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:amll="http://www.example.com/ns/amll">' +
		'<head><metadata xmlns=""><ttm:agent type="person" xml:id="v1"/>';
	if (title) x += `<amll:meta key="musicName" value="${esc(title)}"/>`;
	for (const a of artist.split(/\s*[,;]\s*/)) if (a) x += `<amll:meta key="artists" value="${esc(a)}"/>`;
	x += `</metadata></head><body dur="${fmtTime(last)}"><div xmlns="" begin="${fmtTime(first)}" end="${fmtTime(last)}">\n`;
	const span = (ws: SyncWord[]) => ws.map((w) => `<span begin="${fmtTime(w.start)}" end="${fmtTime(w.end)}">${esc(w.text)}</span>`).join(" ");
	lines.forEach((l, n) => {
		const ws = [...l.words, ...l.bg];
		if (!ws.length) return;
		const main = l.words.length ? l.words : l.bg;
		const bg = l.words.length ? l.bg : [];
		x += `<p begin="${fmtTime(Math.min(...ws.map((w) => w.start)))}" end="${fmtTime(Math.max(...ws.map((w) => w.end)))}" ttm:agent="v1" itunes:key="L${n + 1}">`;
		if (bg.length) {
			const bgx = `<span ttm:role="x-bg" begin="${fmtTime(bg[0].start)}" end="${fmtTime(bg[bg.length - 1].end)}">${span(bg)}</span>`;
			x += bg[0].start < main[0].start ? `${bgx} ${span(main)}` : `${span(main)} ${bgx}`;
		} else x += span(main);
		x += "</p>\n";
	});
	return `${x}</div></body></tt>\n`;
}

/** Wörter für die Spracherkennung als Hinweis (seltene, längere Wörter zuerst; iOS nimmt bis zu 100) */
export function hintWords(lines: SourceLine[], max = 100): string[] {
	const count = new Map<string, { word: string; n: number }>();
	for (const l of lines)
		for (const w of splitWords(l.text)) {
			const n = normWord(w.text);
			if (n.length < 4) continue;
			const e = count.get(n);
			if (e) e.n++;
			else count.set(n, { word: w.text.replace(/[^\p{L}\p{N}'’-]/gu, ""), n: 1 });
		}
	return [...count.values()]
		.sort((a, b) => a.n - b.n || b.word.length - a.word.length)
		.slice(0, max)
		.map((e) => e.word);
}
