import { goBack } from "../utils/app-switch.ts";
import { musicPlayingAtom, musicVolumeAtom, onPlayOrResumeAtom } from "@applemusic-like-lyrics/react-full";
import { ArrowLeftIcon, ExternalLinkIcon, PlayIcon, ReloadIcon, SpeakerLoudIcon, TrackNextIcon } from "@radix-ui/react-icons";
import { Badge, Box, Button, Card, Checkbox, Flex, Grid, Kbd, SegmentedControl, Select, Spinner, Text, TextField } from "@radix-ui/themes";
import classNames from "classnames";
import { useAtom, useStore } from "jotai";
import { type CSSProperties, type FC, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { queueManager } from "../store.ts";
import { db } from "../db.ts";
import { useBlobUrl } from "../utils/hooks.ts";
import {
	buildRounds,
	DIFFICULTIES,
	type Difficulty,
	distinctTitles,
	grade,
	highscoreKey,
	isTypedAnswerCorrect,
	loadPool,
	normalizeTitle,
	QUIZ_GENRES,
	type QuizRound,
	type QuizSetup,
	type QuizSourceKind,
	type QuizTrack,
	quizHighscoresAtom,
	quizSetupAtom,
	roundScore,
	topLibraryArtist,
} from "../utils/quiz.ts";
import { shortcutRecording } from "../utils/shortcuts.ts";

// ---------------------------------------------------------------------------
// Audio-Ausschnitte
// ---------------------------------------------------------------------------

/** Spielt Ausschnitte unabhängig vom normalen Player (zählt nicht als Wiedergabe) */
class SnippetPlayer {
	private cache = new Map<string, Promise<HTMLAudioElement>>();
	private current?: HTMLAudioElement;
	private stopTimer = 0;
	private fadeTimer = 0;
	volume = 0.8;

	prepare(track: QuizTrack, start: number): Promise<HTMLAudioElement> {
		const key = `${track.id}@${start}`;
		let p = this.cache.get(key);
		if (!p) {
			p = this.load(track, start);
			this.cache.set(key, p);
			p.catch(() => this.cache.delete(key));
		}
		return p;
	}

	private async load(track: QuizTrack, start: number): Promise<HTMLAudioElement> {
		const open = (src: string) =>
			new Promise<HTMLAudioElement>((resolve, reject) => {
				const a = new Audio();
				a.preload = "auto";
				const fail = () => reject(new Error("Audio konnte nicht geladen werden"));
				a.addEventListener("error", fail, { once: true });
				a.addEventListener(
					"loadedmetadata",
					() => {
						const seekTo = Math.min(start, Math.max(0, (a.duration || start) - 3));
						a.addEventListener(
							"seeked",
							() => {
								a.removeEventListener("error", fail);
								resolve(a);
							},
							{ once: true },
						);
						if (Math.abs(a.currentTime - seekTo) < 0.05) {
							a.removeEventListener("error", fail);
							resolve(a);
						} else a.currentTime = seekTo;
					},
					{ once: true },
				);
				a.src = src;
				a.load();
			});
		if (track.online && track.preview) return open(track.preview);
		if (!track.filePath) throw new Error("Keine Datei");
		try {
			return await open(window.amll.music.mediaUrl(track.filePath));
		} catch {
			// Format, das Chromium nicht kann (APE, WMA …) → wie im Player über FFmpeg umwandeln
			const out = await window.amll.music.transcode(track.filePath);
			return open(window.amll.music.mediaUrl(out));
		}
	}

	private fadeTo(a: HTMLAudioElement, target: number, ms: number, then?: () => void) {
		clearInterval(this.fadeTimer);
		const from = a.volume;
		const t0 = performance.now();
		this.fadeTimer = window.setInterval(() => {
			const k = Math.min(1, (performance.now() - t0) / ms);
			a.volume = Math.max(0, Math.min(1, from + (target - from) * k));
			if (k >= 1) {
				clearInterval(this.fadeTimer);
				then?.();
			}
		}, 16);
	}

	/** Ausschnitt ab `start` für `seconds` Sekunden spielen */
	async play(a: HTMLAudioElement, start: number, seconds: number, onEnd?: () => void) {
		this.stop(false);
		this.current = a;
		a.currentTime = start;
		a.volume = 0;
		await a.play().catch(() => {});
		this.fadeTo(a, this.volume, 60);
		this.stopTimer = window.setTimeout(() => {
			this.fadeTo(a, 0, 120, () => {
				a.pause();
				onEnd?.();
			});
		}, seconds * 1000);
	}

	/** Nach der Auflösung den Song etwas länger laufen lassen */
	async reveal(a: HTMLAudioElement, start: number) {
		this.stop(false);
		this.current = a;
		if (a.paused) {
			a.currentTime = start;
			a.volume = 0;
			await a.play().catch(() => {});
		}
		this.fadeTo(a, this.volume, 200);
		this.stopTimer = window.setTimeout(() => this.fadeTo(a, 0, 1500, () => a.pause()), 12000);
	}

	stop(fade = true) {
		clearTimeout(this.stopTimer);
		const a = this.current;
		if (!a) return;
		if (fade && !a.paused) this.fadeTo(a, 0, 150, () => a.pause());
		else {
			clearInterval(this.fadeTimer);
			a.pause();
		}
	}

	dispose() {
		this.stop(false);
		for (const p of this.cache.values()) p.then((a) => (a.src = "")).catch(() => {});
		this.cache.clear();
	}
}

// ---------------------------------------------------------------------------
// Kleine Bausteine
// ---------------------------------------------------------------------------

const Bars: FC<{ playing: boolean; count?: number }> = ({ playing, count = 5 }) => (
	<div className={classNames("quiz-bars", playing && "playing")}>
		{Array.from({ length: count }, (_, i) => (
			<span key={i} style={{ animationDelay: `${(i * 137) % 600}ms` }} />
		))}
	</div>
);

const Cover: FC<{ track: QuizTrack; size: number; blur?: number; className?: string }> = ({ track, size, blur = 0, className }) => {
	const blobUrl = useBlobUrl(track.coverBlob);
	const url = blobUrl ?? track.coverUrl;
	return (
		<div
			className={classNames("quiz-cover", className)}
			style={{ width: size, height: size, backgroundImage: url ? `url(${url})` : undefined, filter: blur ? `blur(${blur}px) saturate(1.3)` : undefined }}
		>
			{!url && "♪"}
		</div>
	);
};

const TimerRing: FC<{ fraction: number; seconds: number; size?: number }> = ({ fraction, seconds, size = 64 }) => {
	const r = size / 2 - 5;
	const c = 2 * Math.PI * r;
	const danger = fraction < 0.25;
	return (
		<div className={classNames("quiz-timer", danger && "danger")} style={{ width: size, height: size }}>
			<svg width={size} height={size}>
				<circle cx={size / 2} cy={size / 2} r={r} className="track" />
				<circle cx={size / 2} cy={size / 2} r={r} className="bar" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0, fraction))} />
			</svg>
			<span>{Math.ceil(seconds)}</span>
		</div>
	);
};

/** Zahl, die sanft hochzählt */
function useCountUp(value: number, ms = 600) {
	const [shown, setShown] = useState(value);
	const from = useRef(value);
	useEffect(() => {
		const start = from.current;
		const t0 = performance.now();
		let raf = 0;
		const step = () => {
			const k = Math.min(1, (performance.now() - t0) / ms);
			const eased = 1 - (1 - k) ** 3;
			setShown(Math.round(start + (value - start) * eased));
			if (k < 1) raf = requestAnimationFrame(step);
			else from.current = value;
		};
		raf = requestAnimationFrame(step);
		return () => cancelAnimationFrame(raf);
	}, [value, ms]);
	return shown;
}

const Confetti: FC = () => {
	const pieces = useMemo(
		() =>
			Array.from({ length: 60 }, (_, i) => ({
				left: Math.random() * 100,
				delay: Math.random() * 0.6,
				duration: 1.8 + Math.random() * 1.4,
				color: ["#fa2d48", "#f5c542", "#30c56b", "#3a8bfd", "#b45cff", "#ff8a3d"][i % 6],
				rotate: Math.random() * 360,
			})),
		[],
	);
	return (
		<div className="quiz-confetti">
			{pieces.map((p, i) => (
				<span
					key={i}
					style={{ left: `${p.left}%`, background: p.color, animationDelay: `${p.delay}s`, animationDuration: `${p.duration}s`, transform: `rotate(${p.rotate}deg)` }}
				/>
			))}
		</div>
	);
};

function useDifficultyTexts() {
	const { t } = useTranslation();
	const name = (d: Difficulty) =>
		({
			easy: t("quiz.diff.easy", "Leicht"),
			medium: t("quiz.diff.medium", "Mittel"),
			hard: t("quiz.diff.hard", "Schwer"),
			extreme: t("quiz.diff.extreme", "Extrem"),
		})[d];
	const rules = (d: Difficulty) => {
		const c = DIFFICULTIES[d];
		const parts = [
			t("quiz.rule.snippet", "{{n}} s Ausschnitt", { n: c.snippet }),
			c.choices ? t("quiz.rule.choices", "{{n}} Antworten", { n: c.choices }) : t("quiz.rule.type", "Titel eintippen"),
			t("quiz.rule.time", "{{n}} s Zeit", { n: c.time }),
		];
		if (c.blurHint) parts.push(t("quiz.rule.blur", "Cover-Hinweis"));
		if (c.sameArtist) parts.push(t("quiz.rule.sameArtist", "fiese Auswahl"));
		return parts;
	};
	return { name, rules };
}

// ---------------------------------------------------------------------------
// Einrichtung
// ---------------------------------------------------------------------------

const SOURCES: { id: QuizSourceKind; icon: string }[] = [
	{ id: "library", icon: "📚" },
	{ id: "favorites", icon: "❤️" },
	{ id: "mix", icon: "🔀" },
	{ id: "artist", icon: "🎤" },
	{ id: "chart", icon: "🌍" },
	{ id: "genre", icon: "🎧" },
];

const SetupView: FC<{ onStart: () => void }> = ({ onStart }) => {
	const { t, i18n } = useTranslation();
	const [setup, setSetup] = useAtom(quizSetupAtom);
	const [highscores] = useAtom(quizHighscoresAtom);
	const [suggested, setSuggested] = useState("");
	const { name, rules } = useDifficultyTexts();
	const update = (patch: Partial<QuizSetup>) => setSetup((s) => ({ ...s, ...patch }));

	useEffect(() => {
		topLibraryArtist().then((a) => {
			setSuggested(a);
			setSetup((s) => (s.artist ? s : { ...s, artist: a }));
		});
	}, [setSetup]);

	const sourceText: Record<QuizSourceKind, [string, string]> = {
		library: [t("quiz.src.library", "Meine Bibliothek"), t("quiz.src.libraryDesc", "Alle deine Songs")],
		favorites: [t("quiz.src.favorites", "Lieblingssongs"), t("quiz.src.favoritesDesc", "Nur Songs mit ❤")],
		mix: [t("quiz.src.mix", "Mix"), t("quiz.src.mixDesc", "Bibliothek + Charts + ähnliche Künstler")],
		artist: [t("quiz.src.artist", "Künstler"), t("quiz.src.artistDesc", "Top-Songs eines Künstlers")],
		chart: [t("quiz.src.chart", "Charts"), t("quiz.src.chartDesc", "Die aktuellen Top 100")],
		genre: [t("quiz.src.genre", "Genre"), t("quiz.src.genreDesc", "Charts eines Genres")],
	};
	const online = setup.source === "chart" || setup.source === "genre" || setup.source === "artist" || setup.source === "mix";
	const record = highscores[highscoreKey(setup)];
	const canStart = setup.source !== "artist" || setup.artist.trim().length > 0;

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Enter" && canStart && (e.target as HTMLElement).tagName !== "INPUT") onStart();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [canStart, onStart]);

	return (
		<Flex direction="column" gap="5">
			<div className="quiz-hero">
				<Bars playing count={7} />
				<div>
					<Text as="div" size="8" weight="bold">
						{t("quiz.title", "Song-Quiz")}
					</Text>
					<Text as="div" size="3" className="quiz-hero-sub">
						{t("quiz.subtitle", "Erkennst du den Song nach ein paar Sekunden?")}
					</Text>
				</div>
			</div>

			<Box>
				<Text as="div" size="4" weight="bold" mb="2">
					{t("quiz.sourceTitle", "Woher kommen die Songs?")}
				</Text>
				<Grid columns={{ initial: "2", sm: "3" }} gap="3">
					{SOURCES.map((s) => (
						<button
							type="button"
							key={s.id}
							className={classNames("quiz-choice-card", setup.source === s.id && "selected")}
							onClick={() => update({ source: s.id })}
						>
							<span className="icon">{s.icon}</span>
							<span className="name">{sourceText[s.id][0]}</span>
							<span className="desc">{sourceText[s.id][1]}</span>
						</button>
					))}
				</Grid>
				{setup.source === "genre" && (
					<Flex mt="3" gap="2" align="center">
						<Text size="2">{t("quiz.genre", "Genre")}</Text>
						<Select.Root value={String(setup.genre)} onValueChange={(v) => update({ genre: Number(v) })}>
							<Select.Trigger />
							<Select.Content>
								{QUIZ_GENRES.map((g) => (
									<Select.Item key={g.id} value={String(g.id)}>
										{g.name}
									</Select.Item>
								))}
							</Select.Content>
						</Select.Root>
					</Flex>
				)}
				{setup.source === "artist" && (
					<Flex mt="3" gap="3" align="center" wrap="wrap">
						<TextField.Root
							style={{ minWidth: 260 }}
							placeholder={t("quiz.artistPlaceholder", "Künstler, z. B. Juice WRLD")}
							value={setup.artist}
							onChange={(e) => update({ artist: e.target.value })}
						/>
						{suggested && suggested !== setup.artist && (
							<Button variant="soft" size="1" onClick={() => update({ artist: suggested })}>
								{t("quiz.suggest", "Dein Top-Künstler: {{name}}", { name: suggested })}
							</Button>
						)}
						<Text as="label" size="2">
							<Flex gap="2" align="center">
								<Checkbox checked={setup.related} onCheckedChange={(v) => update({ related: !!v })} />
								{t("quiz.related", "Ähnliche Künstler mischen")}
							</Flex>
						</Text>
					</Flex>
				)}
				{online && (
					<Text as="div" size="1" color="gray" mt="2">
						{t("quiz.onlineNote", "Songs außerhalb deiner Bibliothek sind 30-Sekunden-Vorschauen von Deezer (Internet nötig).")}
					</Text>
				)}
			</Box>

			<Box>
				<Text as="div" size="4" weight="bold" mb="2">
					{t("quiz.difficulty", "Schwierigkeit")}
				</Text>
				<Grid columns={{ initial: "2", md: "4" }} gap="3">
					{(Object.keys(DIFFICULTIES) as Difficulty[]).map((d) => (
						<button
							type="button"
							key={d}
							className={classNames("quiz-choice-card", "difficulty", d, setup.difficulty === d && "selected")}
							onClick={() => update({ difficulty: d })}
						>
							<span className="icon">{DIFFICULTIES[d].icon}</span>
							<span className="name">
								{name(d)} <span className="mult">×{DIFFICULTIES[d].multiplier}</span>
							</span>
							<span className="desc">{rules(d).join(" · ")}</span>
						</button>
					))}
				</Grid>
			</Box>

			<Flex align="center" gap="4" wrap="wrap">
				<Text size="4" weight="bold">
					{t("quiz.rounds", "Runden")}
				</Text>
				<SegmentedControl.Root value={String(setup.rounds)} onValueChange={(v) => update({ rounds: Number(v) })}>
					{[5, 10, 15, 20].map((n) => (
						<SegmentedControl.Item key={n} value={String(n)}>
							{n}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
				<Box style={{ flex: 1 }} />
				{record && (
					<Badge size="3" variant="soft" color="amber">
						🏆{" "}
						{t("quiz.record", "Rekord: {{score}} Punkte ({{correct}}/{{rounds}})", {
							score: record.score.toLocaleString(i18n.language),
							correct: record.correct,
							rounds: record.rounds,
						})}
					</Badge>
				)}
				<Button size="4" disabled={!canStart} onClick={onStart} className="quiz-start">
					<PlayIcon width={20} height={20} />
					{t("quiz.start", "Quiz starten")}
				</Button>
			</Flex>
		</Flex>
	);
};

// ---------------------------------------------------------------------------
// Spiel
// ---------------------------------------------------------------------------

interface RoundResult {
	track: QuizTrack;
	correct: boolean;
	points: number;
	answer: string;
	time: number;
}

const GameView: FC<{
	setup: QuizSetup;
	rounds: QuizRound[];
	player: SnippetPlayer;
	onFinish: (results: RoundResult[], bestStreak: number) => void;
	onQuit: () => void;
}> = ({ setup, rounds, player, onFinish, onQuit }) => {
	const { t } = useTranslation();
	const cfg = DIFFICULTIES[setup.difficulty];
	const [index, setIndex] = useState(0);
	const [countdown, setCountdown] = useState(3);
	// Audio immer zusammen mit der Runde merken: sonst würde beim Rundenwechsel kurz noch das
	// Audio der vorherigen Runde als „bereit“ gelten und automatisch abgespielt
	const [loaded, setLoaded] = useState<{ index: number; audio: HTMLAudioElement } | null>(null);
	const [loadError, setLoadError] = useState(false);
	const [playing, setPlaying] = useState(false);
	const [started, setStarted] = useState<number | null>(null);
	const [now, setNow] = useState(performance.now());
	const [answered, setAnswered] = useState<{ correct: boolean; chosen?: string; points: number } | null>(null);
	const [replaysLeft, setReplaysLeft] = useState(cfg.replays);
	const [extendsUsed, setExtendsUsed] = useState(0);
	const [jokersLeft, setJokersLeft] = useState(cfg.jokers);
	const [removed, setRemoved] = useState<string[]>([]);
	const [typed, setTyped] = useState("");
	const [shake, setShake] = useState(false);
	const results = useRef<RoundResult[]>([]);
	const [score, setScore] = useState(0);
	const [streak, setStreak] = useState(0);
	const bestStreak = useRef(0);
	const inputRef = useRef<HTMLInputElement>(null);
	const shownScore = useCountUp(score);
	const round = rounds[index];
	const audio = loaded?.index === index ? loaded.audio : null;
	const snippetLen = cfg.snippet + extendsUsed * 2;

	// 3-2-1-Countdown vor der ersten Runde
	useEffect(() => {
		if (countdown <= 0) return;
		const timer = setTimeout(() => setCountdown((c) => c - 1), 750);
		return () => clearTimeout(timer);
	}, [countdown]);

	// Audio der aktuellen Runde laden, nächste Runde schon vorladen
	useEffect(() => {
		let cancelled = false;
		setLoadError(false);
		player.prepare(round.track, round.start).then(
			(a) => !cancelled && setLoaded({ index, audio: a }),
			() => !cancelled && setLoadError(true),
		);
		const next = rounds[index + 1];
		if (next) player.prepare(next.track, next.start).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [index, round, rounds, player]);

	const playSnippet = useCallback(
		(len: number) => {
			if (!audio) return;
			setPlaying(true);
			player.play(audio, round.start, len, () => setPlaying(false));
			setStarted((s) => s ?? performance.now());
		},
		[audio, player, round.start],
	);

	// Automatisch starten, sobald geladen und der Countdown vorbei ist
	useEffect(() => {
		if (audio && countdown <= 0 && started === null && !answered) playSnippet(cfg.snippet);
	}, [audio, countdown, started, answered, playSnippet, cfg.snippet]);

	// Nicht ladbarer Song → Runde überspringen
	useEffect(() => {
		if (!loadError) return;
		toast.warn(t("quiz.skipBroken", "„{{title}}“ konnte nicht geladen werden – übersprungen", { title: round.track.title }), { autoClose: 2000 });
		const timer = setTimeout(() => next(true), 300);
		return () => clearTimeout(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [loadError]);

	// Uhr
	useEffect(() => {
		if (started === null || answered) return;
		let raf = 0;
		const tick = () => {
			setNow(performance.now());
			raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	}, [started, answered]);

	const elapsed = started === null ? 0 : (now - started) / 1000;
	const timeLeft = Math.max(0, cfg.time - elapsed);

	const answer = useCallback(
		(choice: QuizTrack | string | null) => {
			if (answered) return;
			const correct =
				choice === null
					? false
					: typeof choice === "string"
						? isTypedAnswerCorrect(choice, round.track.title)
						: normalizeTitle(choice.title) === normalizeTitle(round.track.title);
			const newStreak = correct ? streak + 1 : 0;
			const points = correct ? roundScore(setup.difficulty, timeLeft / cfg.time, extendsUsed, newStreak) : 0;
			bestStreak.current = Math.max(bestStreak.current, newStreak);
			setStreak(newStreak);
			setScore((s) => s + points);
			setAnswered({ correct, chosen: typeof choice === "string" ? choice : choice?.id, points });
			if (!correct) {
				setShake(true);
				setTimeout(() => setShake(false), 500);
			}
			results.current.push({
				track: round.track,
				correct,
				points,
				answer: choice === null ? "" : typeof choice === "string" ? choice : choice.title,
				time: elapsed,
			});
			setPlaying(false);
			if (audio) player.reveal(audio, round.start);
		},
		[answered, round, streak, setup.difficulty, timeLeft, cfg.time, extendsUsed, elapsed, audio, player],
	);

	// Zeit abgelaufen
	useEffect(() => {
		if (started !== null && !answered && timeLeft <= 0) answer(null);
	}, [timeLeft, started, answered, answer]);

	const next = (skipped = false) => {
		player.stop();
		if (skipped && !answered) {
			results.current.push({ track: round.track, correct: false, points: 0, answer: "", time: 0 });
		}
		if (index + 1 >= rounds.length) {
			onFinish(results.current, bestStreak.current);
			return;
		}
		setIndex((i) => i + 1);
		setStarted(null);
		setAnswered(null);
		setReplaysLeft(cfg.replays);
		setExtendsUsed(0);
		setRemoved([]);
		setTyped("");
		setPlaying(false);
	};

	const applyJoker = () => {
		if (!jokersLeft || answered || !round.options.length) return;
		const wrong = round.options.filter((o) => o.id !== round.track.id && !removed.includes(o.id));
		const drop = wrong.sort(() => Math.random() - 0.5).slice(0, Math.floor(round.options.length / 2));
		setRemoved((r) => [...r, ...drop.map((d) => d.id)]);
		setJokersLeft((j) => j - 1);
	};

	const extend = () => {
		if (answered || extendsUsed >= cfg.extends || !audio) return;
		setExtendsUsed((n) => n + 1);
		playSnippet(snippetLen + 2);
	};

	const replay = () => {
		if (answered || replaysLeft <= 0 || !audio) return;
		setReplaysLeft((n) => n - 1);
		playSnippet(snippetLen);
	};

	// Tastatur: 1–6 antworten, Leertaste nochmal, Enter weiter
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const inInput = (e.target as HTMLElement).tagName === "INPUT";
			if (answered && (e.key === "Enter" || e.key === " ")) {
				e.preventDefault();
				next();
				return;
			}
			if (inInput) return;
			const n = Number(e.key);
			if (n >= 1 && n <= round.options.length) {
				const opt = round.options[n - 1];
				if (!removed.includes(opt.id)) answer(opt);
			} else if (e.key === " ") {
				e.preventDefault();
				replay();
			} else if (e.key.toLowerCase() === "e") extend();
			else if (e.key.toLowerCase() === "j") applyJoker();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	});

	useEffect(() => {
		if (!answered && cfg.choices === 0 && countdown <= 0) inputRef.current?.focus();
	}, [index, answered, cfg.choices, countdown]);

	const showArtistInOptions = new Set(round.options.map((o) => o.artist.toLowerCase())).size > 1;

	if (countdown > 0) {
		return (
			<div className="quiz-countdown" key={countdown}>
				{countdown}
			</div>
		);
	}

	return (
		<Flex direction="column" gap="4" className={classNames("quiz-game", shake && "shake")}>
			{/* Kopfzeile */}
			<Flex align="center" gap="3" wrap="wrap">
				<Button variant="ghost" color="gray" onClick={onQuit}>
					<ArrowLeftIcon />
					{t("quiz.quit", "Beenden")}
				</Button>
				<Text size="2" color="gray">
					{t("quiz.roundOf", "Runde {{n}} von {{total}}", { n: index + 1, total: rounds.length })}
				</Text>
				<Box style={{ flex: 1 }} />
				{streak >= 2 && (
					<Badge size="2" color="orange" variant="solid" className="quiz-streak">
						🔥 {streak}
						{streak >= 5 ? " ×2" : streak >= 3 ? " ×1.5" : ""}
					</Badge>
				)}
				<Text size="6" weight="bold" className="quiz-score">
					{shownScore.toLocaleString()}
				</Text>
			</Flex>
			<div className="quiz-progress">
				{rounds.map((_, i) => {
					const r = results.current[i];
					return <span key={i} className={classNames(i === index && "current", r && (r.correct ? "ok" : "bad"))} />;
				})}
			</div>

			{/* Mitte: Cover / Visualisierung + Uhr */}
			<Flex gap="5" align="center" justify="center" wrap="wrap" className="quiz-stage">
				<div className="quiz-cover-wrap">
					{answered ? (
						<Cover track={round.track} size={220} className="revealed" />
					) : cfg.blurHint ? (
						<Cover track={round.track} size={220} blur={26} />
					) : (
						<div className="quiz-mystery">
							<Bars playing={playing} count={9} />
							<span>?</span>
						</div>
					)}
					{answered && answered.points > 0 && <div className="quiz-points-pop">+{answered.points}</div>}
				</div>
				<Flex direction="column" gap="3" align="center">
					{answered ? (
						<Box className={classNames("quiz-verdict", answered.correct ? "ok" : "bad")}>
							<Text as="div" size="6" weight="bold">
								{answered.correct ? t("quiz.correct", "Richtig! 🎉") : timeLeft <= 0 && !answered.chosen ? t("quiz.timeout", "Zeit abgelaufen ⏰") : t("quiz.wrong", "Leider falsch")}
							</Text>
							<Text as="div" size="5" weight="bold" mt="2">
								{round.track.title}
							</Text>
							<Text as="div" size="2" color="gray">
								{round.track.artist}
								{round.track.album ? ` · ${round.track.album}` : ""}
							</Text>
						</Box>
					) : (
						<>
							<TimerRing fraction={timeLeft / cfg.time} seconds={timeLeft} size={88} />
							<Flex gap="2" wrap="wrap" justify="center">
								<Button variant="soft" disabled={!audio || replaysLeft <= 0 || playing} onClick={replay}>
									<SpeakerLoudIcon />
									{cfg.replays > 50
										? t("quiz.replay", "Nochmal")
										: t("quiz.replayN", "Nochmal ({{n}})", { n: replaysLeft })}
									<Kbd size="1">␣</Kbd>
								</Button>
								{cfg.extends > 0 && (
									<Button variant="soft" color="amber" disabled={!audio || extendsUsed >= cfg.extends} onClick={extend}>
										{t("quiz.extend", "+2 s hören (−25 %)")}
										<Kbd size="1">E</Kbd>
									</Button>
								)}
								{cfg.jokers > 0 && round.options.length > 0 && (
									<Button variant="soft" color="violet" disabled={!jokersLeft} onClick={applyJoker}>
										50:50 ({jokersLeft})
										<Kbd size="1">J</Kbd>
									</Button>
								)}
							</Flex>
							{!audio && !loadError && (
								<Flex gap="2" align="center">
									<Spinner />
									<Text size="1" color="gray">
										{t("quiz.loadingSong", "Lade Ausschnitt …")}
									</Text>
								</Flex>
							)}
						</>
					)}
				</Flex>
			</Flex>

			{/* Antworten */}
			{round.options.length > 0 ? (
				<Grid columns={{ initial: "1", sm: "2", md: round.options.length > 4 ? "3" : "2" }} gap="3">
					{round.options.map((o, i) => {
						const isRight = o.id === round.track.id;
						const state = answered ? (isRight ? "right" : answered.chosen === o.id ? "wrong" : "dim") : removed.includes(o.id) ? "removed" : "";
						return (
							<button
								type="button"
								key={o.id}
								className={classNames("quiz-option", state)}
								disabled={!!answered || removed.includes(o.id) || started === null}
								onClick={() => answer(o)}
							>
								<span className="num">{i + 1}</span>
								<span className="txt">
									<span className="title">{o.title}</span>
									{showArtistInOptions && <span className="artist">{o.artist}</span>}
								</span>
							</button>
						);
					})}
				</Grid>
			) : (
				<form
					onSubmit={(e) => {
						e.preventDefault();
						if (!answered && typed.trim()) answer(typed);
					}}
				>
					<Flex gap="2">
						<TextField.Root
							ref={inputRef}
							size="3"
							style={{ flex: 1 }}
							disabled={!!answered || started === null}
							placeholder={t("quiz.typePlaceholder", "Songtitel eintippen und Enter drücken …")}
							value={typed}
							onChange={(e) => setTyped(e.target.value)}
						/>
						<Button size="3" type="submit" disabled={!!answered || !typed.trim()}>
							{t("quiz.submit", "Raten")}
						</Button>
						<Button size="3" type="button" variant="soft" color="gray" disabled={!!answered} onClick={() => answer(null)}>
							{t("quiz.giveUp", "Aufgeben")}
						</Button>
					</Flex>
					{answered && !answered.correct && answered.chosen && (
						<Text as="div" size="2" color="gray" mt="2">
							{t("quiz.yourAnswer", "Deine Antwort: „{{a}}“", { a: answered.chosen })}
						</Text>
					)}
				</form>
			)}

			{answered && (
				<Flex gap="2" justify="end" wrap="wrap">
					{!round.track.online && (
						<Button
							variant="soft"
							onClick={async () => {
								const song = await db.songs.get(round.track.id);
								if (song) {
									queueManager.addToQueue(song);
									toast.success(t("quiz.queued", "Zur Warteschlange hinzugefügt"), { autoClose: 1500 });
								}
							}}
						>
							{t("quiz.queue", "Später anhören")}
						</Button>
					)}
					{round.track.link && (
						<Button variant="soft" onClick={() => window.amll.shell.openExternal(round.track.link!)}>
							<ExternalLinkIcon />
							{t("quiz.openDeezer", "Auf Deezer öffnen")}
						</Button>
					)}
					<Button size="3" onClick={() => next()}>
						{index + 1 >= rounds.length ? t("quiz.showResult", "Ergebnis anzeigen") : t("quiz.next", "Weiter")}
						<TrackNextIcon />
						<Kbd size="1">↵</Kbd>
					</Button>
				</Flex>
			)}
		</Flex>
	);
};

// ---------------------------------------------------------------------------
// Ergebnis
// ---------------------------------------------------------------------------

const ResultView: FC<{
	setup: QuizSetup;
	results: RoundResult[];
	bestStreak: number;
	newRecord: boolean;
	onAgain: () => void;
	onSetup: () => void;
}> = ({ setup, results, bestStreak, newRecord, onAgain, onSetup }) => {
	const { t } = useTranslation();
	const { name } = useDifficultyTexts();
	const total = results.reduce((n, r) => n + r.points, 0);
	const correct = results.filter((r) => r.correct).length;
	const shown = useCountUp(total, 1400);
	const g = grade(correct, results.length);
	const answeredTimes = results.filter((r) => r.correct).map((r) => r.time);
	const avg = answeredTimes.length ? answeredTimes.reduce((a, b) => a + b, 0) / answeredTimes.length : 0;
	const comment =
		g.letter === "S"
			? t("quiz.comment.s", "Unglaublich – du kennst wirklich jeden Song!")
			: g.letter === "A"
				? t("quiz.comment.a", "Starke Leistung!")
				: g.letter === "B"
					? t("quiz.comment.b", "Gut gemacht!")
					: g.letter === "C"
						? t("quiz.comment.c", "Da geht noch was.")
						: t("quiz.comment.d", "Übung macht den Meister 😅");

	return (
		<Flex direction="column" gap="5" align="center" className="quiz-result">
			{newRecord && total > 0 && <Confetti />}
			<div className="quiz-grade" style={{ "--grade": g.color } as CSSProperties}>
				{g.letter}
			</div>
			<Text size="3" color="gray">
				{comment}
			</Text>
			<Text size="9" weight="bold" className="quiz-total">
				{shown.toLocaleString()}
			</Text>
			{newRecord && total > 0 && (
				<Badge size="3" color="amber" variant="solid">
					🏆 {t("quiz.newRecord", "Neuer Rekord!")}
				</Badge>
			)}
			<Grid columns={{ initial: "2", sm: "4" }} gap="3" width="100%">
				<Card>
					<Text as="div" size="1" color="gray">
						{t("quiz.stat.correct", "Richtig")}
					</Text>
					<Text as="div" size="5" weight="bold">
						{correct} / {results.length}
					</Text>
				</Card>
				<Card>
					<Text as="div" size="1" color="gray">
						{t("quiz.stat.streak", "Beste Serie")}
					</Text>
					<Text as="div" size="5" weight="bold">
						🔥 {bestStreak}
					</Text>
				</Card>
				<Card>
					<Text as="div" size="1" color="gray">
						{t("quiz.stat.avg", "Ø Antwortzeit")}
					</Text>
					<Text as="div" size="5" weight="bold">
						{avg ? `${avg.toFixed(1)} s` : "–"}
					</Text>
				</Card>
				<Card>
					<Text as="div" size="1" color="gray">
						{t("quiz.difficulty", "Schwierigkeit")}
					</Text>
					<Text as="div" size="5" weight="bold">
						{DIFFICULTIES[setup.difficulty].icon} {name(setup.difficulty)}
					</Text>
				</Card>
			</Grid>
			<Flex gap="3">
				<Button size="3" onClick={onAgain}>
					<ReloadIcon />
					{t("quiz.again", "Nochmal")}
				</Button>
				<Button size="3" variant="soft" onClick={onSetup}>
					{t("quiz.change", "Einstellungen ändern")}
				</Button>
			</Flex>
			<Card style={{ width: "100%" }}>
				<Flex direction="column" gap="2">
					{results.map((r, i) => (
						<Flex key={i} gap="3" align="center" className="quiz-result-row">
							<Text size="2" color="gray" style={{ width: 22, textAlign: "right" }}>
								{i + 1}
							</Text>
							<Cover track={r.track} size={40} />
							<Box style={{ flex: 1, minWidth: 0 }}>
								<Text as="div" size="2" weight="bold" truncate>
									{r.track.title}
								</Text>
								<Text as="div" size="1" color="gray" truncate>
									{r.track.artist}
									{!r.correct && r.answer ? ` · ${t("quiz.youSaid", "du: „{{a}}“", { a: r.answer })}` : ""}
								</Text>
							</Box>
							<Text size="2" weight="bold" color={r.correct ? "green" : "red"}>
								{r.correct ? `+${r.points}` : "✗"}
							</Text>
						</Flex>
					))}
				</Flex>
			</Card>
		</Flex>
	);
};

// ---------------------------------------------------------------------------
// Seite
// ---------------------------------------------------------------------------

export const QuizPage: FC = () => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const store = useStore();
	const [setup] = useAtom(quizSetupAtom);
	const [highscores, setHighscores] = useAtom(quizHighscoresAtom);
	const [phase, setPhase] = useState<"setup" | "loading" | "game" | "result">("setup");
	const [rounds, setRounds] = useState<QuizRound[]>([]);
	const [result, setResult] = useState<{ results: RoundResult[]; bestStreak: number; newRecord: boolean } | null>(null);
	const [gameKey, setGameKey] = useState(0);
	const playerRef = useRef<SnippetPlayer | null>(null);
	const pausedMusic = useRef(false);
	const poolCache = useRef<{ key: string; pool: QuizTrack[] } | null>(null);

	if (!playerRef.current) playerRef.current = new SnippetPlayer();
	const player = playerRef.current;

	// Beim Verlassen aufräumen und die vorher laufende Musik fortsetzen
	useEffect(
		() => () => {
			player.dispose();
			shortcutRecording.active = false;
			if (pausedMusic.current) store.get(onPlayOrResumeAtom).onEmit?.();
		},
		[player, store],
	);

	// Während des Spiels keine Player-Tastenkürzel (Leertaste usw. gehören dem Quiz)
	useEffect(() => {
		shortcutRecording.active = phase === "game";
	}, [phase]);

	const start = async () => {
		setPhase("loading");
		player.volume = Math.max(0.15, store.get(musicVolumeAtom));
		if (store.get(musicPlayingAtom)) {
			store.get(onPlayOrResumeAtom).onEmit?.();
			pausedMusic.current = true;
		}
		try {
			const key = JSON.stringify([setup.source, setup.genre, setup.artist, setup.related]);
			const pool = poolCache.current?.key === key ? poolCache.current.pool : await loadPool(setup);
			poolCache.current = { key, pool };
			const cfg = DIFFICULTIES[setup.difficulty];
			const unique = distinctTitles(pool);
			const needed = Math.max(cfg.choices, 4);
			if (unique < needed) {
				toast.error(t("quiz.tooFew", "Zu wenige Songs für ein Quiz ({{n}}). Wähle eine andere Quelle.", { n: unique }));
				setPhase("setup");
				return;
			}
			const count = Math.min(setup.rounds, unique);
			if (count < setup.rounds) toast.info(t("quiz.fewerRounds", "Nur {{n}} verschiedene Songs – das Quiz hat {{n}} Runden.", { n: count }));
			setRounds(buildRounds(pool, setup.difficulty, count));
			setGameKey((k) => k + 1);
			setPhase("game");
		} catch (e) {
			toast.error(t("quiz.loadFailed", "Songs konnten nicht geladen werden: {{msg}}", { msg: String((e as Error)?.message ?? e) }));
			setPhase("setup");
		}
	};

	const finish = (results: RoundResult[], bestStreak: number) => {
		player.stop();
		const total = results.reduce((n, r) => n + r.points, 0);
		const key = highscoreKey(setup);
		const old = highscores[key];
		const newRecord = !old || total > old.score;
		if (newRecord && total > 0) {
			setHighscores((h) => ({ ...h, [key]: { score: total, correct: results.filter((r) => r.correct).length, rounds: results.length, at: Date.now() } }));
		}
		setResult({ results, bestStreak, newRecord });
		setPhase("result");
	};

	return (
		<div className="page-scroll quiz-page">
			<div className="page-container" style={{ maxWidth: 900 }}>
				{phase === "setup" && (
					<Flex mt="4" mb="2">
						<Button variant="soft" onClick={() => goBack(navigate)}>
							<ArrowLeftIcon />
							{t("common.page.back", "Zurück")}
						</Button>
					</Flex>
				)}
				<Box mt={phase === "setup" ? "2" : "5"}>
					{phase === "setup" && <SetupView onStart={start} />}
					{phase === "loading" && (
						<Flex direction="column" align="center" gap="3" mt="9">
							<Bars playing count={9} />
							<Text color="gray">{t("quiz.loading", "Songs werden gemischt …")}</Text>
						</Flex>
					)}
					{phase === "game" && (
						<GameView
							key={gameKey}
							setup={setup}
							rounds={rounds}
							player={player}
							onFinish={finish}
							onQuit={() => {
								player.stop();
								setPhase("setup");
							}}
						/>
					)}
					{phase === "result" && result && (
						<ResultView setup={setup} {...result} onAgain={start} onSetup={() => setPhase("setup")} />
					)}
				</Box>
			</div>
		</div>
	);
};

export default QuizPage;
