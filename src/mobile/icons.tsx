import type { CSSProperties, FC, ReactNode } from "react";

/**
 * Symbole der iPhone-App: einheitliche Linien-Symbole (24er-Raster, mittig),
 * Wiedergabe-Symbole gefüllt. Linien-Pfade im Stil von Lucide (ISC-Lizenz).
 */
const S: Record<string, ReactNode> = {
	home: (
		<>
			<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
			<path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
		</>
	),
	search: (
		<>
			<circle cx="11" cy="11" r="7.5" />
			<path d="m20.5 20.5-4.2-4.2" />
		</>
	),
	download: (
		<>
			<path d="M12 3v12" />
			<path d="m7 10 5 5 5-5" />
			<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
		</>
	),
	settings: (
		<>
			<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
			<circle cx="12" cy="12" r="3" />
		</>
	),
	user: (
		<>
			<circle cx="12" cy="8" r="4.5" />
			<path d="M20 21a8 8 0 0 0-16 0" />
		</>
	),
	repeat: (
		<>
			<path d="m17 2 4 4-4 4" />
			<path d="M3 11v-1a4 4 0 0 1 4-4h14" />
			<path d="m7 22-4-4 4-4" />
			<path d="M21 13v1a4 4 0 0 1-4 4H3" />
		</>
	),
	repeatOne: (
		<>
			<path d="m17 2 4 4-4 4" />
			<path d="M3 11v-1a4 4 0 0 1 4-4h14" />
			<path d="m7 22-4-4 4-4" />
			<path d="M21 13v1a4 4 0 0 1-4 4H3" />
			<path d="M11 10h1v4" />
		</>
	),
	grip: (
		<>
			<path d="M4 8h16" />
			<path d="M4 12h16" />
			<path d="M4 16h16" />
		</>
	),
	trash: (
		<>
			<path d="M3 6h18" />
			<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
			<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
		</>
	),
	airplay: (
		<>
			<path d="M5.64 17.36a9 9 0 1 1 12.72 0" />
			<path d="M8.46 14.54a5 5 0 1 1 7.08 0" />
			<path d="M12 15.5 7.5 21h9z" fill="currentColor" stroke="none" />
		</>
	),
	headphones: (
		<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3" />
	),
	speaker: (
		<>
			<rect width="16" height="20" x="4" y="2" rx="2" />
			<circle cx="12" cy="14" r="4" />
			<path d="M12 6h.01" />
		</>
	),
	car: (
		<>
			<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
			<circle cx="7" cy="17" r="2" />
			<path d="M9 17h6" />
			<circle cx="17" cy="17" r="2" />
		</>
	),
	heart: <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />,
	shuffle: (
		<>
			<path d="m18 14 4 4-4 4" />
			<path d="m18 2 4 4-4 4" />
			<path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22" />
			<path d="M2 6h1.972a4 4 0 0 1 3.6 2.2" />
			<path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45" />
		</>
	),
	back: <path d="m15 18-6-6 6-6" />,
	chevronRight: <path d="m9 18 6-6-6-6" />,
	chevronDown: <path d="m6 9 6 6 6-6" />,
	plus: (
		<>
			<path d="M5 12h14" />
			<path d="M12 5v14" />
		</>
	),
	close: (
		<>
			<path d="M18 6 6 18" />
			<path d="m6 6 12 12" />
		</>
	),
	check: <path d="M20 6 9 17l-5-5" />,
	queue: (
		<>
			<path d="M8 6h13" />
			<path d="M8 12h13" />
			<path d="M8 18h13" />
			<path d="M3 6h.01" />
			<path d="M3 12h.01" />
			<path d="M3 18h.01" />
		</>
	),
	playNext: (
		<>
			<path d="M16 12H3" />
			<path d="M16 18H3" />
			<path d="M10 6H3" />
			<path d="M21 18V8a2 2 0 0 0-2-2h-5" />
			<path d="m16 8-2-2 2-2" />
		</>
	),
	playLater: (
		<>
			<path d="M16 12H3" />
			<path d="M16 6H3" />
			<path d="M10 18H3" />
			<path d="M21 6v10a2 2 0 0 1-2 2h-5" />
			<path d="m16 16-2 2 2 2" />
		</>
	),
	cloudOff: (
		<>
			<path d="m2 2 20 20" />
			<path d="M5.782 5.782A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.307-.193" />
			<path d="M21.532 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7.008 7.008 0 0 0 10 5.07" />
		</>
	),
	chart: (
		<>
			<path d="M3 3v16a2 2 0 0 0 2 2h16" />
			<path d="M18 17V9" />
			<path d="M13 17V5" />
			<path d="M8 17v-3" />
		</>
	),
	trophy: (
		<>
			<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
			<path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
			<path d="M4 22h16" />
			<path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
			<path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
			<path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
		</>
	),
	sparkles: (
		<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
	),
	quiz: (
		<>
			<line x1="6" x2="10" y1="11" y2="11" />
			<line x1="8" x2="8" y1="9" y2="13" />
			<line x1="15" x2="15.01" y1="12" y2="12" />
			<line x1="18" x2="18.01" y1="10" y2="10" />
			<path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z" />
		</>
	),
	sliders: (
		<>
			<line x1="21" x2="14" y1="4" y2="4" />
			<line x1="10" x2="3" y1="4" y2="4" />
			<line x1="21" x2="12" y1="12" y2="12" />
			<line x1="8" x2="3" y1="12" y2="12" />
			<line x1="21" x2="16" y1="20" y2="20" />
			<line x1="12" x2="3" y1="20" y2="20" />
			<line x1="14" x2="14" y1="2" y2="6" />
			<line x1="8" x2="8" y1="10" y2="14" />
			<line x1="16" x2="16" y1="18" y2="22" />
		</>
	),
	laptop: <path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16" />,
	phone: (
		<>
			<rect width="14" height="20" x="5" y="2" rx="2" ry="2" />
			<path d="M12 18h.01" />
		</>
	),
	mic: (
		<>
			<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
			<path d="M19 10v2a7 7 0 0 1-14 0v-2" />
			<line x1="12" x2="12" y1="19" y2="22" />
		</>
	),
	vibrate: (
		<>
			<path d="m2 8 2 2-2 2 2 2-2 2" />
			<path d="m22 8-2 2 2 2-2 2 2 2" />
			<rect width="8" height="14" x="8" y="5" rx="1" />
		</>
	),
	hand: (
		<>
			<path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2" />
			<path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2" />
			<path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8" />
			<path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
		</>
	),
	lockScreen: (
		<>
			<rect width="14" height="20" x="5" y="2" rx="2" />
			<path d="M9 7h6" />
			<rect width="8" height="5" x="8" y="12" rx="1.5" />
		</>
	),
	wave: (
		<>
			<path d="M2 10v3" />
			<path d="M6 6v11" />
			<path d="M10 3v18" />
			<path d="M14 8v7" />
			<path d="M18 5v13" />
			<path d="M22 10v3" />
		</>
	),
	gauge: (
		<>
			<path d="m12 14 4-4" />
			<path d="M3.34 19a10 10 0 1 1 17.32 0" />
		</>
	),
	refresh: (
		<>
			<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
			<path d="M21 3v5h-5" />
			<path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
			<path d="M8 16H3v5" />
		</>
	),
	timer: (
		<>
			<line x1="10" x2="14" y1="2" y2="2" />
			<line x1="12" x2="15" y1="14" y2="11" />
			<circle cx="12" cy="14" r="8" />
		</>
	),
};

/** Gefüllte Symbole */
const F: Record<string, ReactNode> = {
	play: <path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11.12-6.86a1 1 0 0 0 0-1.72L9.5 4.28A1 1 0 0 0 8 5.14z" />,
	pause: (
		<>
			<rect x="6" y="4.5" width="4.2" height="15" rx="1.3" />
			<rect x="13.8" y="4.5" width="4.2" height="15" rx="1.3" />
		</>
	),
	next: <path d="M3.5 6.3v11.4a1 1 0 0 0 1.55.83L12 14v3.7a1 1 0 0 0 1.55.83l8.1-5.7a1 1 0 0 0 0-1.66l-8.1-5.7A1 1 0 0 0 12 6.3V10L5.05 5.47A1 1 0 0 0 3.5 6.3z" />,
	prev: <path d="M20.5 6.3v11.4a1 1 0 0 1-1.55.83L12 14v3.7a1 1 0 0 1-1.55.83l-8.1-5.7a1 1 0 0 1 0-1.66l8.1-5.7A1 1 0 0 1 12 6.3V10l6.95-4.53a1 1 0 0 1 1.55.83z" />,
	heartFill: <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />,
	more: (
		<>
			<circle cx="5" cy="12" r="1.9" />
			<circle cx="12" cy="12" r="1.9" />
			<circle cx="19" cy="12" r="1.9" />
		</>
	),
	downloaded: (
		<>
			<circle cx="12" cy="12" r="10" />
			<path d="M12 7v8m0 0-3.2-3.2M12 15l3.2-3.2" fill="none" stroke="var(--m-bg)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
		</>
	),
	homeFill: (
		<path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2h-4v-7a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v7H5a2 2 0 0 1-2-2z" />
	),
};

export const Icon: FC<{ name: string; size?: number; style?: CSSProperties; stroke?: number; className?: string }> = ({
	name,
	size = 22,
	style,
	stroke = 2,
	className,
}) => {
	const filled = F[name];
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			style={style}
			className={className}
			aria-hidden
			fill={filled ? "currentColor" : "none"}
			stroke={filled ? "none" : "currentColor"}
			strokeWidth={stroke}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			{filled ?? S[name]}
		</svg>
	);
};
