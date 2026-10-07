import {
	BACKGROUND_RENDERERS,
	CSS_BACKGROUND_RENDERER_ID,
	cssBackgroundPropertyAtom,
	enableLyricLineBlurEffectAtom,
	enableLyricLineScaleEffectAtom,
	enableLyricLineSpringAnimationAtom,
	enableLyricRomanLineAtom,
	enableLyricSwapTransRomanLineAtom,
	enableLyricTranslationLineAtom,
	fftDataRangeAtom,
	LYRIC_BACKGROUND_RENDERER_STORAGE_KEY,
	lyricBackgroundFPSAtom,
	lyricBackgroundRendererAtom,
	lyricBackgroundRenderScaleAtom,
	lyricBackgroundStaticModeAtom,
	lyricFontFamilyAtom,
	lyricFontWeightAtom,
	lyricLetterSpacingAtom,
	LyricSizePreset,
	lyricSizePresetAtom,
	lyricWordFadeWidthAtom,
	PlayerControlsType,
	playerControlsTypeAtom,
	resolveBackgroundRenderer,
	showBottomControlAtom,
	showMusicAlbumAtom,
	showMusicArtistsAtom,
	showMusicNameAtom,
	showRemainingTimeAtom,
	showVolumeControlAtom,
	VerticalCoverLayout,
	verticalCoverLayoutAtom,
} from "@applemusic-like-lyrics/react-full";
import {
	AlertDialog,
	Badge,
	Button,
	Card,
	Flex,
	Heading,
	Select,
	Slider,
	Switch,
	Text,
	TextField,
} from "@radix-ui/themes";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { type FC, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { PageContainer } from "../components/LibraryParts.tsx";
import { type BoolAtom, Group, NumberRow, Row, SelectRow, SwitchRow, TextRow } from "../components/SettingsParts.tsx";
import { syncTTMLDB } from "../components/TTMLImportDialog.tsx";
import { ExtensionInjectPoint } from "../extensions/ExtensionInjectPoint.tsx";
import { AVAILABLE_LANGUAGES } from "../i18n.ts";
import {
	advanceLyricDynamicLyricTimeAtom,
	audioOutputDeviceAtom,
	autoHideCursorAtom,
	autoUpdateAtom,
	BottomLyricDisplayMode,
	bottomLyricDisplayModeAtom,
	DarkMode,
	darkModeAtom,
	enableAlwaysOnTopAtom,
	enableMediaControlsAtom,
	enableTaskbarLyricAtom,
	fileAssocEnabledAtom,
	isCheckingUpdateAtom,
	languageAtom,
	showStatJSFrameAtom,
	taskbarLyricAlignSettingAtom,
	taskbarLyricModeSettingAtom,
	taskbarLyricThemeSettingAtom,
	updateInfoAtom,
	updateRepoAtom,
} from "../states/appAtoms.ts";
import { checkForUpdate } from "../utils/update.ts";
import {
	autoCoverArtistFallbackAtom,
	autoCoverEnabledAtom,
	autoCoverMultiArtistAtom,
	autoCoverProgressAtom,
	runAutoCover,
} from "../utils/auto-cover.ts";
import { ExtensionSettings } from "./ExtensionSettings.tsx";
import { ShortcutSettings } from "./ShortcutSettings.tsx";
import { MobileSettings } from "./MobileSettings.tsx";
import { coverColorsEnabledAtom } from "../utils/cover-colors.ts";
import { lyricMaxFpsAtom } from "../utils/frame-limit.ts";
import { softPauseEnabledAtom, softPauseMsAtom } from "../states/audioSettings.ts";
import { songOfDayEnabledAtom } from "../utils/song-of-day.ts";
import { eraInfoAtom, groupVersionsAtom } from "../utils/wrapped.ts";
import { asAccuracyToolAtom } from "../autosync/accuracy.ts";
import { autoWatchFoldersAtom } from "../utils/folder-watch.ts";
import { asImportAtom, asPhoneImportAtom, asShowSwitchAtom } from "../autosync/state.ts";
import { settingsSwitchAtom } from "../utils/app-switch.ts";
import { quizSwitchAtom } from "../utils/quiz.ts";
import { milestonesEnabledAtom, milestoneToastsAtom } from "../utils/milestones.ts";
import { MagnifyingGlassIcon } from "@radix-ui/react-icons";
import {
	autoBackupEnabledAtom,
	autoBackupFolderAtom,
	autoBackupIntervalAtom,
	autoBackupKeepAtom,
	BACKUP_EXTENSION,
	type BackupInfo,
	backupBusyAtom,
	backupFileName,
	backupIncludeCoversAtom,
	createBackup,
	defaultBackupFolder,
	isBackupFile,
	lastBackupAtom,
	readBackupInfo,
	restoreBackup,
	writeBackupToFolder,
} from "../utils/backup.ts";
import { queueManager } from "../store.ts";
import { audioEngine } from "../audio/engine.ts";
import { EqualizerPanel, KaraokePanel, TransitionPanel } from "../components/Equalizer.tsx";
import {
	discordClientIdAtom,
	discordEnabledAtom,
	discordShowCoverAtom,
	discordShowPausedAtom,
	discordStatusAtom,
} from "../contexts/DiscordPresence.tsx";

// ---------------------------------------------------------------------------
// Einzelne Einstellungsgruppen
// ---------------------------------------------------------------------------

const GeneralSettings: FC = () => {
	const { t } = useTranslation();
	const [lang, setLang] = useAtom(languageAtom);
	return (
		<Group title={t("page.settings.general.subtitle", "Allgemein")}>
			<Row label={t("page.settings.general.displayLanguage.label", "Anzeigesprache")}>
				<Select.Root value={lang} onValueChange={setLang}>
					<Select.Trigger />
					<Select.Content>
						{AVAILABLE_LANGUAGES.map((l) => (
							<Select.Item key={l.value} value={l.value}>{l.label}</Select.Item>
						))}
					</Select.Content>
				</Select.Root>
			</Row>
			<SelectRow
				label={t("page.settings.general.theme.label", "Design")}
				description={t("page.settings.general.theme.description", "Wähle das Erscheinungsbild der App")}
				configAtom={darkModeAtom}
				options={[
					{ value: DarkMode.Auto, label: t("page.settings.general.theme.auto", "Automatisch") },
					{ value: DarkMode.Light, label: t("page.settings.general.theme.light", "Hell") },
					{ value: DarkMode.Dark, label: t("page.settings.general.theme.dark", "Dunkel") },
				]}
			/>
			<SwitchRow
				label={t("page.settings.general.coverColors.label", "Farben passend zum Cover")}
				description={t(
					"page.settings.general.coverColors.description",
					"Akzentfarbe und Hintergrund der App passen sich dem Cover des aktuellen Songs an. Aus = immer das klassische Rot.",
				)}
				configAtom={coverColorsEnabledAtom}
			/>
			<SwitchRow
				label={t("page.settings.general.windowAlwaysOnTop.label", "Fenster immer im Vordergrund")}
				description={t("page.settings.general.windowAlwaysOnTop.description", "Hält das App-Fenster über allen anderen Fenstern")}
				configAtom={enableAlwaysOnTopAtom as BoolAtom}
			/>
		</Group>
	);
};

const AudioOutputSettings: FC = () => {
	const { t } = useTranslation();
	const [device, setDevice] = useAtom(audioOutputDeviceAtom);
	const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
	useEffect(() => {
		const load = () =>
			navigator.mediaDevices.enumerateDevices().then((d) => setDevices(d.filter((x) => x.kind === "audiooutput")));
		load();
		navigator.mediaDevices.addEventListener("devicechange", load);
		return () => navigator.mediaDevices.removeEventListener("devicechange", load);
	}, []);
	return (
		<Group title={t("page.settings.audio.output", "Ausgabe")}>
			<Row label={t("page.settings.audio.outputDevice", "Audio-Ausgabegerät")}>
				<Select.Root value={device || "default"} onValueChange={(v) => setDevice(v === "default" ? "" : v)}>
					<Select.Trigger style={{ maxWidth: 320 }} />
					<Select.Content>
						<Select.Item value="default">{t("page.settings.audio.defaultDevice", "Systemstandard")}</Select.Item>
						{devices
							.filter((d) => d.deviceId && d.deviceId !== "default")
							.map((d) => (
								<Select.Item key={d.deviceId} value={d.deviceId}>
									{d.label || d.deviceId}
								</Select.Item>
							))}
					</Select.Content>
				</Select.Root>
			</Row>
		</Group>
	);
};

const PlaybackBehaviorSettings: FC = () => {
	const { t } = useTranslation();
	const softPause = useAtomValue(softPauseEnabledAtom);
	return (
		<Group title={t("page.settings.playback.subtitle", "Pausieren")}>
			<SwitchRow
				label={t("page.settings.softPause.label", "Sanft pausieren und fortsetzen")}
				description={t(
					"page.settings.softPause.description",
					"Blendet die Musik beim Pausieren kurz aus und beim Fortsetzen wieder ein, statt hart abzuschneiden.",
				)}
				configAtom={softPauseEnabledAtom}
			/>
			{softPause && (
				<NumberRow
					label={t("page.settings.softPause.duration", "Dauer der Blende (Millisekunden)")}
					description={t("page.settings.softPause.durationDesc", "Standard 400 ms. Kürzer wirkt direkter, länger weicher.")}
					configAtom={softPauseMsAtom}
					min={100}
					max={2000}
					step={50}
					slider
				/>
			)}
		</Group>
	);
};

const SoundSettings: FC = () => {
	const { t } = useTranslation();
	return (
		<Group title={t("page.settings.sound.subtitle2", "Übergänge, Equalizer & Karaoke")}>
			<Card mt="2">
				<Text as="div" weight="bold" mb="2">{t("transition.title", "Übergänge zwischen Songs")}</Text>
				<TransitionPanel />
			</Card>
			<Card mt="2">
				<Text as="div" weight="bold" mb="2">{t("eq.equalizer", "Equalizer")}</Text>
				<EqualizerPanel />
			</Card>
			<Card mt="2">
				<Text as="div" weight="bold" mb="2">{t("karaoke.title", "Karaoke")}</Text>
				<KaraokePanel />
			</Card>
		</Group>
	);
};

const LyricContentSettings: FC = () => {
	const { t } = useTranslation();
	return (
		<Group title={t("page.settings.lyricContent.subtitle", "Lyrics-Inhalt")}>
			<SwitchRow label={t("page.settings.lyricContent.enableLyricTranslationLine", "Übersetzung anzeigen")} configAtom={enableLyricTranslationLineAtom} />
			<SwitchRow label={t("page.settings.lyricContent.enableLyricRomanLine.label", "Romanisierung anzeigen")} configAtom={enableLyricRomanLineAtom} />
			<SwitchRow
				label={t("page.settings.lyricContent.enableLyricSwapTransRomanLine.label", "Übersetzung und Romanisierung tauschen")}
				description={t("page.settings.lyricContent.enableLyricSwapTransRomanLine.description", "Nur wirksam, wenn beide obigen Optionen aktiviert sind.")}
				configAtom={enableLyricSwapTransRomanLineAtom}
			/>
			<SelectRow
				label={t("page.settings.lyricContent.bottomLyricMode.label", "Info unter den Lyrics")}
				description={t("page.settings.lyricContent.bottomLyricMode.description", "Steuert die Anzeige von Songwritern und Lyrics-Autoren am Ende der Lyrics.")}
				configAtom={bottomLyricDisplayModeAtom}
				options={[
					{ value: BottomLyricDisplayMode.None, label: t("page.settings.lyricContent.bottomLyricMode.menu.none", "Nichts") },
					{ value: BottomLyricDisplayMode.OnlyLyricAuthors, label: t("page.settings.lyricContent.bottomLyricMode.menu.onlyLyricAuthors", "Nur Lyrics-Autoren") },
					{ value: BottomLyricDisplayMode.OnlySongWriters, label: t("page.settings.lyricContent.bottomLyricMode.menu.onlySongWriters", "Nur Songwriter") },
					{ value: BottomLyricDisplayMode.PreferLyricAuthors, label: t("page.settings.lyricContent.bottomLyricMode.menu.preferLyricAuthors", "Lyrics-Autoren bevorzugen") },
					{ value: BottomLyricDisplayMode.PreferSongWriters, label: t("page.settings.lyricContent.bottomLyricMode.menu.preferSongWriters", "Songwriter bevorzugen") },
				]}
			/>
		</Group>
	);
};

const LyricAppearanceSettings: FC = () => {
	const { t } = useTranslation();
	return (
		<Group title={t("page.settings.lyricAppearance.subtitle", "Lyrics-Darstellung")}>
			<SelectRow
				label={t("page.settings.lyricAppearance.lyricFontSize.label", "Schriftgröße der Lyrics")}
				configAtom={lyricSizePresetAtom}
				options={[
					{ value: LyricSizePreset.Tiny, label: t("page.settings.lyricAppearance.lyricFontSize.menu.tiny", "Winzig") },
					{ value: LyricSizePreset.ExtraSmall, label: t("page.settings.lyricAppearance.lyricFontSize.menu.extra_small", "Sehr klein") },
					{ value: LyricSizePreset.Small, label: t("page.settings.lyricAppearance.lyricFontSize.menu.small", "Klein") },
					{ value: LyricSizePreset.Medium, label: t("page.settings.lyricAppearance.lyricFontSize.menu.medium", "Mittel") },
					{ value: LyricSizePreset.Large, label: t("page.settings.lyricAppearance.lyricFontSize.menu.large", "Groß") },
					{ value: LyricSizePreset.ExtraLarge, label: t("page.settings.lyricAppearance.lyricFontSize.menu.extra_large", "Sehr groß") },
					{ value: LyricSizePreset.Huge, label: t("page.settings.lyricAppearance.lyricFontSize.menu.huge", "Riesig") },
				]}
			/>
			<SwitchRow
				label={t("page.settings.lyricAppearance.autoHideCursor.label", "Mauszeiger automatisch ausblenden")}
				description={t(
					"page.settings.lyricAppearance.autoHideCursor.description",
					"Blendet den Mauszeiger auf der Lyrics-Seite nach 3 Sekunden ohne Bewegung aus. Über Schaltflächen bleibt er immer sichtbar.",
				)}
				configAtom={autoHideCursorAtom}
			/>
			<SwitchRow
				label={t("page.settings.lyricAppearance.advanceLyricDynamicLyricTime.label", "Lyrics-Timing vorziehen")}
				description={t(
					"page.settings.lyricAppearance.advanceLyricDynamicLyricTime.description",
					"Zieht den Beginn jeder Zeile vor, sodass der Wort-für-Wort-Effekt direkt nach dem Scrollen startet. Näher am Apple-Music-Verhalten, kann aber dazu führen, dass Zeilenenden nicht ganz ausgespielt werden.",
				)}
				configAtom={advanceLyricDynamicLyricTimeAtom}
			/>
			<SwitchRow
				label={t("page.settings.lyricAppearance.enableLyricLineBlurEffect.label", "Unschärfe-Effekt aktivieren")}
				description={t("page.settings.lyricAppearance.enableLyricLineBlurEffect.description", "Starker Einfluss auf die Leistung. Bei Rucklern deaktivieren. Standardmäßig an.")}
				configAtom={enableLyricLineBlurEffectAtom}
			/>
			<SwitchRow
				label={t("page.settings.lyricAppearance.enableLyricLineScaleEffect.label", "Zoom-Effekt aktivieren")}
				description={t("page.settings.lyricAppearance.enableLyricLineScaleEffect.description", "Kein Einfluss auf die Leistung. Nicht aktive Zeilen werden leicht verkleinert. Standardmäßig an.")}
				configAtom={enableLyricLineScaleEffectAtom}
			/>
			<SwitchRow
				label={t("page.settings.lyricAppearance.enableLyricLineSpringAnimation.label", "Feder-Animation aktivieren")}
				description={t("page.settings.lyricAppearance.enableLyricLineSpringAnimation.description", "Starker Einfluss auf die Leistung. Bei Rucklern deaktivieren. Standardmäßig an.")}
				configAtom={enableLyricLineSpringAnimationAtom}
			/>
			<NumberRow
				label={t("page.settings.lyricAppearance.lyricWordFadeWidth.label", "Übergangsbreite pro Wort")}
				description={t(
					"page.settings.lyricAppearance.lyricWordFadeWidth.description",
					"Breite des Farbverlaufs jedes Wortes, gemessen in vollbreiten Zeichen. Standard 0,5.\n1 = wie Apple Music für Android, 0,5 = wie Apple Music für iPad, 0 = kein Verlauf.",
				)}
				configAtom={lyricWordFadeWidthAtom}
				min={0}
				max={5}
				step={0.01}
				slider
			/>
		</Group>
	);
};

const LyricFontSettings: FC = () => {
	const { t } = useTranslation();
	const family = useAtomValue(lyricFontFamilyAtom);
	const weight = useAtomValue(lyricFontWeightAtom);
	const spacing = useAtomValue(lyricLetterSpacingAtom);
	const [preview, setPreview] = useState(t("page.settings.lyricFont.fontPreview.defaultText", "Schriftvorschau – 字体预览 – フォント"));
	const [weightValue, setWeight] = useAtom(lyricFontWeightAtom);
	return (
		<Group title={t("page.settings.lyricFont.subtitle", "Lyrics-Schrift")}>
			<Text size="1" color="gray">{t("page.settings.lyricFont.tip", "Diese Optionen betreffen nur die Schrift der Lyrics, nicht die restliche Oberfläche.")}</Text>
			<TextRow
				label={t("page.settings.lyricFont.fontFamily.label", "Schriftfamilie")}
				description={t("page.settings.lyricFont.fontFamily.description", "Kommagetrennte Schriftnamen, wie die CSS-Eigenschaft font-family. Leer = Standard.")}
				configAtom={lyricFontFamilyAtom}
				placeholder="SF Pro Display, Segoe UI"
			/>
			<Row
				label={t("page.settings.lyricFont.fontWeight.label", "Schriftstärke")}
				description={t("page.settings.lyricFont.fontWeight.description", "Wie die CSS-Eigenschaft font-weight; 0 = vom System gesteuert. Empfohlen: 600")}
			>
				<Flex gap="3" align="center">
					<Slider style={{ width: 160 }} min={0} max={1000} step={100} value={[Number(weightValue) || 0]} onValueChange={([v]) => setWeight(v)} />
					<TextField.Root type="number" style={{ width: 90 }} value={String(weightValue)} onChange={(e) => setWeight(e.target.valueAsNumber || 0)} />
				</Flex>
			</Row>
			<TextRow
				label={t("page.settings.lyricFont.letterSpacing.label", "Zeichenabstand")}
				description={t("page.settings.lyricFont.letterSpacing.description", "Wie die CSS-Eigenschaft letter-spacing; leer = Standard.")}
				configAtom={lyricLetterSpacingAtom}
				placeholder="normal"
			/>
			<Card mt="2">
				<Text size="1" color="gray">{t("page.settings.lyricFont.fontPreview.label", "Schriftvorschau")}</Text>
				<input
					value={preview}
					onChange={(e) => setPreview(e.target.value)}
					style={{
						display: "block",
						width: "100%",
						border: "none",
						background: "transparent",
						color: "inherit",
						outline: "none",
						fontSize: 32,
						fontFamily: family || undefined,
						fontWeight: weight || undefined,
						letterSpacing: spacing || undefined,
					}}
				/>
			</Card>
		</Group>
	);
};

const BackgroundSettings: FC = () => {
	const { t } = useTranslation();
	const setRenderer = useSetAtom(lyricBackgroundRendererAtom);
	const [rendererId, setRendererId] = useState(() => {
		try {
			return localStorage.getItem(LYRIC_BACKGROUND_RENDERER_STORAGE_KEY) ?? "mesh";
		} catch {
			return "mesh";
		}
	});
	const names: Record<string, string> = {
		mesh: t("page.settings.lyricBackground.menu.meshGradientRenderer", "Mesh-Gradient-Renderer"),
		pixi: t("page.settings.lyricBackground.menu.pixiRenderer", "PixiJS-Renderer"),
		isolation: t("page.settings.lyricBackground.menu.isolationRenderer", "Isolation-Renderer"),
		[CSS_BACKGROUND_RENDERER_ID]: t("page.settings.lyricBackground.menu.cssBackground", "CSS-Hintergrund"),
	};
	const options = [...Object.keys(BACKGROUND_RENDERERS), CSS_BACKGROUND_RENDERER_ID];
	return (
		<Group title={t("page.settings.lyricBackground.subtitle", "Hintergrund der Lyrics-Seite")}>
			<Row label={t("page.settings.lyricBackground.backgroundRenderer.label", "Hintergrund-Renderer")}>
				<Select.Root
					value={rendererId}
					onValueChange={(id) => {
						setRendererId(id);
						try {
							localStorage.setItem(LYRIC_BACKGROUND_RENDERER_STORAGE_KEY, id);
						} catch {}
						setRenderer({ renderer: resolveBackgroundRenderer(id) });
					}}
				>
					<Select.Trigger />
					<Select.Content>
						{options.map((id) => (
							<Select.Item key={id} value={id}>
								{names[id] ?? id}
							</Select.Item>
						))}
					</Select.Content>
				</Select.Root>
			</Row>
			{rendererId === CSS_BACKGROUND_RENDERER_ID && (
				<TextRow
					label={t("page.settings.lyricBackground.lyricBackgroundColor.label", "CSS-Hintergrundwert")}
					description={t("page.settings.lyricBackground.lyricBackgroundColor.description", "Entspricht dem Wert der CSS-Eigenschaft background, Standard #111111")}
					configAtom={cssBackgroundPropertyAtom}
				/>
			)}
			<NumberRow
				label={t("page.settings.lyricBackground.lyricBackgroundFPS.label", "Maximale Bildrate des Hintergrunds")}
				description={t("page.settings.lyricBackground.lyricBackgroundFPS.description", "Beeinflusst die Leistung. Bei Rucklern verringern. Standard 60.")}
				configAtom={lyricBackgroundFPSAtom}
				min={1}
				max={1000}
				step={1}
				slider
			/>
			<NumberRow
				label={t("page.settings.lyricBackground.lyricBackgroundRenderScale.label", "Hintergrund-Auflösung")}
				description={t("page.settings.lyricBackground.lyricBackgroundRenderScale.description", "Beeinflusst die Leistung. Bei Rucklern verringern. Standard 1 (pixelgenau).")}
				configAtom={lyricBackgroundRenderScaleAtom}
				min={0.01}
				max={10}
				step={0.01}
				slider
			/>
			<SwitchRow
				label={t("page.settings.lyricBackground.lyricBackgroundStaticMode.label", "Statischer Modus")}
				description={t(
					"page.settings.lyricBackground.lyricBackgroundStaticMode.description",
					"Der Hintergrund bleibt außer beim Songwechsel unbewegt. Bei Leistungsproblemen aktivieren.\nHinweis: Deaktiviert das Pulsieren im Takt.",
				)}
				configAtom={lyricBackgroundStaticModeAtom}
			/>
		</Group>
	);
};

const FrameRateSettings: FC = () => {
	const { t } = useTranslation();
	const [fps, setFps] = useAtom(lyricMaxFpsAtom);
	const options = [
		{ value: 0, label: t("page.settings.frameRate.unlimited", "Wie der Bildschirm (höchste Rate)") },
		{ value: 144, label: t("page.settings.frameRate.n", "Höchstens {{n}} FPS", { n: 144 }) },
		{ value: 120, label: t("page.settings.frameRate.default", "Höchstens 120 FPS (Standard)") },
		{ value: 60, label: t("page.settings.frameRate.n", "Höchstens {{n}} FPS", { n: 60 }) },
		{ value: 30, label: t("page.settings.frameRate.saver", "Höchstens 30 FPS (Stromsparen)") },
	];
	return (
		<Group title={t("page.settings.frameRate.subtitle", "Leistung")}>
			<Row
				label={t("page.settings.frameRate.label", "Bildrate der Lyrics-Seite")}
				description={t(
					"page.settings.frameRate.description",
					"Auf Bildschirmen mit 144 Hz oder mehr würde die Lyrics-Animation sonst mit voller Bildschirmrate laufen – ein Vielfaches an Rechenarbeit für kaum sichtbaren Unterschied. 120 FPS sind sehr flüssig und sparen dort viel Leistung.",
				)}
			>
				<Select.Root value={String(fps)} onValueChange={(v) => setFps(Number(v))}>
					<Select.Trigger />
					<Select.Content>
						{options.map((o) => (
							<Select.Item key={o.value} value={String(o.value)}>
								{o.label}
							</Select.Item>
						))}
					</Select.Content>
				</Select.Root>
			</Row>
		</Group>
	);
};

const MusicInfoSettings: FC = () => {
	const { t } = useTranslation();
	const [range, setRange] = useAtom(fftDataRangeAtom);
	return (
		<Group title={t("page.settings.musicInfoAppearance.subtitle", "Darstellung der Song-Infos")}>
			<SwitchRow label={t("page.settings.musicInfoAppearance.showMusicName.label", "Songtitel anzeigen")} configAtom={showMusicNameAtom} />
			<SwitchRow label={t("page.settings.musicInfoAppearance.showMusicArtists.label", "Interpreten anzeigen")} configAtom={showMusicArtistsAtom} />
			<SwitchRow
				label={t("page.settings.musicInfoAppearance.showMusicAlbum.label", "Albumtitel anzeigen")}
				description={t("page.settings.musicInfoAppearance.showMusicAlbum.description", "Alle drei Optionen gleichzeitig sieht eventuell nicht schön aus.")}
				configAtom={showMusicAlbumAtom}
			/>
			<SwitchRow label={t("page.settings.musicInfoAppearance.showVolumeControl.label", "Lautstärkeregler anzeigen")} configAtom={showVolumeControlAtom} />
			<SwitchRow
				label={t("page.settings.musicInfoAppearance.showBottomControl.label", "Untere Schaltflächen anzeigen")}
				description={t("page.settings.musicInfoAppearance.showBottomControl.description", "Die Schaltflächen unten in der horizontalen Ansicht bzw. unter den Wiedergabetasten in der vertikalen Ansicht.")}
				configAtom={showBottomControlAtom}
			/>
			<SwitchRow label={t("page.settings.musicInfoAppearance.showRemainingTime.label", "Restzeit statt aktueller Zeit anzeigen")} configAtom={showRemainingTimeAtom} />
			<SelectRow
				label={t("page.settings.musicInfoAppearance.playerControlsType.label", "Art der Wiedergabesteuerung")}
				description={t("page.settings.musicInfoAppearance.playerControlsType.description", "Element unter den Song-Infos.")}
				configAtom={playerControlsTypeAtom}
				options={[
					{ value: PlayerControlsType.Controls, label: t("page.settings.musicInfoAppearance.playerControlsType.menu.controls", "Wiedergabetasten") },
					{ value: PlayerControlsType.FFT, label: t("page.settings.musicInfoAppearance.playerControlsType.menu.fft", "Linien-Audiovisualisierung") },
					{ value: PlayerControlsType.None, label: t("page.settings.musicInfoAppearance.playerControlsType.menu.none", "Nichts") },
				]}
			/>
			<SelectRow
				label={t("page.settings.musicInfoAppearance.verticalCoverLayout.label", "Cover-Layout (vertikal)")}
				description={t(
					"page.settings.musicInfoAppearance.verticalCoverLayout.description",
					"Layout bei ausgeblendeten Lyrics:\n- Automatisch: immersives Layout, wenn das Cover ein Video ist\n- Standard: immer normales Layout\n- Immersiv: immer immersives Layout",
				)}
				configAtom={verticalCoverLayoutAtom}
				options={[
					{ value: VerticalCoverLayout.Auto, label: t("page.settings.musicInfoAppearance.verticalCoverLayout.menu.auto", "Automatisch") },
					{ value: VerticalCoverLayout.ForceNormal, label: t("page.settings.musicInfoAppearance.verticalCoverLayout.menu.forceNormal", "Immer normal") },
					{ value: VerticalCoverLayout.ForceImmersive, label: t("page.settings.musicInfoAppearance.verticalCoverLayout.menu.forceImmersive", "Immer immersiv") },
				]}
			/>
			<Row
				label={t("page.settings.musicInfoAppearance.fftDataRange.label", "Frequenzbereich der Visualisierung")}
				description={t("page.settings.musicInfoAppearance.fftDataRange.description", "In Hertz. Beeinflusst die Audiovisualisierung und das Pulsieren des Hintergrunds.")}
			>
				<Flex gap="2" align="center">
					<TextField.Root type="number" style={{ width: 90 }} value={String(range[0])} onChange={(e) => setRange([e.target.valueAsNumber || 0, range[1]])} />
					<Text>–</Text>
					<TextField.Root type="number" style={{ width: 90 }} value={String(range[1])} onChange={(e) => setRange([range[0], e.target.valueAsNumber || 0])} />
					<Text size="1">Hz</Text>
				</Flex>
			</Row>
		</Group>
	);
};

const AutoCoverSettings: FC = () => {
	const { t } = useTranslation();
	const progress = useAtomValue(autoCoverProgressAtom);
	return (
		<Group title={t("page.settings.autoCover.subtitle", "Automatische Cover")}>
			<SwitchRow
				label={t("page.settings.autoCover.enable.label", "Fehlende Cover automatisch ergänzen")}
				description={t(
					"page.settings.autoCover.enable.description",
					"Sucht für Songs ohne Cover das passende Album-Cover im Internet (Deezer, Apple Music). Wird nichts gefunden, wird ein Cover erzeugt. Dafür werden Titel und Interpret an diese Dienste gesendet.",
				)}
				configAtom={autoCoverEnabledAtom}
			/>
			<SwitchRow
				label={t("page.settings.autoCover.artist.label", "Künstlerfoto als Ersatz verwenden")}
				description={t(
					"page.settings.autoCover.artist.description",
					"Wenn kein Album-Cover gefunden wird (z. B. bei unveröffentlichten Songs), ein Foto des Künstlers verwenden statt ein Cover zu erzeugen.",
				)}
				configAtom={autoCoverArtistFallbackAtom}
			/>
			<SwitchRow
				label={t("page.settings.autoCover.multi.label", "Mehrere Bilder je Künstler")}
				description={t(
					"page.settings.autoCover.multi.description",
					"Statt immer desselben Fotos wechseln sich 5–10 Bilder des Künstlers ab (Foto von Deezer, Fotos von Wikipedia, bei Bedarf Album-Cover). Jeder Song bekommt eins davon.",
				)}
				configAtom={autoCoverMultiArtistAtom}
			/>
			<Flex gap="2" mt="2" align="center" wrap="wrap">
				<Button variant="soft" disabled={progress.running} onClick={() => runAutoCover("missing")}>
					{t("page.settings.autoCover.runNow", "Fehlende Cover jetzt suchen")}
				</Button>
				<Button variant="soft" disabled={progress.running} onClick={() => runAutoCover("reshuffle")}>
					{t("page.settings.autoCover.reshuffle", "Künstlerbilder neu verteilen")}
				</Button>
				<Button variant="soft" disabled={progress.running} onClick={() => runAutoCover("retry")}>
					{t("page.settings.autoCover.retry", "Erzeugte Cover & Künstlerfotos erneut im Internet suchen")}
				</Button>
				{progress.total > 0 && (
					<Text size="1" color="gray">
						{progress.running
							? t("autoCover.progress", "Suche fehlende Cover … {{done}} / {{total}}", { ...progress })
							: t("page.settings.autoCover.lastRun", "Letzter Durchlauf: {{found}} gefunden, {{artist}} Künstlerfotos, {{generated}} erzeugt", { ...progress })}
					</Text>
				)}
			</Flex>
		</Group>
	);
};

const DiscordSettings: FC = () => {
	const { t } = useTranslation();
	const enabled = useAtomValue(discordEnabledAtom);
	const [clientId, setClientId] = useAtom(discordClientIdAtom);
	const status = useAtomValue(discordStatusAtom);
	const validId = /^\d{15,22}$/.test(clientId.trim());
	return (
		<Group title={t("page.settings.discord.subtitle", "Discord")}>
			<SwitchRow
				label={t("page.settings.discord.enable.label", "Discord-Status anzeigen")}
				description={t(
					"page.settings.discord.enable.description",
					"Zeigt in deinem Discord-Profil „Hört …“ mit Songtitel, Interpret, Cover und Restzeit. Die Discord-App muss auf diesem PC laufen.",
				)}
				configAtom={discordEnabledAtom}
			/>
			<Card mt="2">
				<Text as="div" weight="bold">{t("page.settings.discord.setup.title", "Einmalige Einrichtung (ca. 1 Minute)")}</Text>
				<Text as="div" size="2" color="gray" mt="1" style={{ whiteSpace: "pre-line" }}>
					{t(
						"page.settings.discord.setup.steps",
						"1. Discord Developer Portal öffnen und anmelden\n2. „New Application“ klicken – der Name erscheint in Discord als „Hört <Name>“ (z. B. „Verse“)\n3. Unter „General Information“ die „Application ID“ kopieren\n4. Hier einfügen",
					)}
				</Text>
				<Flex gap="2" mt="3" wrap="wrap" align="center">
					<Button variant="soft" onClick={() => window.amll.shell.openExternal("https://discord.com/developers/applications")}>
						{t("page.settings.discord.setup.open", "Developer Portal öffnen")}
					</Button>
					<TextField.Root
						style={{ minWidth: 260 }}
						placeholder={t("page.settings.discord.setup.placeholder", "Application ID, z. B. 1234567890123456789")}
						value={clientId}
						color={clientId && !validId ? "red" : undefined}
						onChange={(e) => setClientId(e.target.value.replace(/\D/g, ""))}
					/>
				</Flex>
				<Flex mt="3" gap="2" align="center">
					{!enabled || !validId ? (
						<Badge color="gray">{t("page.settings.discord.status.off", "Nicht aktiv")}</Badge>
					) : status.connected ? (
						<Badge color="green">
							{t("page.settings.discord.status.connected", "Verbunden als {{name}}", { name: status.user?.name ?? "?" })}
						</Badge>
					) : (
						<Badge color="orange">{status.error || t("page.settings.discord.status.connecting", "Verbinde mit Discord …")}</Badge>
					)}
				</Flex>
			</Card>
			<SwitchRow label={t("page.settings.discord.showCover", "Cover anzeigen")} configAtom={discordShowCoverAtom} />
			<SwitchRow
				label={t("page.settings.discord.showPaused", "Auch bei Pause anzeigen")}
				description={t("page.settings.discord.showPausedDesc", "Sonst verschwindet der Status, sobald die Wiedergabe pausiert.")}
				configAtom={discordShowPausedAtom}
			/>
		</Group>
	);
};

// ---------------------------------------------------------------------------
// Windows-Integration
// ---------------------------------------------------------------------------

const SystemIntegrationSettings: FC = () => {
	const { t } = useTranslation();
	const [autostart, setAutostart] = useState<{ enabled: boolean; minimized: boolean } | null>(null);
	const [assoc, setAssoc] = useState<{ registered: boolean; current: boolean } | null>(null);
	const [busy, setBusy] = useState(false);
	const setAssocWanted = useSetAtom(fileAssocEnabledAtom);

	useEffect(() => {
		window.amll.system.getAutostart().then(setAutostart);
		window.amll.system.fileAssocStatus().then(setAssoc);
	}, []);

	const changeAutostart = async (next: { enabled: boolean; minimized: boolean }) => {
		setAutostart(next);
		setAutostart(await window.amll.system.setAutostart(next));
	};

	const changeAssoc = async (enabled: boolean) => {
		setBusy(true);
		try {
			const r = await window.amll.system.setFileAssoc(enabled, {
				play: t("system.openWith.verb", "Mit Verse abspielen"),
				typeName: t("system.openWith.typeName", "Audiodatei (Verse)"),
			});
			setAssoc(r);
			setAssocWanted(enabled);
			if (enabled && r.registered) {
				toast.success(t("system.openWith.done", "Verse steht jetzt im Explorer unter „Öffnen mit“ und im Rechtsklick-Menü."));
			}
		} catch (e) {
			toast.error(String(e));
		}
		setBusy(false);
	};

	return (
		<>
			<Group title={t("system.start.subtitle", "Start")}>
				<Row
					label={t("system.autostart.label", "Mit Windows starten")}
					description={t("system.autostart.desc", "Startet Verse automatisch, wenn du dich bei Windows anmeldest.")}
				>
					<Switch
						disabled={!autostart}
						checked={!!autostart?.enabled}
						onCheckedChange={(v) => changeAutostart({ enabled: v, minimized: autostart?.minimized ?? true })}
					/>
				</Row>
				<Row
					label={t("system.autostart.minimized.label", "Minimiert starten")}
					description={t(
						"system.autostart.minimized.desc",
						"Beim Autostart nur als Symbol in der Taskleiste öffnen, ohne das Fenster in den Vordergrund zu holen.",
					)}
				>
					<Switch
						disabled={!autostart?.enabled}
						checked={!!autostart?.minimized}
						onCheckedChange={(v) => changeAutostart({ enabled: true, minimized: v })}
					/>
				</Row>
			</Group>
			<Group title={t("system.files.subtitle", "Dateien öffnen")}>
				<Row
					label={t("system.openWith.label", "„Öffnen mit Verse“ im Explorer")}
					description={t(
						"system.openWith.desc",
						"Fügt Verse bei Audiodateien zu „Öffnen mit“ und zum Rechtsklick-Menü („Mit Verse abspielen“) hinzu. Ein Doppelklick spielt die Datei dann in Verse ab. Ausschalten entfernt alle Einträge wieder.",
					)}
				>
					<Switch disabled={!assoc || busy} checked={!!assoc?.registered} onCheckedChange={changeAssoc} />
				</Row>
				<Row
					label={t("system.default.label", "Verse als Standard-Player festlegen")}
					description={t(
						"system.default.desc",
						"Windows erlaubt das nur über die Einstellungen: Standard-Apps öffnen, z. B. „.mp3“ suchen und Verse auswählen. Vorher „Öffnen mit Verse“ einschalten.",
					)}
				>
					<Button variant="soft" disabled={!assoc?.registered} onClick={() => window.amll.system.openDefaultApps()}>
						{t("system.default.open", "Standard-Apps öffnen")}
					</Button>
				</Row>
			</Group>
			<Group title={t("system.media.subtitle", "Mediensteuerung")}>
				<SwitchRow
					label={t("page.settings.smtc.enableMediaControls.label", "Systemmediensteuerung aktivieren")}
					description={t(
						"page.settings.smtc.enableMediaControls.description",
						"Zeigt den aktuellen Song in der Windows-Mediensteuerung (SMTC) an und reagiert auf Medientasten.",
					)}
					configAtom={enableMediaControlsAtom as BoolAtom}
				/>
			</Group>
		</>
	);
};

// ---------------------------------------------------------------------------
// Startseite & Rückblick
// ---------------------------------------------------------------------------

const PersonalSettings: FC = () => {
	const { t } = useTranslation();
	const milestones = useAtomValue(milestonesEnabledAtom);
	return (
		<>
			<Group title={t("personal.home", "Startseite")}>
				<SwitchRow
					label={t("personal.songOfDay.label", "Song des Tages")}
					description={t(
						"personal.songOfDay.desc",
						"Zeigt jeden Tag einen Song aus deiner Bibliothek, den du lange nicht oder noch nie gehört hast – vergessene Lieblingssongs zuerst.",
					)}
					configAtom={songOfDayEnabledAtom}
				/>
				<SwitchRow
					label={t("personal.quizSwitch.label", "Song-Quiz oben in der Leiste")}
					description={t("personal.quizSwitch.desc", "Zeigt das Song-Quiz als Knopf neben „Verse“ und „Auto-Sync“ oben in der Titelleiste.")}
					configAtom={quizSwitchAtom}
				/>
				<SwitchRow
					label={t("personal.settingsSwitch.label", "Einstellungen oben in der Leiste")}
					description={t("personal.settingsSwitch.desc", "Zeigt die Einstellungen als Knopf neben „Verse“, „Auto-Sync“ und „Song-Quiz“ oben in der Titelleiste.")}
					configAtom={settingsSwitchAtom}
				/>
			</Group>
			<Group title={t("personal.milestones", "Meilensteine")}>
				<SwitchRow
					label={t("personal.milestones.label", "Hör-Meilensteine")}
					description={t(
						"personal.milestones.desc",
						"Kleine Auszeichnungen wie „100 Stunden Juice WRLD“ oder „30 Tage am Stück Musik gehört“. Zu sehen im Rückblick.",
					)}
					configAtom={milestonesEnabledAtom}
				/>
				{milestones && (
					<SwitchRow
						label={t("personal.milestones.notify.label", "Benachrichtigen, wenn ein Meilenstein erreicht ist")}
						configAtom={milestoneToastsAtom}
					/>
				)}
			</Group>
		</>
	);
};

// ---------------------------------------------------------------------------
// Auto-Sync (Wort-für-Wort-Lyrics erzeugen)
// ---------------------------------------------------------------------------

const AutoSyncSettings: FC = () => (
	<Group title="Auto-Sync">
		<SwitchRow
			label="Umschalter „Verse | Auto-Sync“ oben anzeigen"
			description="Wechselt oben in der Titelleiste zwischen Verse und Auto-Sync. Auto-Sync läuft im Hintergrund weiter, während du Musik hörst."
			configAtom={asShowSwitchAtom}
		/>
		<SwitchRow
			label="Fertige Lyrics in Verse übernehmen"
			description="Ist ein Song in deiner Bibliothek, bekommt er die fertige TTML gleich als Lyrics. Alle weiteren Einstellungen stehen direkt auf der Auto-Sync-Seite."
			configAtom={asImportAtom}
		/>
		<SwitchRow
			label="Lyrics vom iPhone übernehmen"
			description="Die iPhone-App kann mit Auto-Sync selbst Lyrics erzeugen (Spracherkennung auf dem Apple-Chip). Ist das an, landen sie auch hier beim Song."
			configAtom={asPhoneImportAtom}
		/>
		<SwitchRow
			label="Genauigkeits-Test anzeigen"
			description="Auf der Auto-Sync-Seite eine Karte, die Auto-Sync gegen Lyrics von Menschen aus der AMLL-Datenbank misst."
			configAtom={asAccuracyToolAtom}
		/>
	</Group>
);

// ---------------------------------------------------------------------------
// Versionen & Ären
// ---------------------------------------------------------------------------

const FolderWatchSettings: FC = () => (
	<Group title="Ordner">
		<SwitchRow
			label="Verknüpfte Ordner automatisch aktualisieren"
			description="Neue Musikdateien in einem mit einer Playlist verknüpften Ordner werden von selbst hinzugefügt – auch solche, die dazukamen, während Verse geschlossen war. Es wird nie etwas entfernt."
			configAtom={autoWatchFoldersAtom}
		/>
	</Group>
);

const VersionEraSettings: FC = () => (
	<Group title="Versionen & Ären">
		<SwitchRow
			label="Versionen zusammenfassen"
			description="OG, V2, Snippet, Session … eines Songs stehen in Playlists, Alben und bei Künstlern als ein Eintrag mit „3 Versionen ▾“ zum Aufklappen."
			configAtom={groupVersionsAtom}
		/>
		<SwitchRow
			label="Ära & Leak-Infos anzeigen"
			description="Farbige Ära-Kennzeichnung in Songlisten, Ära-Filter und Ära-Seiten. Bearbeiten: Song → Metadaten oder für viele Songs über „Ära & Leak-Infos“ in einer Playlist."
			configAtom={eraInfoAtom}
		/>
	</Group>
);

// ---------------------------------------------------------------------------
// Backup & Wiederherstellen
// ---------------------------------------------------------------------------

const formatBytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.round(n / 1e3)} KB`);

const BackupSettings: FC = () => {
	const { t } = useTranslation();
	const [folder, setFolder] = useAtom(autoBackupFolderAtom);
	const [interval, setInterval_] = useAtom(autoBackupIntervalAtom);
	const [keep, setKeep] = useAtom(autoBackupKeepAtom);
	const lastBackup = useAtomValue(lastBackupAtom);
	const [busy, setBusy] = useAtom(backupBusyAtom);
	const [defaultFolder, setDefaultFolder] = useState("");
	const [files, setFiles] = useState<{ name: string; path: string; size: number; mtime: number }[]>([]);
	const [pending, setPending] = useState<{ data: Uint8Array; info: BackupInfo; name: string } | null>(null);
	const includeCovers = useAtomValue(backupIncludeCoversAtom);
	const effectiveFolder = folder || defaultFolder;

	const reloadFiles = async () => {
		if (!effectiveFolder) return;
		const list = await window.amll.fs.list(effectiveFolder);
		setFiles(list.filter((f) => isBackupFile(f.name)).sort((a, b) => b.mtime - a.mtime));
	};

	useEffect(() => {
		defaultBackupFolder().then(setDefaultFolder);
	}, []);
	useEffect(() => {
		reloadFiles();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [effectiveFolder, lastBackup]);

	const askRestore = async (data: Uint8Array, name: string) => {
		try {
			setPending({ data, info: await readBackupInfo(data), name });
		} catch (e) {
			toast.error(String((e as Error).message ?? e));
		}
	};

	return (
		<Group title={t("backup.subtitle", "Backup & Wiederherstellen")}>
			<Text as="p" size="1" color="gray">
				{t(
					"backup.desc",
					"Sichert Playlists, Songs mit allen eigenen Lyrics, Überschreibungen und Covern, deinen Hörverlauf und alle Einstellungen in einer Datei. Deine Musikdateien selbst werden nicht kopiert.",
				)}
			</Text>
			<SwitchRow
				label={t("backup.auto.label", "Automatisches Backup")}
				description={t("backup.auto.desc", "Erstellt regelmäßig im Hintergrund ein Backup im Backup-Ordner.")}
				configAtom={autoBackupEnabledAtom}
			/>
			<Row label={t("backup.interval", "Häufigkeit")}>
				<Select.Root value={interval} onValueChange={(v) => setInterval_(v as "daily" | "weekly" | "monthly")}>
					<Select.Trigger />
					<Select.Content>
						<Select.Item value="daily">{t("backup.daily", "Täglich")}</Select.Item>
						<Select.Item value="weekly">{t("backup.weekly", "Wöchentlich")}</Select.Item>
						<Select.Item value="monthly">{t("backup.monthly", "Monatlich")}</Select.Item>
					</Select.Content>
				</Select.Root>
			</Row>
			<Row label={t("backup.keep", "Anzahl aufbewahrter Backups")}>
				<Select.Root value={String(keep)} onValueChange={(v) => setKeep(Number(v))}>
					<Select.Trigger />
					<Select.Content>
						{[1, 3, 5, 10].map((n) => (
							<Select.Item key={n} value={String(n)}>
								{n}
							</Select.Item>
						))}
					</Select.Content>
				</Select.Root>
			</Row>
			<SwitchRow
				label={t("backup.covers.label", "Cover einschließen")}
				description={t("backup.covers.desc", "Macht das Backup deutlich größer, spart aber das erneute Suchen aller Cover.")}
				configAtom={backupIncludeCoversAtom}
			/>
			<Row label={t("backup.folder", "Backup-Ordner")} description={effectiveFolder}>
				<Flex gap="2">
					<Button
						variant="soft"
						onClick={async () => {
							const f = await window.amll.dialog.openFolder(t("backup.chooseFolder", "Backup-Ordner wählen"));
							if (f) setFolder(f);
						}}
					>
						{t("backup.change", "Ändern")}
					</Button>
					<Button variant="soft" onClick={() => window.amll.shell.openPath(effectiveFolder)}>
						{t("page.playlist.settings.openFolder", "Öffnen")}
					</Button>
				</Flex>
			</Row>
			<Flex gap="2" mt="3" wrap="wrap" align="center">
				<Button
					disabled={!!busy}
					onClick={async () => {
						setBusy("manual");
						const id = toast.loading(t("backup.creating", "Backup wird erstellt …"));
						try {
							const r = await writeBackupToFolder(includeCovers, (text) => toast.update(id, { render: text }));
							toast.update(id, {
								render: t("backup.done", "Backup gespeichert ({{size}})", { size: formatBytes(r.size) }),
								type: "success",
								isLoading: false,
								autoClose: 3000,
							});
						} catch (e) {
							toast.update(id, { render: String(e), type: "error", isLoading: false, autoClose: 5000 });
						}
						setBusy(null);
					}}
				>
					{t("backup.now", "Jetzt sichern")}
				</Button>
				<Button
					variant="soft"
					disabled={!!busy}
					onClick={async () => {
						setBusy("manual");
						try {
							const data = await createBackup(includeCovers);
							const saved = await window.amll.dialog.saveFile(backupFileName(), data);
							if (saved) toast.success(t("backup.savedTo", "Gespeichert: {{path}}", { path: saved }));
						} catch (e) {
							toast.error(String(e));
						}
						setBusy(null);
					}}
				>
					{t("backup.saveAs", "Sichern unter …")}
				</Button>
				<Button
					variant="soft"
					color="orange"
					disabled={!!busy}
					onClick={async () => {
						const [file] = await window.amll.dialog.openFiles({
							multiple: false,
							filters: [{ name: "Verse Backup", extensions: [BACKUP_EXTENSION, "amllbackup"] }],
						});
						if (file) askRestore(await window.amll.fs.readBinary(file), file.split(/[\\/]/).pop() ?? file);
					}}
				>
					{t("backup.restoreFile", "Aus Datei wiederherstellen …")}
				</Button>
				<Text size="1" color="gray">
					{lastBackup
						? t("backup.last", "Letztes Backup: {{date}}", { date: new Date(lastBackup).toLocaleString() })
						: t("backup.never", "Noch kein Backup erstellt")}
				</Text>
			</Flex>
			{files.length > 0 && (
				<Card mt="3">
					<Text as="div" size="2" weight="bold" mb="2">
						{t("backup.existing", "Vorhandene Backups")}
					</Text>
					<Flex direction="column" gap="1">
						{files.map((f) => (
							<Flex key={f.path} align="center" gap="3">
								<Text size="2" style={{ flex: 1 }}>
									{new Date(f.mtime).toLocaleString()}
								</Text>
								<Text size="1" color="gray">
									{formatBytes(f.size)}
								</Text>
								<Button size="1" variant="soft" disabled={!!busy} onClick={async () => askRestore(await window.amll.fs.readBinary(f.path), f.name)}>
									{t("backup.restore", "Wiederherstellen")}
								</Button>
							</Flex>
						))}
					</Flex>
				</Card>
			)}
			<AlertDialog.Root open={!!pending} onOpenChange={(v) => !v && setPending(null)}>
				<AlertDialog.Content maxWidth="460px">
					<AlertDialog.Title>{t("backup.confirm.title", "Backup wiederherstellen?")}</AlertDialog.Title>
					{pending && (
						<AlertDialog.Description size="2">
							{t(
								"backup.confirm.desc",
								"Backup vom {{date}}: {{playlists}} Playlists, {{songs}} Songs, {{plays}} Hörvorgänge. Deine aktuelle Bibliothek und alle Einstellungen werden dadurch ersetzt. Die App startet danach neu.",
								{
									date: new Date(pending.info.createdAt).toLocaleString(),
									playlists: pending.info.counts.playlists,
									songs: pending.info.counts.songs,
									plays: pending.info.counts.plays,
								},
							)}
						</AlertDialog.Description>
					)}
					<Flex gap="3" mt="4" justify="end">
						<AlertDialog.Cancel>
							<Button variant="soft" color="gray">
								{t("common.dialog.cancel", "Abbrechen")}
							</Button>
						</AlertDialog.Cancel>
						<AlertDialog.Action>
							<Button
								color="orange"
								onClick={async () => {
									if (!pending) return;
									setBusy("restore");
									const id = toast.loading(t("backup.restoring", "Backup wird wiederhergestellt …"));
									try {
										queueManager.freeze();
										audioEngine.stop();
										await restoreBackup(pending.data, (text) => toast.update(id, { render: text }));
										toast.update(id, { render: t("backup.restored", "Wiederhergestellt – Neustart …"), type: "success", isLoading: false });
										setTimeout(() => window.amll.app.restart(), 800);
									} catch (e) {
										toast.update(id, { render: String(e), type: "error", isLoading: false, autoClose: 6000 });
										setBusy(null);
									}
								}}
							>
								{t("backup.restore", "Wiederherstellen")}
							</Button>
						</AlertDialog.Action>
					</Flex>
				</AlertDialog.Content>
			</AlertDialog.Root>
		</Group>
	);
};

const TaskbarLyricSettings: FC = () => {
	const { t } = useTranslation();
	const enabled = useAtomValue(enableTaskbarLyricAtom);
	return (
		<Group title={t("page.settings.taskbarLyric.subtitle", "Taskleisten-Lyrics")}>
			<SwitchRow
				label={t("page.settings.taskbarLyric.enable.label", "Taskleisten-Lyrics aktivieren")}
				description={t("page.settings.taskbarLyric.enable.description", "Zeigt die Lyrics des aktuellen Songs direkt auf der Windows-Taskleiste an.")}
				configAtom={enableTaskbarLyricAtom}
			/>
			<SelectRow
				label={t("page.settings.taskbarLyric.mode.label", "Anzahl der Zeilen")}
				configAtom={taskbarLyricModeSettingAtom}
				options={[
					{ value: "auto", label: t("page.settings.taskbarLyric.mode.auto", "Automatisch") },
					{ value: "single", label: t("page.settings.taskbarLyric.mode.single", "Einzeilig") },
					{ value: "double", label: t("page.settings.taskbarLyric.mode.double", "Zweizeilig") },
				]}
			/>
			<SelectRow
				label={t("page.settings.taskbarLyric.align.label", "Ausrichtung")}
				description={t("page.settings.taskbarLyric.align.description", "Position der Taskleisten-Lyrics")}
				configAtom={taskbarLyricAlignSettingAtom}
				options={[
					{ value: "auto", label: t("page.settings.taskbarLyric.align.auto", "Automatisch") },
					{ value: "left", label: t("page.settings.taskbarLyric.align.left", "Links") },
					{ value: "right", label: t("page.settings.taskbarLyric.align.right", "Rechts") },
				]}
			/>
			<SelectRow
				label={t("page.settings.taskbarLyric.theme.label", "Farbschema")}
				description={t("page.settings.taskbarLyric.theme.description", "Überschreibt das Farbschema der Taskleisten-Lyrics")}
				configAtom={taskbarLyricThemeSettingAtom}
				options={[
					{ value: "auto", label: t("page.settings.taskbarLyric.theme.auto", "Taskleiste folgen") },
					{ value: "light", label: t("page.settings.taskbarLyric.theme.light", "Hell") },
					{ value: "dark", label: t("page.settings.taskbarLyric.theme.dark", "Dunkel") },
				]}
			/>
			<Button mt="2" variant="soft" disabled={!enabled} onClick={() => window.amll.taskbar.openDevTools()}>
				{t("page.settings.taskbarLyric.openDevtools", "DevTools öffnen")}
			</Button>
		</Group>
	);
};

const LyricsDbSettings: FC = () => {
	const { t } = useTranslation();
	const [syncing, setSyncing] = useState(false);
	const [count, setCount] = useState<number | null>(null);
	useEffect(() => {
		window.amll.ttmldb.count().then(setCount);
	}, []);
	return (
		<Group title={t("page.settings.lyricsDb.subtitle", "Lyrics-Datenbank")}>
			<Row
				label={t("page.settings.others.ttmlDb.label", "AMLL TTML DB")}
				description={t("page.settings.others.ttmlDb.description", "Lokale Kopie der Community-Lyrics-Datenbank ({{count}} Einträge). Wird beim Start automatisch aktualisiert.", {
					count: count ?? 0,
				})}
			>
				<Button
					variant="soft"
					disabled={syncing}
					onClick={async () => {
						setSyncing(true);
						await syncTTMLDB();
						setCount(await window.amll.ttmldb.count());
						setSyncing(false);
					}}
				>
					{syncing ? t("page.settings.others.ttmlDb.syncing", "Synchronisiere …") : t("page.settings.others.ttmlDb.sync", "Jetzt synchronisieren")}
				</Button>
			</Row>
		</Group>
	);
};

const AdvancedSettings: FC = () => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	return (
		<Group title={t("page.settings.advanced.subtitle", "Leistung & Entwicklung")}>
			<SwitchRow
				label={t("page.settings.others.showStatJSFrame.label", "Leistungsstatistik anzeigen")}
				description={t("page.settings.others.showStatJSFrame.description", "Zeigt FPS, Frame-Zeit und Speicher an. Geringer Einfluss auf die Leistung.")}
				configAtom={showStatJSFrameAtom}
			/>
			<Row
				label={t("page.settings.advanced.tools", "Werkzeuge")}
				description={t("page.settings.advanced.toolsDesc", "Lyrics-Spielwiese, Hintergrund-Test, Rohdaten und Chromium-DevTools.")}
			>
				<Flex gap="2" wrap="wrap">
					<Button variant="soft" onClick={() => navigate("/amll-dev")}>
						{t("page.settings.others.enterAmllDevPage", "Entwicklerwerkzeuge")}
					</Button>
					<Button variant="soft" onClick={() => window.amll.win.openDevTools()}>
						{t("page.settings.others.openDevTools", "DevTools öffnen")}
					</Button>
				</Flex>
			</Row>
			<Row label={t("page.settings.others.restartProgram", "Player neu starten")}>
				<Button variant="soft" color="orange" onClick={() => window.amll.app.restart()}>
					{t("page.settings.advanced.restart", "Neu starten")}
				</Button>
			</Row>
		</Group>
	);
};

const AboutSettings: FC = () => {
	const { t } = useTranslation();
	const [version, setVersion] = useState("");
	const [repo, setRepo] = useAtom(updateRepoAtom);
	const [autoUpdate, setAutoUpdate] = useAtom(autoUpdateAtom);
	const updateInfo = useAtomValue(updateInfoAtom);
	const [checking, setChecking] = useAtom(isCheckingUpdateAtom);
	const setUpdateInfo = useSetAtom(updateInfoAtom);
	useEffect(() => {
		window.amll.app.getVersion().then(setVersion);
	}, []);
	return (
		<Group id="about" title={t("page.about.subtitle", "Über")}>
			<Card mt="2" className="settings-row">
				<Text as="div" size="5" weight="bold">
					Verse <Badge>{version}</Badge>
				</Text>
				<Text as="p" size="2" color="gray">
					{t(
						"page.about.credits",
						"Verse ist ein eigenständiger Musikplayer, der ursprünglich als Nachbau des AMLL Players entstanden ist. Lyrics-Darstellung, Hintergründe und Lyrics-Parser stammen aus den Open-Source-Bibliotheken von Apple Music-like Lyrics (SteveXMH und alle GitHub-Mitwirkenden, AGPL-3.0).",
					)}
				</Text>
				<Flex gap="2" wrap="wrap">
					<Button size="1" variant="soft" onClick={() => window.amll.shell.openExternal("https://github.com/amll-dev/applemusic-like-lyrics")}>
						Apple Music-like Lyrics
					</Button>
					<Button size="1" variant="soft" onClick={() => window.amll.shell.openExternal("https://github.com/amll-dev/amll-player")}>
						AMLL Player
					</Button>
					<Button size="1" variant="soft" onClick={() => window.amll.shell.openExternal("https://github.com/amll-dev/amll-ttml-db")}>
						AMLL TTML DB
					</Button>
				</Flex>
			</Card>
			<TextFieldRow
				label={t("page.about.updateRepo", "GitHub-Repository für Updates")}
				description={t("page.about.updateRepoDescription", "Format „besitzer/repo“. Wenn du den Clone auf GitHub veröffentlichst, prüft die App dort auf neue Releases.")}
				value={repo}
				onChange={setRepo}
			/>
			<Row label={t("page.about.autoUpdate", "Beim Start automatisch nach Updates suchen")}>
				<Switch checked={autoUpdate} onCheckedChange={setAutoUpdate} />
			</Row>
			<Flex gap="2" mt="2" align="center" wrap="wrap">
				<Button
					variant="soft"
					disabled={!repo || checking}
					onClick={async () => {
						setChecking(true);
						try {
							const info = await checkForUpdate(repo, version);
							setUpdateInfo(info);
							if (!info) toast.info(t("page.about.upToDate", "Du verwendest die neueste Version."));
						} catch (e) {
							toast.error(String(e));
						}
						setChecking(false);
					}}
				>
					{checking ? t("page.about.checking", "Suche …") : t("page.about.checkUpdate", "Nach Updates suchen")}
				</Button>
				{updateInfo && (
					<>
						<Text size="2">
							{t("page.about.newVersion", "Update von {{currentVersion}} auf {{nextVersion}} verfügbar", {
								currentVersion: version,
								nextVersion: updateInfo.version,
							})}
						</Text>
						<Button onClick={() => window.amll.shell.openExternal(updateInfo.url)}>{t("page.about.installUpdate", "Update herunterladen")}</Button>
					</>
				)}
			</Flex>
			{updateInfo && updateInfo.notes && (
				<Card mt="2">
					<Text size="1" style={{ whiteSpace: "pre-wrap" }}>
						{updateInfo.notes}
					</Text>
				</Card>
			)}
		</Group>
	);
};

const TextFieldRow: FC<{ label: ReactNode; description?: ReactNode; value: string; onChange: (v: string) => void }> = ({
	label,
	description,
	value,
	onChange,
}) => (
	<Row label={label} description={description}>
		<TextField.Root style={{ minWidth: 240 }} value={value} placeholder="benutzer/amll-clone" onChange={(e) => onChange(e.target.value)} />
	</Row>
);

type CategoryId =
	| "general"
	| "system"
	| "mobile"
	| "playback"
	| "shortcuts"
	| "lyrics"
	| "lyricPage"
	| "personal"
	| "library"
	| "autosync"
	| "discord"
	| "backup"
	| "extensions"
	| "advanced"
	| "about";

const CATEGORY_CONTENT: Record<CategoryId, FC> = {
	general: GeneralSettings,
	system: () => (
		<>
			<SystemIntegrationSettings />
			<TaskbarLyricSettings />
		</>
	),
	playback: () => (
		<>
			<AudioOutputSettings />
			<PlaybackBehaviorSettings />
			<SoundSettings />
		</>
	),
	shortcuts: ShortcutSettings,
	mobile: MobileSettings,
	lyrics: () => (
		<>
			<LyricContentSettings />
			<LyricAppearanceSettings />
			<LyricFontSettings />
		</>
	),
	lyricPage: () => (
		<>
			<FrameRateSettings />
			<MusicInfoSettings />
			<BackgroundSettings />
		</>
	),
	personal: PersonalSettings,
	library: () => (
		<>
			<FolderWatchSettings />
			<VersionEraSettings />
			<AutoCoverSettings />
			<LyricsDbSettings />
		</>
	),
	autosync: AutoSyncSettings,
	discord: DiscordSettings,
	backup: BackupSettings,
	extensions: ExtensionSettings,
	advanced: AdvancedSettings,
	about: AboutSettings,
};

function useCategories(): { id: CategoryId; icon: string; label: string }[] {
	const { t } = useTranslation();
	return [
		{ id: "general", icon: "⚙️", label: t("settings.cat.general", "Allgemein") },
		{ id: "system", icon: "🪟", label: t("settings.cat.system", "Windows") },
		{ id: "mobile", icon: "📱", label: t("settings.cat.mobile", "Handy") },
		{ id: "playback", icon: "🎚️", label: t("settings.cat.playback", "Wiedergabe & Klang") },
		{ id: "shortcuts", icon: "⌨️", label: t("settings.cat.shortcuts", "Tastenkürzel") },
		{ id: "lyrics", icon: "📝", label: t("settings.cat.lyrics", "Lyrics") },
		{ id: "lyricPage", icon: "🖼️", label: t("settings.cat.lyricPage", "Lyrics-Seite") },
		{ id: "personal", icon: "✨", label: t("settings.cat.personal", "Startseite & Rückblick") },
		{ id: "library", icon: "📚", label: t("settings.cat.library", "Bibliothek") },
		{ id: "autosync", icon: "✨", label: t("settings.cat.autosync", "Auto-Sync") },
		{ id: "discord", icon: "💬", label: t("settings.cat.discord", "Discord") },
		{ id: "backup", icon: "💾", label: t("settings.cat.backup", "Backup") },
		{ id: "extensions", icon: "🧩", label: t("settings.cat.extensions", "Erweiterungen") },
		{ id: "advanced", icon: "🛠️", label: t("settings.cat.advanced", "Erweitert") },
		{ id: "about", icon: "ℹ️", label: t("settings.cat.about", "Über Verse") },
	];
}

/** Blendet bei der Suche alle Zeilen aus, die nicht passen (passt die Überschrift, bleibt der ganze Abschnitt) */
function useSettingsFilter(root: RefObject<HTMLDivElement | null>, query: string) {
	const [empty, setEmpty] = useState(false);
	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		const q = query.trim().toLowerCase();
		let anyVisible = false;
		for (const cat of el.querySelectorAll<HTMLElement>(".settings-category")) {
			let catVisible = false;
			for (const group of cat.querySelectorAll<HTMLElement>(".settings-group")) {
				const heading = group.querySelector(":scope > .rt-Heading")?.textContent?.toLowerCase() ?? "";
				const headingHit = !q || heading.includes(q);
				let groupVisible = headingHit;
				for (const child of Array.from(group.children) as HTMLElement[]) {
					if (child.classList.contains("rt-Heading")) continue;
					const show = headingHit || (child.classList.contains("settings-row") && !!child.textContent?.toLowerCase().includes(q));
					child.style.display = show ? "" : "none";
					if (show) groupVisible = true;
				}
				group.style.display = groupVisible ? "" : "none";
				if (groupVisible) catVisible = true;
			}
			cat.style.display = catVisible || !q ? "" : "none";
			if (catVisible) anyVisible = true;
		}
		setEmpty(!!q && !anyVisible);
	});
	return empty;
}

export const SettingsPage: FC = () => {
	const { t } = useTranslation();
	const location = useLocation();
	const navigate = useNavigate();
	const categories = useCategories();
	const fromHash = location.hash.slice(1) as CategoryId;
	const category: CategoryId = fromHash in CATEGORY_CONTENT ? fromHash : "general";
	const [query, setQuery] = useState("");
	const contentRef = useRef<HTMLDivElement>(null);
	const searching = query.trim().length > 0;
	const empty = useSettingsFilter(contentRef, query);
	// Sprung zu einer Kategorie per Link (z. B. #about) beendet die Suche
	useEffect(() => setQuery(""), [location.hash]);

	const select = (id: CategoryId) => {
		setQuery("");
		navigate({ hash: id }, { replace: true });
		contentRef.current?.closest(".page-scroll")?.scrollTo({ top: 0 });
	};

	// Bei der Suche alle Kategorien durchsuchen (außer Erweiterungen, die eine eigene Liste haben)
	const shown = searching ? categories.filter((c) => c.id !== "extensions") : categories.filter((c) => c.id === category);

	return (
		<PageContainer back title={t("common.settings", "Einstellungen")}>
			<div className="settings-layout">
				<nav className="settings-nav">
					<TextField.Root
						className="nav-search"
						mb="2"
						placeholder={t("settings.search", "Einstellungen durchsuchen …")}
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						onKeyDown={(e) => e.key === "Escape" && setQuery("")}
					>
						<TextField.Slot>
							<MagnifyingGlassIcon />
						</TextField.Slot>
					</TextField.Root>
					{categories.map((c) => (
						<button
							type="button"
							key={c.id}
							className={!searching && c.id === category ? "active" : undefined}
							onClick={() => select(c.id)}
						>
							<span className="nav-icon">{c.icon}</span>
							{c.label}
						</button>
					))}
				</nav>
				<div className="settings-content" ref={contentRef}>
					{shown.map((c) => {
						const Content = CATEGORY_CONTENT[c.id];
						return (
							<div className="settings-category" key={c.id}>
								{searching && (
									<Text as="div" size="2" color="gray" mt="4" mb="2" weight="bold">
										{c.icon} {c.label}
									</Text>
								)}
								<Content />
							</div>
						);
					})}
					{empty && <div className="settings-empty">{t("settings.searchEmpty", "Keine Einstellung gefunden.")}</div>}
				</div>
			</div>
			<ExtensionInjectPoint injectPointName="settings" />
		</PageContainer>
	);
};

export default SettingsPage;
