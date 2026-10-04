import { type FC, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmtNumber, LISTENER_TEXT, renderShareImage, type WrappedData } from "../utils/wrapped-core.ts";
import "./wrapped.css";

/**
 * Rückblick als Story (wie Spotify Wrapped): Seiten nacheinander, oben Fortschrittsbalken,
 * rechts tippen = weiter, links = zurück, gedrückt halten = anhalten. Läuft am PC und auf dem iPhone.
 */

interface Slide {
	id: string;
	bg: string;
	content: ReactNode;
	/** Letzte Seite bleibt stehen */
	hold?: boolean;
}

const DURATION = 6500;

/** Zahl zählt beim Einblenden hoch */
const CountUp: FC<{ value: number; ms?: number }> = ({ value, ms = 1400 }) => {
	const [shown, setShown] = useState(0);
	useEffect(() => {
		const start = performance.now();
		let raf = 0;
		const step = (t: number) => {
			const p = Math.min(1, (t - start) / ms);
			setShown(value * (1 - (1 - p) ** 3));
			if (p < 1) raf = requestAnimationFrame(step);
		};
		raf = requestAnimationFrame(step);
		return () => cancelAnimationFrame(raf);
	}, [value, ms]);
	return <>{fmtNumber(shown)}</>;
};

const Art: FC<{ src: string; size: number; round?: boolean; className?: string }> = ({ src, size, round, className }) => (
	<div
		className={`vw-art ${className ?? ""}`}
		style={{ width: size, height: size, borderRadius: round ? "50%" : size * 0.08, backgroundImage: src ? `url("${src}")` : undefined }}
	/>
);

export const WrappedStories: FC<{
	data: WrappedData;
	coverFor: (songId: string) => string;
	userName?: string;
	onClose: () => void;
	/** Bild teilen (iPhone: Teilen-Menü, PC: speichern) */
	onShare: (png: Blob) => void | Promise<void>;
}> = ({ data, coverFor, userName, onClose, onShare }) => {
	const slides = useMemo<Slide[]>(() => {
		const list: Slide[] = [];
		const top = data.topSongs[0];
		list.push({
			id: "intro",
			bg: "linear-gradient(160deg,#ff2d55,#7a1fd6 60%,#1a0b3d)",
			content: (
				<div className="vw-center">
					<div className="vw-kicker vw-in">{userName ? `${userName}, das war` : "Das war"}</div>
					<div className="vw-giant vw-in d1">{data.periodLabel}</div>
					<div className="vw-sub vw-in d2">Dein Verse Rückblick</div>
				</div>
			),
		});
		list.push({
			id: "minutes",
			bg: "linear-gradient(160deg,#0a84ff,#5e5ce6 55%,#0b1440)",
			content: (
				<div className="vw-center">
					<div className="vw-kicker vw-in">Du hast</div>
					<div className="vw-giant vw-in d1">
						<CountUp value={data.totalMinutes} />
					</div>
					<div className="vw-title vw-in d2">Minuten Musik gehört</div>
					<div className="vw-sub vw-in d3">
						Das sind {fmtNumber(data.totalMinutes / 60)} Stunden · {fmtNumber(data.plays)} Wiedergaben · {fmtNumber(data.distinctSongs)} Songs
					</div>
				</div>
			),
		});
		if (top) {
			list.push({
				id: "top",
				bg: "linear-gradient(170deg,#ff9f0a,#ff375f 55%,#3d0a1e)",
				content: (
					<div className="vw-center">
						<div className="vw-kicker vw-in">Dein Song Nr. 1</div>
						<Art src={coverFor(top.songId)} size={230} className="vw-pop d1 vw-glow" />
						<div className="vw-title vw-in d2">{top.name}</div>
						<div className="vw-sub vw-in d3">{top.artists}</div>
						<div className="vw-pill vw-in d4">
							{top.plays ? `${fmtNumber(top.plays)}× gehört` : `${fmtNumber(top.minutes)} Minuten`}
						</div>
					</div>
				),
			});
		}
		if (data.topSongs.length > 1) {
			list.push({
				id: "top5",
				bg: "linear-gradient(165deg,#30d158,#0a84ff 60%,#06203a)",
				content: (
					<div className="vw-stack">
						<div className="vw-title vw-in">Deine Top-Songs</div>
						{data.topSongs.slice(0, 5).map((s, i) => (
							<div className={`vw-row vw-in d${i + 1}`} key={s.songId}>
								<span className="vw-rank">{i + 1}</span>
								<Art src={coverFor(s.songId)} size={56} />
								<div className="vw-row-meta">
									<b>{s.name}</b>
									<span>{s.plays ? `${s.plays}× gehört` : `${fmtNumber(s.minutes)} Min.`}</span>
								</div>
							</div>
						))}
					</div>
				),
			});
		}
		if (data.topEras.length) {
			const era = data.topEras[0];
			list.push({
				id: "era",
				bg: `linear-gradient(160deg,hsl(${(era.era.length * 47) % 360} 80% 52%),#2a0f4a 60%,#0d0620)`,
				content: (
					<div className="vw-stack">
						<div className="vw-kicker vw-in">Deine Ära</div>
						<div className="vw-big vw-in d1">{era.era}</div>
						<div className="vw-sub vw-in d2">{Math.round(era.share * 100)} % deiner Hörzeit</div>
						<div className="vw-bars">
							{data.topEras.slice(0, 4).map((e, i) => (
								<div className={`vw-bar vw-in d${i + 3}`} key={e.era}>
									<span>{e.era}</span>
									<div>
										<i style={{ width: `${Math.max(4, e.share * 100)}%`, animationDelay: `${0.5 + i * 0.12}s` }} />
									</div>
								</div>
							))}
						</div>
					</div>
				),
			});
		}
		if (data.versionFamily && data.versionFamily.versions > 1) {
			const f = data.versionFamily;
			list.push({
				id: "versions",
				bg: "linear-gradient(160deg,#bf5af2,#ff2d55 60%,#2a061a)",
				content: (
					<div className="vw-center">
						<div className="vw-kicker vw-in">Versions-Jäger</div>
						<Art src={coverFor(f.songId)} size={170} className="vw-pop d1" />
						<div className="vw-title vw-in d2">{f.name}</div>
						<div className="vw-sub vw-in d3">
							Davon hast du {f.versions} verschiedene Versionen gehört – {fmtNumber(f.minutes)} Minuten lang.
						</div>
					</div>
				),
			});
		}
		if (data.topArtists.length > 1) {
			list.push({
				id: "artists",
				bg: "linear-gradient(165deg,#64d2ff,#5e5ce6 55%,#14123a)",
				content: (
					<div className="vw-stack">
						<div className="vw-title vw-in">Deine Top-Künstler</div>
						{data.topArtists.slice(0, 5).map((a, i) => (
							<div className={`vw-row vw-in d${i + 1}`} key={a.name}>
								<span className="vw-rank">{i + 1}</span>
								<Art src={coverFor(a.songId)} size={56} round />
								<div className="vw-row-meta">
									<b>{a.name}</b>
									<span>{fmtNumber(a.minutes)} Min.</span>
								</div>
							</div>
						))}
					</div>
				),
			});
		}
		const lt = LISTENER_TEXT[data.listener];
		list.push({
			id: "listener",
			bg: data.listener === "night" ? "linear-gradient(170deg,#1c1c5e,#3a1c71 50%,#000)" : "linear-gradient(170deg,#ffd60a,#ff9f0a 50%,#5a1d00)",
			content: (
				<div className="vw-center">
					<div className="vw-emoji vw-pop">{lt.emoji}</div>
					<div className="vw-kicker vw-in d1">Du bist</div>
					<div className="vw-big vw-in d2">{lt.title}</div>
					<div className="vw-sub vw-in d3">
						{lt.text} Am meisten hörst du um {data.peakHour} Uhr.
					</div>
				</div>
			),
		});
		if (data.streakDays > 1 || data.busiestDay || data.newSongs > 0) {
			list.push({
				id: "facts",
				bg: "linear-gradient(165deg,#ff375f,#ff9f0a 60%,#3a1400)",
				content: (
					<div className="vw-stack">
						{data.streakDays > 1 && (
							<div className="vw-fact vw-in">
								<b>{data.streakDays} Tage</b>
								<span>am Stück Musik gehört</span>
							</div>
						)}
						{data.busiestDay && (
							<div className="vw-fact vw-in d1">
								<b>{fmtNumber(data.busiestDay.minutes)} Minuten</b>
								<span>an deinem aktivsten Tag – {data.busiestDay.date}</span>
							</div>
						)}
						{data.topMonth && (
							<div className="vw-fact vw-in d2">
								<b>{data.topMonth.label}</b>
								<span>war dein stärkster Monat</span>
							</div>
						)}
						{data.newSongs > 0 && (
							<div className="vw-fact vw-in d3">
								<b>{fmtNumber(data.newSongs)} Songs</b>
								<span>zum ersten Mal gehört</span>
							</div>
						)}
					</div>
				),
			});
		}
		list.push({
			id: "summary",
			hold: true,
			bg: "linear-gradient(160deg,#ff2d55,#7a1fd6 60%,#140a2e)",
			content: <Summary data={data} coverFor={coverFor} userName={userName} onShare={onShare} />,
		});
		return list;
	}, [data, coverFor, userName, onShare]);

	const [index, setIndex] = useState(0);
	const [paused, setPaused] = useState(false);
	const [progress, setProgress] = useState(0);
	const elapsed = useRef(0);
	const slide = slides[index];

	const go = useCallback(
		(dir: 1 | -1) => {
			elapsed.current = 0;
			setProgress(0);
			setIndex((i) => {
				const n = i + dir;
				if (n >= slides.length) {
					return i;
				}
				return Math.max(0, n);
			});
		},
		[slides.length],
	);

	// Zeit läuft (nicht auf der letzten Seite und nicht, solange gedrückt gehalten wird)
	useEffect(() => {
		if (paused || slide.hold) return;
		let last = performance.now();
		let raf = 0;
		const tick = (t: number) => {
			elapsed.current += t - last;
			last = t;
			setProgress(Math.min(1, elapsed.current / DURATION));
			if (elapsed.current >= DURATION) {
				go(1);
				return;
			}
			raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	}, [paused, slide, go]);

	// Tastatur am PC
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
			if (e.key === "ArrowRight" || e.key === " ") go(1);
			if (e.key === "ArrowLeft") go(-1);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [go, onClose]);

	const press = useRef<{ t: number; x: number; y: number } | null>(null);
	const stageRef = useRef<HTMLDivElement>(null);

	return (
		<div className="vw-root" onClick={(e) => e.target === e.currentTarget && onClose()}>
			<div
				className="vw-stage"
				ref={stageRef}
				style={{ background: slide.bg }}
				onPointerDown={(e) => {
					if ((e.target as HTMLElement).closest("button")) return;
					press.current = { t: performance.now(), x: e.clientX, y: e.clientY };
					setPaused(true);
				}}
				onPointerUp={(e) => {
					const p = press.current;
					press.current = null;
					setPaused(false);
					if (!p || (e.target as HTMLElement).closest("button")) return;
					// nach unten wischen schließt
					if (e.clientY - p.y > 90) {
						onClose();
						return;
					}
					// langes Drücken = nur anhalten
					if (performance.now() - p.t > 350) return;
					const rect = stageRef.current?.getBoundingClientRect();
					if (!rect) return;
					go(e.clientX - rect.left < rect.width / 3 ? -1 : 1);
				}}
				onPointerCancel={() => {
					press.current = null;
					setPaused(false);
				}}
			>
				<div className="vw-blobs" aria-hidden>
					<i />
					<i />
					<i />
				</div>
				<div className="vw-progress">
					{slides.map((s, i) => (
						<div key={s.id}>
							<i style={{ transform: `scaleX(${i < index ? 1 : i === index ? (s.hold ? 1 : progress) : 0})` }} />
						</div>
					))}
				</div>
				<button type="button" className="vw-close" onClick={onClose} aria-label="Schließen">
					✕
				</button>
				<div className="vw-slide" key={slide.id}>
					{slide.content}
				</div>
			</div>
		</div>
	);
};

const Summary: FC<{ data: WrappedData; coverFor: (id: string) => string; userName?: string; onShare: (png: Blob) => void | Promise<void> }> = ({
	data,
	coverFor,
	userName,
	onShare,
}) => {
	const [busy, setBusy] = useState(false);
	const top = data.topSongs[0];
	return (
		<div className="vw-summary">
			<div className="vw-card vw-pop">
				<div className="vw-card-head">
					{top && <Art src={coverFor(top.songId)} size={96} />}
					<div>
						<span>{userName ? `${userName}s Rückblick` : "Mein Rückblick"}</span>
						<b>{data.periodLabel}</b>
					</div>
				</div>
				<div className="vw-card-cols">
					<div>
						<span>Top-Songs</span>
						<ol>
							{data.topSongs.slice(0, 5).map((s) => (
								<li key={s.songId}>{s.name}</li>
							))}
						</ol>
					</div>
				</div>
				<div className="vw-card-stats">
					<div>
						<span>Minuten</span>
						<b>{fmtNumber(data.totalMinutes)}</b>
					</div>
					<div>
						<span>{data.topEras[0] ? "Top-Ära" : "Songs"}</span>
						<b>{data.topEras[0]?.era ?? fmtNumber(data.distinctSongs)}</b>
					</div>
				</div>
			</div>
			<button
				type="button"
				className="vw-share vw-in d2"
				disabled={busy}
				onClick={async () => {
					setBusy(true);
					try {
						await onShare(await renderShareImage(data, coverFor, userName));
					} finally {
						setBusy(false);
					}
				}}
			>
				{busy ? "Bild wird erstellt …" : "Teilen"}
			</button>
		</div>
	);
};
