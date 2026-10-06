/**
 * Genauigkeit von Auto-Sync messen: erzeugte Wort-für-Wort-Lyrics (TTML) gegen eine von Menschen erstellte
 * Referenz (z. B. aus der AMLL-TTML-Datenbank) vergleichen. Nur Rechnen, ohne Oberfläche – getestet in tests/accuracy-core.test.cjs.
 */
import { alignWords, normWord } from "../utils/autosync-core.ts";

export interface TWord {
	text: string;
	start: number;
	end: number;
}

/** Zeitangabe aus TTML („01:02.345“, „1:02:03.5“, „12.5s“, „12.5“) in Sekunden */
export function parseTime(t: string | undefined | null): number | null {
	if (!t) return null;
	const s = t.trim();
	let m = /^(\d+(?:\.\d+)?)(ms|s)?$/.exec(s);
	if (m) return m[2] === "ms" ? Number(m[1]) / 1000 : Number(m[1]);
	m = /^(?:(\d+):)?(\d+):(\d+(?:[.,]\d+)?)$/.exec(s);
	if (!m) return null;
	return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3].replace(",", "."));
}

const decode = (s: string) =>
	s
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
		.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16)))
		.replace(/&amp;/g, "&");

export interface ParsedTtml {
	/** alle Wörter mit eigener Zeit (auch Hintergrundgesang), nach Start sortiert */
	words: TWord[];
	/** Anzahl Zeilen (<p>) */
	lines: number;
	/** Wörter ohne eigene Zeit (Zeile als Ganzes) – ist das der Großteil, ist es keine Wort-für-Wort-Datei */
	untimedLines: number;
	/** Start jeder Zeile (erstes Wort) */
	lineStarts: number[];
}

/** Liest Wörter mit Zeiten aus einer TTML (ohne DOM). Übersetzungen und Romanisierung werden ignoriert. */
export function parseTtmlWords(raw: string): ParsedTtml {
	const body = raw.includes("<body") ? raw.slice(raw.indexOf("<body")) : raw;
	const words: TWord[] = [];
	const lineStarts: number[] = [];
	let lines = 0;
	let untimed = 0;
	for (const pm of body.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)) {
		lines++;
		const pBegin = parseTime(/\bbegin="([^"]*)"/.exec(pm[1])?.[1]);
		const pEnd = parseTime(/\bend="([^"]*)"/.exec(pm[1])?.[1]);
		const first = words.length;
		const stack: { skip: boolean; begin: number | null; end: number | null; text: string }[] = [];
		const tokens = pm[2].matchAll(/<span\b([^>]*?)(\/?)>|<\/span>|<[^>]+>|([^<]+)/g);
		for (const t of tokens) {
			if (t[0].startsWith("<span")) {
				if (t[2] === "/") continue;
				const attrs = t[1];
				const role = /ttm:role="([^"]*)"/.exec(attrs)?.[1] ?? "";
				stack.push({
					skip: role === "x-translation" || role === "x-roman" || (stack.at(-1)?.skip ?? false),
					begin: parseTime(/\bbegin="([^"]*)"/.exec(attrs)?.[1]),
					end: parseTime(/\bend="([^"]*)"/.exec(attrs)?.[1]),
					text: "",
				});
			} else if (t[0] === "</span>") {
				const sp = stack.pop();
				// Wort = innerstes Span mit Zeit und Text (Hintergrund-Spans enthalten nur weitere Spans ohne eigenen Text)
				if (sp && !sp.skip && sp.begin !== null && sp.end !== null) {
					const text = decode(sp.text).replace(/\s+/g, " ").trim();
					if (text) words.push({ text, start: sp.begin, end: sp.end });
				}
			} else if (t[3] !== undefined && stack.length) {
				stack[stack.length - 1].text += t[3];
			} else if (t[3] !== undefined && t[3].trim() && pBegin !== null && pEnd !== null) {
				// Text ohne Span: nur die Zeilenzeit bekannt
				untimed++;
			}
		}
		if (words.length > first) lineStarts.push(Math.min(...words.slice(first).map((w) => w.start)));
	}
	words.sort((a, b) => a.start - b.start);
	return { words, lines, untimedLines: untimed, lineStarts };
}

/** Ist das eine Wort-für-Wort-Datei (genug Wörter mit eigener Zeit)? */
export const isWordSynced = (p: ParsedTtml) => p.words.length >= 20 && p.words.length >= 2 * p.untimedLines;

export interface Accuracy {
	/** Wörter der Referenz / unserer Datei / zugeordnet */
	refWords: number;
	ourWords: number;
	matched: number;
	/** Anteil der Referenzwörter, die wir überhaupt haben (Text stimmt) */
	coverage: number;
	/** Anteil unserer Wörter, die in der Referenz vorkommen */
	precision: number;
	/** Mittlerer Versatz (unsere Zeit minus Referenz), Sekunden – ≠ 0 heißt: alles etwas zu früh/spät */
	bias: number;
	/** Abweichung der Wortanfänge, Sekunden */
	median: number;
	mean: number;
	p90: number;
	/** Abweichung der Wortenden (Karaoke-Füllung), Sekunden */
	endMedian: number;
	/** Abweichung der Zeilenanfänge, Sekunden */
	lineMedian: number;
	/** Anteil aller Referenzwörter, deren Anfang innerhalb von 100 / 250 / 500 ms liegt */
	within100: number;
	within250: number;
	within500: number;
	/** wie within250, aber nachdem der gleichmäßige Versatz abgezogen wurde (zeigt, ob nur die Verschiebung stört) */
	within250Corrected: number;
	/** Gesamtnote 0–100 (Anteil ≤ 250 ms) */
	score: number;
}

const median = (xs: number[]) => {
	if (!xs.length) return 0;
	const s = [...xs].sort((a, b) => a - b);
	return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const quantile = (xs: number[], q: number) => {
	if (!xs.length) return 0;
	const s = [...xs].sort((a, b) => a - b);
	return s[Math.min(s.length - 1, Math.round((s.length - 1) * q))];
};

/** Unsere Wörter gegen die Referenz halten. `maxShift`: größter erlaubter Zeitunterschied für eine Zuordnung (Sekunden). */
export function compareWords(ref: ParsedTtml, ours: ParsedTtml, maxShift = 15): Accuracy {
	const r = ref.words;
	const o = ours.words;
	const rn = r.map((w) => normWord(w.text));
	const on = o.map((w) => normWord(w.text));
	// zuerst ohne, dann mit Zeitfenster um den typischen Versatz (verhindert Zuordnung zu Wiederholungen im Refrain)
	let pairs = alignWords(on, rn);
	const shift0 = median(pairs.map(([i, j]) => o[i].start - r[j].start));
	pairs = alignWords(on, rn, (i, j) => Math.abs(o[i].start - r[j].start - shift0) <= maxShift);
	const d = pairs.map(([i, j]) => o[i].start - r[j].start);
	const bias = median(d);
	const abs = d.map(Math.abs);
	const n = r.length || 1;
	const frac = (xs: number[], t: number) => xs.filter((x) => x <= t).length / n;
	const corrected = d.map((x) => Math.abs(x - bias));
	// Zeilenanfänge: erstes zugeordnetes Wort jeder Referenzzeile
	const refLineFirst = new Set<number>();
	{
		let k = 0;
		const starts = [...ref.lineStarts];
		for (let j = 0; j < r.length; j++) {
			if (k < starts.length && Math.abs(r[j].start - starts[k]) < 1e-6) {
				refLineFirst.add(j);
				k++;
			}
		}
	}
	const lineD = pairs.filter(([, j]) => refLineFirst.has(j)).map(([i, j]) => Math.abs(o[i].start - r[j].start));
	const endD = pairs.map(([i, j]) => Math.abs(o[i].end - r[j].end - bias));
	const within250 = frac(abs, 0.25);
	return {
		refWords: r.length,
		ourWords: o.length,
		matched: pairs.length,
		coverage: pairs.length / n,
		precision: pairs.length / (o.length || 1),
		bias,
		median: median(abs),
		mean: abs.length ? abs.reduce((a, b) => a + b, 0) / abs.length : 0,
		p90: quantile(abs, 0.9),
		endMedian: median(endD),
		lineMedian: median(lineD),
		within100: frac(abs, 0.1),
		within250,
		within500: frac(abs, 0.5),
		within250Corrected: frac(corrected, 0.25),
		score: Math.round(within250 * 100),
	};
}

/** Mehrere Songs zusammenfassen (nach Wörtern gewichtet) */
export function aggregate(list: Accuracy[]): Accuracy | null {
	const total = list.reduce((a, x) => a + x.refWords, 0);
	if (!list.length || !total) return null;
	const w = (f: (x: Accuracy) => number) => list.reduce((a, x) => a + f(x) * x.refWords, 0) / total;
	return {
		refWords: total,
		ourWords: list.reduce((a, x) => a + x.ourWords, 0),
		matched: list.reduce((a, x) => a + x.matched, 0),
		coverage: w((x) => x.coverage),
		precision: w((x) => x.precision),
		bias: w((x) => x.bias),
		median: w((x) => x.median),
		mean: w((x) => x.mean),
		p90: w((x) => x.p90),
		endMedian: w((x) => x.endMedian),
		lineMedian: w((x) => x.lineMedian),
		within100: w((x) => x.within100),
		within250: w((x) => x.within250),
		within500: w((x) => x.within500),
		within250Corrected: w((x) => x.within250Corrected),
		score: Math.round(w((x) => x.within250) * 100),
	};
}

export const ms = (s: number) => `${Math.round(s * 1000)} ms`;
export const pct = (x: number) => `${Math.round(x * 100)} %`;

/** Kurzer Text zum Kopieren (für Fehlersuche oder zum Vergleichen von Einstellungen) */
export function describe(a: Accuracy): string {
	return [
		`Note ${a.score}/100 (Wortanfang ≤ 250 ms bei ${pct(a.within250)} der Referenzwörter)`,
		`≤ 100 ms: ${pct(a.within100)} · ≤ 500 ms: ${pct(a.within500)}`,
		`Abweichung Wortanfang: Mitte ${ms(a.median)}, Durchschnitt ${ms(a.mean)}, 90 % unter ${ms(a.p90)}`,
		`Zeilenanfang: Mitte ${ms(a.lineMedian)} · Wortende: Mitte ${ms(a.endMedian)}`,
		`Versatz: ${a.bias >= 0 ? "+" : ""}${ms(a.bias)} (ohne Versatz ≤ 250 ms: ${pct(a.within250Corrected)})`,
		`Text: ${pct(a.coverage)} der Referenzwörter vorhanden, ${pct(a.precision)} unserer Wörter stimmen (${a.matched} von ${a.refWords})`,
	].join("\n");
}
