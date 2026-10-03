import { isLyricPageOpenedAtom } from "@applemusic-like-lyrics/react-full";
import type { Virtualizer } from "@tanstack/react-virtual";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { spotlightOpenAtom } from "../states/appAtoms.ts";
import { appStore } from "../store.ts";

/**
 * Tastatursteuerung für Song-Listen:
 * ↑/↓ (Bild↑/Bild↓, Pos1/Ende) auswählen · Enter abspielen · Strg+F oder / ins Suchfeld · Esc Suchfeld leeren
 * Im Suchfeld: ↓ springt in die Liste, Enter spielt den ersten Treffer.
 * Mit ?focus=1 in der URL (z. B. aus der Spotlight-Suche) wird das Suchfeld direkt fokussiert.
 */
export function useListKeyboard(options: {
	count: number;
	onActivate: (index: number, e: KeyboardEvent) => void;
	virtualizer: Virtualizer<HTMLDivElement, Element>;
	filterRef: RefObject<HTMLInputElement | null>;
	onClearFilter?: () => void;
}) {
	const [selected, setSelected] = useState(-1);
	const opts = useRef(options);
	opts.current = options;
	const selectedRef = useRef(selected);
	selectedRef.current = selected;
	const [params, setParams] = useSearchParams();

	// Auswahl gültig halten, wenn sich die Liste (z. B. durch Filtern) ändert
	useEffect(() => {
		setSelected((s) => (s >= options.count ? options.count - 1 : s));
	}, [options.count]);

	useEffect(() => {
		if (params.get("focus") !== "1") return;
		const t = setTimeout(() => {
			opts.current.filterRef.current?.focus();
			params.delete("focus");
			setParams(params, { replace: true });
		}, 80);
		return () => clearTimeout(t);
	}, [params, setParams]);

	useEffect(() => {
		const move = (to: number) => {
			const { count, virtualizer } = opts.current;
			if (count === 0) return;
			const n = Math.max(0, Math.min(count - 1, to));
			setSelected(n);
			virtualizer.scrollToIndex(n, { align: "auto" });
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || appStore.get(spotlightOpenAtom) || appStore.get(isLyricPageOpenedAtom)) return;
			if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
			const { filterRef, count, onActivate, onClearFilter } = opts.current;
			const target = e.target as HTMLElement;
			const inFilter = target === filterRef.current;
			const inOtherField = !inFilter && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
			if (inOtherField) return;
			const sel = selectedRef.current;

			if ((e.ctrlKey && e.key.toLowerCase() === "f") || (e.key === "/" && !inFilter)) {
				e.preventDefault();
				filterRef.current?.focus();
				filterRef.current?.select();
				return;
			}
			switch (e.key) {
				case "ArrowDown":
					e.preventDefault();
					move(sel + 1);
					return;
				case "ArrowUp":
					e.preventDefault();
					if (inFilter && sel <= 0) return;
					move(sel - 1);
					return;
				case "PageDown":
					e.preventDefault();
					move(sel + 10);
					return;
				case "PageUp":
					e.preventDefault();
					move(sel - 10);
					return;
				case "Home":
					if (inFilter) return;
					e.preventDefault();
					move(0);
					return;
				case "End":
					if (inFilter) return;
					e.preventDefault();
					move(count - 1);
					return;
				case "Enter": {
					const idx = sel >= 0 ? sel : inFilter && count > 0 ? 0 : -1;
					if (idx < 0) return;
					e.preventDefault();
					onActivate(idx, e);
					return;
				}
				case "Escape":
					if (inFilter) {
						e.preventDefault();
						if (filterRef.current?.value) onClearFilter?.();
						else filterRef.current?.blur();
					} else if (sel >= 0) {
						setSelected(-1);
					}
					return;
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	return { selected, setSelected };
}
