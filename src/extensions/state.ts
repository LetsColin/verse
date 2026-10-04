import { atom } from "jotai";
import i18n from "../i18n.ts";
import type { PlayerExtensionContext } from "./context.ts";

export enum ExtensionLoadResult {
	Loadable = "loadable",
	Disabled = "disabled",
	Untrusted = "untrusted",
	InvaildExtensionFile = "invaild-extension-file",
	ExtensionIdConflict = "extension-id-conflict",
	MissingMetadata = "missing-metadata",
	MissingDependency = "missing-dependency",
}

export interface ExtensionMetaState {
	loadResult: ExtensionLoadResult;
	id: string;
	fileName: string;
	scriptData: string;
	dependency: string[];
	[key: string]: string | string[] | ExtensionLoadResult;
}

export interface LoadedExtension {
	extensionMeta: ExtensionMetaState;
	context: PlayerExtensionContext;
}

const META_REGEX = /^\/\/\s*@(\S+)\s*(.+)$/;

export function parseExtensionMeta(fileName: string, scriptData: string): ExtensionMetaState {
	const meta: ExtensionMetaState = {
		loadResult: ExtensionLoadResult.Loadable,
		id: "",
		fileName,
		scriptData,
		dependency: [],
	};
	if (!fileName.endsWith(".js") && !fileName.endsWith(".js.disabled")) {
		meta.loadResult = ExtensionLoadResult.InvaildExtensionFile;
		return meta;
	}
	if (fileName.endsWith(".js.disabled")) meta.loadResult = ExtensionLoadResult.Disabled;
	for (const line of scriptData.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const m = META_REGEX.exec(trimmed);
		if (!m) break;
		const [, key, value] = m;
		if (!["id", "version", "icon", "dependency", "name", "description"].includes(key.split(":")[0])) continue;
		const existing = meta[key];
		if (Array.isArray(existing)) existing.push(value.trim());
		else if (existing && key !== "id") meta[key] = [existing as string, value.trim()];
		else meta[key] = value.trim();
	}
	for (const key of ["id", "version", "icon"]) {
		if (!meta[key]) {
			if (meta.loadResult === ExtensionLoadResult.Loadable) meta.loadResult = ExtensionLoadResult.MissingMetadata;
			break;
		}
	}
	// Lokalisierte Namen/Beschreibungen registrieren (z. B. "// @name:en My Plugin")
	for (const key of Object.keys(meta)) {
		const [base, lng] = key.split(":");
		if (lng && (base === "name" || base === "description")) {
			i18n.addResource(lng, meta.id, base, String(meta[key]));
		}
	}
	return meta;
}

export async function loadAllExtensionMeta(): Promise<ExtensionMetaState[]> {
	const files = await window.amll.ext.list();
	const metas = files.map((f) => {
		const meta = parseExtensionMeta(f.fileName, f.scriptData);
		meta.scriptHash = f.hash ?? "";
		if (meta.loadResult === ExtensionLoadResult.Loadable && !f.trusted) meta.loadResult = ExtensionLoadResult.Untrusted;
		return meta;
	});
	const counts = new Map<string, number>();
	for (const m of metas) if (m.id) counts.set(m.id, (counts.get(m.id) ?? 0) + 1);
	const loadableIds = new Set(
		metas.filter((m) => m.loadResult === ExtensionLoadResult.Loadable).map((m) => m.id),
	);
	for (const m of metas) {
		if (m.loadResult !== ExtensionLoadResult.Loadable) continue;
		if ((counts.get(m.id) ?? 0) > 1) m.loadResult = ExtensionLoadResult.ExtensionIdConflict;
		else if (m.dependency.some((d) => !loadableIds.has(d))) m.loadResult = ExtensionLoadResult.MissingDependency;
	}
	return metas;
}

export const extensionMetaAtom = atom<ExtensionMetaState[]>([]);
export const loadedExtensionAtom = atom<LoadedExtension[]>([]);
export const reloadExtensionMetaAtom = atom(null, async (_get, set) => {
	set(extensionMetaAtom, await loadAllExtensionMeta());
});
