const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function csp() {
	const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
	const m = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
	assert.ok(m, "index.html braucht eine Content-Security-Policy");
	return Object.fromEntries(m[1].split(";").map((d) => d.trim().split(/\s+/)).filter((p) => p[0]).map(([k, ...v]) => [k, v]));
}

test("Lyrics-Hintergrund darf das Cover laden (fetch auf blob:/amll-media:)", () => {
	// Der AMLL-Hintergrund lädt das Cover per fetch – ohne blob: in connect-src bleibt der Player schwarz
	const c = csp();
	for (const src of ["blob:", "data:", "amll-media:"]) assert.ok(c["connect-src"].includes(src), `connect-src ohne ${src}`);
	for (const src of ["blob:", "amll-media:"]) assert.ok(c["img-src"].includes(src), `img-src ohne ${src}`);
});

test("CSP bleibt streng: keine fremden Skripte, keine Objekte, keine Frames", () => {
	const c = csp();
	assert.ok(!c["script-src"].includes("https:"));
	assert.deepEqual(c["object-src"], ["'none'"]);
	assert.deepEqual(c["frame-src"], ["'none'"]);
});
