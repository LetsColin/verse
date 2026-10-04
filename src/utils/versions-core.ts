/**
 * Versionen eines Songs erkennen und gruppieren (OG, V2, Snippet, Session …).
 * Ohne Datenbank – wird am PC und in der iPhone-App benutzt.
 *
 * „Again (V2)“, „Again [Snippet]“ und „Again (feat. X) (OG)“ gehören zusammen;
 * „Again (Watch Yo' Step)“ bleibt ein eigener Titel, weil die Klammer kein Versions-Hinweis ist.
 */

const TAG_WORDS = [
	"v\\s?\\d+(?:\\.\\d+)?",
	"version\\s?\\d+",
	"og",
	"original(?: version)?",
	"snippet(?:\\s?\\d+)?",
	"session(?: edit)?",
	"demo",
	"alt(?:ernate)?(?: version)?",
	"alt\\.",
	"remix",
	"edit",
	"mixed",
	"unmixed",
	"mastered",
	"unmastered",
	"cdq",
	"hq",
	"lq",
	"lossless",
	"extended",
	"short",
	"clean",
	"explicit",
	"instrumental",
	"acapella",
	"a cappella",
	"open verse",
	"leak(?:ed)?",
	"full",
	"finished",
	"unfinished",
	"ref(?:erence)?",
	"rough",
	"best version",
	"slowed(?: \\+ reverb)?",
	"sped up",
	"live",
	"studio",
	"vocals?",
	"no hook",
	"solo",
	"mix\\s?\\d*",
];
const TAG_RE = new RegExp(`^(?:${TAG_WORDS.join("|")})(?:\\s*[,/&+]\\s*(?:${TAG_WORDS.join("|")}))*$`, "i");
/** Mitwirkende/Produzenten trennen keine Versionen */
const CREDIT_RE = /^(?:feat\.?|ft\.?|featuring|prod\.?|produced by|with)\s/i;

export interface VersionInfo {
	/** Titel ohne Versions-Hinweise */
	base: string;
	/** Versions-Hinweise, z. B. ["V2", "Snippet"] */
	tags: string[];
}

export function parseVersion(title: string): VersionInfo {
	const tags: string[] = [];
	let base = title.replace(/\s*[([]([^()[\]]*)[)\]]/g, (whole, inner: string) => {
		const s = inner.trim();
		if (TAG_RE.test(s)) {
			tags.push(s.length <= 3 ? s.toUpperCase() : s.charAt(0).toUpperCase() + s.slice(1));
			return "";
		}
		if (CREDIT_RE.test(s)) return "";
		return whole;
	});
	// „Song - V2“ / „Song – Snippet“
	base = base.replace(/\s+[-–—]\s+([^-–—]+)$/, (whole, tail: string) => {
		if (TAG_RE.test(tail.trim())) {
			tags.push(tail.trim());
			return "";
		}
		return whole;
	});
	return { base: base.trim() || title.trim(), tags };
}

const norm = (s: string) =>
	s
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[’'`´"]/g, "")
		.replace(/&/g, "and")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();

const firstArtist = (artists: string) => artists.split(/\s*(?:\/|,|;|&| x | feat\.? | ft\.? )\s*/i)[0] ?? "";

/** Schlüssel, unter dem alle Versionen eines Songs zusammenkommen */
export function versionKey(title: string, artists: string): string {
	return `${norm(parseVersion(title).base)}|${norm(firstArtist(artists))}`;
}

/** Anzeigename einer Version: „V2 · Snippet“ oder „Original“ */
export function versionLabel(title: string): string {
	const { tags } = parseVersion(title);
	return tags.length ? tags.join(" · ") : "Original";
}

export interface VersionGroup<T> {
	key: string;
	/** Wird in der Liste gezeigt (OG / ohne Hinweis, sonst die meistgehörte) */
	main: T;
	/** alle Versionen inkl. main, in Listenreihenfolge */
	versions: T[];
}

/**
 * Fasst Versionen zusammen. Die Gruppe steht dort, wo ihre erste Version in der Liste steht.
 * `plays` hilft, die „Haupt“-Version zu wählen.
 */
export function groupVersions<T>(
	items: T[],
	get: (item: T) => { title: string; artists: string; plays?: number },
): VersionGroup<T>[] {
	const groups = new Map<string, VersionGroup<T>>();
	const order: VersionGroup<T>[] = [];
	for (const item of items) {
		const { title, artists } = get(item);
		const key = versionKey(title, artists);
		let g = groups.get(key);
		if (!g) {
			g = { key, main: item, versions: [] };
			groups.set(key, g);
			order.push(g);
		}
		g.versions.push(item);
	}
	for (const g of order) {
		if (g.versions.length < 2) continue;
		const rank = (it: T) => {
			const { title, plays = 0 } = get(it);
			const tags = parseVersion(title).tags.map((t) => t.toLowerCase());
			const og = tags.some((t) => t === "og" || t.startsWith("original")) ? 2 : tags.length === 0 ? 1 : 0;
			const snippet = tags.some((t) => t.startsWith("snippet")) ? -1 : 0;
			return og * 1e6 + snippet * 1e5 + plays;
		};
		g.main = [...g.versions].sort((a, b) => rank(b) - rank(a))[0];
	}
	return order;
}

/** Liste für die Anzeige: Gruppen eingeklappt, aufgeklappte Gruppen mit ihren Versionen darunter */
export type VersionRow<T> = { kind: "song"; item: T; group: VersionGroup<T> } | { kind: "version"; item: T; group: VersionGroup<T> };

export function flattenGroups<T>(groups: VersionGroup<T>[], expanded: Set<string>): VersionRow<T>[] {
	const rows: VersionRow<T>[] = [];
	for (const g of groups) {
		rows.push({ kind: "song", item: g.main, group: g });
		if (g.versions.length > 1 && expanded.has(g.key)) {
			for (const v of g.versions) if (v !== g.main) rows.push({ kind: "version", item: v, group: g });
		}
	}
	return rows;
}
