import type { LyricLine, LyricWord } from "@applemusic-like-lyrics/core";
import { type LyricBase, type Syllable, TTMLParser } from "@applemusic-like-lyrics/ttml";

export interface TTMLParserResult {
	lines: LyricLine[];
	metadata: [string, string[]][];
}

/** Wählt die Übersetzung, die am besten zur Anzeigesprache passt */
function getBestTranslation(available: Set<string>, targetLang?: string) {
	if (available.size === 0) return undefined;
	const langs = [...available];
	if (!targetLang || targetLang === "cimode") return langs[0];
	try {
		const target = new Intl.Locale(targetLang).maximize();
		const byScript = langs.find((l) => {
			try {
				const c = new Intl.Locale(l).maximize();
				return c.language === target.language && c.script === target.script;
			} catch {
				return false;
			}
		});
		if (byScript) return byScript;
		const byLang = langs.find((l) => {
			try {
				return new Intl.Locale(l).maximize().language === target.language;
			} catch {
				return false;
			}
		});
		return byLang ?? langs[0];
	} catch {
		return langs[0];
	}
}

/** Ordnet silbenweise Romanisierungen den Wörtern per Zeitüberlappung zu */
function alignRomanization(words: LyricWord[], romanWords: Syllable[]) {
	let searchStart = 0;
	const MIN_IOU = 0.1;
	const FAST_TOLERANCE = 2;
	for (const main of words) {
		let bestIou = 0;
		let best = -1;
		let fast = false;
		for (let j = searchStart; j < romanWords.length; j++) {
			const sub = romanWords[j];
			if (Math.abs(main.startTime - sub.startTime) <= FAST_TOLERANCE) {
				main.romanWord = sub.text;
				searchStart = j + 1;
				fast = true;
				break;
			}
			const inter = Math.max(0, Math.min(main.endTime, sub.endTime) - Math.max(main.startTime, sub.startTime));
			if (inter > 0) {
				const union = Math.max(1, Math.max(main.endTime, sub.endTime) - Math.min(main.startTime, sub.startTime));
				const iou = inter / union;
				if (iou > bestIou) {
					bestIou = iou;
					best = j;
				}
			}
			if (sub.startTime >= main.endTime) break;
		}
		if (!fast && best !== -1 && bestIou >= MIN_IOU) {
			main.romanWord = romanWords[best].text;
			searchStart = best + 1;
		}
	}
}

export function handleTTMLParsing(lyricStr: string, displayLang?: string): TTMLParserResult {
	const result = new TTMLParser().parse(lyricStr);

	const transLangs = new Set<string>();
	for (const line of result.lines) {
		for (const t of line.translations ?? []) if (t.language) transLangs.add(t.language);
		for (const t of line.backgroundVocal?.translations ?? []) if (t.language) transLangs.add(t.language);
	}
	const targetLang = getBestTranslation(transLangs, displayLang);

	const convert = (source: LyricBase, isBG: boolean, isDuet: boolean): LyricLine => {
		let words: LyricWord[];
		if (source.words && source.words.length > 0) {
			words = source.words.map((w) => {
				const word: LyricWord = {
					startTime: w.startTime,
					endTime: w.endTime,
					word: w.text + (w.endsWithSpace ? " " : ""),
					romanWord: "",
					obscene: w.obscene,
				};
				if (w.ruby && w.ruby.length > 0) {
					word.ruby = w.ruby.map((r) => ({ startTime: r.startTime, endTime: r.endTime, word: r.text }));
				}
				return word;
			});
		} else {
			words = [{ startTime: source.startTime, endTime: source.endTime, word: source.text, romanWord: "" }];
		}
		let translatedLyric = "";
		if (targetLang) {
			translatedLyric = source.translations?.find((t) => t.language === targetLang)?.text ?? "";
		}
		let romanLyric = "";
		const roman = source.romanizations?.[0];
		if (roman) {
			if (roman.words && roman.words.length > 0) alignRomanization(words, roman.words);
			else romanLyric = roman.text;
		}
		return {
			words,
			translatedLyric,
			romanLyric,
			isBG,
			isDuet,
			startTime: source.startTime,
			endTime: source.endTime,
		};
	};

	// Apple-Music-artige Duett-Erkennung über die Sänger-Agents
	const lines: LyricLine[] = [];
	let lastAgent: string | null = null;
	let lastDuet = false;
	for (const line of result.lines) {
		const agentId = line.agentId || "v1";
		const agent = result.metadata.agents?.[agentId];
		const isGroup = agent?.type === "group";
		const isOther = agent?.type === "other";
		let isDuet = false;
		if (!isGroup) {
			if (lastAgent === null) {
				isDuet = !!isOther;
				lastAgent = agentId;
				lastDuet = isDuet;
			} else if (lastAgent === agentId) {
				isDuet = lastDuet;
			} else {
				isDuet = !lastDuet;
				lastAgent = agentId;
				lastDuet = isDuet;
			}
		}
		lines.push(convert(line, false, isDuet));
		if (line.backgroundVocal) lines.push(convert(line.backgroundVocal, true, isDuet));
	}

	const metadata: [string, string[]][] = [];
	const meta = result.metadata;
	if (meta.title) metadata.push(["musicName", meta.title]);
	if (meta.artist) metadata.push(["artists", meta.artist]);
	if (meta.album) metadata.push(["album", meta.album]);
	if (meta.isrc) metadata.push(["isrc", meta.isrc]);
	if (meta.authorIds) metadata.push(["ttmlAuthorGithub", meta.authorIds]);
	if (meta.authorNames) metadata.push(["ttmlAuthorGithubLogin", meta.authorNames]);
	if (meta.language) metadata.push(["language", [meta.language]]);
	if (meta.timingMode) metadata.push(["timingMode", [meta.timingMode]]);
	if (meta.songwriters) metadata.push(["songwriters", meta.songwriters]);
	const ids = meta.platformIds;
	if (ids?.ncmMusicId) metadata.push(["ncmMusicId", ids.ncmMusicId]);
	if (ids?.qqMusicId) metadata.push(["qqMusicId", ids.qqMusicId]);
	if (ids?.spotifyId) metadata.push(["spotifyId", ids.spotifyId]);
	if (ids?.appleMusicId) metadata.push(["appleMusicId", ids.appleMusicId]);
	for (const [key, value] of Object.entries(meta.rawProperties ?? {})) {
		metadata.push([key, value as string[]]);
	}
	return { lines, metadata };
}
