import { ResetIcon } from "@radix-ui/react-icons";
import { Button, Card, Flex, IconButton, Kbd, Text, Tooltip } from "@radix-ui/themes";
import classNames from "classnames";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { type FC, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { Group, SwitchRow } from "../components/SettingsParts.tsx";
import { globalShortcutConflicts } from "../contexts/ShortcutContext.tsx";
import {
	comboFromEvent,
	formatCombo,
	getBinding,
	globalShortcutRefreshAtom,
	globalShortcutsEnabledAtom,
	isValidGlobal,
	localShortcutsEnabledAtom,
	SHORTCUT_DEFS,
	type ShortcutId,
	type ShortcutScope,
	shortcutOverridesAtom,
	shortcutRecording,
} from "../utils/shortcuts.ts";

function useGlobalConflicts() {
	const [ids, setIds] = useState(globalShortcutConflicts.ids);
	useEffect(() => {
		const l = () => setIds([...globalShortcutConflicts.ids]);
		globalShortcutConflicts.listeners.add(l);
		return () => {
			globalShortcutConflicts.listeners.delete(l);
		};
	}, []);
	return ids;
}

/** Schaltfläche, die beim Klicken auf die nächste Tastenkombination wartet */
const KeyRecorder: FC<{
	combo: string;
	scope: ShortcutScope;
	disabled?: boolean;
	conflict?: boolean;
	onChange: (combo: string) => void;
}> = ({ combo, scope, disabled, conflict, onChange }) => {
	const { t, i18n } = useTranslation();
	const [recording, setRecording] = useState(false);
	const refreshGlobal = useSetAtom(globalShortcutRefreshAtom);
	// als Ref, damit ein Neu-Rendern die laufende Aufnahme nicht neu startet
	const onChangeRef = useRef(onChange);
	onChangeRef.current = onChange;

	useEffect(() => {
		if (!recording) return;
		shortcutRecording.active = true;
		// Globale Kürzel kurz freigeben, sonst kommt die Kombination hier nicht an
		window.amll.shortcuts.setGlobal([]);
		const stop = () => {
			setRecording(false);
		};
		const onKey = (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopPropagation();
			const plain = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
			if (e.key === "Escape" && plain) return stop();
			if ((e.key === "Backspace" || e.key === "Delete") && plain) {
				onChangeRef.current("");
				return stop();
			}
			const c = comboFromEvent(e);
			if (!c) return;
			if (scope === "global" && !isValidGlobal(c)) {
				toast.warn(t("shortcuts.needModifier", "Globale Tastenkürzel brauchen Strg, Alt oder Win (z. B. Strg+Alt+P)."), { toastId: "sc-mod" });
				return;
			}
			onChangeRef.current(c);
			stop();
		};
		const onDown = (e: MouseEvent) => {
			if (!(e.target as HTMLElement).closest(".shortcut-key.recording")) stop();
		};
		window.addEventListener("keydown", onKey, true);
		window.addEventListener("mousedown", onDown, true);
		return () => {
			window.removeEventListener("keydown", onKey, true);
			window.removeEventListener("mousedown", onDown, true);
			shortcutRecording.active = false;
			refreshGlobal((n) => n + 1);
		};
	}, [recording, scope, refreshGlobal, t]);

	const keys = formatCombo(combo, i18n.language);
	return (
		<button
			type="button"
			className={classNames("shortcut-key", recording && "recording", !combo && "empty", conflict && "conflict", disabled && "disabled")}
			onClick={() => setRecording((v) => !v)}
			title={t("shortcuts.clickToChange", "Klicken und neue Tastenkombination drücken (Entf = entfernen, Esc = abbrechen)")}
		>
			{recording ? (
				<Text size="2">{t("shortcuts.pressKeys", "Tasten drücken …")}</Text>
			) : keys.length ? (
				keys.map((k, i) => (
					<Kbd key={i} size="2">
						{k}
					</Kbd>
				))
			) : (
				<Text size="2">{t("shortcuts.none", "Nicht belegt")}</Text>
			)}
		</button>
	);
};

export const ShortcutSettings: FC = () => {
	const { t } = useTranslation();
	const [overrides, setOverrides] = useAtom(shortcutOverridesAtom);
	const localEnabled = useAtomValue(localShortcutsEnabledAtom);
	const globalEnabled = useAtomValue(globalShortcutsEnabledAtom);
	const conflicts = useGlobalConflicts();
	const label = (id: ShortcutId) => t(`shortcuts.action.${id}`, SHORTCUT_DEFS.find((d) => d.id === id)?.label ?? id);

	const setBinding = (id: ShortcutId, scope: ShortcutScope, combo: string) => {
		setOverrides((prev) => {
			const next: typeof prev = { ...prev };
			// Dieselbe Kombination darf nur einer Aktion gehören
			if (combo) {
				for (const d of SHORTCUT_DEFS) {
					if (d.id !== id && getBinding(next, d.id, scope) === combo) {
						next[d.id] = { ...next[d.id], [scope]: "" };
						toast.info(t("shortcuts.movedFrom", "War vorher „{{action}}“ zugewiesen – dort entfernt.", { action: label(d.id) }), { autoClose: 3500 });
					}
				}
			}
			const def = SHORTCUT_DEFS.find((d) => d.id === id);
			const entry = { ...next[id], [scope]: combo };
			if (def && entry[scope] === def[scope]) delete entry[scope];
			if (Object.keys(entry).length) next[id] = entry;
			else delete next[id];
			return next;
		});
	};

	const isCustom = (id: ShortcutId) => !!overrides[id] && Object.keys(overrides[id] ?? {}).length > 0;

	return (
		<>
			<Group title={t("shortcuts.title", "Tastenkürzel")}>
				<SwitchRow
					label={t("shortcuts.local.label", "Tastenkürzel in der App")}
					description={t("shortcuts.local.desc", "Funktionieren, solange das Verse-Fenster aktiv ist. In Textfeldern werden nur Kürzel mit Strg/Alt ausgelöst.")}
					configAtom={localShortcutsEnabledAtom}
				/>
				<SwitchRow
					label={t("shortcuts.global.label", "Globale Tastenkürzel")}
					description={t(
						"shortcuts.global.desc",
						"Funktionieren überall in Windows – auch beim Zocken oder wenn Verse minimiert ist. Brauchen Strg, Alt oder Win.",
					)}
					configAtom={globalShortcutsEnabledAtom}
				/>
			</Group>
			<Group title={t("shortcuts.assign", "Belegung")}>
				<Text as="p" size="1" color="gray" mb="2">
					{t("shortcuts.howto", "Auf eine Taste klicken und die neue Kombination drücken. Entf entfernt die Belegung, Esc bricht ab.")}
				</Text>
				<Card className="settings-row">
					<table className="shortcut-table">
						<thead>
							<tr>
								<th>{t("shortcuts.col.action", "Aktion")}</th>
								<th>{t("shortcuts.col.local", "In der App")}</th>
								<th>{t("shortcuts.col.global", "Global")}</th>
								<th style={{ width: 36 }} />
							</tr>
						</thead>
						<tbody>
							{SHORTCUT_DEFS.map((d) => {
								const conflict = globalEnabled && conflicts.includes(d.id);
								return (
									<tr key={d.id}>
										<td>
											<Text size="2">{label(d.id)}</Text>
										</td>
										<td>
											<KeyRecorder
												combo={getBinding(overrides, d.id, "local")}
												scope="local"
												disabled={!localEnabled}
												onChange={(c) => setBinding(d.id, "local", c)}
											/>
										</td>
										<td>
											<Flex align="center" gap="2">
												<KeyRecorder
													combo={getBinding(overrides, d.id, "global")}
													scope="global"
													disabled={!globalEnabled}
													conflict={conflict}
													onChange={(c) => setBinding(d.id, "global", c)}
												/>
												{conflict && (
													<Tooltip content={t("shortcuts.inUse", "Diese Kombination wird schon von einem anderen Programm verwendet.")}>
														<Text size="1" color="red">
															{t("shortcuts.inUseShort", "belegt")}
														</Text>
													</Tooltip>
												)}
											</Flex>
										</td>
										<td>
											{isCustom(d.id) && (
												<Tooltip content={t("shortcuts.resetOne", "Standard wiederherstellen")}>
													<IconButton
														size="1"
														variant="ghost"
														onClick={() =>
															setOverrides((prev) => {
																const next = { ...prev };
																delete next[d.id];
																return next;
															})
														}
													>
														<ResetIcon />
													</IconButton>
												</Tooltip>
											)}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</Card>
				<Flex mt="3">
					<Button variant="soft" color="gray" disabled={!Object.keys(overrides).length} onClick={() => setOverrides({})}>
						<ResetIcon />
						{t("shortcuts.resetAll", "Alle auf Standard zurücksetzen")}
					</Button>
				</Flex>
			</Group>
		</>
	);
};
