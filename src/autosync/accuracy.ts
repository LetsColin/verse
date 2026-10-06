import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { db } from "../db.ts";
import { appStore as store } from "../store.ts";
import { type Accuracy, aggregate, compareWords, describe, isWordSynced, type ParsedTtml, parseTtmlWords } from "./accuracy-core.ts";
import { asSettingsAtom, DEFAULT_SETTINGS, runSongs, say } from "./state.ts";

/**
 * Genauigkeits-Test: Songs der Bibliothek, zu denen es in der AMLL-Datenbank Wort-für-Wort-Lyrics von Menschen gibt,
 * werden mit Auto-Sync neu erzeugt (an einer Kopie) und Wort für Wort mit der Referenz verglichen.
 */

const opts = { getOnInit: true } as const;
/** Genauigkeits-Test auf der Auto-Sync-Seite anzeigen */
export const asAccuracyToolAtom = atomWithStorage("verse.autosync.accuracyTool", true, undefined, opts);

export interface AccCandidate {
	id: string;
	name: string;
	artist: string;
	filePath: string;
	duration: number;
	/** Datei in der Lyrics-Datenbank */
	ref: string;
	author?: string;
	words: number;
}
export type AccStatus = "wartet" | "läuft" | "fertig" | "Fehler";
export interface AccSongResult {
	id: string;
	name: string;
	artist: string;
	status: AccStatus;
	acc?: Accuracy;
	error?: string;
}
export interface AccRun {
	time: number;
	/** Einstellungen von damals (zum Vergleichen) */
	label: string;
	songs: AccSongResult[];
	total: Accuracy | null;
}

export const accCandidatesAtom = atom<AccCandidate[] | null>(null);
export const accBusyAtom = atom<"" | "search" | "run">("");
export const accNoteAtom = atom("");
/** Läuft gerade / zuletzt: Ergebnis je Song */
export const accCurrentAtom = atom<AccRun | null>(null);
export const accHistoryAtom = atomWithStorage<AccRun[]>("verse.autosync.accuracyHistory", [], undefined, opts);

/** Kurze Beschreibung der Einstellungen, damit Läufe vergleichbar sind */
export function settingsLabel(): string {
	const c = { ...DEFAULT_SETTINGS, ...store.get(asSettingsAtom) };
	const sep = c.separate ? (/roformer/i.test(c.sep_model) ? "BS-RoFormer" : /htdemucs/i.test(c.sep_model) ? "Demucs" : c.sep_model) : "ohne Trennung";
	return [
		c.model,
		sep + (c.sep_fast ? " (schnell)" : ""),
		c.lang.replace(/ \(.*\)/, ""),
		c.online ? "Online-Text" : "ohne Online-Text",
		c.crosscheck ? "Gegenprobe" : "ohne Gegenprobe",
		c.offset ? `Versatz ${c.offset} ms` : "",
	]
		.filter(Boolean)
		.join(" · ");
}

const refCache = new Map<string, ParsedTtml | null>();
async function loadRef(file: string): Promise<ParsedTtml | null> {
	if (refCache.has(file)) return refCache.get(file) ?? null;
	const raw = await window.amll.ttmldb.get(file);
	const parsed = raw ? parseTtmlWords(raw) : null;
	const ok = parsed && isWordSynced(parsed) ? parsed : null;
	refCache.set(file, ok);
	return ok;
}

/** Songs der Bibliothek mit Referenz in der Datenbank suchen */
export async function findCandidates() {
	if (store.get(accBusyAtom)) return;
	store.set(accBusyAtom, "search");
	store.set(accCandidatesAtom, null);
	try {
		store.set(accNoteAtom, "Lyrics-Datenbank wird geprüft …");
		if ((await window.amll.ttmldb.count()) === 0) {
			store.set(accNoteAtom, "Lyrics-Datenbank wird heruntergeladen (einmalig, dauert etwas) …");
			const r = await window.amll.ttmldb.sync();
			if (r.status === "Failed") throw new Error(`Lyrics-Datenbank konnte nicht geladen werden${r.error ? `: ${r.error}` : ""}`);
		}
		store.set(accNoteAtom, "Songs werden verglichen …");
		const songs = await db.songs.toArray();
		const byId = new Map(songs.map((s) => [s.id, s]));
		const matches = await window.amll.ttmldb.match(songs.map((s) => ({ id: s.id, title: s.songName, artist: s.songArtists })));
		const out: AccCandidate[] = [];
		for (const m of matches) {
			const s = byId.get(m.id);
			if (!s?.filePath || !(await window.amll.fs.exists(s.filePath))) continue;
			const ref = await loadRef(m.file);
			if (!ref) continue; // Referenz nur Zeile für Zeile → taugt nicht zum Messen
			out.push({ id: s.id, name: s.songName, artist: s.songArtists, filePath: s.filePath, duration: s.duration, ref: m.file, author: m.author, words: ref.words.length });
		}
		out.sort((a, b) => a.duration - b.duration);
		store.set(accCandidatesAtom, out);
		store.set(
			accNoteAtom,
			out.length
				? `${out.length} Songs mit Wort-für-Wort-Referenz gefunden.`
				: matches.length
					? `${matches.length} Songs haben Lyrics in der Datenbank, aber nur Zeile für Zeile – dafür kann man die Wortgenauigkeit nicht messen.`
					: "Keiner deiner Songs hat Lyrics in der AMLL-Datenbank (bei unveröffentlichten Leaks normal). Sobald ein veröffentlichter Song in der Bibliothek ist, geht es.",
		);
	} catch (e) {
		store.set(accNoteAtom, `Fehler: ${String((e as Error)?.message ?? e)}`);
	} finally {
		store.set(accBusyAtom, "");
	}
}

/** Test mit den gewählten Songs: Auto-Sync wie eingestellt, Ergebnis gegen die Referenz */
export async function runAccuracy(selected: AccCandidate[]) {
	if (store.get(accBusyAtom) || !selected.length) return;
	store.set(accBusyAtom, "run");
	const run: AccRun = {
		time: Date.now(),
		label: settingsLabel(),
		songs: selected.map((c) => ({ id: c.id, name: c.name, artist: c.artist, status: "wartet" as AccStatus })),
		total: null,
	};
	const publish = () => store.set(accCurrentAtom, { ...run, songs: run.songs.map((s) => ({ ...s })) });
	publish();
	try {
		store.set(accNoteAtom, "Kopien werden angelegt …");
		const byCopy = new Map<string, AccCandidate>();
		const overrides: Record<string, [string, string]> = {};
		for (const c of selected) {
			const copy = await window.amll.autosync.accuracyCopy(c.filePath, c.id);
			byCopy.set(copy, c);
			overrides[copy] = [c.name, c.artist];
		}
		const norm = (p: string) => p.replace(/\//g, "\\").toLowerCase();
		const find = (file: string) => [...byCopy.entries()].find(([k]) => norm(k) === norm(file))?.[1];
		const setSong = (id: string, patch: Partial<AccSongResult>) => {
			run.songs = run.songs.map((s) => (s.id === id ? { ...s, ...patch } : s));
			publish();
		};
		store.set(accNoteAtom, "Auto-Sync läuft …");
		say(`\n— Genauigkeits-Test: ${selected.length} Songs, ${run.label} —\n`);
		const pending = new Set(selected.map((c) => c.id));
		const comparisons: Promise<void>[] = [];
		run.songs = run.songs.map((s, i) => (i === 0 ? { ...s, status: "läuft" } : s));
		publish();
		await runSongs([...byCopy.keys()], overrides, (file, ttmlPath) => {
			const c = find(file);
			if (!c) return;
			pending.delete(c.id);
			comparisons.push(
				(async () => {
					try {
						const ours = parseTtmlWords(await window.amll.fs.readText(ttmlPath));
						const ref = await loadRef(c.ref);
						if (!ref) throw new Error("Referenz fehlt");
						if (!ours.words.length) throw new Error("Keine Wörter erzeugt");
						const acc = compareWords(ref, ours);
						setSong(c.id, { status: "fertig", acc });
						say(`  Genauigkeit „${c.name}“: Note ${acc.score}/100\n`);
					} catch (e) {
						setSong(c.id, { status: "Fehler", error: String((e as Error)?.message ?? e) });
					}
				})(),
			);
		});
		await Promise.all(comparisons);
		// Songs, für die nichts kam
		for (const id of pending) setSong(id, { status: "Fehler", error: "Auto-Sync hat nichts erzeugt (Details im Protokoll)" });
		const done = run.songs.filter((s) => s.acc);
		run.total = aggregate(done.map((s) => s.acc as Accuracy));
		publish();
		if (run.total) {
			store.set(accHistoryAtom, [{ ...run, songs: run.songs.map((s) => ({ ...s })) }, ...store.get(accHistoryAtom)].slice(0, 15));
			say(`— Genauigkeits-Test fertig: Gesamtnote ${run.total.score}/100 —\n`);
		}
		store.set(accNoteAtom, run.total ? "Fertig." : "Kein Song konnte verglichen werden.");
	} catch (e) {
		store.set(accNoteAtom, `Fehler: ${String((e as Error)?.message ?? e)}`);
	} finally {
		store.set(accBusyAtom, "");
	}
}

/** Text zum Kopieren: Einstellungen, Gesamtergebnis und je Song */
export function reportText(run: AccRun): string {
	const lines = [`Genauigkeits-Test ${new Date(run.time).toLocaleString("de-DE")}`, `Einstellungen: ${run.label}`, ""];
	if (run.total) lines.push("GESAMT", describe(run.total), "");
	for (const s of run.songs) {
		lines.push(`${s.name} – ${s.artist}: ${s.acc ? "" : s.error || s.status}`);
		if (s.acc) lines.push(describe(s.acc), "");
	}
	return lines.join("\n").trim();
}

export const clearAccuracyCopies = () => window.amll.autosync.accuracyClear();
