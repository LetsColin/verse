import { Badge, Box, Button, Card, Flex, Grid, Heading, SegmentedControl, Spinner, Text } from "@radix-ui/themes";
import { useLiveQuery } from "dexie-react-hooks";
import { type FC, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageContainer } from "../components/LibraryParts.tsx";
import { db } from "../db.ts";
import { queueManager } from "../store.ts";
import { useBlobUrl } from "../utils/hooks.ts";
import { MilestonesSection } from "../components/Milestones.tsx";
import { WrappedButton } from "../components/SongInfoTools.tsx";
import { buildRanges, computeStats, getYearsWithPlays, type StatsResult } from "../utils/stats.ts";

// ---------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------

function useSongCover(songId?: string) {
	const song = useLiveQuery(() => (songId ? db.songs.get(songId) : undefined), [songId]);
	return useBlobUrl(song?.cover);
}

const Thumb: FC<{ songId?: string; size: number; round?: boolean }> = ({ songId, size, round }) => {
	const url = useSongCover(songId);
	return (
		<div
			style={{
				width: size,
				height: size,
				flexShrink: 0,
				borderRadius: round ? "50%" : 8,
				background: url ? `center / cover url(${url})` : "var(--gray-a4)",
			}}
		/>
	);
};

function useFormatters() {
	const { t, i18n } = useTranslation();
	const nf = new Intl.NumberFormat(i18n.language === "cimode" ? "de" : i18n.language);
	const minutes = (m: number) => {
		if (m >= 120) return t("stats.hours", "{{h}} Std.", { h: nf.format(Math.round(m / 6) / 10) });
		return t("stats.minutes", "{{m}} Min.", { m: nf.format(Math.round(m)) });
	};
	return { nf, minutes };
}

/** Saubere Achsenobergrenze (1, 2, 5 × 10^n) */
function niceMax(v: number) {
	if (v <= 0) return 1;
	const p = 10 ** Math.floor(Math.log10(v));
	const n = v / p;
	return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

// ---------------------------------------------------------------------------
// Säulendiagramm (eine Reihe → keine Legende, Titel benennt die Größe)
// ---------------------------------------------------------------------------

interface ColumnDatum {
	key: string;
	label: string;
	tooltipLabel: string;
	value: number;
}

const ColumnChart: FC<{
	data: ColumnDatum[];
	format: (v: number) => string;
	labelEvery?: number;
	height?: number;
}> = ({ data, format, labelEvery = 1, height = 180 }) => {
	const { t } = useTranslation();
	const [hover, setHover] = useState<number | null>(null);
	const [table, setTable] = useState(false);
	const wrapRef = useRef<HTMLDivElement>(null);
	const max = niceMax(Math.max(...data.map((d) => d.value), 0));
	const ticks = [0, max / 2, max];

	if (table) {
		return (
			<Box>
				<Flex justify="end" mb="1">
					<Button size="1" variant="ghost" onClick={() => setTable(false)}>
						{t("stats.showChart", "Als Diagramm")}
					</Button>
				</Flex>
				<Box style={{ maxHeight: height + 40, overflowY: "auto" }}>
					<table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
						<tbody>
							{data.map((d) => (
								<tr key={d.key} style={{ borderBottom: "1px solid var(--gray-a3)" }}>
									<td style={{ padding: "4px 0", color: "var(--gray-11)" }}>{d.tooltipLabel}</td>
									<td style={{ padding: "4px 0", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{format(d.value)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</Box>
			</Box>
		);
	}

	return (
		<Box>
			<Flex justify="end" mb="1">
				<Button size="1" variant="ghost" onClick={() => setTable(true)}>
					{t("stats.showTable", "Als Tabelle")}
				</Button>
			</Flex>
			<div ref={wrapRef} style={{ position: "relative", display: "flex", gap: 8 }}>
				{/* Y-Achse */}
				<div style={{ position: "relative", width: 52, height, flexShrink: 0 }}>
					{ticks.map((v) => (
						<Text
							key={v}
							size="1"
							color="gray"
							style={{ position: "absolute", right: 0, bottom: `${(v / max) * 100}%`, transform: "translateY(50%)", whiteSpace: "nowrap" }}
						>
							{format(v)}
						</Text>
					))}
				</div>
				<div style={{ flex: 1, minWidth: 0 }}>
					<div style={{ position: "relative", height }}>
						{/* Gitternetz: 1px, unaufdringlich */}
						{ticks.map((v) => (
							<div key={v} style={{ position: "absolute", left: 0, right: 0, bottom: `${(v / max) * 100}%`, height: 1, background: "var(--gray-a4)" }} />
						))}
						<div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "flex-end", gap: 2 }}>
							{data.map((d, i) => (
								<div
									key={d.key}
									tabIndex={0}
									aria-label={`${d.tooltipLabel}: ${format(d.value)}`}
									onPointerEnter={() => setHover(i)}
									onPointerLeave={() => setHover((h) => (h === i ? null : h))}
									onFocus={() => setHover(i)}
									onBlur={() => setHover(null)}
									style={{ flex: 1, height: "100%", display: "flex", alignItems: "flex-end", justifyContent: "center", outline: "none", cursor: "default" }}
								>
									<div
										style={{
											width: "100%",
											maxWidth: 24,
											height: `${(d.value / max) * 100}%`,
											minHeight: d.value > 0 ? 2 : 0,
											background: "var(--crimson-9)",
											borderRadius: "4px 4px 0 0",
											opacity: hover === null || hover === i ? 1 : 0.45,
											transition: "opacity 0.15s, height 0.4s cubic-bezier(0.32,0.72,0,1)",
										}}
									/>
								</div>
							))}
						</div>
						{hover !== null && data[hover] && (
							<div
								style={{
									position: "absolute",
									bottom: `calc(${(data[hover].value / max) * 100}% + 8px)`,
									left: `${((hover + 0.5) / data.length) * 100}%`,
									transform: "translateX(-50%)",
									background: "var(--color-panel-solid)",
									border: "1px solid var(--gray-a5)",
									borderRadius: 8,
									padding: "6px 10px",
									boxShadow: "0 6px 20px rgba(0,0,0,0.2)",
									pointerEvents: "none",
									whiteSpace: "nowrap",
									zIndex: 2,
								}}
							>
								<Text as="div" size="2" weight="bold">
									{format(data[hover].value)}
								</Text>
								<Text as="div" size="1" color="gray">
									{data[hover].tooltipLabel}
								</Text>
							</div>
						)}
					</div>
					{/* X-Achse */}
					<div style={{ display: "flex", gap: 2, marginTop: 6 }}>
						{data.map((d, i) => (
							<Text key={d.key} size="1" color="gray" style={{ flex: 1, textAlign: "center", visibility: i % labelEvery === 0 ? "visible" : "hidden", whiteSpace: "nowrap", overflow: "visible" }}>
								{d.label}
							</Text>
						))}
					</div>
				</div>
			</div>
		</Box>
	);
};

// ---------------------------------------------------------------------------
// Bausteine
// ---------------------------------------------------------------------------

const StatTile: FC<{ label: string; value: string; hint?: string }> = ({ label, value, hint }) => (
	<Card>
		<Text as="div" size="2" color="gray">
			{label}
		</Text>
		<Text as="div" size="6" weight="bold" style={{ fontVariantNumeric: "proportional-nums" }}>
			{value}
		</Text>
		{hint && (
			<Text as="div" size="1" color="gray">
				{hint}
			</Text>
		)}
	</Card>
);

const HeroTopSong: FC<{ stats: StatsResult; rangeLabel: string }> = ({ stats, rangeLabel }) => {
	const { t } = useTranslation();
	const { minutes } = useFormatters();
	const top = stats.topSongs[0];
	const cover = useSongCover(top?.songId);
	if (!top) return null;
	return (
		<Card size="3" style={{ position: "relative", overflow: "hidden", padding: 0 }}>
			{cover && (
				<div
					style={{
						position: "absolute",
						inset: -40,
						background: `center / cover url(${cover})`,
						filter: "blur(40px) saturate(1.6) brightness(0.55)",
					}}
				/>
			)}
			<Flex gap="5" align="center" p="5" style={{ position: "relative", color: "#fff" }} wrap="wrap">
				<div
					style={{
						width: 160,
						height: 160,
						borderRadius: 14,
						background: cover ? `center / cover url(${cover})` : "rgba(255,255,255,0.15)",
						boxShadow: "0 12px 40px rgba(0,0,0,0.45)",
						flexShrink: 0,
					}}
				/>
				<Box style={{ minWidth: 220, flex: 1 }}>
					<Text as="div" size="2" style={{ opacity: 0.8 }}>
						{t("stats.topSongOf", "Dein Top-Song · {{range}}", { range: rangeLabel })}
					</Text>
					<Text as="div" size="8" weight="bold" style={{ lineHeight: 1.1 }}>
						{top.name}
					</Text>
					<Text as="div" size="4" style={{ opacity: 0.85 }}>
						{top.artists}
					</Text>
					<Text as="div" size="2" mt="2" style={{ opacity: 0.8 }}>
						{t("stats.topSongFacts", "{{plays}}× gespielt · {{time}} gehört", { plays: top.plays, time: minutes(top.minutes) })}
					</Text>
					<Button
						mt="3"
						variant="surface"
						style={{ background: "rgba(255,255,255,0.15)", color: "#fff", boxShadow: "none" }}
						onClick={async () => {
							const songs = (await db.songs.bulkGet(stats.topSongs.map((s) => s.songId))).filter((s) => !!s);
							if (songs.length) queueManager.setQueue(songs as never);
						}}
					>
						{t("stats.playTop", "Top-Songs abspielen")}
					</Button>
				</Box>
			</Flex>
		</Card>
	);
};

/** Rangliste mit dünnem Balken (Größe = Wiedergaben), Wert am Balkenende */
const RankedList: FC<{
	items: { key: string; songId: string; title: string; subtitle: string; value: number; valueLabel: string }[];
	round?: boolean;
}> = ({ items, round }) => {
	const max = Math.max(...items.map((i) => i.value), 1);
	return (
		<Flex direction="column" gap="2">
			{items.map((item, i) => (
				<Flex key={item.key} align="center" gap="3">
					<Text size="2" color="gray" style={{ width: 20, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
						{i + 1}
					</Text>
					<Thumb songId={item.songId} size={40} round={round} />
					<Box style={{ flex: 1, minWidth: 0 }}>
						<Text as="div" size="2" weight="medium" truncate>
							{item.title}
						</Text>
						<Flex align="center" gap="2">
							<div style={{ flex: 1, height: 6, background: "var(--gray-a3)", borderRadius: 4, overflow: "hidden" }}>
								<div style={{ width: `${(item.value / max) * 100}%`, height: "100%", background: "var(--crimson-9)", borderRadius: 4 }} />
							</div>
							<Text size="1" color="gray" style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums", minWidth: 64, textAlign: "right" }}>
								{item.valueLabel}
							</Text>
						</Flex>
						{item.subtitle && (
							<Text as="div" size="1" color="gray" truncate>
								{item.subtitle}
							</Text>
						)}
					</Box>
				</Flex>
			))}
		</Flex>
	);
};

function listenerType(byHour: number[], t: (k: string, d: string) => string) {
	const peak = byHour.indexOf(Math.max(...byHour));
	if (peak >= 22 || peak < 4) return t("stats.type.night", "Nachteule 🦉 – am meisten hörst du spät abends");
	if (peak < 10) return t("stats.type.morning", "Frühaufsteher ☀️ – am meisten hörst du morgens");
	if (peak < 17) return t("stats.type.day", "Tagsüber-Hörer 🎧 – deine Musik läuft vor allem tagsüber");
	return t("stats.type.evening", "Feierabend-Hörer 🌆 – am meisten hörst du abends");
}

// ---------------------------------------------------------------------------
// Seite
// ---------------------------------------------------------------------------

export const StatsPage: FC = () => {
	const { t, i18n } = useTranslation();
	const { nf, minutes } = useFormatters();
	const locale = i18n.language === "cimode" ? "de" : i18n.language;
	const playCount = useLiveQuery(() => db.plays.count(), []);
	const [years, setYears] = useState<number[]>([new Date().getFullYear()]);
	const ranges = useMemo(() => buildRanges(years, t), [years, t]);
	const [rangeId, setRangeId] = useState(String(new Date().getFullYear()));
	const range = ranges.find((r) => r.id === rangeId) ?? ranges[0];
	const [stats, setStats] = useState<StatsResult | null>(null);

	useEffect(() => {
		getYearsWithPlays().then(setYears);
	}, [playCount]);

	useEffect(() => {
		let canceled = false;
		computeStats(range, locale).then((s) => !canceled && setStats(s));
		return () => {
			canceled = true;
		};
	}, [range, locale, playCount]);

	const hourData = useMemo(
		() =>
			(stats?.byHour ?? []).map((v, h) => ({
				key: String(h),
				label: String(h),
				tooltipLabel: t("stats.hourRange", "{{from}}–{{to}} Uhr", { from: h, to: (h + 1) % 24 }),
				value: v,
			})),
		[stats, t],
	);
	const timelineData = useMemo(
		() => (stats?.timeline ?? []).map((d) => ({ key: d.key, label: d.label, tooltipLabel: d.label, value: d.minutes })),
		[stats],
	);

	return (
		<PageContainer back title={t("stats.title", "Dein Rückblick")}>
			<Flex gap="3" align="center" wrap="wrap" mb="4">
				<SegmentedControl.Root value={range.id} onValueChange={setRangeId}>
					{ranges.map((r) => (
						<SegmentedControl.Item key={r.id} value={r.id}>
							{r.label}
						</SegmentedControl.Item>
					))}
				</SegmentedControl.Root>
				{stats && stats.totalMinutes >= 1 && <WrappedButton range={range} label={range.label} />}
			</Flex>

			{!stats ? (
				<Flex justify="center" mt="9">
					<Spinner size="3" />
				</Flex>
			) : stats.totalMinutes < 1 ? (
				<Card>
					<Text as="p" size="3" weight="bold">
						{t("stats.empty.title", "Noch keine Hördaten für diesen Zeitraum")}
					</Text>
					<Text as="p" size="2" color="gray">
						{t(
							"stats.empty.desc",
							"Ab jetzt merkt sich der Player, was du hörst. Ein Song zählt als gespielt, wenn du mindestens die Hälfte (oder 4 Minuten) gehört hast. Schau nach ein paar Songs wieder vorbei!",
						)}
					</Text>
				</Card>
			) : (
				<Flex direction="column" gap="4">
					<HeroTopSong stats={stats} rangeLabel={range.label} />

					<Grid columns={{ initial: "2", sm: "3", md: "6" }} gap="3">
						<StatTile label={t("stats.tile.time", "Hörzeit")} value={minutes(stats.totalMinutes)} />
						<StatTile label={t("stats.tile.plays", "Wiedergaben")} value={nf.format(stats.plays)} />
						<StatTile label={t("stats.tile.songs", "Verschiedene Songs")} value={nf.format(stats.distinctSongs)} />
						<StatTile label={t("stats.tile.artists", "Künstler")} value={nf.format(stats.distinctArtists)} />
						<StatTile
							label={t("stats.tile.streak", "Längste Serie")}
							value={t("stats.days", "{{count}} Tage", { count: stats.streakDays })}
						/>
						<StatTile
							label={t("stats.tile.busiest", "Aktivster Tag")}
							value={stats.busiestDay ? minutes(stats.busiestDay.minutes) : "–"}
							hint={stats.busiestDay?.date}
						/>
					</Grid>

					<Grid columns={{ initial: "1", md: "2" }} gap="4">
						<Card size="2">
							<Heading size="4" mb="3">
								{t("stats.topSongs", "Top-Songs")}
							</Heading>
							<RankedList
								items={stats.topSongs.map((s) => ({
									key: s.songId,
									songId: s.songId,
									title: s.name,
									subtitle: s.artists,
									value: s.plays || s.minutes / 100,
									valueLabel: s.plays ? t("stats.playsShort", "{{count}}×", { count: s.plays }) : minutes(s.minutes),
								}))}
							/>
						</Card>
						<Flex direction="column" gap="4">
							<Card size="2">
								<Heading size="4" mb="3">
									{t("stats.topArtists", "Top-Künstler")}
								</Heading>
								<RankedList
									round
									items={stats.topArtists.slice(0, 5).map((a) => ({
										key: a.name,
										songId: a.topSongId,
										title: a.name,
										subtitle: "",
										value: a.minutes,
										valueLabel: minutes(a.minutes),
									}))}
								/>
							</Card>
							{stats.topAlbum && (
								<Card size="2">
									<Text as="div" size="2" color="gray" mb="2">
										{t("stats.topAlbum", "Top-Album")}
									</Text>
									<Flex gap="3" align="center">
										<Thumb songId={stats.topAlbum.songId} size={64} />
										<Box style={{ minWidth: 0 }}>
											<Text as="div" weight="bold" truncate>
												{stats.topAlbum.name}
											</Text>
											<Text as="div" size="2" color="gray" truncate>
												{stats.topAlbum.artist} · {minutes(stats.topAlbum.minutes)}
											</Text>
										</Box>
									</Flex>
								</Card>
							)}
						</Flex>
					</Grid>

					<Card size="2">
						<Flex justify="between" align="center" wrap="wrap" gap="2">
							<Heading size="4">{t("stats.byHour", "Wann du hörst – Minuten je Uhrzeit")}</Heading>
							<Badge size="2" variant="soft">
								{listenerType(stats.byHour, t)}
							</Badge>
						</Flex>
						<ColumnChart data={hourData} format={(v) => minutes(v)} labelEvery={3} />
					</Card>

					<Card size="2">
						<Heading size="4">
							{range.bucket === "day"
								? t("stats.timelineDays", "Verlauf – Minuten je Tag")
								: t("stats.timelineMonths", "Verlauf – Minuten je Monat")}
						</Heading>
						<ColumnChart
							data={timelineData}
							format={(v) => minutes(v)}
							labelEvery={timelineData.length > 16 ? Math.ceil(timelineData.length / 10) : 1}
						/>
					</Card>
				</Flex>
			)}
			{/* Meilensteine gelten immer für den gesamten Hörverlauf */}
			<Box mt="4">
				<MilestonesSection />
			</Box>
		</PageContainer>
	);
};

export default StatsPage;
