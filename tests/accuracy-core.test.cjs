// Genauigkeits-Messung von Auto-Sync: TTML lesen und gegen eine Referenz vergleichen
const { test } = require("node:test");
const assert = require("node:assert/strict");
const acc = require("../src/autosync/accuracy-core.ts");
const core = require("../src/utils/autosync-core.ts");

const TEXT = [
	"I been tryna call you all night long",
	"Every time I close my eyes I see you (see you)",
	"Lucid dreams they got me running away",
	"Know I gotta let it go but I can not",
	"Empty bottles on the floor again",
	"Tell me why you never pick up the phone",
	"I still hear your voice in every song",
	"Nothing feels the same since you were gone",
];

/** Referenz: gleichmäßig verteilte Wörter, 3,4 s je Zeile */
function reference() {
	const lines = TEXT.map((text, li) => {
		const t0 = 10 + li * 4.2;
		const ws = core.splitWords(text);
		return {
			words: ws
				.filter((w) => !w.bg)
				.map((w, k, a) => ({ text: w.text, start: t0 + (k * 3.4) / a.length, end: t0 + ((k + 0.8) * 3.4) / a.length, anchored: true })),
			bg: ws
				.filter((w) => w.bg)
				.map((w, k) => ({ text: w.text, start: t0 + 3.5 + k * 0.2, end: t0 + 3.65 + k * 0.2, anchored: true })),
		};
	});
	return core.toTTML(lines, "Test", "Test");
}

/** „Unsere“ Datei: Referenz mit Zeitversatz, Zittern und ausgelassenen Wörtern */
function degrade(ttml, { bias = 0, jitter = 0, drop = 0 }) {
	let x = 12345;
	const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
	const p = acc.parseTtmlWords(ttml);
	const lines = [{ words: [], bg: [] }];
	for (const w of p.words) {
		if (rnd() < drop) continue;
		const s = Math.max(0, w.start + bias + (rnd() - 0.5) * 2 * jitter);
		lines[0].words.push({ text: w.text, start: s, end: s + (w.end - w.start), anchored: true });
	}
	return core.toTTML(lines);
}

test("Zeitangaben und TTML lesen (mit Hintergrund, Übersetzung, ohne Namensraum-Probleme)", () => {
	assert.equal(acc.parseTime("01:02.500"), 62.5);
	assert.equal(acc.parseTime("1:02:03.5"), 3723.5);
	assert.equal(acc.parseTime("12.5s"), 12.5);
	assert.equal(acc.parseTime("250ms"), 0.25);
	assert.equal(acc.parseTime("kaputt"), null);
	const raw =
		'<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata"><body><div>' +
		'<p begin="00:01.000" end="00:03.000" ttm:agent="v1"><span begin="00:01.000" end="00:01.500">Hel</span><span begin="00:01.500" end="00:02.000">lo</span> ' +
		'<span ttm:role="x-bg" begin="00:02.000" end="00:03.000"><span begin="00:02.000" end="00:02.500">(oh</span> <span begin="00:02.500" end="00:03.000">yeah)</span></span>' +
		'<span ttm:role="x-translation">Hallo</span></p>' +
		'<p begin="00:04.000" end="00:05.000"><span begin="00:04.000" end="00:05.000">Fish &amp; Chips</span></p></div></body></tt>';
	const p = acc.parseTtmlWords(raw);
	assert.equal(p.lines, 2);
	assert.deepEqual(
		p.words.map((w) => w.text),
		["Hel", "lo", "(oh", "yeah)", "Fish & Chips"],
	);
	assert.deepEqual(p.lineStarts, [1, 4]);
	assert.equal(acc.isWordSynced(p), false, "5 Wörter sind zu wenig für eine Wort-für-Wort-Datei");
	const lineOnly = acc.parseTtmlWords('<body><p begin="00:01.0" end="00:02.0">Nur die Zeile</p><p begin="00:03.0" end="00:04.0">Noch eine</p></body>');
	assert.equal(lineOnly.words.length, 0);
	assert.equal(lineOnly.untimedLines, 2);
});

test("Identische Datei = Note 100, kein Versatz", () => {
	const ref = reference();
	const r = acc.parseTtmlWords(ref);
	assert.ok(acc.isWordSynced(r));
	const a = acc.compareWords(r, acc.parseTtmlWords(ref));
	assert.equal(a.score, 100);
	assert.equal(a.coverage, 1);
	assert.ok(Math.abs(a.bias) < 1e-9 && a.median < 1e-9);
});

test("Gleichmäßiger Versatz wird als Versatz erkannt, Zittern als Abweichung", () => {
	const ref = reference();
	const r = acc.parseTtmlWords(ref);
	const shifted = acc.compareWords(r, acc.parseTtmlWords(degrade(ref, { bias: 0.4 })));
	assert.ok(Math.abs(shifted.bias - 0.4) < 0.01, `bias ${shifted.bias}`);
	assert.ok(shifted.within250 < 0.05, "mit 400 ms Versatz trifft kaum ein Wort ≤ 250 ms");
	assert.ok(shifted.within250Corrected > 0.97, "ohne Versatz wäre alles genau");
	const jittery = acc.compareWords(r, acc.parseTtmlWords(degrade(ref, { jitter: 0.3 })));
	assert.ok(jittery.median > 0.05 && jittery.median < 0.2, `median ${jittery.median}`);
	assert.ok(jittery.within250 > 0.7 && jittery.within250 < 1);
	assert.ok(jittery.p90 > jittery.median);
});

test("Fehlende Wörter senken die Abdeckung, nicht die Genauigkeit der übrigen", () => {
	const ref = reference();
	const r = acc.parseTtmlWords(ref);
	const a = acc.compareWords(r, acc.parseTtmlWords(degrade(ref, { drop: 0.3 })));
	assert.ok(a.coverage > 0.6 && a.coverage < 0.8, `coverage ${a.coverage}`);
	assert.ok(a.precision > 0.95);
	assert.ok(a.median < 0.01);
	assert.ok(a.score < 80);
});

test("Zusammenfassung mehrerer Songs und Text zum Kopieren", () => {
	const ref = reference();
	const r = acc.parseTtmlWords(ref);
	const a = acc.compareWords(r, acc.parseTtmlWords(degrade(ref, { jitter: 0.4 })));
	const b = acc.compareWords(r, acc.parseTtmlWords(ref));
	const g = acc.aggregate([a, b]);
	assert.ok(g && g.score > a.score && g.score <= 100);
	assert.equal(g.refWords, 2 * r.words.length);
	assert.equal(acc.aggregate([]), null);
	assert.match(acc.describe(a), /Note \d+\/100/);
});
