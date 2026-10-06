import { isLyricPageOpenedAtom } from "@applemusic-like-lyrics/react-full";
import classNames from "classnames";
import { useAtomValue } from "jotai";
import { type FC, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { asRunAtom, asShowSwitchAtom } from "../autosync/state.ts";
import { settingsSwitchAtom } from "../utils/app-switch.ts";
import { quizSwitchAtom } from "../utils/quiz.ts";
import "./app-switch.css";

/** Liefert true, wenn die Maus eine Weile nicht bewegt wurde (nur solange `active`) */
export function useMouseIdle(active: boolean, timeout = 2500) {
	const [idle, setIdle] = useState(false);
	useEffect(() => {
		if (!active) {
			setIdle(false);
			return;
		}
		let timer = window.setTimeout(() => setIdle(true), timeout);
		const reset = () => {
			setIdle(false);
			clearTimeout(timer);
			timer = window.setTimeout(() => setIdle(true), timeout);
		};
		window.addEventListener("mousemove", reset);
		window.addEventListener("mousedown", reset);
		window.addEventListener("keydown", reset);
		return () => {
			clearTimeout(timer);
			window.removeEventListener("mousemove", reset);
			window.removeEventListener("mousedown", reset);
			window.removeEventListener("keydown", reset);
		};
	}, [active, timeout]);
	return idle;
}

const Icon = ({ d }: { d: string }) => (
	<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1">
		<path d={d} />
	</svg>
);

/** Zuletzt besuchte Verse-Seite (zurück vom Auto-Sync) */
let lastVersePath = "/";

/** Umschalter „Verse | Auto-Sync | Song-Quiz | Einstellungen“ – alles in einem Fenster */
const AppSwitch: FC = () => {
	const show = useAtomValue(asShowSwitchAtom);
	const showQuiz = useAtomValue(quizSwitchAtom);
	const showSettings = useAtomValue(settingsSwitchAtom);
	const run = useAtomValue(asRunAtom);
	const location = useLocation();
	const navigate = useNavigate();
	const onAutoSync = location.pathname.startsWith("/autosync");
	const onQuiz = showQuiz && location.pathname.startsWith("/quiz");
	const onSettings = showSettings && location.pathname.startsWith("/settings");
	const onVerse = !onAutoSync && !onQuiz && !onSettings;
	useEffect(() => {
		if (onVerse) lastVersePath = location.pathname + location.search;
	}, [onVerse, location.pathname, location.search]);
	if (!show) return null;
	return (
		<div className="app-switch" onDoubleClick={(e) => e.stopPropagation()}>
			<button type="button" className={classNames(onVerse && "active")} onClick={() => !onVerse && navigate(lastVersePath)}>
				Verse
			</button>
			<button
				type="button"
				className={classNames(onAutoSync && "active")}
				onClick={() => !onAutoSync && navigate("/autosync")}
				title={run.running ? `${run.status} – ${Math.round(run.allFrac * 100)} %` : "Wort-für-Wort-Lyrics automatisch erzeugen"}
			>
				Auto-Sync
				{run.running &&
					(onAutoSync ? (
						<span className="as-dot" />
					) : (
						<span className="as-mini-bar">
							<i style={{ transform: `scaleX(${run.allFrac})` }} />
						</span>
					))}
			</button>
			{showQuiz && (
				<button type="button" className={classNames(onQuiz && "active")} onClick={() => !onQuiz && navigate("/quiz")} title="Songs am Anfang erkennen – Punkte sammeln">
					Song-Quiz
				</button>
			)}
			{showSettings && (
				<button type="button" className={classNames(onSettings && "active")} onClick={() => !onSettings && navigate("/settings")}>
					Einstellungen
				</button>
			)}
		</div>
	);
};

export const TitleBar: FC<{ title?: string }> = ({ title = "Verse" }) => {
	const lyricOpened = useAtomValue(isLyricPageOpenedAtom);
	const idle = useMouseIdle(lyricOpened);
	const [maximized, setMaximized] = useState(false);
	const [fullscreen, setFullscreen] = useState(false);

	useEffect(() => {
		window.amll.win.isMaximized().then(setMaximized);
		window.amll.win.isFullscreen().then(setFullscreen);
		const a = window.amll.win.onMaximized(setMaximized);
		const b = window.amll.win.onFullscreen(setFullscreen);
		return () => {
			a();
			b();
		};
	}, []);

	return (
		<div
			className={classNames("titlebar", lyricOpened && "lyric", (idle || fullscreen) && lyricOpened && "hidden")}
			onDoubleClick={() => window.amll.win.toggleMaximize()}
		>
			<div className="title">{!lyricOpened && title}</div>
			{!lyricOpened && <AppSwitch />}
			<button type="button" onClick={() => window.amll.win.minimize()} aria-label="Minimieren">
				<Icon d="M0 5.5h10" />
			</button>
			<button type="button" onClick={() => window.amll.win.toggleMaximize()} aria-label="Maximieren">
				{maximized ? <Icon d="M2.5 0.5h7v7M0.5 2.5h7v7h-7z" /> : <Icon d="M0.5 0.5h9v9h-9z" />}
			</button>
			<button type="button" className="close" onClick={() => window.amll.win.close()} aria-label="Schließen">
				<Icon d="M0 0l10 10M10 0L0 10" />
			</button>
		</div>
	);
};
