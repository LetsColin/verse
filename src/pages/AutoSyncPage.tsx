import {
	Badge,
	Box,
	Button,
	Callout,
	Card,
	Dialog,
	DropdownMenu,
	Flex,
	Grid,
	Heading,
	IconButton,
	Select,
	Spinner,
	Switch,
	Table,
	Text,
	TextArea,
	TextField,
	Tooltip,
} from "@radix-ui/themes";
import {
	CheckCircledIcon,
	ChevronDownIcon,
	Cross2Icon,
	CrossCircledIcon,
	ExclamationTriangleIcon,
	FileTextIcon,
	InfoCircledIcon,
	MagicWandIcon,
	PlayIcon,
	PlusIcon,
	ReloadIcon,
	StopIcon,
	TrashIcon,
} from "@radix-ui/react-icons";
import classNames from "classnames";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { type CSSProperties, type FC, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { PageContainer } from "../components/LibraryParts.tsx";
import { db } from "../db.ts";
import {
	type AutoSyncSettings,
	addLibrarySongs,
	addPaths,
	asExistsAskAtom,
	asFilesAtom,
	asFileStateAtom,
	asGpuAtom,
	asGpuSetupAtom,
	asHardwareAtom,
	asInfoAtom,
	asLastOutDirAtom,
	asLogAtom,
	asModelsLoadedAtom,
	asOverridesAtom,
	asResumeAtom,
	asRunAtom,
	asSelectedAtom,
	asSettingsAtom,
	asSetupLineAtom,
	asSummaryAtom,
	asTextAtom,
	asWorkerAtom,
	cacheSize,
	cancel,
	classify,
	clearCache,
	clearList,
	clearLog,
	connect,
	DEFAULT_SETTINGS,
	detectGpu,
	type ExistsMode,
	lineTime,
	loadTextFile,
	openLogDir,
	openOutDir,
	playAt,
	refreshGpu,
	releaseModels,
	removeFile,
	restartWorker,
	resume,
	selectFile,
	setOverride,
	setupGpu,
	start,
	type SongResult,
} from "../autosync/state.ts";
import { AccuracyCard } from "../autosync/AccuracyCard.tsx";
import "../autosync/autosync.css";

const AUDIO_EXT = ["mp3", "flac", "wav", "m4a", "ogg", "opus", "aac"];
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
const dirOf = (p: string) => p.split(/[\\/]/).slice(0, -1).join("\\");

/** Wortgenaue Lyrics-Formate (die brauchen kein Auto-Sync mehr) */
const WORD_SYNCED = new Set(["ttml", "yrc", "qrc", "lys", "eslrc"]);

function useSetting<K extends keyof AutoSyncSettings>(key: K): [AutoSyncSettings[K], (v: AutoSyncSettings[K]) => void] {
	const [s, set] = useAtom(asSettingsAtom);
	const merged = { ...DEFAULT_SETTINGS, ...s };
	return [merged[key], (v) => set({ ...merged, [key]: v })];
}

/** Kleines „i“ mit Erklärung beim Darüberfahren */
const Hint: FC<{ text: string }> = ({ text }) => (
	<Tooltip content={<span style={{ whiteSpace: "pre-line" }}>{text}</span>}>
		<InfoCircledIcon className="as-hint" />
	</Tooltip>
);

const Field: FC<{ label: string; hint?: string; children: ReactNode }> = ({ label, hint, children }) => (
	<label className="as-field">
		<span className="as-field-label">
			{label}
			{hint && <Hint text={hint} />}
		</span>
		{children}
	</label>
);

function Choice<T extends string>({ value, options, onChange, width }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; width?: string }) {
	return (
		<Select.Root value={value} onValueChange={(v) => onChange(v as T)}>
			<Select.Trigger style={{ width: width ?? "100%" }} />
			<Select.Content position="popper">
				{options.map((o) => (
					<Select.Item key={o.value} value={o.value}>
						{o.label}
					</Select.Item>
				))}
			</Select.Content>
		</Select.Root>
	);
}

const Toggle: FC<{ k: keyof AutoSyncSettings; label: string; hint: string }> = ({ k, label, hint }) => {
	const [v, set] = useSetting(k);
	return (
		<label className="as-toggle">
			<Switch size="1" checked={!!v} onCheckedChange={(c) => set(c as never)} />
			<span>{label}</span>
			<Hint text={hint} />
		</label>
	);
};

// ---------------------------------------------------------------------------
// Startzustand des Python-Prozesses
// ---------------------------------------------------------------------------

const WorkerBanner: FC = () => {
	const worker = useAtomValue(asWorkerAtom);
	const setup = useAtomValue(asSetupLineAtom);
	const info = useAtomValue(asInfoAtom);
	if (worker.state === "ready" && info) return null;
	if (worker.state === "starting" || (worker.state === "ready" && !info))
		return (
			<Callout.Root color="gray" mb="3">
				<Callout.Icon>
					<Spinner />
				</Callout.Icon>
				<Callout.Text>
					Auto-Sync startet {worker.kind === "gpu" ? "(Grafikkarte)" : "(beim ersten Mal werden Pakete geladen, 1–2 Minuten)"} …
					{setup && <span className="as-setup-line">{setup}</span>}
				</Callout.Text>
			</Callout.Root>
		);
	if (worker.state === "missing")
		return (
			<Callout.Root color="orange" mb="3">
				<Callout.Icon>
					<ExclamationTriangleIcon />
				</Callout.Icon>
				<Callout.Text>
					<b>uv fehlt.</b> Auto-Sync braucht uv, um Python und die Pakete zu verwalten. So installierst du es (einmalig):
					<br />
					1. Windows-Taste drücken, „PowerShell“ eingeben und öffnen.
					<br />
					2. Diesen Befehl einfügen und Enter drücken: <code>winget install astral-sh.uv</code>
					<br />
					3. Danach hier auf „Erneut prüfen“ klicken.
				</Callout.Text>
				<Box>
					<Button size="1" variant="soft" onClick={() => connect()}>
						Erneut prüfen
					</Button>
				</Box>
			</Callout.Root>
		);
	if (worker.state === "error")
		return (
			<Callout.Root color="red" mb="3">
				<Callout.Icon>
					<CrossCircledIcon />
				</Callout.Icon>
				<Callout.Text>Der Auto-Sync-Prozess wurde beendet{worker.error ? `: ${worker.error}` : ""}.</Callout.Text>
				<Box>
					<Button size="1" variant="soft" onClick={() => restartWorker()}>
						<ReloadIcon /> Neu starten
					</Button>
				</Box>
			</Callout.Root>
		);
	return (
		<Callout.Root color="gray" mb="3">
			<Callout.Icon>
				<Spinner />
			</Callout.Icon>
			<Callout.Text>Auto-Sync wird verbunden …</Callout.Text>
		</Callout.Root>
	);
};

// ---------------------------------------------------------------------------
// Songs: Ablegen, Liste, Titel/Interpret
// ---------------------------------------------------------------------------

const DropArea: FC = () => {
	const [over, setOver] = useState(false);
	const running = useAtomValue(asRunAtom).running;
	const addFromLibrary = async (kind: "none" | "notWord") => {
		const songs = await db.songs
			.filter((s) => (kind === "none" ? !s.lyric || s.lyricFormat === "none" : !s.lyric || !WORD_SYNCED.has((s.lyricFormat || "").toLowerCase())))
			.toArray();
		await addLibrarySongs(songs);
	};
	return (
		<div
			className={classNames("as-drop", over && "over")}
			onDragOver={(e) => {
				e.preventDefault();
				setOver(true);
			}}
			onDragLeave={() => setOver(false)}
			onDrop={async (e) => {
				e.preventDefault();
				setOver(false);
				const paths = [...e.dataTransfer.files].map((f) => window.amll.getPathForFile(f)).filter(Boolean);
				const txt = paths.filter((p) => p.toLowerCase().endsWith(".txt"));
				if (txt[0]) await loadTextFile(txt[0]);
				await addPaths(paths.filter((p) => !p.toLowerCase().endsWith(".txt")));
			}}
		>
			<div className="as-drop-icon">
				<MagicWandIcon width={26} height={26} />
			</div>
			<Text size="4" weight="bold">
				Songs oder Ordner hier ablegen
			</Text>
			<Text size="2" color="gray">
				Aus dem Explorer hierher ziehen – eine .txt mit dem Songtext landet im Textfeld.
			</Text>
			<Flex gap="2" mt="3" wrap="wrap" justify="center">
				<Button
					variant="soft"
					disabled={running}
					onClick={async () =>
						addPaths(
							await window.amll.dialog.openFiles({
								title: "Songs auswählen",
								filters: [{ name: "Audio", extensions: AUDIO_EXT }],
							}),
						)
					}
				>
					<PlusIcon /> Dateien
				</Button>
				<Button
					variant="soft"
					disabled={running}
					onClick={async () => {
						const dir = await window.amll.dialog.openFolder("Ordner mit Songs auswählen");
						if (dir) await addPaths([dir]);
					}}
				>
					<PlusIcon /> Ordner
				</Button>
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						<Button variant="soft" disabled={running}>
							Aus Verse <ChevronDownIcon />
						</Button>
					</DropdownMenu.Trigger>
					<DropdownMenu.Content>
						<DropdownMenu.Item onClick={() => addFromLibrary("none")}>Alle Songs ohne Lyrics</DropdownMenu.Item>
						<DropdownMenu.Item onClick={() => addFromLibrary("notWord")}>Alle Songs ohne Wort-für-Wort-Lyrics</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</Flex>
		</div>
	);
};

const StatusChip: FC<{ file: string }> = ({ file }) => {
	const st = useAtomValue(asFileStateAtom)[file];
	const run = useAtomValue(asRunAtom);
	if (run.running && run.file === file)
		return (
			<Badge color="crimson" variant="soft">
				<Spinner size="1" /> {Math.round(run.songFrac * 100)} %
			</Badge>
		);
	if (!st?.status) return null;
	if (st.status === "fertig")
		return (
			<Badge color={st.score != null && st.score < 70 ? "orange" : "green"} variant="soft">
				<CheckCircledIcon /> {st.score != null ? `${st.score}/100` : "fertig"}
			</Badge>
		);
	return (
		<Badge color={st.status === "übersprungen" ? "gray" : "red"} variant="soft">
			{st.status}
		</Badge>
	);
};

const SongList: FC = () => {
	const files = useAtomValue(asFilesAtom);
	const [selected] = useAtom(asSelectedAtom);
	const running = useAtomValue(asRunAtom).running;
	return (
		<Card className="as-card">
			<Flex align="center" justify="between" mb="2">
				<Heading size="3">
					Songs <Text color="gray">({files.length})</Text>
				</Heading>
				<Button size="1" variant="ghost" color="gray" disabled={running || !files.length} onClick={clearList}>
					Liste leeren
				</Button>
			</Flex>
			{files.length === 0 ? (
				<Text as="p" size="2" color="gray" className="as-empty">
					Noch keine Songs. Oben ablegen oder auswählen.
				</Text>
			) : (
				<div className="as-list">
					{files.map((f) => (
						<div key={f} className={classNames("as-row", selected === f && "selected")} onClick={() => selectFile(f)}>
							<FileTextIcon className="as-row-icon" />
							<div className="as-row-meta">
								<div className="as-row-name">{base(f)}</div>
								<div className="as-row-dir">{dirOf(f)}</div>
							</div>
							<StatusChip file={f} />
							<IconButton
								size="1"
								variant="ghost"
								color="gray"
								aria-label="Entfernen"
								onClick={(e) => {
									e.stopPropagation();
									removeFile(f);
								}}
							>
								<Cross2Icon />
							</IconButton>
						</div>
					))}
				</div>
			)}
			<MetaEditor />
		</Card>
	);
};

/** Titel/Interpret des ausgewählten Songs (für die Online-Suche und die TTML) */
const MetaEditor: FC = () => {
	const file = useAtomValue(asSelectedAtom);
	const overrides = useAtomValue(asOverridesAtom);
	const o = file ? overrides[file] : undefined;
	return (
		<Grid columns="2" gap="3" mt="3">
			<Field label="Titel" hint="Titel für die Online-Suche und die TTML. Vorausgefüllt aus Verse bzw. den Tags (sonst aus dem Dateinamen).">
				<TextField.Root
					disabled={!file}
					placeholder={file ? "" : "Song in der Liste anklicken"}
					value={o?.[0] ?? ""}
					onChange={(e) => file && setOverride(file, e.target.value, o?.[1] ?? "")}
				/>
			</Field>
			<Field label="Interpret" hint="Interpret für die Online-Suche und die TTML.">
				<TextField.Root disabled={!file} value={o?.[1] ?? ""} onChange={(e) => file && setOverride(file, o?.[0] ?? "", e.target.value)} />
			</Field>
		</Grid>
	);
};

const LyricsBox: FC = () => {
	const [text, setText] = useAtom(asTextAtom);
	const files = useAtomValue(asFilesAtom);
	return (
		<Card className="as-card">
			<Flex align="center" justify="between" mb="1">
				<Heading size="3">Songtext (optional)</Heading>
				<Button
					size="1"
					variant="ghost"
					color="gray"
					onClick={async () => {
						const [f] = await window.amll.dialog.openFiles({ multiple: false, filters: [{ name: "Text", extensions: ["txt", "lrc"] }] });
						if (f) await loadTextFile(f);
					}}
				>
					Aus Datei …
				</Button>
			</Flex>
			<Text as="p" size="1" color="gray" mb="2">
				Nur bei einem Song: wird genau so übernommen. Sonst wird abgehört und mit gespeichertem bzw. online gefundenem Text korrigiert.
				{files.length > 1 && text.trim() ? " – Bei mehreren Songs wird der Text ignoriert." : ""}
			</Text>
			<TextArea
				className="as-lyrics"
				value={text}
				onChange={(e) => setText(e.target.value)}
				placeholder="Songtext hier einfügen (oder eine .txt oben ablegen)"
				onDragOver={(e) => e.preventDefault()}
				onDrop={async (e) => {
					e.preventDefault();
					const p = [...e.dataTransfer.files].map((f) => window.amll.getPathForFile(f)).find(Boolean);
					if (p) await loadTextFile(p);
				}}
			/>
		</Card>
	);
};

// ---------------------------------------------------------------------------
// Einstellungen
// ---------------------------------------------------------------------------

const LANG_HINT = 'Sprache des Gesangs. "Auto" erkennt sie selbst (auch gemischte Songs, etwas langsamer).';

const SettingsCard: FC = () => {
	const info = useAtomValue(asInfoAtom);
	const [model, setModel] = useSetting("model");
	const [lang, setLang] = useSetting("lang");
	const [offset, setOffset] = useSetting("offset");
	const [sepModel, setSepModel] = useSetting("sep_model");
	const [exists, setExists] = useSetting("exists");
	const [device, setDevice] = useSetting("device");
	const [keep, setKeep] = useSetting("keep_minutes");
	const separate = useSetting("separate")[0];
	const running = useAtomValue(asRunAtom).running;
	const models = info?.models ?? [DEFAULT_SETTINGS.model];
	const langs = info?.langs ?? [DEFAULT_SETTINGS.lang];
	const seps = info?.seps ?? [[DEFAULT_SETTINGS.sep_model, "BS-RoFormer (sehr sauber)"]];
	useEffect(() => {
		refreshGpu();
	}, [device]);
	return (
		<Card className="as-card">
			<Heading size="3" mb="3">
				Einstellungen
			</Heading>
			<Grid columns={{ initial: "1", sm: "2" }} gap="3">
				<Field
					label="Erkennung"
					hint={
						"Spracherkennung.\nWhisper large-v3-turbo: Standard, schnell.\nWhisper large-v3: genauer, aber langsamer.\nWhisper small/medium: schneller, ungenauer.\n\nQwen3-ASR 0.6B / 1.7B: für Gesang und Songs mit Musik optimiert. Braucht ca. 2 bzw. 5 GB Grafikspeicher (ohne passende Grafikkarte läuft es auf dem Prozessor: 0.6B etwa so schnell wie Whisper, 1.7B deutlich langsamer)."
					}
				>
					<Choice value={model} onChange={setModel} options={models.map((m) => ({ value: m, label: m }))} />
				</Field>
				<Field label="Sprache" hint={LANG_HINT}>
					<Choice value={lang} onChange={setLang} options={langs.map((l) => ({ value: l, label: l }))} />
				</Field>
				<Field
					label="Gesang trennen mit"
					hint={
						'Modell für das Trennen von Gesang und Beat (nur wenn "Gesang trennen" an ist).\nDemucs fein: etwas genauer, mit Grafikkarte ca. 20–30 s pro Song.\nDemucs schnell: ca. 7 s pro Song.\nBS-RoFormer: sehr saubere Gesangsspur, aber langsamer.'
					}
				>
					<Choice value={sepModel} onChange={setSepModel} options={seps.map(([k, l]) => ({ value: k, label: l }))} />
				</Field>
				<Field
					label="Vorhandene TTML"
					hint={'Was passiert, wenn neben dem Song schon eine .ttml liegt: nachfragen, neue Datei "Song (2).ttml" anlegen, überschreiben oder den Song überspringen.'}
				>
					<Choice<ExistsMode>
						value={exists}
						onChange={setExists}
						options={(["nachfragen", "umbenennen", "überschreiben", "überspringen"] as ExistsMode[]).map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))}
					/>
				</Field>
				<Field label="Versatz (ms)" hint="Alle Zeiten verschieben. > 0 = Text erscheint später. Ein neuer Lauf nur mit anderem Versatz dauert dank Zwischenspeicher nur Sekunden.">
					<TextField.Root
						type="number"
						step={50}
						min={-2000}
						max={2000}
						value={String(offset)}
						onChange={(e) => setOffset(Math.max(-2000, Math.min(2000, Number.parseInt(e.target.value || "0", 10) || 0)))}
					>
						<TextField.Slot side="right">
							<Text size="1" color="gray">
								&gt; 0 = später
							</Text>
						</TextField.Slot>
					</TextField.Root>
				</Field>
				<Field
					label="Rechnen auf"
					hint={
						"Automatisch: Grafikkarte, wenn eingerichtet und nutzbar, sonst Prozessor.\nGrafikkarte: Trennen, Klanganalyse und Qwen3-ASR auf der Grafikkarte (viel schneller). Whisper nutzt die Grafikkarte nur bei Nvidia.\nProzessor: alles auf dem Prozessor (langsamer, funktioniert immer)."
					}
				>
					<Choice<"auto" | "gpu" | "cpu">
						value={device}
						onChange={setDevice}
						options={[
							{ value: "auto", label: "Automatisch" },
							{ value: "gpu", label: "Grafikkarte" },
							{ value: "cpu", label: "Prozessor" },
						]}
					/>
				</Field>
			</Grid>
			<GpuLine />

			<div className="as-toggles">
				<Toggle k="separate" label="Gesang trennen (genauer)" hint="Trennt den Gesang vom Beat, bevor abgehört wird. Deutlich genauer, dauert etwas länger." />
				<Toggle
					k="online"
					label="Songtext online suchen"
					hint={"Sucht den Songtext bei LRCLIB (lrclib.net) und korrigiert damit falsch gehörte Wörter.\nDatenschutz: Titel, Interpret und Songlänge verlassen dabei in einer Suchanfrage deinen PC. Die Audiodatei selbst wird nie hochgeladen."}
				/>
				<Toggle k="vad" label="Stille-Filter (VAD)" hint="Silero-VAD filtert Stille vor der Spracherkennung (weniger erfundener Text in Instrumentalteilen). Kann bei leisem oder stark bearbeitetem Gesang Stellen überspringen." />
				<Toggle
					k="crosscheck"
					label="Gegenprobe (Whisper + Qwen)"
					hint="Die jeweils andere Engine hört denselben Gesang noch einmal zur Kontrolle. Zeilen, bei denen die Zeiten um mehr als 150 ms abweichen oder die nur eine Engine gehört hat, landen in der Prüfliste. Die TTML bleibt unverändert."
				/>
				<Toggle
					k="cross_parallel"
					label="Gegenprobe gleichzeitig (schneller)"
					hint="Neu in Verse: Die Gegenprobe hört schon mit, während die Haupt-Erkennung läuft (eigener Prozess), statt danach. Gleiches Ergebnis, bei Qwen + Whisper etwa halb so lange. Nur mit fester Sprache (nicht bei „Auto“)."
				/>
				<Toggle
					k="sep_fast"
					label="Trennung schneller (BS-RoFormer)"
					hint="Neu in Verse: BS-RoFormer rechnet jeden Abschnitt 2-mal statt 4-mal – die Trennung dauert etwa halb so lange. Die Gesangsspur kann sich minimal unterscheiden. Gilt nur für BS-RoFormer."
				/>
				<Toggle k="fallback" label="Bei Qwen-Fehler mit Whisper wiederholen" hint="Wenn Qwen3-ASR nicht geladen werden kann oder abstürzt, wird der Song automatisch mit Whisper large-v3-turbo erstellt (sonst: Song als fehlgeschlagen markiert)." />
				<Toggle
					k="whisper_batch"
					label="Whisper im Stapel"
					hint="Whisper verarbeitet mehrere Stücke gleichzeitig: schneller, aber leicht andere Ergebnisse (im Mittel 20–50 ms, einzelne Zeilen bis 1 s anders). Lohnt sich vor allem mit Nvidia-Grafikkarte."
				/>
				<Toggle
					k="diagnose"
					label="Diagnose"
					hint="Schreibt neben die TTML eine Tabelle <Song>.diagnose.csv mit Messwerten pro Zeile und prüft, ob die Gesangsspur genau auf dem Original liegt. Ändert nichts an der TTML, rechnet aber die Ausrichtung neu."
				/>
				<Toggle k="importToVerse" label="Fertige Lyrics in Verse übernehmen" hint="Neu in Verse: Ist der Song in deiner Verse-Bibliothek, bekommt er die fertige TTML gleich als Lyrics." />
			</div>
			{!separate && (
				<Text as="p" size="1" color="gray" mt="2">
					Ohne Gesangstrennung ist das Ergebnis deutlich ungenauer.
				</Text>
			)}
			<Flex align="center" gap="3" mt="3" wrap="wrap">
				<Text size="2">Modelle nach dem Lauf geladen lassen</Text>
				<Choice<string>
					width="150px"
					value={String(keep)}
					onChange={(v) => setKeep(Number(v))}
					options={[
						{ value: "0", label: "Nein" },
						{ value: "5", label: "5 Minuten" },
						{ value: "15", label: "15 Minuten" },
						{ value: "60", label: "1 Stunde" },
					]}
				/>
				<Hint text="Neu in Verse: Ein weiterer Lauf startet dann ohne erneutes Laden der Modelle. Belegt solange Arbeits- und Grafikspeicher." />
				<ModelsLoaded running={running} />
			</Flex>
		</Card>
	);
};

const ModelsLoaded: FC<{ running: boolean }> = ({ running }) => {
	const m = useAtomValue(asModelsLoadedAtom);
	if (!m.loaded || running) return null;
	return (
		<Button size="1" variant="ghost" color="gray" onClick={releaseModels}>
			Modelle jetzt entladen
		</Button>
	);
};

const GpuLine: FC = () => {
	const gpu = useAtomValue(asGpuAtom);
	const hw = useAtomValue(asHardwareAtom);
	const setup = useAtomValue(asGpuSetupAtom);
	const running = useAtomValue(asRunAtom).running;
	const [ask, setAsk] = useState<null | { card: string; kind: string } | { error: string }>(null);
	const device = useSetting("device")[0];
	if (!gpu) return null;
	const begin = async () => {
		const [vendor, card, arch, hint] = await detectGpu();
		if (!vendor) setAsk({ error: `${hint}\n\nAuto-Sync läuft weiter auf dem Prozessor.` });
		else setAsk({ card, kind: vendor === "amd" ? `ROCm (${arch})` : "CUDA" });
	};
	return (
		<Flex align="center" gap="2" mt="3" wrap="wrap" className="as-gpu">
			<Text size="1" color="gray">
				{gpu.inGpuEnv
					? device === "cpu"
						? "GPU-Umgebung aktiv, Prozessor gewählt"
						: hw || `GPU-Umgebung aktiv: ${gpu.name ?? "Grafikkarte nicht ansprechbar"}`
					: gpu.ready
						? "GPU eingerichtet – nach einem Neustart von Auto-Sync aktiv"
						: `Läuft auf dem Prozessor (GPU nicht eingerichtet)${hw ? ` · ${hw}` : ""}`}
			</Text>
			{!gpu.inGpuEnv && gpu.ready && (
				<Button size="1" variant="soft" onClick={() => restartWorker()} disabled={running}>
					Mit Grafikkarte neu starten
				</Button>
			)}
			{!gpu.inGpuEnv && !gpu.ready && (
				<Button size="1" variant="soft" onClick={begin} disabled={running || setup.running}>
					{setup.running ? <Spinner /> : null} Grafikkarte einrichten …
				</Button>
			)}
			<Dialog.Root open={!!ask} onOpenChange={(o) => !o && setAsk(null)}>
				<Dialog.Content maxWidth="460px">
					<Dialog.Title>Grafikkarte einrichten</Dialog.Title>
					{ask && "error" in ask ? (
						<Text as="p" size="2" style={{ whiteSpace: "pre-line" }}>
							{ask.error}
						</Text>
					) : (
						ask && (
							<Text as="p" size="2">
								Gefunden: <b>{ask.card}</b>
								<br />
								<br />
								Es wird einmalig eine eigene Umgebung mit PyTorch {ask.kind} eingerichtet (ca. 4 GB Download, einige Minuten). Die normale Umgebung bleibt erhalten. Jetzt einrichten?
							</Text>
						)
					)}
					<Flex gap="3" mt="4" justify="end">
						<Dialog.Close>
							<Button variant="soft" color="gray">
								{ask && "error" in ask ? "OK" : "Abbrechen"}
							</Button>
						</Dialog.Close>
						{ask && !("error" in ask) && (
							<Button
								onClick={() => {
									setAsk(null);
									setupGpu();
								}}
							>
								Einrichten
							</Button>
						)}
					</Flex>
				</Dialog.Content>
			</Dialog.Root>
			<GpuDone />
		</Flex>
	);
};

const GpuDone: FC = () => {
	const [setup, setSetup] = useAtom(asGpuSetupAtom);
	if (!setup.done) return null;
	return (
		<Dialog.Root open onOpenChange={(o) => !o && setSetup({ running: false })}>
			<Dialog.Content maxWidth="440px">
				<Dialog.Title>Grafikkarte</Dialog.Title>
				<Text as="p" size="2">
					{setup.done.msg}
					{setup.done.ok ? " Auto-Sync jetzt mit Grafikkarte neu starten?" : " Auto-Sync läuft weiter auf dem Prozessor."}
				</Text>
				<Flex gap="3" mt="4" justify="end">
					<Dialog.Close>
						<Button variant="soft" color="gray">
							{setup.done.ok ? "Später" : "OK"}
						</Button>
					</Dialog.Close>
					{setup.done.ok && (
						<Button
							onClick={() => {
								setSetup({ running: false });
								restartWorker();
							}}
						>
							Neu starten
						</Button>
					)}
				</Flex>
			</Dialog.Content>
		</Dialog.Root>
	);
};

// ---------------------------------------------------------------------------
// Lauf: Knöpfe, Fortschritt, Schritte
// ---------------------------------------------------------------------------

const STEPS = ["Gesang trennen", "Gesang abhören", "Zweiter Durchgang", "Klanganalyse", "Wörter ausrichten", "Fertig"];
const STEP_LABEL: Record<string, string> = {
	"Gesang trennen": "Trennen",
	"Gesang abhören": "Abhören",
	"Zweiter Durchgang": "2. Durchgang",
	Klanganalyse: "Klanganalyse",
	"Wörter ausrichten": "Ausrichten",
	Fertig: "Fertig",
};

const Bar: FC<{ value: number; label: string }> = ({ value, label }) => (
	<div className="as-bar-wrap">
		<div className="as-bar-label">
			<span>{label}</span>
			<span>{Math.round(value * 100)} %</span>
		</div>
		<div className="as-bar">
			<i style={{ transform: `scaleX(${Math.max(0, Math.min(1, value))})` }} />
		</div>
	</div>
);

const RunCard: FC = () => {
	const run = useAtomValue(asRunAtom);
	const files = useAtomValue(asFilesAtom);
	const outDir = useAtomValue(asLastOutDirAtom);
	const worker = useAtomValue(asWorkerAtom);
	const stepIdx = STEPS.indexOf(run.stage);
	return (
		<Card className={classNames("as-card as-run", run.running && "running")}>
			<Flex gap="2" align="center" wrap="wrap">
				<Button size="3" className="as-go" disabled={run.running || !files.length || worker.state === "missing"} onClick={() => start()}>
					{run.running ? <Spinner /> : <PlayIcon />}
					{run.running ? "Läuft …" : files.length > 1 ? `${files.length} Songs starten` : "Starten"}
				</Button>
				<Button size="3" variant="soft" color="gray" disabled={!run.running || run.cancelling} onClick={cancel}>
					<StopIcon /> Abbrechen
				</Button>
				<Button size="3" variant="soft" color="gray" disabled={!outDir} onClick={openOutDir}>
					Ordner öffnen
				</Button>
			</Flex>
			<Text as="div" size="3" weight="bold" mt="3">
				{run.status}
			</Text>
			<Text as="div" size="1" color="gray" style={{ minHeight: 18 }}>
				{run.detail}
			</Text>
			{(run.running || run.songFrac > 0) && (
				<div className="as-steps">
					{STEPS.map((s, i) => (
						<span key={s} className={classNames("as-step", i < stepIdx && "done", i === stepIdx && "now")}>
							{STEP_LABEL[s]}
						</span>
					))}
				</div>
			)}
			<Bar label="Aktueller Song" value={run.songFrac} />
			<Bar label={`Gesamt${run.songs > 1 ? ` (Song ${Math.max(run.song, 1)} von ${run.songs}, nach Songlänge)` : ""}`} value={run.allFrac} />
		</Card>
	);
};

// ---------------------------------------------------------------------------
// Protokoll
// ---------------------------------------------------------------------------

const LogView: FC = () => {
	const lines = useAtomValue(asLogAtom);
	const ref = useRef<HTMLDivElement>(null);
	const stick = useRef(true);
	const [cache, setCache] = useState<[number, number] | null>(null);
	const [askCache, setAskCache] = useState(false);
	const running = useAtomValue(asRunAtom).running;
	useEffect(() => {
		const el = ref.current;
		if (el && stick.current) el.scrollTop = el.scrollHeight;
	}, [lines]);
	return (
		<Card className="as-card">
			<Flex align="center" justify="between" mb="2" wrap="wrap" gap="2">
				<Heading size="3">Protokoll</Heading>
				<Flex gap="1" wrap="wrap">
					<Button size="1" variant="ghost" color="gray" onClick={clearLog}>
						Leeren
					</Button>
					<Button size="1" variant="ghost" color="gray" onClick={openLogDir}>
						Protokoll-Dateien
					</Button>
					<Button
						size="1"
						variant="ghost"
						color="gray"
						disabled={running}
						onClick={async () => {
							setCache(await cacheSize());
							setAskCache(true);
						}}
					>
						<TrashIcon /> Zwischenspeicher leeren
					</Button>
				</Flex>
			</Flex>
			<div
				className="as-log"
				ref={ref}
				onScroll={(e) => {
					const el = e.currentTarget;
					stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
				}}
			>
				{lines.map((l) => {
					const tag = classify(l.text);
					const t = tag === "warn" ? lineTime(l.text) : null;
					if (t !== null && l.file) {
						const m = /^(\s{4})(\d+:\d\d)/.exec(l.text);
						return (
							<div key={l.id} className={classNames("as-line", tag)}>
								{m?.[1]}
								<button type="button" className="as-ts" title="Stelle anhören (10 s)" onClick={() => playAt(l.file as string, t)}>
									▶ {m?.[2]}
								</button>
								{l.text.slice(m?.[0].length ?? 0)}
							</div>
						);
					}
					return (
						<div key={l.id} className={classNames("as-line", tag)}>
							{l.text || " "}
						</div>
					);
				})}
			</div>
			<Dialog.Root open={askCache} onOpenChange={setAskCache}>
				<Dialog.Content maxWidth="440px">
					<Dialog.Title>Zwischenspeicher leeren</Dialog.Title>
					<Text as="p" size="2">
						{cache && cache[0]
							? `${cache[0]} Dateien (${Math.round(cache[1] / 1e6)} MB) löschen? Enthält Gesangsspuren, Erkennung, Online-Texte und fertige Ergebnisse – danach wird alles neu berechnet.`
							: "Der Zwischenspeicher ist schon leer."}
					</Text>
					<Flex gap="3" mt="4" justify="end">
						<Dialog.Close>
							<Button variant="soft" color="gray">
								{cache && cache[0] ? "Abbrechen" : "OK"}
							</Button>
						</Dialog.Close>
						{cache && cache[0] > 0 && (
							<Button
								color="red"
								onClick={async () => {
									setAskCache(false);
									await clearCache();
								}}
							>
								Löschen
							</Button>
						)}
					</Flex>
				</Dialog.Content>
			</Dialog.Root>
		</Card>
	);
};

// ---------------------------------------------------------------------------
// Dialoge: vorhandene TTML, Fortsetzen, Übersicht
// ---------------------------------------------------------------------------

const ExistsDialog: FC = () => {
	const [ask, setAsk] = useAtom(asExistsAskAtom);
	const choose = (v: "rename" | "overwrite" | "skip" | null) => {
		ask?.resolve(v);
		setAsk(null);
	};
	if (!ask) return null;
	return (
		<Dialog.Root open onOpenChange={(o) => !o && choose(null)}>
			<Dialog.Content maxWidth="520px">
				<Dialog.Title>TTML vorhanden</Dialog.Title>
				<Text as="p" size="2">
					Für {ask.files.length} Song(s) gibt es schon eine TTML:
				</Text>
				<ul className="as-dialog-list">
					{ask.files.slice(0, 6).map((f) => (
						<li key={f}>{base(f)}</li>
					))}
					{ask.files.length > 6 && <li>… und {ask.files.length - 6} weitere</li>}
				</ul>
				<Text as="p" size="2">
					Was soll passieren?
				</Text>
				<Flex gap="2" mt="4" justify="end" wrap="wrap">
					<Button variant="soft" color="gray" onClick={() => choose(null)}>
						Abbrechen
					</Button>
					<Button variant="soft" onClick={() => choose("skip")}>
						Überspringen
					</Button>
					<Button variant="soft" onClick={() => choose("rename")}>
						Umbenennen (neue Datei)
					</Button>
					<Button onClick={() => choose("overwrite")}>Überschreiben</Button>
				</Flex>
			</Dialog.Content>
		</Dialog.Root>
	);
};

const ResumeDialog: FC = () => {
	const r = useAtomValue(asResumeAtom);
	if (!r) return null;
	const total = (r.queue.songs as unknown[] | undefined)?.length ?? r.todo.length;
	return (
		<Dialog.Root open onOpenChange={(o) => !o && resume("nein")}>
			<Dialog.Content
				maxWidth="460px"
				onOpenAutoFocus={(e) => {
					// Fokus auf „Ja, fortsetzen“ – nie auf „Verwerfen“ (Enter würde sonst den Lauf wegwerfen)
					e.preventDefault();
					(e.currentTarget as HTMLElement | null)?.querySelector<HTMLButtonElement>("[data-primary]")?.focus();
				}}
			>
				<Dialog.Title>Letzten Lauf fortsetzen?</Dialog.Title>
				<Text as="p" size="2">
					{r.todo.length} von {total} Songs sind noch offen (zuletzt: {String(r.queue.zeit ?? "?")}).
					<br />
					Fertige Songs werden nicht neu berechnet.
				</Text>
				<Flex gap="2" mt="4" justify="end" wrap="wrap">
					<Button variant="soft" color="gray" onClick={() => resume("nein")}>
						Später fragen
					</Button>
					<Button variant="soft" color="red" onClick={() => resume("weg")}>
						Verwerfen
					</Button>
					<Button data-primary onClick={() => resume("ja")}>
						Ja, fortsetzen
					</Button>
				</Flex>
			</Dialog.Content>
		</Dialog.Root>
	);
};

const SummaryDialog: FC = () => {
	const [results, setResults] = useAtom(asSummaryAtom);
	const order = useMemo(
		() => [...(results ?? [])].sort((a, b) => (a.score === null ? -1 : a.score) - (b.score === null ? -1 : b.score)),
		[results],
	);
	if (!results) return null;
	const failed = results.filter((r) => ["Fehler", "abgebrochen", "nichts erkannt"].includes(r.status));
	const retry = (list: SongResult[]) => {
		setResults(null);
		start(list.map((r) => r.file));
	};
	return (
		<Dialog.Root open onOpenChange={(o) => !o && setResults(null)}>
			<Dialog.Content maxWidth="780px">
				<Dialog.Title>Übersicht</Dialog.Title>
				<Dialog.Description size="2" color="gray">
					Sortiert vom schlechtesten zum besten Wert. Fehlgeschlagene Songs lassen sich erneut starten.
				</Dialog.Description>
				<Box mt="3" style={{ maxHeight: "55vh", overflowY: "auto" }}>
					<Table.Root size="1">
						<Table.Header>
							<Table.Row>
								<Table.ColumnHeaderCell>Song</Table.ColumnHeaderCell>
								<Table.ColumnHeaderCell justify="center">Qualität</Table.ColumnHeaderCell>
								<Table.ColumnHeaderCell justify="center">Status</Table.ColumnHeaderCell>
								<Table.ColumnHeaderCell justify="center">unsichere Zeilen</Table.ColumnHeaderCell>
								<Table.ColumnHeaderCell justify="center">Dauer</Table.ColumnHeaderCell>
								<Table.ColumnHeaderCell />
							</Table.Row>
						</Table.Header>
						<Table.Body>
							{order.map((r) => {
								const bad = ["Fehler", "abgebrochen", "nichts erkannt"].includes(r.status);
								return (
									<Table.Row key={r.file} onDoubleClick={() => bad && retry([r])}>
										<Table.Cell>{base(r.file)}</Table.Cell>
										<Table.Cell justify="center">{r.score ?? "–"}</Table.Cell>
										<Table.Cell justify="center">
											<Badge color={r.status === "fertig" ? "green" : bad ? "red" : "gray"} variant="soft">
												{r.status}
											</Badge>
										</Table.Cell>
										<Table.Cell justify="center">{r.status === "fertig" ? r.rows : "–"}</Table.Cell>
										<Table.Cell justify="center">{Math.round(r.seconds)} s</Table.Cell>
										<Table.Cell>
											{bad && (
												<Button size="1" variant="ghost" onClick={() => retry([r])}>
													Erneut
												</Button>
											)}
										</Table.Cell>
									</Table.Row>
								);
							})}
						</Table.Body>
					</Table.Root>
				</Box>
				<Flex gap="2" mt="4" justify="end">
					{failed.length > 0 && <Button onClick={() => retry(failed)}>Alle {failed.length} fehlgeschlagenen erneut starten</Button>}
					<Dialog.Close>
						<Button variant="soft" color="gray">
							Schließen
						</Button>
					</Dialog.Close>
				</Flex>
			</Dialog.Content>
		</Dialog.Root>
	);
};

// ---------------------------------------------------------------------------
// Seite
// ---------------------------------------------------------------------------

export const AutoSyncPage: FC = () => {
	useEffect(() => {
		connect();
	}, []);
	return (
		<PageContainer
			title={
				<Flex align="center" gap="3">
					<span className="as-logo">
						<MagicWandIcon width={20} height={20} />
					</span>
					<span>Auto-Sync</span>
					<Text size="2" color="gray" weight="regular" className="as-subtitle">
						Wort-für-Wort-Lyrics automatisch erzeugen
					</Text>
				</Flex>
			}
		>
			<WorkerBanner />
			<div className="as-grid" style={{ "--as-gap": "16px" } as CSSProperties}>
				<div className="as-col">
					<DropArea />
					<SongList />
					<LyricsBox />
				</div>
				<div className="as-col">
					<RunCard />
					<SettingsCard />
					<AccuracyCard />
				</div>
			</div>
			<LogView />
			<ExistsDialog />
			<ResumeDialog />
			<SummaryDialog />
		</PageContainer>
	);
};

export default AutoSyncPage;
