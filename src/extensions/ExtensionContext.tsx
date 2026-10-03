import { useAtomValue, useSetAtom } from "jotai";
import { type FC, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import i18n from "../i18n.ts";
import { PlayerExtensionContext, runExtensionScript } from "./context.ts";
import {
	ExtensionLoadResult,
	type ExtensionMetaState,
	extensionMetaAtom,
	type LoadedExtension,
	loadedExtensionAtom,
	reloadExtensionMetaAtom,
} from "./state.ts";

type Deferred = { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void };
function deferred(): Deferred {
	let resolve!: () => void;
	let reject!: (e: Error) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	promise.catch(() => {});
	return { promise, resolve, reject };
}

const SingleExtension: FC<{
	meta: ExtensionMetaState;
	waitFor: (id: string) => Promise<void>;
	done: Deferred;
}> = ({ meta, waitFor, done }) => {
	const setLoaded = useSetAtom(loadedExtensionAtom);
	const { t } = useTranslation();

	useEffect(() => {
		let canceled = false;
		const extI18n = i18n.cloneInstance({ ns: [meta.id, "translation"], defaultNS: meta.id });
		const context = new PlayerExtensionContext(meta, extI18n);
		const loaded: LoadedExtension = { extensionMeta: meta, context };
		(async () => {
			try {
				for (const dep of meta.dependency) await waitFor(dep);
				if (canceled) return;
				await runExtensionScript(context);
				if (canceled) return;
				context.dispatchEvent(new Event("extension-load"));
				setLoaded((v) => [...v, loaded]);
				done.resolve();
			} catch (e) {
				console.error("Erweiterung konnte nicht geladen werden", meta.id, e);
				toast.error(t("extension.loadError", "Erweiterung {{id}} konnte nicht geladen werden: {{error}}", { id: meta.id, error: String(e) }));
				done.reject(e as Error);
			}
		})();
		return () => {
			canceled = true;
			context.dispatchEvent(new Event("extension-unload"));
			context.dispose();
			setLoaded((v) => v.filter((x) => x !== loaded));
		};
	}, [meta, waitFor, done, setLoaded, t]);

	return null;
};

/** Lädt alle aktivierten Erweiterungen aus dem Erweiterungsordner */
export const ExtensionContext: FC = () => {
	const metas = useAtomValue(extensionMetaAtom);
	const reload = useSetAtom(reloadExtensionMetaAtom);

	useEffect(() => {
		reload();
	}, [reload]);

	const loadable = useMemo(() => metas.filter((m) => m.loadResult === ExtensionLoadResult.Loadable), [metas]);
	const promises = useMemo(() => new Map(loadable.map((m) => [m.id, deferred()])), [loadable]);
	const waitFor = useMemo(
		() => async (id: string) => {
			const p = promises.get(id);
			if (!p) throw new Error(`Fehlende Abhängigkeit: ${id}`);
			await p.promise;
		},
		[promises],
	);

	return (
		<>
			{loadable.map((m) => {
				const done = promises.get(m.id);
				return done ? <SingleExtension key={`${m.fileName}-${m.id}`} meta={m} waitFor={waitFor} done={done} /> : null;
			})}
		</>
	);
};

export default ExtensionContext;
