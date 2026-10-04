import { Callout, Flex, Spinner } from "@radix-ui/themes";
import { type ComponentType, type FC, useEffect, useState } from "react";
import i18n from "../i18n.ts";
import { PlayerExtensionContext, runExtensionScript } from "../extensions/context.ts";
import { ExtensionLoadResult, loadAllExtensionMeta } from "../extensions/state.ts";

/** Separates Fenster einer Erweiterung (ExtensionContext.windows.create) */
export const ExtensionWindowApp: FC = () => {
	const [Comp, setComp] = useState<ComponentType | null>(null);
	const [error, setError] = useState("");

	useEffect(() => {
		const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
		const extId = params.get("ext") ?? "";
		const winId = params.get("win") ?? "";
		const label = params.get("label") ?? "";
		let context: PlayerExtensionContext | undefined;
		(async () => {
			try {
				const meta = (await loadAllExtensionMeta()).find((m) => m.id === extId);
				if (!meta) throw new Error(`Erweiterung ${extId} nicht gefunden`);
				if (meta.loadResult !== ExtensionLoadResult.Loadable) throw new Error("Erweiterung ist nicht freigegeben");
				const extI18n = i18n.cloneInstance({ ns: [extId, "translation"], defaultNS: extId });
				context = new PlayerExtensionContext(meta, extI18n, "extension-window", { id: winId, label });
				await runExtensionScript(context);
				context.dispatchEvent(new Event("extension-load"));
				const c = context.registeredWindowComponents[winId];
				if (!c) throw new Error(`Keine Fensterkomponente „${winId}“ registriert`);
				setComp(() => c);
			} catch (e) {
				setError(String((e as Error)?.message ?? e));
			}
		})();
		return () => {
			context?.dispatchEvent(new Event("extension-unload"));
		};
	}, []);

	if (error) {
		return (
			<Callout.Root color="red" m="4">
				<Callout.Text>{error}</Callout.Text>
			</Callout.Root>
		);
	}
	if (!Comp) {
		return (
			<Flex align="center" justify="center" height="100vh">
				<Spinner size="3" />
			</Flex>
		);
	}
	return <Comp />;
};
