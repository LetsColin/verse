import { ResetIcon } from "@radix-ui/react-icons";
import { Box, Button, Dialog, Flex, IconButton, SegmentedControl, Select, Slider, Switch, Text, Tooltip } from "@radix-ui/themes";
import { useAtom } from "jotai";
import type { FC } from "react";
import { useTranslation } from "react-i18next";
import { EQ_BANDS, type TransitionMode } from "../audio/engine.ts";
import {
	crossfadeSecondsAtom,
	crossfadeSmartAlbumAtom,
	EQ_PRESETS,
	eqEnabledAtom,
	eqGainsAtom,
	eqPreampAtom,
	eqPresetAtom,
	equalizerOpenedAtom,
	karaokeAmountAtom,
	karaokeEnabledAtom,
	transitionModeAtom,
} from "../states/audioSettings.ts";

const bandLabel = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(f));
const db = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(v % 1 ? 1 : 0)} dB`;

/** 10-Band-Equalizer mit Presets */
export const EqualizerPanel: FC = () => {
	const { t } = useTranslation();
	const [enabled, setEnabled] = useAtom(eqEnabledAtom);
	const [gains, setGains] = useAtom(eqGainsAtom);
	const [preamp, setPreamp] = useAtom(eqPreampAtom);
	const [preset, setPreset] = useAtom(eqPresetAtom);

	const applyPreset = (id: string) => {
		const p = EQ_PRESETS.find((x) => x.id === id);
		if (!p) return;
		setPreset(id);
		setGains([...p.gains]);
		setPreamp(p.preamp);
		setEnabled(true);
	};

	return (
		<Box>
			<Flex align="center" justify="between" gap="3" wrap="wrap">
				<Text as="label" size="2">
					<Flex gap="2" align="center">
						<Switch checked={enabled} onCheckedChange={setEnabled} />
						{t("eq.enable", "Equalizer aktiv")}
					</Flex>
				</Text>
				<Flex gap="2" align="center">
					<Select.Root value={preset} onValueChange={applyPreset}>
						<Select.Trigger style={{ minWidth: 180 }} placeholder={t("eq.custom", "Benutzerdefiniert")} />
						<Select.Content>
							{preset === "custom" && <Select.Item value="custom">{t("eq.custom", "Benutzerdefiniert")}</Select.Item>}
							{EQ_PRESETS.map((p) => (
								<Select.Item key={p.id} value={p.id}>
									{t(`eq.preset.${p.id}`, p.name)}
								</Select.Item>
							))}
						</Select.Content>
					</Select.Root>
					<Tooltip content={t("eq.reset", "Zurücksetzen")}>
						<IconButton variant="soft" onClick={() => applyPreset("flat")}>
							<ResetIcon />
						</IconButton>
					</Tooltip>
				</Flex>
			</Flex>
			<Flex mt="4" gap="2" justify="between" style={{ opacity: enabled ? 1 : 0.45, transition: "opacity 0.2s" }}>
				<Flex direction="column" align="center" gap="2" style={{ width: 52 }}>
					<Text size="1" color="gray">{db(preamp)}</Text>
					<Slider
						className="eq-slider"
						orientation="vertical"
						style={{ height: 170 }}
						min={-12}
						max={12}
						step={0.5}
						value={[preamp]}
						onValueChange={([v]) => {
							setPreamp(v);
							setPreset("custom");
							setEnabled(true);
						}}
					/>
					<Text size="1" weight="bold">{t("eq.preamp", "Vorverst.")}</Text>
				</Flex>
				<Box style={{ width: 1, background: "var(--gray-a5)", margin: "0 4px" }} />
				{EQ_BANDS.map((f, i) => (
					<Flex key={f} direction="column" align="center" gap="2" style={{ flex: 1, minWidth: 30 }}>
						<Text size="1" color="gray" style={{ whiteSpace: "nowrap" }}>
							{(gains[i] ?? 0) > 0 ? "+" : ""}
							{gains[i] ?? 0}
						</Text>
						<Slider
							className="eq-slider"
						orientation="vertical"
							style={{ height: 170 }}
							min={-12}
							max={12}
							step={0.5}
							value={[gains[i] ?? 0]}
							onValueChange={([v]) => {
								const next = [...gains];
								next[i] = v;
								setGains(next);
								setPreset("custom");
								setEnabled(true);
							}}
						/>
						<Text size="1" weight="bold">
							{bandLabel(f)}
						</Text>
					</Flex>
				))}
			</Flex>
			<Text as="p" size="1" color="gray" mt="3">
				{t("eq.hint", "Ein eingebauter Limiter verhindert Übersteuern bei starkem Bass-Boost. Werte in dB, Frequenzen in Hz.")}
			</Text>
		</Box>
	);
};

/** Übergänge zwischen Songs: normal, nahtlos oder Crossfade */
export const TransitionPanel: FC = () => {
	const { t } = useTranslation();
	const [mode, setMode] = useAtom(transitionModeAtom);
	const [seconds, setSeconds] = useAtom(crossfadeSecondsAtom);
	const [smartAlbum, setSmartAlbum] = useAtom(crossfadeSmartAlbumAtom);
	return (
		<Flex direction="column" gap="3">
			<SegmentedControl.Root value={mode} onValueChange={(v) => setMode(v as TransitionMode)}>
				<SegmentedControl.Item value="normal">{t("transition.normal", "Normal")}</SegmentedControl.Item>
				<SegmentedControl.Item value="gapless">{t("transition.gapless", "Nahtlos")}</SegmentedControl.Item>
				<SegmentedControl.Item value="crossfade">{t("transition.crossfade", "Crossfade")}</SegmentedControl.Item>
			</SegmentedControl.Root>
			<Text size="1" color="gray">
				{mode === "normal"
					? t("transition.normalDesc", "Der nächste Song wird erst nach dem Ende des aktuellen geladen (kurze Pause möglich).")
					: mode === "gapless"
						? t("transition.gaplessDesc", "Der nächste Song wird vorgeladen und startet ohne Lücke – ideal für Alben mit fließenden Übergängen.")
						: t("transition.crossfadeDesc", "Songs werden ineinander übergeblendet.")}
			</Text>
			{mode === "crossfade" && (
				<>
					<Flex align="center" gap="3">
						<Text size="2" style={{ width: 150 }}>
							{t("transition.duration", "Überblenddauer")}
						</Text>
						<Slider style={{ flex: 1 }} min={1} max={12} step={0.5} value={[seconds]} onValueChange={([v]) => setSeconds(v)} />
						<Text size="2" style={{ width: 48, textAlign: "right" }}>
							{seconds} s
						</Text>
					</Flex>
					<Text as="label" size="2">
						<Flex gap="2" align="center">
							<Switch checked={smartAlbum} onCheckedChange={setSmartAlbum} />
							{t("transition.smartAlbum", "Aufeinanderfolgende Songs eines Albums nicht überblenden (nahtlos)")}
						</Flex>
					</Text>
				</>
			)}
		</Flex>
	);
};

/** Karaoke: Gesang reduzieren */
export const KaraokePanel: FC = () => {
	const { t } = useTranslation();
	const [enabled, setEnabled] = useAtom(karaokeEnabledAtom);
	const [amount, setAmount] = useAtom(karaokeAmountAtom);
	return (
		<Flex direction="column" gap="3">
			<Text as="label" size="2">
				<Flex gap="2" align="center">
					<Switch checked={enabled} onCheckedChange={setEnabled} />
					{t("karaoke.enable", "Karaoke-Modus (Gesang reduzieren)")}
				</Flex>
			</Text>
			<Flex align="center" gap="3" style={{ opacity: enabled ? 1 : 0.5 }}>
				<Text size="2" style={{ width: 150 }}>
					{t("karaoke.amount", "Stärke")}
				</Text>
				<Slider style={{ flex: 1 }} min={0} max={1} step={0.05} value={[amount]} onValueChange={([v]) => setAmount(v)} />
				<Text size="2" style={{ width: 48, textAlign: "right" }}>
					{Math.round(amount * 100)} %
				</Text>
			</Flex>
			<Text size="1" color="gray">
				{t(
					"karaoke.hint",
					"Entfernt den Teil, der in der Stereo-Mitte liegt (meist die Stimme). Funktioniert am besten bei Studioaufnahmen; Bass und Schlagzeug bleiben erhalten, ein leiser Rest der Stimme kann hörbar sein.",
				)}
			</Text>
		</Flex>
	);
};

/** Dialog „Klang“: Equalizer + Übergänge (über die Wiedergabeleiste erreichbar) */
export const SoundDialog: FC = () => {
	const { t } = useTranslation();
	const [open, setOpen] = useAtom(equalizerOpenedAtom);
	return (
		<Dialog.Root open={open} onOpenChange={setOpen}>
			<Dialog.Content maxWidth="720px">
				<Dialog.Title>{t("eq.title", "Klang")}</Dialog.Title>
				<Text as="div" size="3" weight="bold" mb="2">
					{t("eq.equalizer", "Equalizer")}
				</Text>
				<EqualizerPanel />
				<Text as="div" size="3" weight="bold" mt="5" mb="2">
					{t("karaoke.title", "Karaoke")}
				</Text>
				<KaraokePanel />
				<Text as="div" size="3" weight="bold" mt="5" mb="2">
					{t("transition.title", "Übergänge zwischen Songs")}
				</Text>
				<TransitionPanel />
				<Flex justify="end" mt="4">
					<Dialog.Close>
						<Button variant="soft" color="gray">
							{t("common.dialog.close", "Schließen")}
						</Button>
					</Dialog.Close>
				</Flex>
			</Dialog.Content>
		</Dialog.Root>
	);
};
