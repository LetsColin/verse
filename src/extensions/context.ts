import * as amllStates from "@applemusic-like-lyrics/react-full";
import * as lyric from "@applemusic-like-lyrics/lyric";
import * as RadixTheme from "@radix-ui/themes";
import type { i18n as I18n } from "i18next";
import * as Jotai from "jotai";
import * as React from "react";
import * as ReactDOM from "react-dom";
import { db } from "../db.ts";
import * as appAtoms from "../states/appAtoms.ts";
import { appStore, queueManager } from "../store.ts";
import { registerSource, unregisterSourcesOf } from "./player-sources.ts";
import * as extensionsAtoms from "./state.ts";
import type { ExtensionMetaState } from "./state.ts";

/** Version der Erweiterungs-Schnittstelle (kompatibel zum AMLL Player) */
export const EXTENSION_API_NUMBER = 1;

export interface ExtensionWindowOptions {
	title?: string;
	width?: number;
	height?: number;
	x?: number;
	y?: number;
	center?: boolean;
	resizable?: boolean;
	decorations?: boolean;
	visible?: boolean;
	minWidth?: number;
	minHeight?: number;
	maxWidth?: number;
	maxHeight?: number;
}

function makeWindowHandle(id: string, label: string) {
	const op = (name: string, ...args: unknown[]) => window.amll.ext.windowOp(label, name, args).then(() => {});
	return {
		id,
		label,
		close: () => op("close"),
		show: () => op("show"),
		hide: () => op("hide"),
		focus: () => op("focus"),
		center: () => op("center"),
		setTitle: (title: string) => op("setTitle", title),
		setSize: (w: number, h: number) => op("setSize", w, h),
		setPosition: (x: number, y: number) => op("setPosition", x, y),
	};
}

const onlyAtoms = (mod: Record<string, unknown>) =>
	Object.freeze(
		Object.fromEntries(
			Object.entries(mod).filter(([, v]) => v && typeof v === "object" && ("read" in (v as object) || "init" in (v as object))),
		),
	);

export class PlayerExtensionContext extends EventTarget {
	readonly extensionApiNumber = EXTENSION_API_NUMBER;
	readonly jotaiStore = appStore;
	readonly playerStates = onlyAtoms({ ...appAtoms, ...extensionsAtoms });
	readonly amllStates = onlyAtoms(amllStates as unknown as Record<string, unknown>);
	readonly lyric = lyric;
	readonly playerDB = db;
	/** Zusätzlich zum Original: Zugriff auf die Wiedergabe-Warteschlange */
	readonly queue = queueManager;
	readonly registeredInjectPointComponent: Record<string, React.ComponentType> = {};
	readonly registeredWindowComponents: Record<string, React.ComponentType> = {};
	readonly runtime: { kind: "main" | "extension-window" };
	readonly window?: { id: string; label: string };
	readonly windows;

	constructor(
		readonly extensionMeta: ExtensionMetaState,
		readonly i18n: I18n,
		runtime: "main" | "extension-window" = "main",
		windowInfo?: { id: string; label: string },
	) {
		super();
		this.runtime = { kind: runtime };
		this.window = windowInfo;
		const extId = extensionMeta.id;
		const prefix = `ext-${extId}-`;
		this.windows = {
			create: async (id: string, options?: ExtensionWindowOptions) =>
				makeWindowHandle(id, await window.amll.ext.createWindow(extId, id, options)),
			get: async (id: string) => {
				const label = `${prefix}${id}`;
				return (await window.amll.ext.windowOp(label, "exists")) ? makeWindowHandle(id, label) : undefined;
			},
			close: async (id: string) => {
				await window.amll.ext.windowOp(`${prefix}${id}`, "close");
			},
			closeAll: async () => {
				for (const label of await window.amll.ext.listWindows(prefix)) {
					await window.amll.ext.windowOp(label, "close");
				}
			},
		};
	}

	registerLocale<T>(localeData: { [langId: string]: T }) {
		for (const [lng, data] of Object.entries(localeData)) {
			this.i18n.addResourceBundle(lng, this.extensionMeta.id, data as object, true, true);
		}
	}

	registerComponent(injectPointName: string, component: React.ComponentType) {
		this.registeredInjectPointComponent[injectPointName] = component;
	}

	registerWindowComponent(windowId: string, component: React.ComponentType) {
		this.registeredWindowComponents[windowId] = component;
	}

	registerPlayerSource(idPrefix: string) {
		registerSource(idPrefix, this);
	}

	async dispose() {
		unregisterSourcesOf(this);
		if (this.runtime.kind === "main") await this.windows.closeAll();
	}
}

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
	...args: string[]
) => (...args: unknown[]) => Promise<unknown>;

/** Führt ein Erweiterungsskript mit `extensionContext` als `this` und bereitgestellten Modulen aus */
export async function runExtensionScript(context: PlayerExtensionContext) {
	if (!await window.amll.ext.checkTrust(context.extensionMeta.fileName, String(context.extensionMeta.scriptHash))) {
		throw new Error("Diese Erweiterung wurde nicht freigegeben oder ihr Inhalt wurde verändert");
	}
	const g = globalThis as Record<string, unknown>;
	g.React = React;
	g.ReactDOM = ReactDOM;
	g.Jotai = Jotai;
	g.RadixTheme = RadixTheme;
	const fn = new AsyncFunction(
		"extensionContext",
		"React",
		"ReactDOM",
		"Jotai",
		"RadixTheme",
		`${context.extensionMeta.scriptData}\n//# sourceURL=amll-extension://${encodeURIComponent(context.extensionMeta.fileName)}`,
	);
	await fn.call(context, context, React, ReactDOM, Jotai, RadixTheme);
}
