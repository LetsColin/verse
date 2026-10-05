import classNames from "classnames";
import { useAtom, useAtomValue } from "jotai";
import { type FC, useMemo, useState } from "react";
import { asBusyAtom, asDoneIdsAtom, asJobsAtom, type ASJob, cancelAutoSync, clearFinished, queueAutoSync, removeJob } from "./autosync.ts";
import { downloadedAtom } from "./downloads.ts";
import { autoSyncPrefsAtom } from "./features.ts";
import { haptic } from "./haptics.ts";
import { Icon } from "./icons.tsx";
import { Cover } from "./parts.tsx";
import { currentSongAtom } from "./player.ts";
import { connectionAtom, libraryAtom } from "./store.ts";
import { Group, PageHeader, Row, Segment, Switch } from "./ui.tsx";

const LANGS = [
	["en-US", "Englisch"],
	["de-DE", "Deutsch"],
] as const;

const JobRow: FC<{ job: ASJob }> = ({ job }) => {
	const [open, setOpen] = useState(false);
	return (
		<div className={classNames("m-as-job", job.status)} onClick={() => setOpen((o) => !o)}>
			<Cover song={job.song} size={44} radius={8} />
			<div className="m-as-job-main">
				<div className="m-song-title">{job.song.name}</div>
				<div className="m-song-sub">
					{job.status === "done" && job.quality !== undefined ? (
						<>
							<span className={classNames("m-as-q", job.quality >= 60 ? "good" : job.quality >= 35 ? "ok" : "low")}>{job.quality}</span>
							{job.mode === "speech" ? "Wort für Wort" : "geschätzt"}
							{job.seconds ? ` · ${Math.round(job.seconds)} s` : ""}
						</>
					) : job.status === "error" ? (
						<span className="m-as-err">{job.error}</span>
					) : (
						job.phase
					)}
				</div>
				{job.status === "run" && (
					<div className="m-progress thin">
						<div style={{ width: `${Math.round(job.frac * 100)}%` }} />
					</div>
				)}
				{open && job.note && <div className="m-as-note">{job.note}</div>}
			</div>
			{job.status === "run" ? (
				<span className="m-spinner" />
			) : (
				<button
					type="button"
					className="m-icon-btn"
					aria-label="Entfernen"
					onClick={(e) => {
						e.stopPropagation();
						haptic("light");
						removeJob(job.key);
					}}
				>
					<Icon name="close" size={16} />
				</button>
			)}
		</div>
	);
};

/** Auto-Sync auf dem iPhone: Lyrics Wort für Wort erzeugen (Spracherkennung auf dem Apple-Chip) */
export const AutoSyncView: FC = () => {
	const jobs = useAtomValue(asJobsAtom);
	const busy = useAtomValue(asBusyAtom);
	const lib = useAtomValue(libraryAtom);
	const done = useAtomValue(asDoneIdsAtom);
	const downloaded = useAtomValue(downloadedAtom);
	const conn = useAtomValue(connectionAtom);
	const [prefs, setPrefs] = useAtom(autoSyncPrefsAtom);
	const set = (p: Partial<typeof prefs>) => setPrefs({ ...prefs, ...p });
	const [text, setText] = useState("");
	const playing = useAtomValue(currentSongAtom);

	const missing = useMemo(() => (lib?.songs ?? []).filter((s) => !s.lyric && !done.has(s.id)), [lib, done]);
	// ohne PC-Verbindung gehen nur heruntergeladene Songs
	const available = conn === "online" ? missing : missing.filter((s) => downloaded.has(s.id));
	const finished = jobs.some((j) => j.status !== "run" && j.status !== "wait");
	const current = jobs.find((j) => j.status === "run");

	return (
		<>
			<PageHeader title="Auto-Sync" back />
			<div className="m-card m-as-intro">
				<div className="m-as-intro-icon">
					<Icon name="sparkles" size={22} />
				</div>
				<p>
					Erzeugt <b>Wort-für-Wort-Lyrics direkt auf dem iPhone</b>: Die Spracherkennung von iOS hört den Gesang ab (auf dem Apple-Chip),
					Verse ordnet die Wörter dem Songtext zu. Nicht so genau wie Auto-Sync am PC, aber ohne PC.
				</p>
			</div>

			{current && (
				<div className="m-card m-as-now">
					<div className="m-as-now-head">
						<Cover song={current.song} size={56} radius={10} />
						<div style={{ minWidth: 0, flex: 1 }}>
							<div className="m-song-title">{current.song.name}</div>
							<div className="m-song-sub">{current.phase}</div>
						</div>
						<b className="m-as-pct">{Math.round(current.frac * 100)} %</b>
					</div>
					<div className="m-progress">
						<div style={{ width: `${Math.round(current.frac * 100)}%` }} />
					</div>
					<p className="m-muted small">Verse bitte geöffnet lassen, bis der Song fertig ist.</p>
				</div>
			)}

			<div className="m-as-actions">
				<button
					type="button"
					className="m-btn primary wide"
					disabled={!available.length}
					onClick={() => {
						haptic("light");
						queueAutoSync(available.slice(0, 25));
					}}
				>
					<Icon name="sparkles" size={17} />
					{available.length ? `Songs ohne Lyrics (${Math.min(25, available.length)}${available.length > 25 ? ` von ${available.length}` : ""})` : "Alle Songs haben Lyrics"}
				</button>
				{busy && (
					<button type="button" className="m-btn danger wide" onClick={cancelAutoSync}>
						<Icon name="close" size={17} />
						Anhalten
					</button>
				)}
			</div>
			<p className="m-muted small m-as-hint">Einzelne Songs: im Song-Menü (•••) auf „Lyrics erzeugen (Auto-Sync)“ tippen.</p>

			{jobs.length > 0 && (
				<Group title="Warteschlange" footer={
						finished ? (
							<button type="button" className="m-as-clear" onClick={clearFinished}>
								Erledigte entfernen
							</button>
						) : undefined
					}>
					{jobs.map((j) => (
						<JobRow key={j.key} job={j} />
					))}
				</Group>
			)}

			<Group title="Sprache des Gesangs">
				<div className="m-grow">
					<Segment value={prefs.lang} options={LANGS} onChange={(lang) => set({ lang })} />
				</div>
			</Group>
			<Group
				title="Einstellungen"
				footer="„Nur auf dem iPhone“: Die Erkennung läuft auf dem Apple-Chip, nichts verlässt das Handy. Klappt das für die Sprache nicht, in den iPhone-Einstellungen unter Allgemein → Tastaturen → Diktieren die Sprache laden – oder den Schalter ausschalten (dann hilft der Apple-Server)."
			>
				<Row icon="phone" color="indigo" label="Nur auf dem iPhone erkennen" sub="Apple-Chip, ohne Internet" right={<Switch checked={prefs.onDeviceOnly} onChange={(onDeviceOnly) => set({ onDeviceOnly })} />} />
				<Row icon="search" color="blue" label="Songtext online suchen" sub="LRCLIB, wenn der Song noch keine Lyrics hat" right={<Switch checked={prefs.online} onChange={(online) => set({ online })} />} />
				<Row icon="laptop" color="green" label="An Verse am PC senden" sub="Lyrics landen auch am PC beim Song" right={<Switch checked={prefs.sendToPc} onChange={(sendToPc) => set({ sendToPc })} />} />
			</Group>

			<Group title="Eigener Songtext" footer="Für einen Leak ohne Songtext im Netz: Song abspielen, Text hier einfügen und starten.">
				<div className="m-grow m-as-text">
					<textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Songtext hier einfügen (jede Songzeile in eine eigene Zeile) …" rows={5} />
				</div>
				{text.trim() && playing && (
					<Row
						icon="sparkles"
						color="purple"
						label="Mit diesem Text starten"
						sub={`Für „${playing.name}“ (läuft gerade)`}
						onClick={() => {
							queueAutoSync([playing], { lyricsText: text });
							setText("");
						}}
						chevron
					/>
				)}
			</Group>
			<div className="m-footer-space" />
		</>
	);
};
