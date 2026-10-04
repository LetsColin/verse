import { ExclamationTriangleIcon, InfoCircledIcon, TrashIcon } from "@radix-ui/react-icons";
import { AlertDialog, Avatar, Badge, Box, Button, Callout, Card, Flex, IconButton, Switch, Text } from "@radix-ui/themes";
import { useAtomValue, useSetAtom } from "jotai";
import { type FC, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import {
	ExtensionLoadResult,
	type ExtensionMetaState,
	extensionMetaAtom,
	loadedExtensionAtom,
	reloadExtensionMetaAtom,
} from "../extensions/state.ts";

const ExtensionCard: FC<{ meta: ExtensionMetaState }> = ({ meta }) => {
	const { t, i18n } = useTranslation();
	const reload = useSetAtom(reloadExtensionMetaAtom);
	const loaded = useAtomValue(loadedExtensionAtom).find((l) => l.extensionMeta.fileName === meta.fileName);
	const [confirm, setConfirm] = useState(false);
	const lng = i18n.language;
	const name = String(meta[`name:${lng}`] ?? meta.name ?? meta.id ?? meta.fileName);
	const description = String(meta[`description:${lng}`] ?? meta.description ?? "");
	const enabled = meta.loadResult === ExtensionLoadResult.Loadable;
	const SettingsComponent = loaded?.context.registeredInjectPointComponent.settings;

	const statusText: Record<string, string> = {
		[ExtensionLoadResult.Untrusted]: t("extension.untrusted", "Freigabe erforderlich"),
		[ExtensionLoadResult.InvaildExtensionFile]: t("extension.error.invaildPluginFile", "Ungültige Erweiterungsdatei"),
		[ExtensionLoadResult.ExtensionIdConflict]: t("extension.error.pluginIdConflict", "Erweiterungs-ID-Konflikt"),
		[ExtensionLoadResult.MissingMetadata]: t("extension.error.missingMetadata", "Pflicht-Metadaten fehlen (@id, @version, @icon)"),
		[ExtensionLoadResult.MissingDependency]: t("extension.error.missingDependency", "Abhängigkeiten fehlen"),
	};

	return (
		<Card mt="2">
			<Flex gap="3" align="center">
				<Avatar size="3" src={typeof meta.icon === "string" ? meta.icon : undefined} fallback={name.slice(0, 1).toUpperCase()} />
				<Box style={{ flex: 1, minWidth: 0 }}>
					<Flex gap="2" align="center" wrap="wrap">
						<Text weight="bold">{name}</Text>
						{meta.version && <Badge>{String(meta.version)}</Badge>}
						{loaded && <Badge color="green">{t("extension.loaded", "Geladen")}</Badge>}
						{statusText[meta.loadResult] && <Badge color="red">{statusText[meta.loadResult]}</Badge>}
					</Flex>
					{description && (
						<Text as="div" size="1" color="gray">
							{description}
						</Text>
					)}
					<Text as="div" size="1" color="gray">
						{meta.id ? `${meta.id} · ` : ""}
						{meta.fileName}
						{meta.dependency.length > 0 && ` · ${t("extension.dependencies", "Abhängig von")}: ${meta.dependency.join(", ")}`}
					</Text>
				</Box>
				<Switch
					checked={enabled}
					disabled={meta.loadResult === ExtensionLoadResult.InvaildExtensionFile}
					onCheckedChange={async (v) => {
						if (!await window.amll.ext.setEnabled(meta.fileName, v)) return;
						await reload();
						// Bereits ausgeführte Skripte lassen sich nicht verlässlich entladen.
						if (!v && loaded) await window.amll.app.restart();
					}}
				/>
				<IconButton variant="soft" color="red" onClick={() => setConfirm(true)}>
					<TrashIcon />
				</IconButton>
			</Flex>
			{SettingsComponent && (
				<Box mt="3">
					<SettingsComponent />
				</Box>
			)}
			<AlertDialog.Root open={confirm} onOpenChange={setConfirm}>
				<AlertDialog.Content maxWidth="420px">
					<AlertDialog.Title>{t("extension.remove.title", "Erweiterung entfernen?")}</AlertDialog.Title>
					<AlertDialog.Description>{t("extension.remove.description", "Die Datei {{file}} wird aus dem Erweiterungsordner gelöscht.", { file: meta.fileName })}</AlertDialog.Description>
					<Flex gap="3" mt="4" justify="end">
						<AlertDialog.Cancel>
							<Button variant="soft" color="gray">
								{t("common.dialog.cancel", "Abbrechen")}
							</Button>
						</AlertDialog.Cancel>
						<AlertDialog.Action>
							<Button
								color="red"
								onClick={async () => {
									await window.amll.ext.remove(meta.fileName);
									await reload();
									if (loaded) await window.amll.app.restart();
								}}
							>
								{t("extension.remove.confirm", "Entfernen")}
							</Button>
						</AlertDialog.Action>
					</Flex>
				</AlertDialog.Content>
			</AlertDialog.Root>
		</Card>
	);
};

export const ExtensionSettings: FC = () => {
	const { t } = useTranslation();
	const metas = useAtomValue(extensionMetaAtom);
	const reload = useSetAtom(reloadExtensionMetaAtom);
	return (
		<Box mt="4">
			<Callout.Root color="orange">
				<Callout.Icon>
					<ExclamationTriangleIcon />
				</Callout.Icon>
				<Callout.Text>
					{t(
						"settings.extension.safetyWarning",
						"Erweiterungen benötigen vor dem ersten Start eine Freigabe. Sie laufen mit weitreichenden Rechten und können deine Bibliothek sowie Dateien verändern. Installiere und aktiviere nur Erweiterungen, denen du vertraust. Geänderte Skripte müssen erneut freigegeben werden.",
					)}
				</Callout.Text>
			</Callout.Root>
			<Callout.Root mt="2">
				<Callout.Icon>
					<InfoCircledIcon />
				</Callout.Icon>
				<Callout.Text>
					{t(
						"settings.extension.compatInfo",
						"Erweiterungen verwenden dasselbe Format wie der AMLL Player (JavaScript mit // @id, // @version, // @icon Kopfzeilen und dem globalen extensionContext). Änderungen werden nach einem Neustart vollständig wirksam.",
					)}
				</Callout.Text>
			</Callout.Root>
			<Flex gap="2" mt="3" wrap="wrap">
				<Button
					onClick={async () => {
						const files = await window.amll.dialog.openFiles({
							title: t("settings.extension.install.title", "Bitte wähle die JavaScript-Erweiterungsdatei(en) aus"),
							filters: [
								{ name: t("common.dialog.filter.js", "JavaScript-Dateien (*.js)"), extensions: ["js"] },
								{ name: t("common.dialog.filter.all", "Alle Dateien (*.*)"), extensions: ["*"] },
							],
						});
						if (files.length === 0) return;
						await window.amll.ext.install(files);
						await reload();
						toast.success(t("settings.extension.installed", "{{count}} Erweiterung(en) installiert", { count: files.length }));
					}}
				>
					{t("settings.extension.installPlugins", "Erweiterung(en) installieren")}
				</Button>
				<Button variant="soft" onClick={() => window.amll.ext.openDir()}>
					{t("settings.extension.openPluginDirectory", "Erweiterungsordner öffnen")}
				</Button>
				<Button variant="soft" onClick={() => reload()}>
					{t("settings.extension.reload", "Liste neu laden")}
				</Button>
				<Button variant="soft" color="orange" onClick={() => window.amll.app.restart()}>
					{t("page.settings.others.restartProgram", "Player neu starten")}
				</Button>
			</Flex>
			{metas.length === 0 && (
				<Text as="p" color="gray" mt="4">
					{t("settings.extension.none", "Keine Erweiterungen installiert.")}
				</Text>
			)}
			{metas.map((m) => (
				<ExtensionCard key={m.fileName} meta={m} />
			))}
		</Box>
	);
};
