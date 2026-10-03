import { Badge, Box, Card, Flex, Grid, Heading, Progress, Text, Tooltip } from "@radix-ui/themes";
import { useLiveQuery } from "dexie-react-hooks";
import { useAtom, useAtomValue, useStore } from "jotai";
import { type FC, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { db } from "../db.ts";
import {
	achievedMilestonesAtom,
	computeMilestones,
	type MilestoneGroup,
	type MilestoneGroupId,
	milestoneId,
	milestoneSignature,
	milestonesEnabledAtom,
	milestoneToastsAtom,
	tierInfo,
} from "../utils/milestones.ts";

export function useMilestoneTexts() {
	const { t, i18n } = useTranslation();
	const nf = new Intl.NumberFormat(i18n.language === "cimode" ? "de" : i18n.language, { maximumFractionDigits: 1 });
	const title = (id: MilestoneGroupId) =>
		({
			hours: t("milestones.group.hours", "Hörzeit"),
			artist: t("milestones.group.artist", "Lieblingskünstler"),
			streak: t("milestones.group.streak", "Serie"),
			plays: t("milestones.group.plays", "Wiedergaben"),
			songs: t("milestones.group.songs", "Vielfalt"),
			loop: t("milestones.group.loop", "Dauerschleife"),
			favorites: t("milestones.group.favorites", "Sammler"),
			night: t("milestones.group.night", "Nachteule"),
			explorer: t("milestones.group.explorer", "Entdecker"),
		})[id];
	const label = (id: MilestoneGroupId, n: number, subject?: string) => {
		const s = subject ?? "?";
		switch (id) {
			case "hours":
				return n === 1 ? t("milestones.hours.first", "Deine erste Stunde Musik") : t("milestones.hours", "{{n}} Stunden Musik", { n: nf.format(n) });
			case "artist":
				return t("milestones.artist", "{{n}} Stunden {{artist}}", { n: nf.format(n), artist: s });
			case "streak":
				return t("milestones.streak", "{{n}} Tage am Stück Musik gehört", { n });
			case "plays":
				return t("milestones.plays", "{{n}} Wiedergaben", { n: nf.format(n) });
			case "songs":
				return t("milestones.songs", "{{n}} verschiedene Songs gehört", { n: nf.format(n) });
			case "loop":
				return t("milestones.loop", "„{{song}}“ {{n}}× gehört", { n, song: s });
			case "favorites":
				return t("milestones.favorites", "{{n}} Lieblingssongs", { n });
			case "night":
				return n === 1
					? t("milestones.night.first", "Eine Stunde Musik nach Mitternacht")
					: t("milestones.night", "{{n}} Stunden Musik nach Mitternacht", { n });
			case "explorer":
				return t("milestones.explorer", "{{n}} % deiner Bibliothek gehört", { n });
		}
	};
	const value = (g: MilestoneGroup, v = g.value) => {
		switch (g.id) {
			case "hours":
			case "artist":
			case "night":
				return t("milestones.unit.hours", "{{n}} Std.", { n: nf.format(Math.floor(v * 10) / 10) });
			case "streak":
				return t("stats.days", "{{count}} Tage", { count: Math.floor(v) });
			case "explorer":
				return `${Math.floor(v)} %`;
			default:
				return nf.format(Math.floor(v));
		}
	};
	return { title, label, value };
}

/** Prüft regelmäßig, ob neue Meilensteine erreicht wurden, und meldet sie */
export const MilestoneWatcher: FC = () => {
	const { t } = useTranslation();
	const store = useStore();
	const enabled = useAtomValue(milestonesEnabledAtom);
	const texts = useMilestoneTexts();
	const labelRef = useRef(texts.label);
	labelRef.current = texts.label;

	useEffect(() => {
		if (!enabled) return;
		const label: typeof texts.label = (...args) => labelRef.current(...args);
		let busy = false;
		let lastSignature = "";
		const check = async () => {
			if (busy) return;
			busy = true;
			try {
				// Nichts gehört/geändert seit der letzten Prüfung → nichts zu tun
				const signature = await milestoneSignature();
				if (signature === lastSignature) return;
				lastSignature = signature;
				const groups = await computeMilestones();
				const achieved = { ...store.get(achievedMilestonesAtom) };
				// Beim allerersten Mal nicht mit allen bisherigen Meilensteinen überschütten
				const firstRun = !achieved.__init;
				if (firstRun) achieved.__init = { at: Date.now(), label: "" };
				const fresh: { group: string; text: string }[] = [];
				for (const g of groups) {
					for (const tier of tierInfo(g).reached) {
						const id = milestoneId(g.id, tier);
						if (achieved[id]) continue;
						const text = label(g.id, tier, g.subject);
						achieved[id] = { at: Date.now(), label: text };
						fresh.push({ group: g.id, text: `${g.icon} ${text}` });
					}
				}
				if (!fresh.length && !firstRun) return;
				store.set(achievedMilestonesAtom, achieved);
				if (firstRun || !store.get(milestoneToastsAtom)) return;
				const open = () => {
					window.location.hash = "#/stats";
				};
				// je Kategorie nur die höchste neue Stufe melden (nicht „3 Tage“ und „7 Tage“ gleichzeitig)
				const best = [...new Map(fresh.map((f) => [f.group, f.text])).values()];
				for (const text of best.slice(0, 3)) {
					toast(
						<div>
							<div style={{ fontSize: 12, opacity: 0.7 }}>{t("milestones.reached", "Meilenstein erreicht")}</div>
							<div style={{ fontWeight: 600 }}>{text}</div>
						</div>,
						{ autoClose: 6000, onClick: open },
					);
				}
				if (best.length > 3) toast(t("milestones.more", "… und {{count}} weitere Meilensteine", { count: best.length - 3 }), { onClick: open });
			} catch (e) {
				console.warn("Meilensteine konnten nicht geprüft werden", e);
			} finally {
				busy = false;
			}
		};
		const first = setTimeout(check, 15_000);
		const timer = setInterval(check, 2 * 60_000);
		return () => {
			clearTimeout(first);
			clearInterval(timer);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [enabled, store, t]);

	return null;
};

/** Übersicht im Rückblick */
export const MilestonesSection: FC = () => {
	const { t, i18n } = useTranslation();
	const enabled = useAtomValue(milestonesEnabledAtom);
	const [achieved] = useAtom(achievedMilestonesAtom);
	const { title, label, value } = useMilestoneTexts();
	const [groups, setGroups] = useState<MilestoneGroup[] | null>(null);
	const playCount = useLiveQuery(() => db.plays.count(), []);
	const favCount = useLiveQuery(() => db.songs.where("favoritedAt").above(0).count(), []);

	const load = useCallback(() => computeMilestones().then(setGroups), []);
	useEffect(() => {
		if (enabled) load();
	}, [enabled, load, playCount, favCount]);

	if (!enabled || !groups) return null;
	const total = groups.reduce((n, g) => n + g.tiers.length, 0);
	const reached = groups.reduce((n, g) => n + tierInfo(g).reached.length, 0);

	return (
		<Card size="2" id="milestones">
			<Flex justify="between" align="center" wrap="wrap" gap="2" mb="3">
				<Heading size="4">{t("milestones.title", "Meilensteine")}</Heading>
				<Badge size="2" variant="soft">
					{t("milestones.count", "{{reached}} von {{total}} erreicht", { reached, total })}
				</Badge>
			</Flex>
			<Grid columns={{ initial: "1", sm: "2", md: "3" }} gap="3">
				{groups.map((g) => {
					const info = tierInfo(g);
					const lastId = info.current !== null ? milestoneId(g.id, info.current) : null;
					const at = lastId ? achieved[lastId]?.at : undefined;
					return (
						<Box key={g.id} className={info.current !== null ? "milestone reached" : "milestone"}>
							<Flex gap="3" align="center">
								<div className="milestone-icon">{g.icon}</div>
								<Box style={{ minWidth: 0, flex: 1 }}>
									<Text as="div" size="1" color="gray">
										{title(g.id)}
									</Text>
									<Text as="div" size="2" weight="bold">
										{info.current !== null ? label(g.id, info.current, g.subject) : t("milestones.none", "Noch nicht erreicht")}
									</Text>
								</Box>
								<Flex gap="1">
									{g.tiers.map((tier) => (
										<Tooltip key={tier} content={label(g.id, tier, g.subject)}>
											<span className={g.value >= tier ? "milestone-dot on" : "milestone-dot"} />
										</Tooltip>
									))}
								</Flex>
							</Flex>
							{info.next !== null ? (
								<Box mt="2">
									<Progress value={info.progress * 100} size="1" />
									<Text as="div" size="1" color="gray" mt="1">
										{t("milestones.next", "Nächstes Ziel: {{target}} ({{now}} / {{goal}})", {
											target: label(g.id, info.next, g.subject),
											now: value(g),
											goal: value(g, info.next),
										})}
									</Text>
								</Box>
							) : (
								<Text as="div" size="1" color="gray" mt="2">
									{t("milestones.allDone", "Alle Stufen erreicht 🎉")}
								</Text>
							)}
							{at && (
								<Text as="div" size="1" color="gray">
									{t("milestones.since", "Erreicht am {{date}}", { date: new Date(at).toLocaleDateString(i18n.language) })}
								</Text>
							)}
						</Box>
					);
				})}
			</Grid>
		</Card>
	);
};
