import { Button, Dialog, Flex, Select, Text, TextField } from "@radix-ui/themes";
import { useAtomValue } from "jotai";
import { type FC, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { db, type Song } from "../db.ts";
import { queueManager } from "../store.ts";
import { ERA_SUGGESTIONS, eraHue, eraShort, formatDate, normalizeDate } from "../utils/eras-core.ts";
import { flattenGroups, groupVersions, type VersionRow, versionLabel } from "../utils/versions-core.ts";
import { computeWrapped, eraInfoAtom, groupVersionsAtom } from "../utils/wrapped.ts";
import type { StatsRange } from "../utils/stats.ts";
import type { WrappedData } from "../utils/wrapped-core.ts";
import { WrappedStories } from "./Wrapped.tsx";

// ---------------------------------------------------------------------------
// Versionen in Songlisten
// ---------------------------------------------------------------------------

export type SongListRow = VersionRow<Song>;

/** Songliste mit zusammengefassten Versionen (aufklappbar) */
export function useVersionRows(songs: Song[] | undefined) {
	const enabled = useAtomValue(groupVersionsAtom);
	const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
	const rows = useMemo<SongListRow[]>(() => {
		const list = songs ?? [];
		if (!enabled) return list.map((s) => ({ kind: "song", item: s, group: { key: s.id, main: s, versions: [s] } }));
		const groups = groupVersions(list, (s) => ({ title: s.songName, artists: s.songArtists, plays: s.playCount }));
		return flattenGroups(groups, expanded);
	}, [songs, enabled, expanded]);
	const toggle = useCallback((key: string) => {
		setExpanded((prev) => {
			const next = new Set(prev);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	}, []);
	return { rows, toggle, expanded };
}

/** Knopf „3 Versionen ▾“ in der Songzeile */
export const VersionBadge: FC<{ row: SongListRow; expanded: boolean; onToggle: () => void }> = ({ row, expanded, onToggle }) => {
	if (row.kind === "version") return <span className="version-label">{versionLabel(row.item.songName)}</span>;
	const n = row.group.versions.length;
	if (n < 2) return null;
	return (
		<button
			type="button"
			className={`version-badge${expanded ? " open" : ""}`}
			onClick={(e) => {
				e.stopPropagation();
				onToggle();
			}}
			onDoubleClick={(e) => e.stopPropagation()}
			title="Versionen anzeigen"
		>
			{n} Versionen <span>▾</span>
		</button>
	);
};

/** Farbige Ära-Kennzeichnung */
export const EraChip: FC<{ era?: string; short?: boolean }> = ({ era, short }) => {
	const show = useAtomValue(eraInfoAtom);
	const navigate = useNavigate();
	if (!show || !era) return null;
	return (
		<span
			className="era-chip"
			style={{ "--era-hue": eraHue(era) } as React.CSSProperties}
			title={`Ära: ${era}`}
			onClick={(e) => {
				e.stopPropagation();
				navigate(`/era/${encodeURIComponent(era)}`);
			}}
			onDoubleClick={(e) => e.stopPropagation()}
		>
			{short ? eraShort(era) : era}
		</span>
	);
};

// ---------------------------------------------------------------------------
// Nach Ära filtern
// ---------------------------------------------------------------------------

const NO_ERA = "__none__";

export function useEraFilter(songs: Song[] | undefined) {
	const show = useAtomValue(eraInfoAtom);
	const [era, setEra] = useState("all");
	const eras = useMemo(() => {
		const set = new Set<string>();
		for (const s of songs ?? []) if (s.era) set.add(s.era);
		return [...set].sort((a, b) => a.localeCompare(b));
	}, [songs]);
	const filtered = useMemo(() => {
		if (!songs || era === "all" || !show) return songs;
		return songs.filter((s) => (era === NO_ERA ? !s.era : s.era === era));
	}, [songs, era, show]);
	return { eras: show ? eras : [], era, setEra, filtered };
}

export const EraSelect: FC<{ eras: string[]; value: string; onChange: (v: string) => void }> = ({ eras, value, onChange }) => {
	if (!eras.length) return null;
	return (
		<Select.Root value={value} onValueChange={onChange}>
			<Select.Trigger variant="soft" />
			<Select.Content>
				<Select.Item value="all">Alle Ären</Select.Item>
				{eras.map((e) => (
					<Select.Item key={e} value={e}>
						{e}
					</Select.Item>
				))}
				<Select.Item value={NO_ERA}>Ohne Ära</Select.Item>
			</Select.Content>
		</Select.Root>
	);
};

// ---------------------------------------------------------------------------
// Ära & Leak-Infos bearbeiten
// ---------------------------------------------------------------------------

/** Alle bekannten Ären (Vorschläge + schon vergebene) */
export function useEraNames() {
	const [names, setNames] = useState<string[]>(ERA_SUGGESTIONS);
	useEffect(() => {
		db.songs.toArray().then((list) => {
			const set = new Set(ERA_SUGGESTIONS);
			for (const s of list) if (s.era) set.add(s.era);
			setNames([...set]);
		});
	}, []);
	return names;
}

export const EraFields: FC<{
	era: string;
	recorded: string;
	leaked: string;
	onChange: (v: { era?: string; recorded?: string; leaked?: string }) => void;
	placeholderKeep?: boolean;
}> = ({ era, recorded, leaked, onChange, placeholderKeep }) => {
	const names = useEraNames();
	const badRec = recorded.trim() && !normalizeDate(recorded);
	const badLeak = leaked.trim() && !normalizeDate(leaked);
	const keep = placeholderKeep ? "unverändert lassen" : undefined;
	return (
		<Flex direction="column" gap="3">
			<label>
				<Text size="2" weight="bold">
					Ära
				</Text>
				<TextField.Root mt="1" list="verse-eras" placeholder={keep ?? "z. B. Goodbye & Good Riddance"} value={era} onChange={(e) => onChange({ era: e.target.value })} />
				<datalist id="verse-eras">
					{names.map((n) => (
						<option key={n} value={n} />
					))}
				</datalist>
			</label>
			<Flex gap="3" wrap="wrap">
				<label style={{ flex: 1, minWidth: 160 }}>
					<Text size="2" weight="bold">
						Aufgenommen
					</Text>
					<TextField.Root mt="1" placeholder={keep ?? "z. B. 05.2018 oder 2018"} value={recorded} onChange={(e) => onChange({ recorded: e.target.value })} />
					<Text size="1" color={badRec ? "red" : "gray"}>
						{badRec ? "Datum nicht erkannt" : recorded.trim() ? formatDate(normalizeDate(recorded)) : "Jahr, Monat.Jahr oder Tag.Monat.Jahr"}
					</Text>
				</label>
				<label style={{ flex: 1, minWidth: 160 }}>
					<Text size="2" weight="bold">
						Geleakt
					</Text>
					<TextField.Root mt="1" placeholder={keep ?? "z. B. 12.2019"} value={leaked} onChange={(e) => onChange({ leaked: e.target.value })} />
					<Text size="1" color={badLeak ? "red" : "gray"}>
						{badLeak ? "Datum nicht erkannt" : leaked.trim() ? formatDate(normalizeDate(leaked)) : " "}
					</Text>
				</label>
			</Flex>
		</Flex>
	);
};

/** Ära & Daten für viele Songs auf einmal setzen (leere Felder bleiben unverändert) */
export const SongInfoDialog: FC<{ songs: Song[]; label?: string }> = ({ songs, label = "Ära & Leak-Infos" }) => {
	const [open, setOpen] = useState(false);
	const [v, setV] = useState({ era: "", recorded: "", leaked: "" });
	const [clear, setClear] = useState(false);
	const apply = async () => {
		const patch: Partial<Song> = {};
		if (clear) Object.assign(patch, { era: undefined, recordedAt: undefined, leakedAt: undefined });
		if (v.era.trim()) patch.era = v.era.trim();
		if (normalizeDate(v.recorded)) patch.recordedAt = normalizeDate(v.recorded);
		if (normalizeDate(v.leaked)) patch.leakedAt = normalizeDate(v.leaked);
		if (!Object.keys(patch).length) return;
		await db.transaction("rw", db.songs, async () => {
			for (const s of songs) await db.songs.update(s.id, patch);
		});
		queueManager.refreshSongs();
		toast.success(`${songs.length} Songs aktualisiert`);
		setOpen(false);
		setV({ era: "", recorded: "", leaked: "" });
		setClear(false);
	};
	return (
		<Dialog.Root open={open} onOpenChange={setOpen}>
			<Dialog.Trigger>
				<Button variant="soft" disabled={!songs.length}>
					{label}
				</Button>
			</Dialog.Trigger>
			<Dialog.Content maxWidth="480px">
				<Dialog.Title>Ära & Leak-Infos für {songs.length} Songs</Dialog.Title>
				<Dialog.Description size="2" color="gray" mb="3">
					Gilt für alle Songs, die gerade in der Liste stehen (Suche und Ära-Filter werden beachtet). Leere Felder bleiben unverändert.
				</Dialog.Description>
				<EraFields era={v.era} recorded={v.recorded} leaked={v.leaked} placeholderKeep onChange={(p) => setV((o) => ({ ...o, ...p }))} />
				<Text as="label" size="2" mt="3" style={{ display: "flex", gap: 8, alignItems: "center" }}>
					<input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)} />
					Vorhandene Angaben vorher löschen
				</Text>
				<Flex gap="3" mt="4" justify="end">
					<Dialog.Close>
						<Button variant="soft" color="gray">
							Abbrechen
						</Button>
					</Dialog.Close>
					<Button onClick={apply}>Übernehmen</Button>
				</Flex>
			</Dialog.Content>
		</Dialog.Root>
	);
};

// ---------------------------------------------------------------------------
// Rückblick als Story
// ---------------------------------------------------------------------------

export const WrappedButton: FC<{ range: StatsRange; label: string; userName?: string }> = ({ range, label, userName }) => {
	const [data, setData] = useState<WrappedData | null>(null);
	const [covers, setCovers] = useState<Map<string, string>>(new Map());
	const [loading, setLoading] = useState(false);

	const open = async () => {
		setLoading(true);
		try {
			const d = await computeWrapped(range, label);
			const ids = new Set([...d.topSongs.map((s) => s.songId), ...d.topArtists.map((a) => a.songId), ...d.topEras.map((e) => e.songId)]);
			if (d.versionFamily) ids.add(d.versionFamily.songId);
			const map = new Map<string, string>();
			for (const s of await db.songs.bulkGet([...ids])) if (s?.cover && !s.coverIsVideo) map.set(s.id, URL.createObjectURL(s.cover));
			setCovers(map);
			setData(d);
		} catch (e) {
			toast.error(String((e as Error)?.message ?? e));
		}
		setLoading(false);
	};
	const close = () => {
		for (const url of covers.values()) URL.revokeObjectURL(url);
		setCovers(new Map());
		setData(null);
	};
	const coverFor = useCallback((id: string) => covers.get(id) ?? "", [covers]);

	return (
		<>
			<Button size="3" onClick={open} disabled={loading} className="wrapped-button">
				{loading ? "Wird vorbereitet …" : "▶ Rückblick als Story"}
			</Button>
			{data && (
				<WrappedStories
					data={data}
					coverFor={coverFor}
					userName={userName}
					onClose={close}
					onShare={async (png) => {
						const path = await window.amll.dialog.saveFile(`Verse-Rückblick-${label}.png`, new Uint8Array(await png.arrayBuffer()));
						if (path) toast.success("Bild gespeichert");
					}}
				/>
			)}
		</>
	);
};
