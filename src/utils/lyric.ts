import type { LyricLine } from "@applemusic-like-lyrics/core";
import {
	type LyricLine as RawLyricLine,
	parseEslrc,
	parseLrc,
	parseLys,
	parseQrc,
	parseYrc,
} from "@applemusic-like-lyrics/lyric";
import { handleTTMLParsing } from "./ttml-parser.ts";

export const LYRIC_FORMATS = ["none", "lrc", "eslrc", "yrc", "qrc", "lys", "ttml"] as const;

export interface ParsedLyric {
	lyricLines: LyricLine[];
	hasLyrics: boolean;
	metadata: [string, string[]][];
}

type TransKey = "translatedLyric" | "romanLyric";

/** Ordnet eine LRC-Zeile (Übersetzung/Romanisierung) der zeitlich nächsten Hauptzeile zu */
function pairLyric(line: RawLyricLine, lines: LyricLine[], key: TransKey) {
	const text = line.words.map((w) => w.word).join("");
	if (text.trim().length === 0 || line.words.length === 0) return;
	const target = line.words[0].startTime;
	let nearest: LyricLine | undefined;
	let nearestStart = 0;
	for (const l of lines) {
		const lineText = l.words.map((w) => w.word).join("").trim();
		if (!lineText) continue;
		const start = Math.min(l.startTime, ...l.words.map((w) => w.startTime));
		if (start === target) {
			nearest = l;
			break;
		}
		if (!nearest || Math.abs(nearestStart - target) > Math.abs(start - target)) {
			nearest = l;
			nearestStart = start;
		}
	}
	if (nearest) {
		nearest[key] = nearest[key].length > 0 ? nearest[key] + text : text;
	}
}

/** Zieht den Zeilenbeginn vor, damit die Wort-Animation erst nach dem Scrollen startet (wie Apple Music) */
function advanceLineTiming(lines: LyricLine[], advanceMs = 400) {
	let prevStart = 0;
	for (const line of lines) {
		if (!line.isBG) {
			line.startTime = Math.max(prevStart, line.startTime - advanceMs);
			prevStart = line.startTime;
		}
	}
}

export function parseLyric(
	lyric?: string,
	format?: string,
	translatedLrc?: string,
	romanLrc?: string,
	displayLanguage?: string,
	advanceTiming = false,
): ParsedLyric {
	const empty: ParsedLyric = { lyricLines: [], hasLyrics: false, metadata: [] };
	if (!lyric || !format || format === "none") return empty;
	try {
		let raw: RawLyricLine[] = [];
		let metadata: [string, string[]][] = [];
		switch (format) {
			case "lrc": raw = parseLrc(lyric); break;
			case "eslrc": raw = parseEslrc(lyric); break;
			case "yrc": raw = parseYrc(lyric); break;
			case "qrc": raw = parseQrc(lyric); break;
			case "lys": raw = parseLys(lyric); break;
			case "ttml": {
				const res = handleTTMLParsing(lyric, displayLanguage);
				raw = res.lines as RawLyricLine[];
				metadata = res.metadata;
				break;
			}
			default:
				return empty;
		}
		const lines: LyricLine[] = raw.map((line) => ({
			...line,
			words: line.words.map((w) => ({ obscene: false, ...w })),
		}));
		for (const [src, key] of [
			[translatedLrc, "translatedLyric"],
			[romanLrc, "romanLyric"],
		] as const) {
			if (!src) continue;
			try {
				for (const l of parseLrc(src)) pairLyric(l, lines, key);
			} catch (e) {
				console.warn("Zusätzliche LRC konnte nicht zugeordnet werden", e);
			}
		}
		if (advanceTiming) advanceLineTiming(lines);
		return { lyricLines: lines, hasLyrics: lines.length > 0, metadata };
	} catch (e) {
		console.warn("Fehler beim Parsen der Lyrics", e);
		return empty;
	}
}
