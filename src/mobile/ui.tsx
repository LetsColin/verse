import classNames from "classnames";
import { atom, type PrimitiveAtom, useAtom, useAtomValue, useSetAtom } from "jotai";
import { type FC, type ReactNode, useEffect, useState } from "react";
import { haptic } from "./haptics.ts";
import { Icon } from "./icons.tsx";
import { goBack } from "./nav.ts";
import { connectionAtom } from "./store.ts";

/** Dunkles Design des iPhones */
export function useDarkMode() {
	const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
	useEffect(() => {
		const mq = matchMedia("(prefers-color-scheme: dark)");
		const on = () => setDark(mq.matches);
		mq.addEventListener("change", on);
		return () => mq.removeEventListener("change", on);
	}, []);
	return dark;
}

/** Oben liegt gerade ein großes Cover → Uhrzeit/Akku hell anzeigen */
export const heroTopAtom = atom(false);

/** Wie weit die Seite gescrollt ist (für die einklappende Kopfzeile) */
function useScrolled(threshold: number) {
	const [scrolled, setScrolled] = useState(false);
	useEffect(() => {
		const el = document.querySelector(".m-scroll");
		if (!el) return;
		const on = () => setScrolled(el.scrollTop > threshold);
		on();
		el.addEventListener("scroll", on, { passive: true });
		return () => el.removeEventListener("scroll", on);
	}, [threshold]);
	return scrolled;
}

const ConnectionPill: FC = () => {
	const conn = useAtomValue(connectionAtom);
	if (conn === "online") return null;
	return (
		<span className={classNames("m-pill", conn)}>
			{conn === "offline" ? (
				<>
					<Icon name="cloudOff" size={13} /> Offline
				</>
			) : conn === "unpaired" ? (
				"Nicht gekoppelt"
			) : (
				<>
					<span className="m-spinner" /> Verbinde
				</>
			)}
		</span>
	);
};

/**
 * Kopf einer Seite: großer Titel, der beim Scrollen in eine schmale Glasleiste übergeht.
 * Mit `back` gibt es oben links „Zurück“.
 */
export const PageHeader: FC<{
	title: string;
	back?: boolean;
	right?: ReactNode;
	sub?: ReactNode;
	large?: boolean;
	/** Seite beginnt mit großem Cover: Leiste bleibt durchsichtig, bis so weit gescrollt ist */
	hero?: number;
}> = ({ title, back, right, sub, large = true, hero }) => {
	const scrolled = useScrolled(hero ?? (large ? 44 : 8));
	const onHero = hero !== undefined && !scrolled;
	const setHeroTop = useSetAtom(heroTopAtom);
	useEffect(() => {
		setHeroTop(onHero);
		return () => setHeroTop(false);
	}, [onHero, setHeroTop]);
	return (
		<>
			<div className={classNames("m-navbar", scrolled && "scrolled", back && "with-back", onHero && "on-hero")}>
				{back ? (
					<button type="button" className="m-back" onClick={goBack} aria-label="Zurück">
						<Icon name="back" size={24} stroke={2.4} />
						<span>Zurück</span>
					</button>
				) : (
					<span />
				)}
				<div className={classNames("m-navbar-title", (scrolled || (!large && hero === undefined)) && "show")}>{title}</div>
				<div className="m-navbar-right">{right}</div>
			</div>
			{large && (
				<div className="m-page-head">
					<div className="m-page-title-row">
						<h1 className="m-page-title">{title}</h1>
						<ConnectionPill />
					</div>
					{sub && <div className="m-page-sub">{sub}</div>}
				</div>
			)}
		</>
	);
};

/** iOS-Schalter */
export const Switch: FC<{ checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }> = ({ checked, onChange, disabled }) => (
	<button
		type="button"
		role="switch"
		aria-checked={checked}
		disabled={disabled}
		className={classNames("m-switch", checked && "on")}
		onClick={(e) => {
			e.stopPropagation();
			haptic("select");
			onChange(!checked);
		}}
	>
		<span />
	</button>
);

/** Gruppierte Liste wie in den iOS-Einstellungen */
export const Group: FC<{ title?: string; footer?: ReactNode; children: ReactNode }> = ({ title, footer, children }) => (
	<section className="m-group">
		{title && <div className="m-group-title">{title}</div>}
		<div className="m-group-body">{children}</div>
		{footer && <div className="m-group-footer">{footer}</div>}
	</section>
);

const ROW_ICON_COLORS: Record<string, string> = {
	red: "#ff375f",
	orange: "#ff9f0a",
	yellow: "#ffd60a",
	green: "#30d158",
	teal: "#40c8e0",
	blue: "#0a84ff",
	indigo: "#5e5ce6",
	purple: "#bf5af2",
	pink: "#ff2d55",
	gray: "#8e8e93",
};

export const Row: FC<{
	icon?: string;
	color?: keyof typeof ROW_ICON_COLORS;
	label: ReactNode;
	sub?: ReactNode;
	right?: ReactNode;
	onClick?: () => void;
	chevron?: boolean;
	danger?: boolean;
}> = ({ icon, color = "gray", label, sub, right, onClick, chevron, danger }) => (
	<div
		className={classNames("m-grow", onClick && "tappable", danger && "danger")}
		onClick={
			onClick
				? () => {
						haptic("light");
						onClick();
					}
				: undefined
		}
	>
		{icon && (
			<span className="m-grow-icon" style={{ background: ROW_ICON_COLORS[color] }}>
				<Icon name={icon} size={17} stroke={2.2} />
			</span>
		)}
		<div className="m-grow-main">
			<div className="m-grow-label">{label}</div>
			{sub && <div className="m-grow-sub">{sub}</div>}
		</div>
		{right}
		{chevron && <Icon name="chevronRight" size={18} stroke={2.4} className="m-grow-chevron" />}
	</div>
);

/** Zeile mit Schalter, direkt an ein gespeichertes Atom gebunden */
export const SwitchRow: FC<{
	atom: PrimitiveAtom<boolean>;
	icon?: string;
	color?: keyof typeof ROW_ICON_COLORS;
	label: ReactNode;
	sub?: ReactNode;
}> = ({ atom, ...rest }) => {
	const [v, setV] = useAtom(atom);
	return <Row {...rest} right={<Switch checked={v} onChange={setV} />} />;
};

export const Segment = <T extends string | number>({
	value,
	options,
	onChange,
}: {
	value: T;
	options: readonly (readonly [T, string])[];
	onChange: (v: T) => void;
}) => {
	const i = Math.max(0, options.findIndex(([v]) => v === value));
	return (
		<div className="m-segment" style={{ "--n": options.length, "--i": i } as React.CSSProperties}>
			<div className="m-segment-thumb" />
			{options.map(([v, label]) => (
				<button
					type="button"
					key={String(v)}
					className={v === value ? "on" : ""}
					onClick={() => {
						haptic("select");
						onChange(v);
					}}
				>
					{label}
				</button>
			))}
		</div>
	);
};
