import { atomWithStorage } from "jotai/utils";

/**
 * Gemeinsamer Taktgeber für alle Animationen der Lyrics-Seite.
 *
 * Auf 144-/240-/280-Hz-Bildschirmen liefe sonst jede Animation mit voller Bildschirmrate – und jede
 * Schleife würde bei jedem Bild aufwachen, selbst wenn sie gerade nichts zu tun hat. Hier laufen alle
 * Rückrufe gemeinsam im selben Bild (Lyrics, Hintergrund, Regler, Position), dazwischen schläft die
 * Seite komplett. 0 = wie der Bildschirm (dann ist es ein normales requestAnimationFrame).
 */
export const lyricMaxFpsAtom = atomWithStorage("amll-clone.lyricMaxFps", 120, undefined, { getOnInit: true });

const limit = { fps: 120 };
/** Dauer eines Bildschirmbilds in ms (wird beim Start gemessen) */
let frameMs = 1000 / 60;

export function setFrameLimit(fps: number) {
	limit.fps = Math.max(0, fps);
}

let queue: FrameRequestCallback[] = [];
let scheduled = false;
let lastRun = Number.NEGATIVE_INFINITY;

function run(time: number) {
	if (limit.fps) {
		// noch zu früh (näher am nächsten Bild als am Ziel) → ein Bild weiter warten
		const interval = 1000 / limit.fps;
		if (time - lastRun + frameMs / 2 < interval) {
			requestAnimationFrame(run);
			return;
		}
	}
	lastRun = time;
	scheduled = false;
	const callbacks = queue;
	queue = [];
	for (const cb of callbacks) {
		try {
			cb(time);
		} catch (e) {
			console.error(e);
		}
	}
}

/** Wie requestAnimationFrame, aber im gemeinsamen, gedrosselten Takt */
export function requestFrame(cb: FrameRequestCallback) {
	queue.push(cb);
	if (scheduled) return;
	scheduled = true;
	if (!limit.fps) {
		requestAnimationFrame(run);
		return;
	}
	// bis kurz vor das nächste fällige Bild schlafen, statt bei jedem Bild aufzuwachen
	const wait = lastRun + 1000 / limit.fps - performance.now() - frameMs * 1.5;
	if (wait > 2) setTimeout(() => requestAnimationFrame(run), wait);
	else requestAnimationFrame(run);
}

// Bildschirmrate einmal messen (Median der Bildabstände)
(() => {
	if (typeof requestAnimationFrame === "undefined") return;
	const deltas: number[] = [];
	let prev = 0;
	const measure = (t: number) => {
		if (prev) deltas.push(t - prev);
		prev = t;
		if (deltas.length < 40) requestAnimationFrame(measure);
		else frameMs = deltas.sort((a, b) => a - b)[deltas.length >> 1] || frameMs;
	};
	requestAnimationFrame(measure);
})();

// Auch für die gepatchten AMLL-Bibliotheken (node_modules) erreichbar
(globalThis as unknown as { __verseRequestFrame: typeof requestFrame }).__verseRequestFrame = requestFrame;
