import "@applemusic-like-lyrics/core/style.css";
import "@applemusic-like-lyrics/react-full/style.css";
import {
	isLyricPageOpenedAtom,
	PrebuiltLyricPlayer,
} from "@applemusic-like-lyrics/react-full";
import { ContextMenu } from "@radix-ui/themes";
import classNames from "classnames";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { type FC, useEffect, useLayoutEffect, useState } from "react";
import { ExtensionInjectPoint } from "../extensions/ExtensionInjectPoint.tsx";
import { autoHideCursorAtom, lyricPageWarmAtom, lyricQueueOpenedAtom } from "../states/appAtoms.ts";
import {
	AMLLContextMenuContent,
	AudioQualityDialog,
	BottomLyricInfo,
	RecordPanel,
} from "./LyricPageParts.tsx";
import { NowPlaylistCard } from "./NowPlaylistCard.tsx";
import { OutputDevicePicker } from "./OutputDevicePicker.tsx";
import { useMouseIdle } from "./TitleBar.tsx";

export const AMLLWrapper: FC = () => {
	const opened = useAtomValue(isLyricPageOpenedAtom);
	const setOpened = useSetAtom(isLyricPageOpenedAtom);
	const autoHideCursor = useAtomValue(autoHideCursorAtom);
	const idle = useMouseIdle(opened && autoHideCursor, 3000);
	// Nie ausblenden, solange die Maus auf einem Button o. Ä. liegt
	const cursorHidden =
		idle && !document.querySelector("#amll-lyric-player-wrapper :is(button, input, [role=slider]):hover");
	const [queueOpened, setQueueOpened] = useAtom(lyricQueueOpenedAtom);
	const [outputAnchor, setOutputAnchor] = useState<DOMRect | null>(null);

	// Den schweren Teil (WebGL-Hintergrund, Lyrics-Engine) erst laden, wenn die Seite gebraucht wird,
	// und nach 5 Minuten geschlossen wieder freigeben (spart Grafikspeicher und Rechenzeit)
	const warm = useAtomValue(lyricPageWarmAtom);
	const [playerMounted, setPlayerMounted] = useState(false);
	useEffect(() => {
		if (opened || warm) {
			setPlayerMounted(true);
			return;
		}
		const timer = setTimeout(() => setPlayerMounted(false), 5 * 60_000);
		return () => clearTimeout(timer);
	}, [opened, warm]);

	// Listen-Button: Warteschlange; AirPlay-Button: Audio-Ausgabe wählen
	useEffect(() => {
		const wrapper = document.getElementById("amll-lyric-player-wrapper");
		if (!wrapper) return;
		const onClick = (e: MouseEvent) => {
			const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-amll-button]");
			if (btn?.dataset.amllButton === "playlist") {
				setOutputAnchor(null);
				setQueueOpened((v) => !v);
			} else if (btn?.dataset.amllButton === "airplay") {
				setQueueOpened(false);
				const rect = btn.getBoundingClientRect();
				setOutputAnchor((v) => (v ? null : rect));
			}
		};
		wrapper.addEventListener("click", onClick);
		return () => wrapper.removeEventListener("click", onClick);
	}, [setQueueOpened]);

	// Klick außerhalb oder Verlassen der Lyrics-Seite schließt die Warteschlange
	useEffect(() => {
		if (!opened) {
			setQueueOpened(false);
			setOutputAnchor(null);
		}
	}, [opened, setQueueOpened]);
	useEffect(() => {
		if (!outputAnchor) return;
		const onDown = (e: MouseEvent) => {
			const t = e.target as HTMLElement;
			if (!t.closest(".output-picker") && !t.closest('[data-amll-button="airplay"]')) setOutputAnchor(null);
		};
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOutputAnchor(null);
		window.addEventListener("mousedown", onDown);
		window.addEventListener("keydown", onKey, true);
		return () => {
			window.removeEventListener("mousedown", onDown);
			window.removeEventListener("keydown", onKey, true);
		};
	}, [outputAnchor]);
	useEffect(() => {
		if (!queueOpened) return;
		const onDown = (e: MouseEvent) => {
			const t = e.target as HTMLElement;
			if (!t.closest(".queue-card") && !t.closest('[data-amll-button="playlist"]')) setQueueOpened(false);
		};
		window.addEventListener("mousedown", onDown);
		return () => window.removeEventListener("mousedown", onDown);
	}, [queueOpened, setQueueOpened]);

	useLayoutEffect(() => {
		if (opened) document.body.dataset.amllLyricsOpen = "";
		else delete document.body.dataset.amllLyricsOpen;
	}, [opened]);

	useEffect(() => {
		// Leertaste, F11 usw. kommen aus den frei belegbaren Tastenkürzeln (ShortcutContext)
		const onKey = (e: KeyboardEvent) => {
			if (!opened) return;
			const target = e.target as HTMLElement;
			if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
			if (e.key === "Escape") {
				window.amll.win.isFullscreen().then((fs) => {
					if (fs) window.amll.win.toggleFullscreen();
					else setOpened(false);
				});
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [opened, setOpened, queueOpened, setQueueOpened]);

	return (
		<>
			<ContextMenu.Root>
				<ContextMenu.Trigger>
					<div className={classNames("lyric-page", opened && "opened")} id="amll-lyric-player-wrapper">
						{playerMounted && (
							<PrebuiltLyricPlayer
								id="amll-lyric-player"
								style={{ width: "100%", height: "100%" }}
								bottomLineSlot={<BottomLyricInfo />}
							/>
						)}
						<ExtensionInjectPoint injectPointName="lyric-page" hideErrorCallout />
						{cursorHidden && <div className="cursor-hidden" />}
					</div>
				</ContextMenu.Trigger>
				<AMLLContextMenuContent />
			</ContextMenu.Root>
			{opened && queueOpened && <NowPlaylistCard variant="lyric" />}
			{opened && outputAnchor && <OutputDevicePicker anchor={outputAnchor} onClose={() => setOutputAnchor(null)} />}
			<AudioQualityDialog />
			<RecordPanel />
		</>
	);
};

export default AMLLWrapper;
