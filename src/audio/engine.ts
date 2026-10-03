// Audio-Engine: ersetzt den Rust/FFmpeg-Player des Originals.
//
// Zwei Decks (wie beim DJ-Pult), damit der nächste Song vorgeladen und nahtlos oder mit
// Überblendung gestartet werden kann:
//
//   Deck A ─ Gain ┐
//                 ├─ Preamp → 10-Band-EQ → (Limiter) → PCM-Abgriff (FFT) → Lautstärke → Ausgabe
//   Deck B ─ Gain ┘
//
// Formate, die Chromium nicht dekodieren kann, werden automatisch per FFmpeg nach FLAC umgewandelt.

import { FFTPlayer } from "@applemusic-like-lyrics/fft";

const WORKLET_SOURCE = `
class PcmTap extends AudioWorkletProcessor {
	constructor() {
		super();
		this.frames = 2048;
		this.buf = new Float32Array(this.frames * 2);
		this.pos = 0;
		this.active = false;
		this.port.onmessage = (e) => {
			this.active = !!e.data;
			this.pos = 0;
		};
	}
	process(inputs, outputs) {
		const input = inputs[0];
		const output = outputs[0];
		if (!input || input.length === 0) return true;
		const l = input[0];
		const r = input[1] || input[0];
		for (let ch = 0; ch < output.length; ch++) {
			output[ch].set(input[ch] || input[0]);
		}
		// Ohne Abnehmer (Lyrics-Seite zu) nichts kopieren und nichts an den Hauptthread schicken
		if (!this.active) return true;
		for (let i = 0; i < l.length; i++) {
			this.buf[this.pos++] = l[i];
			this.buf[this.pos++] = r[i];
			if (this.pos >= this.buf.length) {
				this.port.postMessage(this.buf.slice(0));
				this.pos = 0;
			}
		}
		return true;
	}
}
registerProcessor("amll-pcm-tap", PcmTap);
`;

/**
 * Zwei parallele Wege mit kurzer Überblendung (kein Knacksen). Der gerade ungenutzte Weg bekommt
 * danach kein Signal mehr – Chromium überspringt stille Knoten, ausgeschaltete Effekte kosten also nichts.
 */
class RouteSwitch {
	private timer = 0;
	private enabled: boolean;

	constructor(
		private ctx: AudioContext,
		private input: AudioNode,
		private on: GainNode,
		private off: GainNode,
		initial: boolean,
	) {
		this.enabled = initial;
		on.gain.value = initial ? 1 : 0;
		off.gain.value = initial ? 0 : 1;
		input.connect(initial ? on : off);
	}

	set(enabled: boolean) {
		if (enabled === this.enabled) return;
		this.enabled = enabled;
		clearTimeout(this.timer);
		const now = this.ctx.currentTime;
		const [rise, fall] = enabled ? [this.on, this.off] : [this.off, this.on];
		this.input.connect(rise);
		for (const [g, to] of [[rise, 1], [fall, 0]] as const) {
			g.gain.cancelScheduledValues(now);
			g.gain.setValueAtTime(g.gain.value, now);
			g.gain.linearRampToValueAtTime(to, now + 0.03);
		}
		this.timer = window.setTimeout(() => {
			try {
				this.input.disconnect(fall);
			} catch {}
		}, 120);
	}
}

/** Mittenfrequenzen des 10-Band-Equalizers in Hz */
export const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export type TransitionMode = "normal" | "gapless" | "crossfade";

export interface EqualizerSettings {
	enabled: boolean;
	preamp: number;
	gains: number[];
}

export type EngineEvent = "play" | "pause" | "ended" | "loaded" | "error" | "volume" | "advance";

class Deck {
	readonly audio = new Audio();
	gain?: GainNode;
	path = "";
	token = 0;
	triedTranscode = false;
	constructor() {
		this.audio.crossOrigin = "anonymous";
		this.audio.preload = "auto";
	}
	get ready() {
		return !!this.path && this.audio.readyState >= 3;
	}
	reset() {
		this.token++;
		this.path = "";
		this.triedTranscode = false;
		this.audio.pause();
		this.audio.removeAttribute("src");
		this.audio.load();
	}
}

export class AudioEngine extends EventTarget {
	private decks = [new Deck(), new Deck()];
	private activeIndex = 0;
	private ctx?: AudioContext;
	private preamp?: GainNode;
	private karaoke?: { dry: GainNode; wet: GainNode; midDirect: GainNode; midKeep: GainNode; splitter: ChannelSplitterNode };
	private karaokeTimer = 0;
	private eqSwitch?: RouteSwitch;
	private analysisSwitch?: RouteSwitch;
	private karaokeState = { enabled: false, amount: 0.85 };
	private filters: BiquadFilterNode[] = [];
	private limiter?: DynamicsCompressorNode;
	private tap?: AudioWorkletNode;
	private master?: GainNode;
	/** Sanftes Pausieren/Fortsetzen: eigene Stufe hinter der Lautstärke */
	private fader?: GainNode;
	private softPause = { enabled: false, ms: 400 };
	private fadeTimer = 0;
	private fadingOut = false;
	private suspendTimer = 0;
	private recordDest?: MediaStreamAudioDestinationNode;
	private graphReady?: Promise<void>;
	private fft = new FFTPlayer();
	private fftBuf = new Float32Array(64);
	private volume = 1;
	private sinkId = "";
	private eq: EqualizerSettings = { enabled: false, preamp: 0, gains: EQ_BANDS.map(() => 0) };
	private transition: { mode: TransitionMode; seconds: number; smartAlbum: boolean } = {
		mode: "gapless",
		seconds: 6,
		smartAlbum: true,
	};
	private upcoming: { path: string; sameAlbum: boolean } | null = null;
	private transitioning = false;
	private monitor = 0;
	/** Frequenzanalyse nur, wenn sie angezeigt wird (spart Kopien und FFT-Rechenzeit) */
	private analysisActive = false;

	constructor() {
		super();
		this.fft.setFreqRange(80, 2000);
		for (const deck of this.decks) {
			const isActive = () => deck === this.active;
			deck.audio.addEventListener("play", () => isActive() && this.emit("play"));
			deck.audio.addEventListener("pause", () => {
				if (!isActive() || this.transitioning) return;
				this.emit("pause");
				this.scheduleSuspend();
			});
			deck.audio.addEventListener("ended", () => isActive() && this.emit("ended"));
			deck.audio.addEventListener("loadedmetadata", () => isActive() && this.emit("loaded"));
			deck.audio.addEventListener("error", () => this.onDeckError(deck));
		}
	}

	private get active() {
		return this.decks[this.activeIndex];
	}

	private get idle() {
		return this.decks[1 - this.activeIndex];
	}

	/** Das gerade hörbare Audio-Element */
	get audio() {
		return this.active.audio;
	}

	private emit(type: EngineEvent, detail?: unknown) {
		this.dispatchEvent(new CustomEvent(type, { detail }));
	}

	// -----------------------------------------------------------------------
	// Audio-Graph
	// -----------------------------------------------------------------------

	private async ensureGraph() {
		if (this.graphReady) return this.graphReady;
		this.graphReady = (async () => {
			const ctx = new AudioContext({ latencyHint: "playback" });
			this.ctx = ctx;
			const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: "text/javascript" }));
			await ctx.audioWorklet.addModule(url);
			URL.revokeObjectURL(url);

			this.preamp = ctx.createGain();
			this.filters = EQ_BANDS.map((freq, i) => {
				const f = ctx.createBiquadFilter();
				f.type = i === 0 ? "lowshelf" : i === EQ_BANDS.length - 1 ? "highshelf" : "peaking";
				f.frequency.value = freq;
				f.Q.value = 1.1;
				f.gain.value = 0;
				return f;
			});
			this.limiter = ctx.createDynamicsCompressor();
			this.limiter.threshold.value = -1;
			this.limiter.knee.value = 0;
			this.limiter.ratio.value = 20;
			this.limiter.attack.value = 0.002;
			this.limiter.release.value = 0.15;
			this.tap = new AudioWorkletNode(ctx, "amll-pcm-tap", {
				numberOfInputs: 1,
				numberOfOutputs: 1,
				outputChannelCount: [2],
			});
			this.tap.port.onmessage = (e: MessageEvent<Float32Array>) => this.fft.pushDataF32(ctx.sampleRate, 2, e.data);
			this.tap.port.postMessage(this.analysisActive);
			this.master = ctx.createGain();
			this.master.gain.value = this.volume;

			for (const deck of this.decks) {
				deck.gain = ctx.createGain();
				deck.gain.gain.value = deck === this.active ? 1 : 0;
				ctx.createMediaElementSource(deck.audio).connect(deck.gain).connect(this.preamp);
			}
			// Karaoke-Stufe: Stereo-Mitte (Gesang) im Sprachbereich entfernen, Bass/Höhen/Seiten behalten
			const kOut = ctx.createGain();
			const dry = ctx.createGain();
			const wet = ctx.createGain();
			dry.gain.value = 1;
			wet.gain.value = 0;
			this.preamp.connect(dry).connect(kOut);
			const splitter = ctx.createChannelSplitter(2);
			const merger = ctx.createChannelMerger(2);
			const mid = ctx.createGain();
			const side = ctx.createGain();
			const half = (ch: number, target: AudioNode, sign: number) => {
				const g = ctx.createGain();
				g.gain.value = 0.5 * sign;
				splitter.connect(g, ch);
				g.connect(target);
			};
			half(0, mid, 1);
			half(1, mid, 1);
			half(0, side, 1);
			half(1, side, -1);
			const low = ctx.createBiquadFilter();
			low.type = "lowpass";
			low.frequency.value = 150;
			const high = ctx.createBiquadFilter();
			high.type = "highpass";
			high.frequency.value = 8000;
			const midKeep = ctx.createGain();
			const midDirect = ctx.createGain();
			mid.connect(low).connect(midKeep);
			mid.connect(high).connect(midKeep);
			mid.connect(midDirect);
			const midOut = ctx.createGain();
			midKeep.connect(midOut);
			midDirect.connect(midOut);
			const sideInv = ctx.createGain();
			sideInv.gain.value = -1;
			side.connect(sideInv);
			// links = Mitte + Seite, rechts = Mitte minus Seite
			midOut.connect(merger, 0, 0);
			side.connect(merger, 0, 0);
			midOut.connect(merger, 0, 1);
			sideInv.connect(merger, 0, 1);
			merger.connect(wet).connect(kOut);
			this.karaoke = { dry, wet, midDirect, midKeep, splitter };
			this.applyKaraoke();

			// Equalizer-Zweig (mit Limiter gegen Übersteuern) oder direkter Weg
			const eqOn = ctx.createGain();
			const eqOff = ctx.createGain();
			const eqJoin = ctx.createGain();
			let node: AudioNode = eqOn;
			for (const f of this.filters) node = node.connect(f);
			node.connect(this.limiter).connect(eqJoin);
			eqOff.connect(eqJoin);
			this.eqSwitch = new RouteSwitch(ctx, kOut, eqOn, eqOff, this.eq.enabled);

			// Frequenzanalyse (nur bei offener Lyrics-Seite) oder direkter Weg
			const tapOn = ctx.createGain();
			const tapOff = ctx.createGain();
			this.fader = ctx.createGain();
			tapOn.connect(this.tap).connect(this.master);
			tapOff.connect(this.master);
			this.master.connect(this.fader).connect(ctx.destination);
			this.analysisSwitch = new RouteSwitch(ctx, eqJoin, tapOn, tapOff, this.analysisActive);
			this.applyEqualizer();
			if (this.sinkId) await this.applySink();
		})();
		return this.graphReady;
	}

	private applyEqualizer() {
		if (!this.ctx || !this.preamp || !this.limiter || !this.tap) return;
		const now = this.ctx.currentTime;
		const on = this.eq.enabled;
		this.preamp.gain.setTargetAtTime(on ? 10 ** (this.eq.preamp / 20) : 1, now, 0.02);
		this.filters.forEach((f, i) => f.gain.setTargetAtTime(on ? (this.eq.gains[i] ?? 0) : 0, now, 0.02));
		// Ausgeschaltet: Filter und Limiter werden ganz umgangen
		this.eqSwitch?.set(on);
	}

	private applyKaraoke() {
		if (!this.ctx || !this.karaoke) return;
		const now = this.ctx.currentTime;
		const { enabled, amount } = this.karaokeState;
		const a = Math.min(1, Math.max(0, amount));
		this.karaoke.dry.gain.setTargetAtTime(enabled ? 0 : 1, now, 0.05);
		this.karaoke.wet.gain.setTargetAtTime(enabled ? 1 : 0, now, 0.05);
		this.karaoke.midDirect.gain.setTargetAtTime(1 - a, now, 0.05);
		this.karaoke.midKeep.gain.setTargetAtTime(a, now, 0.05);
		// Karaoke-Zweig nur speisen, solange er gebraucht wird (nach dem Ausblenden abtrennen)
		clearTimeout(this.karaokeTimer);
		const { splitter } = this.karaoke;
		if (enabled) this.preamp?.connect(splitter);
		else
			this.karaokeTimer = window.setTimeout(() => {
				try {
					this.preamp?.disconnect(splitter);
				} catch {}
			}, 500);
	}

	/** Karaoke: Gesang (Stereo-Mitte im Sprachbereich) reduzieren; amount 0–1 */
	setKaraoke(enabled: boolean, amount: number) {
		this.karaokeState = { enabled, amount };
		this.applyKaraoke();
	}

	setEqualizer(settings: EqualizerSettings) {
		this.eq = { ...settings, gains: [...settings.gains] };
		this.applyEqualizer();
	}

	setTransition(mode: TransitionMode, seconds: number, smartAlbum: boolean) {
		this.transition = { mode, seconds: Math.max(0.5, Math.min(20, seconds)), smartAlbum };
	}

	/** Frequenzanalyse ein-/ausschalten (nur nötig, solange Visualisierung/Pulsieren sichtbar ist) */
	setAnalysisActive(active: boolean) {
		if (this.analysisActive === active) return;
		this.analysisActive = active;
		this.tap?.port.postMessage(active);
		this.analysisSwitch?.set(active);
	}

	/** Liest die aktuellen Frequenzdaten für Visualizer und Hintergrund-Pulsieren */
	readFFT(): number[] | null {
		if (this.audio.paused || !this.analysisActive) return null;
		this.fft.read(this.fftBuf);
		return Array.from(this.fftBuf);
	}

	setFFTRange(from: number, to: number) {
		this.fft.setFreqRange(from, to);
	}

	// -----------------------------------------------------------------------
	// Laden, Vorladen, Übergänge
	// -----------------------------------------------------------------------

	private setDeckSource(deck: Deck, path: string) {
		deck.token++;
		deck.path = path;
		deck.triedTranscode = false;
		deck.audio.src = window.amll.music.mediaUrl(path);
		deck.audio.load();
	}

	/** Song sofort laden (manueller Wechsel). Ein bereits vorgeladener Song startet ohne Verzögerung. */
	async load(filePath: string, autoplay = true) {
		await this.ensureGraph();
		this.cancelFade();
		this.finishTransitionNow();
		const old = this.active;
		const next = this.idle;
		if (next.path !== filePath) this.setDeckSource(next, filePath);
		this.upcoming = null;
		this.activeIndex = 1 - this.activeIndex;
		const now = this.ctx!.currentTime;
		next.gain!.gain.cancelScheduledValues(now);
		next.gain!.gain.setValueAtTime(1, now);
		// altes Deck kurz ausblenden statt hart abzuschneiden (vermeidet Knackser)
		if (!old.audio.paused) {
			old.gain!.gain.cancelScheduledValues(now);
			old.gain!.gain.setValueAtTime(old.gain!.gain.value, now);
			old.gain!.gain.linearRampToValueAtTime(0, now + 0.08);
			const token = old.token;
			setTimeout(() => token === old.token && old.reset(), 120);
		} else {
			old.reset();
		}
		old.gain!.gain.setValueAtTime(0, now + 0.1);
		if (next.audio.readyState >= 1) this.emit("loaded");
		if (autoplay) await this.play(false);
		else {
			next.audio.currentTime = 0;
			this.scheduleSuspend();
		}
	}

	/** Nächsten Song im Hintergrund vorladen (für nahtlose Übergänge/Crossfade) */
	setUpcoming(filePath: string | null, sameAlbum = false) {
		if (!filePath) {
			this.upcoming = null;
			return;
		}
		this.upcoming = { path: filePath, sameAlbum };
		if (this.transitioning) return;
		const deck = this.idle;
		if (deck.path === filePath) {
			if (deck.audio.currentTime > 0 && deck.audio.paused) deck.audio.currentTime = 0;
			return;
		}
		this.ensureGraph().then(() => {
			if (this.upcoming?.path !== filePath || this.transitioning) return;
			const idle = this.idle;
			if (idle.path === filePath) return;
			this.setDeckSource(idle, filePath);
		});
	}

	/**
	 * Überwacht das Songende für nahtlose Übergänge/Crossfade. Weit vor dem Ende wird selten geprüft,
	 * erst in den letzten Sekunden alle 20 ms – statt dauerhaft 50× pro Sekunde.
	 */
	private startMonitor() {
		if (this.monitor) return;
		const tick = () => {
			this.checkTransition();
			this.monitor = window.setTimeout(tick, this.nextCheckDelay());
		};
		this.monitor = window.setTimeout(tick, 20);
	}

	private nextCheckDelay() {
		const a = this.active.audio;
		if (a.paused || !Number.isFinite(a.duration) || a.duration <= 0) return 500;
		const lead = this.transition.mode === "crossfade" ? this.transition.seconds : 0;
		const untilCritical = (a.duration - a.currentTime - lead) / (a.playbackRate || 1) - 1.5;
		return untilCritical > 0 ? Math.min(1000, Math.max(20, untilCritical * 1000)) : 20;
	}

	private stopMonitor() {
		clearTimeout(this.monitor);
		this.monitor = 0;
	}

	private checkTransition() {
		if (this.transitioning || !this.upcoming || this.active.audio.paused) return;
		const { mode, seconds, smartAlbum } = this.transition;
		if (mode === "normal") return;
		const a = this.active.audio;
		if (!Number.isFinite(a.duration) || a.duration <= 0) return;
		const next = this.idle;
		if (next.path !== this.upcoming.path || !next.ready) return;
		const remaining = a.duration - a.currentTime;
		const useCrossfade = mode === "crossfade" && !(smartAlbum && this.upcoming.sameAlbum) && a.duration > seconds * 2;
		if (useCrossfade && remaining <= seconds) this.startTransition(remaining);
		else if (!useCrossfade && remaining <= 0.06) this.startTransition(0.015);
	}

	/** Gleichleistungs-Überblendung zum vorgeladenen Deck */
	private startTransition(fadeSeconds: number) {
		if (!this.ctx) return;
		this.transitioning = true;
		const old = this.active;
		const next = this.idle;
		const now = this.ctx.currentTime;
		const steps = 64;
		const fadeIn = new Float32Array(steps);
		const fadeOut = new Float32Array(steps);
		for (let i = 0; i < steps; i++) {
			const x = i / (steps - 1);
			fadeIn[i] = Math.sin((x * Math.PI) / 2);
			fadeOut[i] = Math.cos((x * Math.PI) / 2);
		}
		const dur = Math.max(0.01, fadeSeconds);
		next.gain!.gain.cancelScheduledValues(now);
		old.gain!.gain.cancelScheduledValues(now);
		next.gain!.gain.setValueCurveAtTime(fadeIn, now, dur);
		old.gain!.gain.setValueCurveAtTime(fadeOut, now, dur);
		next.audio.currentTime = 0;
		this.activeIndex = 1 - this.activeIndex;
		this.upcoming = null;
		next.audio.play().catch(() => {});
		this.emit("loaded");
		this.emit("advance");
		const token = old.token;
		setTimeout(() => {
			if (old.token === token) old.reset();
			this.transitioning = false;
			// Während der Überblendung gemeldeten Folgesong jetzt vorladen
			if (this.upcoming) this.setUpcoming(this.upcoming.path, this.upcoming.sameAlbum);
		}, dur * 1000 + 80);
	}

	private finishTransitionNow() {
		if (!this.transitioning) return;
		this.idle.reset();
		this.transitioning = false;
	}

	private async onDeckError(deck: Deck) {
		const err = deck.audio.error;
		if (!deck.path) return;
		const unsupported =
			err && (err.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED || err.code === MediaError.MEDIA_ERR_DECODE);
		if (unsupported && !deck.triedTranscode) {
			deck.triedTranscode = true;
			const token = deck.token;
			try {
				const out = await window.amll.music.transcode(deck.path);
				if (token !== deck.token) return;
				const resumeAt = deck.audio.currentTime;
				const wasActive = deck === this.active;
				deck.audio.src = window.amll.music.mediaUrl(out);
				deck.audio.load();
				if (resumeAt > 0) deck.audio.currentTime = resumeAt;
				if (wasActive) await this.play(false);
				return;
			} catch (e) {
				if (deck === this.active) this.emit("error", String((e as Error)?.message ?? e));
				return;
			}
		}
		if (deck === this.active) this.emit("error", err?.message || `Fehlercode ${err?.code ?? "?"}`);
		else deck.reset(); // Vorladen fehlgeschlagen → normaler Wechsel am Songende
	}

	// -----------------------------------------------------------------------
	// Steuerung
	// -----------------------------------------------------------------------

	/**
	 * Pausiert länger als 5 s → Audio-Kontext anhalten. Sonst berechnet er dauerhaft Stille
	 * (kostet Rechenzeit und hält das Audiogerät wach). play() startet ihn wieder.
	 */
	private scheduleSuspend() {
		clearTimeout(this.suspendTimer);
		this.suspendTimer = window.setTimeout(() => {
			if (this.ctx?.state === "running" && this.paused && !this.transitioning && !this.recordDest) this.ctx.suspend();
		}, 5000);
	}

	/** Sanftes Pausieren/Fortsetzen ein-/ausschalten (Dauer in Millisekunden) */
	setSoftPause(enabled: boolean, ms: number) {
		this.softPause = { enabled, ms: Math.min(3000, Math.max(50, ms)) };
	}

	private cancelFade() {
		clearTimeout(this.fadeTimer);
		this.fadeTimer = 0;
		this.fadingOut = false;
		if (this.fader && this.ctx) {
			const now = this.ctx.currentTime;
			this.fader.gain.cancelScheduledValues(now);
			this.fader.gain.setValueAtTime(1, now);
		}
	}

	/** @param fadeIn beim Fortsetzen nach einer Pause sanft einblenden (nicht beim Songwechsel) */
	async play(fadeIn = true) {
		clearTimeout(this.suspendTimer);
		await this.ensureGraph();
		if (this.ctx?.state === "suspended") await this.ctx.resume();
		const wasFadingOut = this.fadingOut;
		const soft = fadeIn && this.softPause.enabled && (this.active.audio.paused || wasFadingOut);
		clearTimeout(this.fadeTimer);
		this.fadeTimer = 0;
		this.fadingOut = false;
		if (this.fader && this.ctx) {
			const g = this.fader.gain;
			const now = this.ctx.currentTime;
			const from = g.value;
			g.cancelScheduledValues(now);
			if (soft) {
				g.setValueAtTime(wasFadingOut ? from : 0, now);
				g.linearRampToValueAtTime(1, now + this.softPause.ms / 1000);
			} else {
				g.setValueAtTime(1, now);
			}
		}
		// Ausblenden lief noch: das Audio spielt weiter, nur wieder einblenden
		if (wasFadingOut && !this.active.audio.paused) {
			this.emit("play");
			return;
		}
		try {
			await this.active.audio.play();
			this.startMonitor();
		} catch (e) {
			if ((e as Error).name !== "AbortError") console.warn(e);
		}
	}

	pause() {
		this.finishTransitionNow();
		const deck = this.active;
		if (deck.audio.paused || this.fadingOut) return;
		if (!this.softPause.enabled || !this.fader || !this.ctx) {
			this.cancelFade();
			deck.audio.pause();
			return;
		}
		// Sofort als pausiert melden (Knopf reagiert direkt), Ton wird kurz ausgeblendet
		this.fadingOut = true;
		this.emit("pause");
		const g = this.fader.gain;
		const now = this.ctx.currentTime;
		g.cancelScheduledValues(now);
		g.setValueAtTime(g.value, now);
		g.linearRampToValueAtTime(0, now + this.softPause.ms / 1000);
		const token = deck.token;
		this.fadeTimer = window.setTimeout(() => {
			this.fadeTimer = 0;
			if (!this.fadingOut) return;
			this.fadingOut = false;
			if (deck.token === token) deck.audio.pause();
		}, this.softPause.ms + 30);
	}

	togglePlay() {
		if (this.paused) this.play();
		else this.pause();
	}

	stop() {
		this.cancelFade();
		this.scheduleSuspend();
		this.stopMonitor();
		this.upcoming = null;
		this.transitioning = false;
		for (const d of this.decks) d.reset();
	}

	seek(seconds: number) {
		if (!Number.isFinite(seconds)) return;
		this.finishTransitionNow();
		this.active.audio.currentTime = Math.max(0, seconds);
		// nach einem Sprung kurz vor das Ende sofort wieder engmaschig prüfen
		if (this.monitor) {
			this.stopMonitor();
			this.startMonitor();
		}
	}

	get position() {
		return this.active.audio.currentTime || 0;
	}

	get duration() {
		const d = this.active.audio.duration;
		return Number.isFinite(d) ? d : 0;
	}

	get paused() {
		return this.active.audio.paused || this.fadingOut;
	}

	get hasSource() {
		return !!this.active.path;
	}

	/** Audio-Stream für das Aufnahme-Panel (Video mit Ton aufnehmen) */
	async getRecordingStream(): Promise<MediaStream | undefined> {
		await this.ensureGraph();
		if (!this.ctx || !this.master) return undefined;
		if (!this.recordDest) {
			this.recordDest = this.ctx.createMediaStreamDestination();
			this.master.connect(this.recordDest);
		}
		return this.recordDest.stream;
	}

	setVolume(v: number) {
		this.volume = Math.min(1, Math.max(0, v));
		if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
		this.emit("volume", this.volume);
	}

	getVolume() {
		return this.volume;
	}

	async setOutputDevice(deviceId: string) {
		this.sinkId = deviceId;
		if (this.ctx) await this.applySink();
	}

	private async applySink() {
		const ctx = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
		try {
			await ctx.setSinkId?.(this.sinkId || "");
		} catch (e) {
			console.warn("Ausgabegerät konnte nicht gesetzt werden", e);
		}
	}

	/** Für Tests/Diagnose */
	debugState() {
		return {
			active: this.activeIndex,
			decks: this.decks.map((d) => ({ path: d.path, t: d.audio.currentTime, paused: d.audio.paused, gain: d.gain?.gain.value })),
			upcoming: this.upcoming,
			transition: this.transition,
			eq: this.eq,
			karaoke: this.karaokeState,
		};
	}
}

export const audioEngine = new AudioEngine();
