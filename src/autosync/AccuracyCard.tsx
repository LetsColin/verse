import { Button, Card, Flex, Heading, Spinner, Text, Tooltip } from "@radix-ui/themes";
import { InfoCircledIcon, MixerHorizontalIcon, TrashIcon } from "@radix-ui/react-icons";
import classNames from "classnames";
import { useAtom, useAtomValue } from "jotai";
import { type FC, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { ms, pct } from "./accuracy-core.ts";
import {
	type AccRun,
	accBusyAtom,
	accCandidatesAtom,
	accCurrentAtom,
	accHistoryAtom,
	accNoteAtom,
	asAccuracyToolAtom,
	clearAccuracyCopies,
	findCandidates,
	reportText,
	runAccuracy,
} from "./accuracy.ts";
import { asRunAtom, asWorkerAtom } from "./state.ts";

const scoreClass = (n: number) => (n >= 80 ? "good" : n >= 60 ? "ok" : "low");
const minutes = (d: number) => `${Math.floor(d / 60)}:${String(Math.floor(d % 60)).padStart(2, "0")}`;

const Score: FC<{ n: number }> = ({ n }) => <span className={classNames("as-score", scoreClass(n))}>{n}</span>;

const Results: FC<{ run: AccRun }> = ({ run }) => (
	<div className="as-acc-result">
		<Text as="div" size="1" color="gray" mb="2">
			{new Date(run.time).toLocaleString("de-DE")} · {run.label}
		</Text>
		<table className="as-acc-table">
			<thead>
				<tr>
					<th>Song</th>
					<th title="Note 0–100: Anteil der Referenzwörter, deren Anfang höchstens 250 ms daneben liegt">Note</th>
					<th title="Mittlere Abweichung der Wortanfänge (Mitte aller Wörter)">Mitte</th>
					<th title="Gleichmäßiger Versatz: positiv = zu spät, negativ = zu früh">Versatz</th>
					<th title="Anteil der Referenzwörter, die auch bei uns stehen">Text</th>
				</tr>
			</thead>
			<tbody>
				{run.songs.map((s) => (
					<tr key={s.id}>
						<td>
							<div className="as-acc-name">{s.name}</div>
							<div className="as-acc-sub">{s.artist}</div>
						</td>
						{s.acc ? (
							<>
								<td>
									<Score n={s.acc.score} />
								</td>
								<td>{ms(s.acc.median)}</td>
								<td>
									{s.acc.bias >= 0 ? "+" : ""}
									{ms(s.acc.bias)}
								</td>
								<td>{pct(s.acc.coverage)}</td>
							</>
						) : (
							<td colSpan={4} className={classNames("as-acc-state", s.status === "Fehler" && "err")}>
								{s.status === "läuft" ? <Spinner size="1" /> : null} {s.status === "Fehler" ? s.error : s.status}
							</td>
						)}
					</tr>
				))}
				{run.total && (
					<tr className="as-acc-total">
						<td>Gesamt</td>
						<td>
							<Score n={run.total.score} />
						</td>
						<td>{ms(run.total.median)}</td>
						<td>
							{run.total.bias >= 0 ? "+" : ""}
							{ms(run.total.bias)}
						</td>
						<td>{pct(run.total.coverage)}</td>
					</tr>
				)}
			</tbody>
		</table>
		{run.total && (
			<Text as="div" size="1" color="gray" mt="2">
				Wortanfang ≤ 100 ms: {pct(run.total.within100)} · ≤ 250 ms: {pct(run.total.within250)} · ≤ 500 ms: {pct(run.total.within500)}. Ohne den Versatz wären{" "}
				{pct(run.total.within250Corrected)} innerhalb von 250 ms. 90 % der Wörter liegen unter {ms(run.total.p90)}.
			</Text>
		)}
		<Flex gap="2" mt="2" wrap="wrap">
			<Button
				size="1"
				variant="soft"
				onClick={() => {
					navigator.clipboard.writeText(reportText(run)).then(
						() => toast.success("Bericht kopiert", { autoClose: 1500 }),
						() => toast.error("Kopieren hat nicht geklappt"),
					);
				}}
			>
				Bericht kopieren
			</Button>
		</Flex>
	</div>
);

/** Misst, wie genau Auto-Sync gegenüber von Menschen erstellten Lyrics (AMLL-Datenbank) arbeitet */
export const AccuracyCard: FC = () => {
	const show = useAtomValue(asAccuracyToolAtom);
	const cands = useAtomValue(accCandidatesAtom);
	const busy = useAtomValue(accBusyAtom);
	const note = useAtomValue(accNoteAtom);
	const [current, setCurrent] = useAtom(accCurrentAtom);
	const history = useAtomValue(accHistoryAtom);
	const run = useAtomValue(asRunAtom);
	const worker = useAtomValue(asWorkerAtom);
	const [sel, setSel] = useState<Set<string>>(new Set());
	useEffect(() => {
		if (cands) setSel(new Set(cands.slice(0, 3).map((c) => c.id)));
	}, [cands]);
	if (!show) return null;
	const picked = cands?.filter((c) => sel.has(c.id)) ?? [];
	const locked = !!busy || run.running;
	return (
		<Card className="as-card">
			<Flex align="center" gap="2" mb="2">
				<MixerHorizontalIcon />
				<Heading size="3">Genauigkeit prüfen</Heading>
				<Tooltip content="Verse vergleicht, was Auto-Sync erzeugt, mit Lyrics, die Menschen Wort für Wort gesetzt haben (AMLL-Datenbank).">
					<InfoCircledIcon className="as-hint" />
				</Tooltip>
			</Flex>
			<Text as="p" size="2" color="gray" mb="3">
				Nimmt Songs aus deiner Bibliothek, zu denen es in der AMLL-Datenbank Wort-für-Wort-Lyrics von Menschen gibt, erzeugt sie mit deinen aktuellen Einstellungen neu (an einer Kopie – dein
				Musikordner bleibt unberührt) und misst die Abweichung. So siehst du, ob eine andere Einstellung wirklich besser ist.
			</Text>
			<Flex gap="2" wrap="wrap" align="center">
				<Button variant="soft" disabled={locked} onClick={findCandidates}>
					{busy === "search" ? <Spinner /> : null}
					{cands ? "Songs neu suchen" : "Passende Songs suchen"}
				</Button>
				{cands && cands.length > 0 && (
					<Button disabled={locked || !picked.length || worker.state === "missing"} onClick={() => runAccuracy(picked)}>
						{busy === "run" ? <Spinner /> : null}
						{busy === "run" ? "Test läuft …" : `Test starten (${picked.length} ${picked.length === 1 ? "Song" : "Songs"})`}
					</Button>
				)}
			</Flex>
			{note && (
				<Text as="div" size="2" color={note.startsWith("Fehler") ? "red" : "gray"} mt="2">
					{note}
				</Text>
			)}
			{cands && cands.length > 0 && (
				<div className="as-acc-list">
					{cands.map((c) => (
						<label key={c.id} className="as-acc-row">
							<input
								type="checkbox"
								checked={sel.has(c.id)}
								disabled={locked}
								onChange={(e) => {
									const next = new Set(sel);
									if (e.target.checked) next.add(c.id);
									else next.delete(c.id);
									setSel(next);
								}}
							/>
							<span className="as-acc-name">{c.name}</span>
							<span className="as-acc-sub">{c.artist}</span>
							<span className="as-acc-meta">
								{minutes(c.duration > 1000 ? c.duration / 1000 : c.duration)} · {c.words} Wörter
							</span>
						</label>
					))}
				</div>
			)}
			{cands && cands.length > 0 && (
				<Text as="div" size="1" color="gray" mt="1">
					Je Song dauert der Test so lange wie ein normaler Auto-Sync-Lauf (ca. 1–3 Minuten). Kurze Songs zuerst; die ersten drei sind vorausgewählt.
				</Text>
			)}
			{current && <Results run={current} />}
			{history.length > 0 && (
				<details className="as-acc-history">
					<summary>Frühere Tests ({history.length})</summary>
					{history.map((h) => (
						<button type="button" key={h.time} className={classNames("as-acc-hrow", current?.time === h.time && "on")} onClick={() => setCurrent(h)}>
							<Score n={h.total?.score ?? 0} />
							<span className="as-acc-hlabel">
								{new Date(h.time).toLocaleDateString("de-DE")} · {h.songs.length} {h.songs.length === 1 ? "Song" : "Songs"}
								<br />
								<span className="as-acc-sub">{h.label}</span>
							</span>
						</button>
					))}
				</details>
			)}
			<Flex mt="3">
				<Button
					size="1"
					variant="ghost"
					color="gray"
					disabled={locked}
					onClick={async () => {
						await clearAccuracyCopies();
						toast.success("Testkopien gelöscht", { autoClose: 1500 });
					}}
				>
					<TrashIcon /> Testkopien löschen
				</Button>
			</Flex>
		</Card>
	);
};
