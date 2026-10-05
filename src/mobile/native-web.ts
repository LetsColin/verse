import { WebPlugin } from "@capacitor/core";
import { type NativeQueueItem, type NativeState, type PlayLogEntry, testFileUrls } from "./native.ts";

/**
 * Browser-Nachbildung des nativen Teils – nur zum Testen der App-Logik am PC.
 * Verhält sich wie VerseNative.swift: eigene Warteschlange, Weiterspielen ohne die Oberfläche,
 * Dateien im privaten Browser-Speicher (OPFS).
 */

const EXT: Record<string, string> = {
	"audio/mpeg": "mp3",
	"audio/mp4": "m4a",
	"audio/aac": "aac",
	"audio/flac": "flac",
	"audio/wav": "wav",
	"audio/aiff": "aif",
	"image/jpeg": "jpg",
	"image/png": "png",
	"image/webp": "webp",
};

async function dirFor(parts: string[], create: boolean) {
	let dir = await navigator.storage.getDirectory();
	for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
	return dir;
}

async function fileHandle(path: string, create: boolean) {
	const parts = path.split("/").filter(Boolean);
	const name = parts.pop();
	if (!name) throw new Error("Ungültiger Pfad");
	return (await dirFor(parts, create)).getFileHandle(name, { create });
}

async function writeBlob(path: string, data: Blob | string) {
	const fh = await fileHandle(path, true);
	const w = await fh.createWritable();
	await w.write(data);
	await w.close();
}

export class VerseNativeWeb extends WebPlugin {
	private audio = new Audio();
	private items: NativeQueueItem[] = [];
	private index = -1;
	private repeat: "off" | "all" | "one" = "off";
	private failures = 0;
	private wantsPlaying = false;
	private session: { id: string; start: number; listened: number } | null = null;
	private lastTick = 0;
	private log: PlayLogEntry[] = [];
	private lastEmit = 0;

	constructor() {
		super();
		(window as unknown as Record<string, unknown>).__verseNativeWeb = this;
		const a = this.audio;
		a.preload = "auto";
		a.addEventListener("play", () => {
			this.lastTick = performance.now();
			this.emitState();
		});
		a.addEventListener("pause", () => this.emitState());
		a.addEventListener("seeked", () => this.emitState());
		a.addEventListener("loadedmetadata", () => this.emitState());
		a.addEventListener("timeupdate", () => {
			this.tick();
			if (performance.now() - this.lastEmit > 1000) this.emitState();
		});
		a.addEventListener("ended", () => this.onEnded());
		a.addEventListener("error", () => this.onError());
	}

	private state(): NativeState {
		const a = this.audio;
		return {
			playing: !a.paused,
			buffering: a.readyState < 3 && !a.paused,
			position: a.currentTime || 0,
			duration: Number.isFinite(a.duration) ? a.duration : (this.items[this.index]?.duration ?? 0),
			index: this.index,
			id: this.items[this.index]?.id ?? "",
		};
	}

	private emitState() {
		this.lastEmit = performance.now();
		this.notifyListeners("state", this.state());
	}

	private async resolve(url: string) {
		if (!url.startsWith("local:")) return url;
		const rel = url.slice(6);
		let u = testFileUrls.get(rel);
		if (!u) {
			const file = await (await fileHandle(rel, false)).getFile();
			u = URL.createObjectURL(file);
			testFileUrls.set(rel, u);
		}
		return u;
	}

	private nextIndex(i: number) {
		if (i + 1 < this.items.length) return i + 1;
		if (this.repeat === "all" && this.items.length) return 0;
		return null;
	}

	private async start(i: number, position: number, play: boolean) {
		const item = this.items[i];
		if (!item) return;
		this.finishSession();
		this.index = i;
		this.notifyListeners("trackChange", { index: i, id: item.id });
		try {
			this.audio.src = await this.resolve(item.url);
		} catch {
			this.audio.removeAttribute("src");
			this.onError();
			return;
		}
		if (position > 0.5) this.audio.addEventListener("loadedmetadata", () => (this.audio.currentTime = position), { once: true });
		this.wantsPlaying = play;
		if (play) this.audio.play().catch(() => {});
		this.emitState();
	}

	private onEnded() {
		this.finishSession();
		if (this.repeat === "one") {
			this.audio.currentTime = 0;
			this.audio.play().catch(() => {});
			return;
		}
		const n = this.nextIndex(this.index);
		if (n === null) {
			this.notifyListeners("ended", { index: this.index });
			this.emitState();
			return;
		}
		this.start(n, 0, true);
	}

	private onError() {
		const item = this.items[this.index];
		if (!item) return;
		this.notifyListeners("error", { index: this.index, id: item.id, message: "Nicht abspielbar" });
		const n = this.nextIndex(this.index);
		if (++this.failures < 5 && n !== null && n !== this.index) this.start(n, 0, this.wantsPlaying);
	}

	private tick() {
		const now = performance.now();
		const delta = Math.min(5, (now - this.lastTick) / 1000);
		this.lastTick = now;
		const item = this.items[this.index];
		if (this.audio.paused || !item) return;
		this.failures = 0;
		if (this.session?.id !== item.id) {
			this.finishSession();
			this.session = { id: item.id, start: Date.now(), listened: 0 };
		}
		this.session.listened += delta;
	}

	private finishSession() {
		const s = this.session;
		this.session = null;
		if (s && s.listened >= 10) this.log.push({ songId: s.id, time: s.start, listened: Math.round(s.listened) });
	}

	// --- Wiedergabe --------------------------------------------------------

	async setQueue(o: { items: NativeQueueItem[]; index: number; position?: number; play?: boolean; keepCurrent?: boolean }) {
		if (o.keepCurrent && this.items[this.index]?.id === o.items[o.index]?.id && this.audio.src) {
			this.items = o.items;
			this.index = o.index;
			return;
		}
		this.items = o.items;
		await this.start(o.index, o.position ?? 0, !!o.play);
	}
	async skipTo(o: { index: number; play?: boolean }) {
		await this.start(o.index, 0, o.play ?? true);
	}
	async next() {
		const n = this.nextIndex(this.index);
		if (n !== null) await this.start(n, 0, true);
	}
	async previous() {
		if (this.audio.currentTime > 4) this.audio.currentTime = 0;
		else if (this.index > 0) await this.start(this.index - 1, 0, true);
		else this.audio.currentTime = 0;
	}
	async play() {
		this.wantsPlaying = true;
		if (!this.audio.src && this.index >= 0) return this.start(this.index, 0, true);
		await this.audio.play().catch(() => {});
	}
	async pause() {
		this.wantsPlaying = false;
		this.audio.pause();
	}
	async seek(o: { position: number }) {
		this.audio.currentTime = Math.max(0, o.position);
	}
	async setRepeat(o: { mode: "off" | "all" | "one" }) {
		this.repeat = o.mode;
	}
	async getState() {
		return { ...this.state(), queueLength: this.items.length };
	}
	async takePlayLog() {
		const entries = this.log;
		this.log = [];
		return { entries };
	}
	async showAirPlayPicker() {}
	async setAirPlayButton() {}
	async shareImage() {}
	async debugLive() {
		return {};
	}
	async getRoute() {
		return { name: "iPhone", kind: "speaker" as const };
	}
	async setEqualizer() {}
	async setCrossfade() {}
	async setLiveActivity() {}
	async setLyrics() {}
	async takeCommands() {
		return { commands: [] };
	}

	// --- Dateien -----------------------------------------------------------

	async getPaths() {
		return { base: "/opfs" };
	}

	async download(o: { url: string; path: string; ext?: string }) {
		const res = await fetch(o.url);
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const blob = await res.blob();
		const type = (res.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
		const path = o.ext ? `${o.path}.${EXT[type] ?? o.ext}` : o.path;
		await writeBlob(path, blob);
		const old = testFileUrls.get(path);
		if (old) URL.revokeObjectURL(old);
		testFileUrls.set(path, URL.createObjectURL(blob));
		return { path, size: blob.size };
	}

	async list(o: { dir: string }) {
		const files: { name: string; size: number }[] = [];
		try {
			const dir = await dirFor(o.dir.split("/").filter(Boolean), false);
			for await (const [name, handle] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
				if (handle.kind !== "file") continue;
				const file = await (handle as FileSystemFileHandle).getFile();
				files.push({ name, size: file.size });
				const rel = `${o.dir}/${name}`;
				if (!testFileUrls.has(rel)) testFileUrls.set(rel, URL.createObjectURL(file));
			}
		} catch {}
		return { files };
	}

	async remove(o: { path: string }) {
		const parts = o.path.split("/").filter(Boolean);
		const name = parts.pop();
		if (!name) return;
		try {
			await (await dirFor(parts, false)).removeEntry(name, { recursive: true });
		} catch {}
		for (const key of [...testFileUrls.keys()]) {
			if (key === o.path || key.startsWith(`${o.path}/`)) {
				URL.revokeObjectURL(testFileUrls.get(key) as string);
				testFileUrls.delete(key);
			}
		}
	}

	async writeText(o: { path: string; text: string }) {
		await writeBlob(o.path, o.text);
	}

	async readText(o: { path: string }) {
		try {
			return { text: await (await (await fileHandle(o.path, false)).getFile()).text() };
		} catch {
			return {};
		}
	}

	async usage() {
		const est = await navigator.storage.estimate();
		return { used: est.usage ?? 0, free: (est.quota ?? 0) - (est.usage ?? 0) };
	}

	// --- Auto-Sync: im Browser ohne Spracherkennung (nur Lautstärkeverlauf wie VerseAutoSync.swift) ----

	private asCancelled = false;

	async autoSyncAnalyze(o: { path: string; speech?: boolean }) {
		this.asCancelled = false;
		const t0 = performance.now();
		this.notifyListeners("autoSync", { phase: "load", frac: 0 });
		const file = await (await fileHandle(o.path, false)).getFile();
		const ctx = new OfflineAudioContext(1, 16000, 16000);
		const audio = await ctx.decodeAudioData(await file.arrayBuffer());
		if (this.asCancelled) throw new Error("Abgebrochen");
		// 16 kHz mono mit demselben Bandpass wie in der App
		const render = new OfflineAudioContext(1, Math.ceil(audio.duration * 16000), 16000);
		const src = render.createBufferSource();
		src.buffer = audio;
		const hp = render.createBiquadFilter();
		hp.type = "highpass";
		hp.frequency.value = 150;
		const lp = render.createBiquadFilter();
		lp.type = "lowpass";
		lp.frequency.value = 3800;
		src.connect(hp).connect(lp).connect(render.destination);
		src.start();
		const x = (await render.startRendering()).getChannelData(0);
		this.notifyListeners("autoSync", { phase: "load", frac: 1 });
		const hop = 320;
		const db = new Float32Array(Math.floor(x.length / hop));
		for (let f = 0; f < db.length; f++) {
			let s = 0;
			for (let i = f * hop; i < (f + 1) * hop; i++) s += x[i] * x[i];
			db[f] = 20 * Math.log10(Math.sqrt(s / hop) + 1e-6);
		}
		const sorted = Array.from(db).sort((a, b) => a - b);
		const lo = sorted[Math.floor(sorted.length * 0.05)] ?? 0;
		const hi = Math.max(sorted[Math.floor(sorted.length * 0.95)] ?? 1, lo + 1);
		const bytes = Uint8Array.from(db, (v) => Math.round(Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * 255));
		let bin = "";
		for (const b of bytes) bin += String.fromCharCode(b);
		return {
			duration: audio.duration,
			rate: 50,
			env: btoa(bin),
			words: [],
			engine: "none",
			chunks: 0,
			seconds: (performance.now() - t0) / 1000,
			...(o.speech === false ? {} : { speechError: "Spracherkennung gibt es nur in der iPhone-App" }),
		};
	}

	async autoSyncCancel() {
		this.asCancelled = true;
	}
}
