/**
 * Ära & Leak-Infos eines Songs (Ära, Aufnahme- und Leak-Datum).
 * Ohne Datenbank – wird am PC und in der iPhone-App benutzt.
 *
 * Daten werden als Text gespeichert: „2018“, „2018-05“ oder „2018-05-21“ (so genau, wie man es weiß).
 */

export interface SongInfo {
	era?: string;
	recordedAt?: string;
	leakedAt?: string;
}

/** Vorschläge für die Ära-Auswahl (eigene Namen gehen immer) */
export const ERA_SUGGESTIONS = [
	"JuiceTheKidd",
	"Goodbye & Good Riddance",
	"WRLD On Drugs",
	"Death Race for Love",
	"Post-DRFL",
	"Legends Never Die",
	"Fighting Demons",
	"The Party Never Ends",
];

const MONTHS = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."];

/** Eingabe vereinheitlichen: „5.2018“, „05/2018“, „21.05.2018“, „2018-5“ → „2018-05“ usw. ("" = ungültig/leer) */
export function normalizeDate(input: string): string {
	const s = input.trim();
	if (!s) return "";
	let m = /^(\d{4})(?:[-./](\d{1,2})(?:[-./](\d{1,2}))?)?$/.exec(s);
	if (m) return build(m[1], m[2], m[3]);
	m = /^(?:(\d{1,2})[./-])?(\d{1,2})[./-](\d{4})$/.exec(s);
	if (m) return build(m[3], m[2], m[1]);
	return "";
}

function build(y: string, mo?: string, d?: string) {
	const year = Number(y);
	if (year < 1990 || year > 2100) return "";
	if (!mo) return String(year);
	const month = Number(mo);
	if (month < 1 || month > 12) return String(year);
	const ym = `${year}-${String(month).padStart(2, "0")}`;
	if (!d) return ym;
	const day = Number(d);
	return day >= 1 && day <= 31 ? `${ym}-${String(day).padStart(2, "0")}` : ym;
}

/** „2018-05-21“ → „21. Mai 2018“, „2018-05“ → „Mai 2018“, „2018“ → „2018“ */
export function formatDate(value?: string): string {
	if (!value) return "";
	const [y, m, d] = value.split("-");
	if (!m) return y;
	const month = MONTHS[Number(m) - 1] ?? m;
	return d ? `${Number(d)}. ${month} ${y}` : `${month} ${y}`;
}

/** Zum Sortieren: frühester möglicher Zeitpunkt */
export function dateValue(value?: string): number {
	if (!value) return 0;
	const [y, m = "1", d = "1"] = value.split("-");
	return new Date(Number(y), Number(m) - 1, Number(d)).getTime();
}

/** Gleichbleibende Farbe je Ära (für Kennzeichnungen) */
export function eraHue(era: string): number {
	let h = 0;
	for (let i = 0; i < era.length; i++) h = (h * 31 + era.charCodeAt(i)) % 360;
	return h;
}

/** Übliche Abkürzungen der Community */
const SHORT: Record<string, string> = {
	"goodbye & good riddance": "GBGR",
	"death race for love": "DRFL",
	"wrld on drugs": "WOD",
	"legends never die": "LND",
	"fighting demons": "FD",
	"the party never ends": "TPNE",
	juicethekidd: "JTK",
};

/** Kurzform für enge Stellen: „Goodbye & Good Riddance“ → „GBGR“ */
export function eraShort(era: string): string {
	const known = SHORT[era.trim().toLowerCase()];
	if (known) return known;
	if (era.length <= 12) return era;
	const words = era.split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w));
	return words.map((w) => w[0].toUpperCase()).join("");
}

/** Eine Zeile wie „Ära GBGR · aufgenommen Mai 2018 · geleakt 2020“ */
export function infoLine(info: SongInfo): string {
	const parts: string[] = [];
	if (info.era) parts.push(info.era);
	if (info.recordedAt) parts.push(`aufgenommen ${formatDate(info.recordedAt)}`);
	if (info.leakedAt) parts.push(`geleakt ${formatDate(info.leakedAt)}`);
	return parts.join(" · ");
}

function hslHex(h: number, s: number, l: number): string {
	const a = s * Math.min(l, 1 - l);
	const f = (n: number) => {
		const k = (n + h / 30) % 12;
		const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
		return Math.round(c * 255)
			.toString(16)
			.padStart(2, "0");
	};
	return `#${f(0)}${f(8)}${f(4)}`;
}

/** Zwei passende Farben (Hex) für einen Verlauf je Ära */
export function eraColors(era: string): [string, string] {
	const h = eraHue(era);
	return [hslHex(h, 0.75, 0.55), hslHex((h + 40) % 360, 0.7, 0.32)];
}

/** Gespeichertes Datum fürs Eingabefeld: „2018-05-21“ → „21.05.2018“, „2018-05“ → „05.2018“ */
export function toInput(value?: string): string {
	if (!value) return "";
	const [y, m, d] = value.split("-");
	if (!m) return y;
	return d ? `${d}.${m}.${y}` : `${m}.${y}`;
}
