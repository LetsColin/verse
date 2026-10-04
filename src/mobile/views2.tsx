import classNames from "classnames";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { type FC, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EQ_BAND_FREQS, EQ_PRESETS } from "../audio/eq-presets.ts";
import {
	buildRounds,
	DIFFICULTIES,
	type Difficulty,
	distinctTitles,
	grade,
	highscoreKey,
	isTypedAnswerCorrect,
	type QuizRound,
	type QuizSetup,
	type QuizSourceKind,
	type QuizTrack,
	roundScore,
} from "../utils/quiz-core.ts";
import { createPortal } from "react-dom";
import { toast } from "react-toastify";
import { WrappedStories } from "../components/Wrapped.tsx";
import type { WrappedData } from "../utils/wrapped-core.ts";
import { coverUrl, streamExt, streamUrl } from "./api.ts";
import { crossfadeAtom, eqAtom, userNameAtom } from "./features.ts";
import { haptic } from "./haptics.ts";
import { Icon } from "./icons.tsx";
import { kvGet, kvSet } from "./mdb.ts";
import { isRealApp, nativeMode, shareImage } from "./native.ts";
import { Cover } from "./parts.tsx";
import { cachedCall, callPc, milestoneLabel, MILESTONE_TITLE, milestoneValue, type PcMilestone, type PcStats, tierInfo } from "./pcdata.ts";
import { player } from "./player.ts";
import { connectionAtom, libraryAtom, type MSong, songMapAtom } from "./store.ts";
import { Group, heroTopAtom, PageHeader, Row, Segment, Switch } from "./ui.tsx";

const nf = new Intl.NumberFormat("de-DE");

// ===========================================================================
// Rückblick & Meilensteine
// ===========================================================================

type Range = "week" | "month" | "year" | "all";
const RANGES = [
	["week", "Woche"],
	["month", "Monat"],
	["year", "Jahr"],
	["all", "Gesamt"],
] as const;

/** Rückblick als Story (wie Spotify Wrapped) – Daten vom PC */
const StoryButton: FC<{ range: Exclude<Range, "week"> }> = ({ range }) => {
	const [data, setData] = useState<WrappedData | null>(null);
	const [loading, setLoading] = useState(false);
	const map = useAtomValue(songMapAtom);
	const name = useAtomValue(userNameAtom);
	// Die Story hat bunte, dunkle Hintergründe: Uhrzeit und Akku oben hell anzeigen
	const setLightStatus = useSetAtom(heroTopAtom);
	useEffect(() => {
		if (!data) return;
		setLightStatus(true);
		return () => setLightStatus(false);
	}, [data, setLightStatus]);
	const coverFor = useCallback((id: string) => coverUrl(map.get(id), 600), [map]);
	const label = range === "month" ? "Monat" : range === "year" ? "Jahr" : "Gesamt-Rückblick";
	const open = async () => {
		haptic("medium");
		setLoading(true);
		try {
			const d = await callPc<WrappedData>("wrapped", { range });
			if (d && d.totalMinutes >= 1) setData(d);
			else toast("Für diesen Zeitraum gibt es noch keine Hördaten");
		} catch {
			toast.error("Der PC ist gerade nicht erreichbar");
		}
		setLoading(false);
	};
	return (
		<>
			<button type="button" className="m-story-card" onClick={open} disabled={loading}>
				<div>
					<b>{range === "all" ? "Dein Gesamt-Rückblick" : `Dein ${label}`} als Story</b>
					<span>Top-Songs, Ära, Hörzeit – zum Durchtippen und Teilen</span>
				</div>
				<i>{loading ? <span className="m-spinner" /> : <Icon name="play" size={20} />}</i>
			</button>
			{data &&
				createPortal(
					<WrappedStories
						data={data}
						coverFor={coverFor}
						userName={name?.trim() || undefined}
						onClose={() => setData(null)}
						onShare={(png) => shareImage(png, `Verse-Rückblick-${data.periodLabel}.png`)}
					/>,
					document.body,
				)}
		</>
	);
};

const fmtMinutes = (m: number) => (m >= 120 ? `${nf.format(Math.round(m / 60))} Std.` : `${Math.round(m)} Min.`);

export const RecapView: FC = () => {
	const [range, setRange] = useState<Range>("month");
	const [stats, setStats] = useState<PcStats | null | undefined>(undefined);
	const [milestones, setMilestones] = useState<PcMilestone[] | null>(null);
	const map = useAtomValue(songMapAtom);
	const conn = useAtomValue(connectionAtom);

	useEffect(() => {
		let alive = true;
		setStats(undefined);
		cachedCall<PcStats>("stats", { range }).then((s) => alive && setStats(s));
		return () => {
			alive = false;
		};
	}, [range, conn]);
	useEffect(() => {
		cachedCall<PcMilestone[]>("milestones").then(setMilestones);
	}, [conn]);

	const maxHour = stats ? Math.max(1, ...stats.byHour) : 1;
	const timeline = stats?.timeline.slice(-31) ?? [];
	const maxTl = Math.max(1, ...timeline.map((t) => t.minutes));

	return (
		<>
			<PageHeader title="Rückblick" back />
			<Segment value={range} options={RANGES} onChange={setRange} />
			{range !== "week" && conn === "online" && <StoryButton range={range} />}
			{stats === undefined && <div className="m-skeleton big" />}
			{stats === null && <div className="m-empty">Keine Daten – der PC ist gerade nicht erreichbar.</div>}
			{stats && (
				<div className="m-fade-in" key={range}>
					<div className="m-stat-hero">
						<div className="m-stat-big">{fmtMinutes(stats.totalMinutes)}</div>
						<div className="m-muted">Musik gehört</div>
					</div>
					<div className="m-stat-grid">
						<div>
							<b>{nf.format(stats.plays)}</b>
							<span>Wiedergaben</span>
						</div>
						<div>
							<b>{nf.format(stats.distinctSongs)}</b>
							<span>Songs</span>
						</div>
						<div>
							<b>{nf.format(stats.distinctArtists)}</b>
							<span>Künstler</span>
						</div>
						<div>
							<b>{stats.streakDays}</b>
							<span>Tage Serie</span>
						</div>
					</div>

					{stats.topSongs.length > 0 && (
						<>
							<div className="m-section-title">Top-Songs</div>
							<div className="m-rank-list">
								{stats.topSongs.slice(0, 10).map((s, i) => {
									const song = map.get(s.songId);
									return (
										<button
											type="button"
											key={s.songId}
											className="m-rank"
											onClick={() => {
												const list = stats.topSongs.map((x) => map.get(x.songId)).filter((x): x is MSong => !!x);
												const idx = list.findIndex((x) => x.id === s.songId);
												if (idx >= 0) player.playList(list, idx);
											}}
										>
											<span className={classNames("m-rank-n", i < 3 && "top")}>{i + 1}</span>
											<Cover song={song} size={46} />
											<div className="m-row-meta">
												<div className="m-song-title">{s.name}</div>
												<div className="m-song-sub">
													{s.artists} · {s.plays}× · {fmtMinutes(s.minutes)}
												</div>
											</div>
										</button>
									);
								})}
							</div>
						</>
					)}

					{stats.topArtists.length > 0 && (
						<>
							<div className="m-section-title">Top-Künstler</div>
							<div className="m-artists">
								{stats.topArtists.slice(0, 8).map((a, i) => (
									<div key={a.name} className="m-artist">
										<div className="m-artist-rank">{i + 1}</div>
										<Cover song={map.get(a.topSongId)} size={76} radius={38} />
										<span>{a.name}</span>
										<small>{fmtMinutes(a.minutes)}</small>
									</div>
								))}
							</div>
						</>
					)}

					<div className="m-section-title">Wann du hörst</div>
					<div className="m-card">
						<div className="m-bars hours">
							{stats.byHour.map((m, h) => (
								<div key={h} className="m-bar" title={`${h} Uhr`}>
									<i style={{ height: `${(m / maxHour) * 100}%` }} />
								</div>
							))}
						</div>
						<div className="m-bars-axis">
							<span>0 Uhr</span>
							<span>6</span>
							<span>12</span>
							<span>18</span>
							<span>24</span>
						</div>
					</div>

					{timeline.length > 1 && (
						<>
							<div className="m-section-title">Verlauf</div>
							<div className="m-card">
								<div className="m-bars">
									{timeline.map((t) => (
										<div key={t.key} className="m-bar">
											<i style={{ height: `${(t.minutes / maxTl) * 100}%` }} />
										</div>
									))}
								</div>
								<div className="m-bars-axis">
									<span>{timeline[0].label}</span>
									<span>{timeline[timeline.length - 1].label}</span>
								</div>
							</div>
						</>
					)}
				</div>
			)}

			<div className="m-section-title">Meilensteine</div>
			{!milestones && <div className="m-skeleton" />}
			{milestones && (
				<div className="m-milestones">
					{milestones.map((g) => {
						const info = tierInfo(g);
						return (
							<div key={g.id} className={classNames("m-milestone", info.current !== null && "reached")}>
								<div className="m-milestone-icon">{g.icon}</div>
								<div className="m-milestone-title">{MILESTONE_TITLE[g.id] ?? g.id}</div>
								<div className="m-milestone-label">{info.current !== null ? milestoneLabel(g.id, info.current, g.subject) : "Noch nicht erreicht"}</div>
								<div className="m-progress thin">
									<div style={{ width: `${info.progress * 100}%` }} />
								</div>
								<div className="m-milestone-next">
									{milestoneValue(g.id, g.value)}
									{info.next !== null ? ` · nächstes Ziel ${nf.format(info.next)}` : " · alles geschafft"}
								</div>
							</div>
						);
					})}
				</div>
			)}
			<div className="m-footer-space" />
		</>
	);
};

// ===========================================================================
// Song-Quiz
// ===========================================================================

const SOURCES: readonly (readonly [QuizSourceKind, string])[] = [
	["library", "Bibliothek"],
	["favorites", "Favoriten"],
	["chart", "Charts"],
	["mix", "Mix"],
];

const DIFF_NAMES: Record<Difficulty, { name: string; text: string }> = {
	easy: { name: "Leicht", text: "8 s · 4 Antworten · 2 Joker" },
	medium: { name: "Mittel", text: "4 s · 4 Antworten · 1 Joker" },
	hard: { name: "Schwer", text: "2 s · 6 Antworten · gleicher Künstler" },
	extreme: { name: "Extrem", text: "1 s · Titel eintippen" },
};

interface Highscore {
	score: number;
	correct: number;
	rounds: number;
	at: number;
}

type Phase = { kind: "setup" } | { kind: "loading" } | { kind: "game"; rounds: QuizRound[] } | { kind: "result"; score: number; correct: number; rounds: number; best: boolean };

/** Ein eigenes Audio-Element nur fürs Quiz (der Musikplayer pausiert solange) */
const quizAudio = typeof Audio !== "undefined" ? new Audio() : (null as unknown as HTMLAudioElement);

function trackSrc(t: QuizTrack, songs: Map<string, MSong>) {
	if (t.online) return t.preview ?? "";
	const s = songs.get(t.id);
	return nativeMode ? streamUrl(t.id, "original", streamExt(s ?? {}, "original")) : streamUrl(t.id, "original");
}

export const QuizView: FC = () => {
	const [setup, setSetup] = useState<QuizSetup>({ source: "library", genre: 0, artist: "", related: false, difficulty: "medium", rounds: 10 });
	const [phase, setPhase] = useState<Phase>({ kind: "setup" });
	const [scores, setScores] = useState<Record<string, Highscore>>({});
	const conn = useAtomValue(connectionAtom);
	useEffect(() => {
		kvGet<Record<string, Highscore>>("quiz-highscores").then((s) => s && setScores(s));
		return () => quizAudio?.pause();
	}, []);

	const start = async () => {
		haptic("medium");
		setPhase({ kind: "loading" });
		player.pause();
		try {
			const pool = await callPc<QuizTrack[]>("quizPool", { setup });
			const usable = pool.filter((t) => (t.online ? !!t.preview : true));
			const needed = Math.max(4, DIFFICULTIES[setup.difficulty].choices);
			if (distinctTitles(usable) < needed) throw new Error("Zu wenige Songs für dieses Quiz.");
			setPhase({ kind: "game", rounds: buildRounds(usable, setup.difficulty, setup.rounds) });
		} catch (e) {
			setPhase({ kind: "setup" });
			alert((e as Error).message || "Quiz konnte nicht geladen werden.");
		}
	};

	const finish = (score: number, correct: number, rounds: number) => {
		const key = highscoreKey(setup);
		const prev = scores[key];
		const best = !prev || score > prev.score;
		if (best) {
			const next = { ...scores, [key]: { score, correct, rounds, at: Date.now() } };
			setScores(next);
			kvSet("quiz-highscores", next);
		}
		haptic(best ? "success" : "light");
		setPhase({ kind: "result", score, correct, rounds, best });
	};

	if (phase.kind === "game") return <QuizGame setup={setup} rounds={phase.rounds} onDone={finish} onQuit={() => setPhase({ kind: "setup" })} />;

	if (phase.kind === "result") {
		const g = grade(phase.correct, phase.rounds);
		return (
			<>
				<PageHeader title="Ergebnis" back large={false} />
				<div className="m-quiz-result m-fade-in">
					<div className="m-grade" style={{ color: g.color, borderColor: g.color }}>
						{g.letter}
					</div>
					<div className="m-stat-big">{nf.format(phase.score)}</div>
					<div className="m-muted">
						{phase.correct} von {phase.rounds} richtig
					</div>
					{phase.best && <div className="m-badge">Neuer Rekord!</div>}
					<button type="button" className="m-btn primary wide" onClick={start}>
						Nochmal spielen
					</button>
					<button type="button" className="m-btn wide" onClick={() => setPhase({ kind: "setup" })}>
						Einstellungen ändern
					</button>
				</div>
			</>
		);
	}

	const best = scores[highscoreKey(setup)];
	return (
		<>
			<PageHeader title="Song-Quiz" back />
			{conn !== "online" && <div className="m-card warn">Das Quiz braucht die Verbindung zum PC.</div>}
			<Group title="Songs aus">
				<div className="m-grow">
					<Segment value={setup.source} options={SOURCES} onChange={(source) => setSetup({ ...setup, source })} />
				</div>
			</Group>
			<div className="m-group-title" style={{ marginTop: 18 }}>
				Schwierigkeit
			</div>
			<div className="m-diff-grid">
				{(Object.keys(DIFFICULTIES) as Difficulty[]).map((d) => (
					<button
						type="button"
						key={d}
						className={classNames("m-diff", d, setup.difficulty === d && "on")}
						onClick={() => {
							haptic("select");
							setSetup({ ...setup, difficulty: d });
						}}
					>
						<span className="m-diff-icon">{DIFFICULTIES[d].icon}</span>
						<b>{DIFF_NAMES[d].name}</b>
						<small>{DIFF_NAMES[d].text}</small>
						<em>×{DIFFICULTIES[d].multiplier}</em>
					</button>
				))}
			</div>
			<Group title="Runden">
				<div className="m-grow">
					<Segment
						value={setup.rounds}
						options={[
							[5, "5"],
							[10, "10"],
							[20, "20"],
						]}
						onChange={(rounds) => setSetup({ ...setup, rounds })}
					/>
				</div>
			</Group>
			{best && (
				<div className="m-highscore">
					<Icon name="trophy" size={18} /> Rekord: <b>{nf.format(best.score)}</b> ({best.correct}/{best.rounds})
				</div>
			)}
			<button type="button" className="m-btn primary wide big" disabled={conn !== "online" || phase.kind === "loading"} onClick={start}>
				{phase.kind === "loading" ? <span className="m-spinner light" /> : <Icon name="play" size={18} />}
				{phase.kind === "loading" ? "Songs werden geladen …" : "Quiz starten"}
			</button>
			<div className="m-footer-space" />
		</>
	);
};

const QuizGame: FC<{ setup: QuizSetup; rounds: QuizRound[]; onDone: (score: number, correct: number, rounds: number) => void; onQuit: () => void }> = ({
	setup,
	rounds,
	onDone,
	onQuit,
}) => {
	const cfg = DIFFICULTIES[setup.difficulty];
	const songs = useAtomValue(songMapAtom);
	const [index, setIndex] = useState(0);
	const [answer, setAnswer] = useState<{ correct: boolean; picked?: string } | null>(null);
	const [score, setScore] = useState(0);
	const [correct, setCorrect] = useState(0);
	const [streak, setStreak] = useState(0);
	const [jokers, setJokers] = useState(cfg.jokers);
	const [hidden, setHidden] = useState<Set<string>>(new Set());
	const [replays, setReplays] = useState(cfg.replays);
	const [extendsUsed, setExtendsUsed] = useState(0);
	const [typed, setTyped] = useState("");
	const [timeLeft, setTimeLeft] = useState(cfg.time);
	const [playing, setPlaying] = useState(false);
	const stopTimer = useRef(0);
	const round = rounds[index];

	const playSnippet = useCallback(
		(seconds: number) => {
			const a = quizAudio;
			clearTimeout(stopTimer.current);
			const begin = () => {
				a.currentTime = round.start;
				a.play().catch(() => {});
				setPlaying(true);
				stopTimer.current = window.setTimeout(() => {
					a.pause();
					setPlaying(false);
				}, seconds * 1000);
			};
			if (a.dataset.track !== round.track.id) {
				a.dataset.track = round.track.id;
				a.src = trackSrc(round.track, songs);
				a.addEventListener("loadedmetadata", begin, { once: true });
				a.load();
			} else begin();
		},
		[round, songs],
	);

	// neue Runde: Ausschnitt abspielen, Zeit läuft
	useEffect(() => {
		setAnswer(null);
		setHidden(new Set());
		setReplays(cfg.replays);
		setExtendsUsed(0);
		setTyped("");
		setTimeLeft(cfg.time);
		playSnippet(cfg.snippet);
		return () => clearTimeout(stopTimer.current);
	}, [index]); // eslint-disable-line react-hooks/exhaustive-deps

	useEffect(() => {
		if (answer) return;
		const t = setInterval(() => setTimeLeft((v) => Math.max(0, v - 0.1)), 100);
		return () => clearInterval(t);
	}, [answer]);

	const resolve = (ok: boolean, picked?: string) => {
		if (answer) return;
		clearTimeout(stopTimer.current);
		setAnswer({ correct: ok, picked });
		haptic(ok ? "success" : "medium");
		if (ok) {
			const s = streak + 1;
			setStreak(s);
			setCorrect((c) => c + 1);
			setScore((v) => v + roundScore(setup.difficulty, timeLeft / cfg.time, extendsUsed, s));
		} else setStreak(0);
		// Auflösung: Song weiterlaufen lassen
		quizAudio.play().catch(() => {});
		setPlaying(true);
	};

	useEffect(() => {
		if (timeLeft <= 0 && !answer) resolve(false);
	}, [timeLeft]); // eslint-disable-line react-hooks/exhaustive-deps

	const next = () => {
		quizAudio.pause();
		setPlaying(false);
		if (index + 1 >= rounds.length) {
			onDone(score, correct, rounds.length);
			return;
		}
		setIndex(index + 1);
	};

	const options = round.options.filter((o) => !hidden.has(o.id));
	const coverOf = (t: QuizTrack) => (t.online ? t.coverUrl : undefined);

	return (
		<>
			<PageHeader
				title={`Runde ${index + 1} von ${rounds.length}`}
				large={false}
				right={
					<button
						type="button"
						className="m-navbar-btn"
						onClick={() => {
							quizAudio.pause();
							onQuit();
						}}
					>
						Beenden
					</button>
				}
			/>
			<div className="m-quiz-top">
				<div className="m-quiz-score">
					<b>{nf.format(score)}</b> Punkte
				</div>
				{streak >= 2 && <div className="m-badge">🔥 {streak} in Folge</div>}
			</div>
			<div className="m-progress thin">
				<div className={classNames(timeLeft / cfg.time < 0.25 && "danger")} style={{ width: `${(timeLeft / cfg.time) * 100}%`, transition: "width 0.1s linear" }} />
			</div>

			<div className={classNames("m-quiz-disc", playing && "spin", answer && (answer.correct ? "right" : "wrong"))}>
				{answer ? (
					round.track.online ? (
						<img src={coverOf(round.track)} alt="" />
					) : (
						<Cover song={songs.get(round.track.id)} size={200} radius={100} />
					)
				) : cfg.blurHint && round.track.online ? (
					<img src={coverOf(round.track)} alt="" className="blur" />
				) : cfg.blurHint ? (
					<div className="blur">
						<Cover song={songs.get(round.track.id)} size={200} radius={100} />
					</div>
				) : (
					<Icon name="wave" size={60} />
				)}
			</div>

			{answer ? (
				<div className="m-quiz-reveal m-fade-in">
					<div className={classNames("m-quiz-verdict", answer.correct ? "right" : "wrong")}>{answer.correct ? "Richtig!" : timeLeft <= 0 ? "Zeit abgelaufen" : "Leider falsch"}</div>
					<div className="m-sod-title">{round.track.title}</div>
					<div className="m-muted">{round.track.artist}</div>
					<button type="button" className="m-btn primary wide" onClick={next}>
						{index + 1 >= rounds.length ? "Ergebnis" : "Weiter"}
					</button>
				</div>
			) : (
				<>
					<div className="m-quiz-tools">
						<button
							type="button"
							className="m-chip"
							disabled={replays <= 0}
							onClick={() => {
								setReplays(replays - 1);
								playSnippet(cfg.snippet + extendsUsed * 2);
							}}
						>
							<Icon name="refresh" size={15} /> Nochmal {cfg.replays < 99 ? `(${replays})` : ""}
						</button>
						<button
							type="button"
							className="m-chip"
							disabled={extendsUsed >= cfg.extends}
							onClick={() => {
								const e = extendsUsed + 1;
								setExtendsUsed(e);
								playSnippet(cfg.snippet + e * 2);
							}}
						>
							<Icon name="plus" size={15} /> Mehr hören ({cfg.extends - extendsUsed})
						</button>
						{cfg.choices > 0 && (
							<button
								type="button"
								className="m-chip"
								disabled={jokers <= 0}
								onClick={() => {
									setJokers(jokers - 1);
									const wrong = round.options.filter((o) => o.id !== round.track.id).slice(0, Math.floor((round.options.length - 1) / 2) + (round.options.length > 4 ? 1 : 0));
									setHidden(new Set(wrong.map((o) => o.id)));
									haptic("select");
								}}
							>
								50:50 ({jokers})
							</button>
						)}
					</div>
					{cfg.choices > 0 ? (
						<div className="m-quiz-options">
							{options.map((o) => (
								<button type="button" key={o.id} className="m-quiz-option" onClick={() => resolve(o.id === round.track.id, o.id)}>
									<b>{o.title}</b>
									<span>{o.artist}</span>
								</button>
							))}
						</div>
					) : (
						<form
							className="m-quiz-type"
							onSubmit={(e) => {
								e.preventDefault();
								if (typed.trim()) resolve(isTypedAnswerCorrect(typed, round.track.title));
							}}
						>
							<input className="m-input" placeholder="Songtitel eintippen" value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="off" autoCorrect="off" />
							<button type="submit" className="m-btn primary">
								OK
							</button>
						</form>
					)}
				</>
			)}
			<div className="m-footer-space" />
		</>
	);
};

// ===========================================================================
// Equalizer
// ===========================================================================

const freqLabel = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(f));

/** Senkrechter Regler (−12 … +12 dB) */
const VSlider: FC<{ value: number; onChange: (v: number) => void; disabled?: boolean }> = ({ value, onChange, disabled }) => {
	const ref = useRef<HTMLDivElement>(null);
	const set = (clientY: number) => {
		const r = ref.current?.getBoundingClientRect();
		if (!r) return;
		const p = 1 - Math.min(1, Math.max(0, (clientY - r.top) / r.height));
		const v = Math.round((p * 24 - 12) * 2) / 2;
		if (v !== value) {
			if (v === 0 || Math.abs(v) === 12) haptic("select");
			onChange(v);
		}
	};
	const pct = ((value + 12) / 24) * 100;
	return (
		<div
			ref={ref}
			className={classNames("m-vslider", disabled && "disabled")}
			onPointerDown={(e) => {
				if (disabled) return;
				(e.target as HTMLElement).setPointerCapture(e.pointerId);
				set(e.clientY);
			}}
			onPointerMove={(e) => {
				if (disabled || !(e.buttons & 1) && e.pointerType === "mouse") return;
				if ((e.target as HTMLElement).hasPointerCapture?.(e.pointerId)) set(e.clientY);
			}}
		>
			<div className="m-vslider-zero" />
			<div className="m-vslider-fill" style={value >= 0 ? { bottom: "50%", height: `${pct - 50}%` } : { top: "50%", height: `${50 - pct}%` }} />
			<div className="m-vslider-thumb" style={{ bottom: `${pct}%` }} />
		</div>
	);
};

export const EqualizerView: FC = () => {
	const [eq, setEq] = useAtom(eqAtom);
	const [crossfade, setCrossfade] = useAtom(crossfadeAtom);
	const preset = EQ_PRESETS.find((p) => p.id === eq.preset);
	const curve = useMemo(() => {
		// weiche Linie durch die Bänder (nur zur Anzeige)
		const pts = eq.gains.map((g, i) => [(i / (eq.gains.length - 1)) * 300, 50 - (g / 12) * 40] as const);
		return pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
	}, [eq.gains]);
	return (
		<>
			<PageHeader title="Equalizer" back />
			{!isRealApp && <div className="m-card warn">Der Equalizer wirkt nur in der Verse-App, nicht in der Web-App.</div>}
			<Group>
				<Row icon="sliders" color="pink" label="Equalizer" right={<Switch checked={eq.enabled} onChange={(enabled) => setEq({ ...eq, enabled })} />} />
			</Group>
			<div className={classNames("m-eq", !eq.enabled && "off")}>
				<svg viewBox="0 0 300 100" className="m-eq-curve" preserveAspectRatio="none">
					<path d={curve} />
				</svg>
				<div className="m-eq-bands">
					{eq.gains.map((g, i) => (
						<div key={EQ_BAND_FREQS[i]} className="m-eq-band">
							<span className="m-eq-db">{g > 0 ? `+${g}` : g}</span>
							<VSlider
								value={g}
								disabled={!eq.enabled}
								onChange={(v) => {
									const gains = [...eq.gains];
									gains[i] = v;
									setEq({ ...eq, gains, preset: "custom" });
								}}
							/>
							<span className="m-eq-freq">{freqLabel(EQ_BAND_FREQS[i])}</span>
						</div>
					))}
				</div>
			</div>
			<div className="m-group-title" style={{ marginTop: 18 }}>
				Voreinstellungen
			</div>
			<div className="m-chips">
				{EQ_PRESETS.map((p) => (
					<button
						type="button"
						key={p.id}
						className={classNames("m-chip", eq.preset === p.id && "on")}
						onClick={() => {
							haptic("select");
							setEq({ ...eq, enabled: true, preset: p.id, preamp: p.preamp, gains: [...p.gains] });
						}}
					>
						{p.name}
					</button>
				))}
				{eq.preset === "custom" && <span className="m-chip on">Eigene</span>}
			</div>
			{preset && preset.preamp !== 0 && <div className="m-muted small" style={{ marginTop: 8 }}>Vorverstärkung {preset.preamp} dB gegen Übersteuern.</div>}
			<Group title="Übergänge" footer="Überblenden lässt den nächsten Song sanft einsetzen, während der aktuelle ausklingt.">
				<Row icon="wave" color="orange" label="Überblenden" sub={crossfade ? `${crossfade} Sekunden` : "Aus"} right={<Switch checked={crossfade > 0} onChange={(v) => setCrossfade(v ? 6 : 0)} />} />
				{crossfade > 0 && (
					<div className="m-grow slider">
						<input
							type="range"
							min={1}
							max={12}
							step={1}
							value={crossfade}
							onChange={(e) => setCrossfade(Number(e.target.value))}
							style={{ "--p": `${((crossfade - 1) / 11) * 100}%` } as React.CSSProperties}
						/>
					</div>
				)}
			</Group>
			<div className="m-footer-space" />
		</>
	);
};
