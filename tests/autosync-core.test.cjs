// Auto-Sync auf dem iPhone: Rechenkern (Songtext + gehörte Wörter → Wort-Zeiten → TTML)
const { test } = require("node:test");
const assert = require("node:assert/strict");
const core = require("../src/utils/autosync-core.ts");

const TEXT = [
	"I been tryna call you all night long",
	"Every time I close my eyes I see you (see you)",
	"Lucid dreams they got me running away",
	"Know I gotta let it go but I can not",
	"Empty bottles on the floor again",
	"Tell me why you never pick up the phone",
];

// „Wahrheit“: jede Zeile 4 s, Wörter gleichmäßig mit kleinen Pausen, ab 10 s
function truth() {
	const out = [];
	TEXT.forEach((line, li) => {
		const words = line.replace(/[()]/g, "").split(" ");
		const t0 = 10 + li * 4.2;
		words.forEach((w, k) => out.push({ w, line: li, s: t0 + (k * 3.4) / words.length, d: (3.4 / words.length) * 0.8 }));
	});
	return out;
}

// Spracherkennung: hört 60 % der Wörter (leicht verschoben), verhört sich manchmal, hört Ad-libs
function heardFrom(tr, seed = 7) {
	let x = seed;
	const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
	const heard = [];
	for (const t of tr) {
		const r = rnd();
		if (r < 0.4) continue;
		let word = t.w;
		if (r > 0.92) word = word === "running" ? "runnin" : word + "s";
		heard.push({ t: word, s: t.s + (rnd() - 0.5) * 0.08, d: t.d, c: 0.5 });
	}
	heard.push({ t: "yeah", s: 8.5, d: 0.3 }, { t: "uh", s: 36.9, d: 0.2 });
	return heard.sort((a, b) => a.s - b.s);
}

function envFrom(tr, duration, rate = 50) {
	const env = new Float32Array(Math.ceil(duration * rate)).fill(0.05);
	for (const t of tr) for (let i = Math.floor(t.s * rate); i < Math.ceil((t.s + t.d) * rate); i++) env[i] = 0.8;
	return env;
}

function checkOrder(res) {
	let prev = -1;
	for (const l of res.lines)
		for (const w of [...l.words]) {
			assert.ok(w.start >= prev, `Wort „${w.text}“ läuft rückwärts (${w.start} < ${prev})`);
			assert.ok(w.end > w.start, `Wort „${w.text}“ ohne Dauer`);
			prev = w.start;
		}
}

function errors(res, tr) {
	const words = res.lines.flatMap((l) => [...l.words, ...l.bg]).sort((a, b) => a.start - b.start);
	assert.equal(words.length, tr.length);
	return words.map((w, k) => Math.abs(w.start - tr[k].s));
}

test("Songtext lesen: LRC, Abschnitte, Hintergrundgesang", () => {
	const lines = core.parseLyricsText("[ar:Juice]\n[00:10.50]Hallo Welt\n[Chorus]\n[00:12.00]\n[00:14.25]Zweite (Zeile)");
	assert.deepEqual(lines, [{ text: "Hallo Welt", time: 10.5 }, { text: "", time: 12 }, { text: "Zweite (Zeile)", time: 14.25 }]);
	assert.deepEqual(core.parseLyricsText("[Verse 1]\nEins zwei\n\nDrei"), [{ text: "Eins zwei" }, { text: "Drei" }]);
	assert.deepEqual(core.splitWords("Every time (see you) now"), [
		{ text: "Every", bg: false },
		{ text: "time", bg: false },
		{ text: "see", bg: true },
		{ text: "you", bg: true },
		{ text: "now", bg: false },
	]);
	assert.equal(core.normWord("Don’t!"), "dont");
	assert.ok(core.wordSim("runnin", "running") >= 0.8);
});

test("Spracherkennung + reiner Text: Anker exakt, Rest nah an der Wahrheit", () => {
	const tr = truth();
	const res = core.syncLyrics({ lines: TEXT.map((text) => ({ text })), heard: heardFrom(tr), env: envFrom(tr, 45), rate: 50, duration: 45 });
	assert.equal(res.mode, "speech");
	assert.ok(res.quality >= 45 && res.quality <= 75, `Qualität ${res.quality}`);
	assert.equal(res.lines.length, TEXT.length);
	assert.equal(res.lines[1].bg.map((w) => w.text).join(" "), "see you");
	checkOrder(res);
	const err = errors(res, tr).sort((a, b) => a - b);
	const med = err[Math.floor(err.length / 2)];
	const p90 = err[Math.floor(err.length * 0.9)];
	assert.ok(med < 0.15, `Median-Abweichung ${med.toFixed(2)} s`);
	assert.ok(p90 < 0.6, `90 %-Abweichung ${p90.toFixed(2)} s`);
	const ttml = core.toTTML(res.lines, "Lucid Dreams", "Juice WRLD");
	assert.match(ttml, /<p begin="00:(09\.9|10\.0)\d{2}"/);
	assert.match(ttml, /ttm:role="x-bg"/);
	assert.equal((ttml.match(/<span begin/g) ?? []).length, tr.length);
});

test("LRC einer anderen Songversion (5 s verschoben) wird erkannt und korrigiert", () => {
	const tr = truth();
	const lrc = TEXT.map((text, li) => ({ text, time: 10 + li * 4.2 - 5 }));
	const res = core.syncLyrics({ lines: lrc, heard: heardFrom(tr, 3), env: envFrom(tr, 45), rate: 50, duration: 45 });
	assert.ok(Math.abs(res.shift - 5) < 0.3, `Verschiebung ${res.shift}`);
	checkOrder(res);
	const err = errors(res, tr).sort((a, b) => a - b);
	assert.ok(err[Math.floor(err.length / 2)] < 0.15);
});

test("Ohne Spracherkennung: Zeilen-Zeiten aus LRC bzw. nur Lautstärke", () => {
	const tr = truth();
	const lrc = TEXT.map((text, li) => ({ text, time: 10 + li * 4.2 }));
	const res = core.syncLyrics({ lines: lrc, heard: [], env: envFrom(tr, 45), rate: 50, duration: 45 });
	assert.equal(res.mode, "lines");
	checkOrder(res);
	// Zeilenanfänge stimmen genau
	res.lines.forEach((l, li) => assert.ok(Math.abs(l.words[0].start - (10 + li * 4.2)) < 0.05));
	const err = errors(res, tr).sort((a, b) => a - b);
	assert.ok(err[Math.floor(err.length / 2)] < 0.5, `Median ${err[Math.floor(err.length / 2)]}`);

	const beat = core.syncLyrics({ lines: TEXT.map((text) => ({ text })), heard: [], env: envFrom(tr, 45), rate: 50, duration: 45 });
	assert.equal(beat.mode, "beat");
	checkOrder(beat);
	assert.ok(beat.lines[0].words[0].start >= 9.5 && beat.lines.at(-1).words.at(-1).end <= 45);
});

test("Ohne Songtext: Zeilen aus dem Gehörten", () => {
	const tr = truth();
	const res = core.syncLyrics({ lines: [], heard: heardFrom(tr), env: null, duration: 45 });
	assert.equal(res.mode, "heard");
	assert.ok(res.lines.length >= 4);
	checkOrder(res);
	assert.ok(core.toTTML(res.lines).includes("<span"));
});

test("Hinweise für die Spracherkennung: höchstens 100, keine kurzen Wörter", () => {
	const hints = core.hintWords(TEXT.map((text) => ({ text })));
	assert.ok(hints.length > 5 && hints.length <= 100);
	assert.ok(hints.every((h) => h.length >= 4));
	assert.ok(hints.includes("Lucid"));
});
