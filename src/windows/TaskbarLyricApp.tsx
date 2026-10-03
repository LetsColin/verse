import classNames from "classnames";
import { type FC, useEffect, useMemo, useRef, useState } from "react";

interface TLWord {
	startTime: number;
	endTime: number;
	word: string;
}
interface TLLine {
	startTime: number;
	endTime: number;
	isBG: boolean;
	text: string;
	translatedLyric: string;
	words: TLWord[];
}
interface FullState {
	lines: TLLine[];
	name: string;
	artists: string;
	playing: boolean;
	position: number;
}

function findCurrentLine(lines: TLLine[], pos: number): number {
	let idx = -1;
	for (let i = 0; i < lines.length; i++) {
		if (lines[i].isBG) continue;
		if (lines[i].startTime <= pos) idx = i;
		else break;
	}
	return idx;
}

function lineProgress(line: TLLine, pos: number): number {
	const total = line.words.reduce((a, w) => a + w.word.length, 0) || 1;
	let done = 0;
	for (const w of line.words) {
		if (pos >= w.endTime) done += w.word.length;
		else if (pos > w.startTime) {
			done += w.word.length * ((pos - w.startTime) / Math.max(1, w.endTime - w.startTime));
			break;
		} else break;
	}
	return Math.min(1, done / total);
}

/** Fenster, das über der Windows-Taskleiste liegt und die aktuelle Lyrics-Zeile zeigt */
export const TaskbarLyricApp: FC = () => {
	const [state, setState] = useState<FullState>({ lines: [], name: "", artists: "", playing: false, position: 0 });
	const [settings, setSettings] = useState({ align: "auto", mode: "auto", theme: "auto", systemDark: true });
	const [pos, setPos] = useState(0);
	const syncRef = useRef({ position: 0, at: performance.now(), playing: false });

	useEffect(() => {
		document.body.classList.add("transparent");
		window.amll.taskbar.getSettings().then((s) => setSettings((p) => ({ ...p, ...s })));
		const offSettings = window.amll.taskbar.onSettings((s, systemDark) => setSettings({ ...s, systemDark }));
		const offTheme = window.amll.win.onThemeChanged((dark) => setSettings((p) => ({ ...p, systemDark: dark })));
		const offState = window.amll.taskbar.onState((msg) => {
			syncRef.current = { position: msg.position, at: performance.now(), playing: msg.playing };
			if (msg.kind === "full") setState(msg);
			else setState((s) => (s.playing !== msg.playing ? { ...s, playing: msg.playing } : s));
		});
		window.amll.taskbar.requestState();
		let raf = 0;
		const loop = () => {
			const s = syncRef.current;
			setPos(s.playing ? s.position + (performance.now() - s.at) : s.position);
			raf = requestAnimationFrame(loop);
		};
		raf = requestAnimationFrame(loop);
		return () => {
			offSettings();
			offTheme();
			offState();
			cancelAnimationFrame(raf);
		};
	}, []);

	const dark = settings.theme === "auto" ? settings.systemDark : settings.theme === "dark";
	const fg = dark ? "255,255,255" : "0,0,0";
	const double = settings.mode === "double" || (settings.mode === "auto" && window.innerHeight >= 40);
	const idx = useMemo(() => findCurrentLine(state.lines, pos), [state.lines, pos]);
	const line = idx >= 0 ? state.lines[idx] : undefined;
	const next = state.lines.slice(idx + 1).find((l) => !l.isBG);
	const progress = line ? lineProgress(line, pos) * 100 : 0;
	const hasWordTiming = line ? line.words.length > 1 : false;

	const mainText = line?.text.trim() || (state.lines.length === 0 ? state.name : "♪");
	const subText = line
		? line.translatedLyric || next?.text || ""
		: state.lines.length === 0
			? state.artists
			: next?.text ?? "";

	return (
		<div className={classNames("taskbar-lyric", settings.align === "right" && "right")} style={{ color: `rgb(${fg})` }}>
			<div
				className={classNames("line main", hasWordTiming && "word")}
				style={
					hasWordTiming
						? { backgroundImage: `linear-gradient(to right, rgba(${fg},1) ${progress}%, rgba(${fg},0.45) ${progress}%)` }
						: undefined
				}
			>
				{mainText}
			</div>
			{double && subText && <div className="line sub">{subText}</div>}
		</div>
	);
};
