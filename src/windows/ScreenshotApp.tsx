import { Button, Callout, Flex, Switch, Tabs, Text, TextField } from "@radix-ui/themes";
import { useAtom } from "jotai";
import { type FC, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import {
	screenshotHeightAtom,
	screenshotRecoverAtom,
	screenshotResizeAtom,
	screenshotWidthAtom,
} from "../states/appAtoms.ts";

function copyBlob(blob: Blob | null, t: (k: string, d: string) => string) {
	if (!blob) return;
	navigator.clipboard
		.write([new ClipboardItem({ "image/png": blob })])
		.then(() => toast.success(t("screenshot.copied", "Bild in die Zwischenablage kopiert!")))
		.catch((e) => toast.error(String(e)));
}

/** Verlustfreier Screenshot des Hauptfensters – optional mit fester Auflösung und macOS-artigem Schatten */
export const ScreenshotApp: FC = () => {
	const { t } = useTranslation();
	const [resize, setResize] = useAtom(screenshotResizeAtom);
	const [width, setWidth] = useAtom(screenshotWidthAtom);
	const [height, setHeight] = useAtom(screenshotHeightAtom);
	const [recover, setRecover] = useAtom(screenshotRecoverAtom);
	const [data, setData] = useState<string>();
	const [size, setSize] = useState({ w: width, h: height });

	const capture = async () => {
		const id = toast.loading(t("screenshot.taking", "Screenshot wird erstellt …"));
		try {
			const b64 = await window.amll.screenshot.capture({ resize, width, height, recover });
			const uri = `data:image/png;base64,${b64}`;
			const img = new Image();
			img.onload = () => {
				setSize({ w: img.width, h: img.height });
				setData(uri);
				toast.update(id, { render: t("screenshot.done", "Screenshot erstellt!"), type: "success", isLoading: false, autoClose: 2000 });
			};
			img.src = uri;
		} catch (e) {
			toast.update(id, { render: String(e), type: "error", isLoading: false, autoClose: 4000 });
		}
	};

	const copyPlain = async () => {
		if (!data) return;
		copyBlob(await (await fetch(data)).blob(), t);
	};

	const copyWithShadow = () => {
		const svg = document.getElementById("screenshot-output") as SVGSVGElement | null;
		if (!svg || !data) return;
		const canvas = document.createElement("canvas");
		canvas.width = size.w + 200;
		canvas.height = size.h + 200;
		const ctx = canvas.getContext("2d");
		const img = new Image();
		img.onload = () => {
			ctx?.drawImage(img, 0, 0);
			canvas.toBlob((b) => copyBlob(b, t));
		};
		img.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(new XMLSerializer().serializeToString(svg))))}`;
	};

	const save = async () => {
		if (!data) return;
		const bytes = new Uint8Array(await (await fetch(data)).arrayBuffer());
		const saved = await window.amll.dialog.saveFile(`Verse-${Date.now()}.png`, bytes);
		if (saved) toast.success(saved);
	};

	return (
		<Flex direction="column" p="4" gap="3" height="100vh" style={{ overflow: "hidden" }}>
			<Tabs.Root defaultValue="lossless">
				<Tabs.List>
					<Tabs.Trigger value="lossless">{t("screenshot.lossless", "Verlustfreier Screenshot")}</Tabs.Trigger>
				</Tabs.List>
			</Tabs.Root>
			<Callout.Root size="1">
				<Callout.Text>
					{t("screenshot.hint", "Erfasst den Inhalt des Player-Fensters verlustfrei. Bitte den Player während der Aufnahme nicht bedienen. Für Video-Aufnahmen nutze das Aufnahme-Panel im Kontextmenü der Lyrics-Seite.")}
				</Callout.Text>
			</Callout.Root>
			<Flex align="center" justify="between">
				<Text>{t("screenshot.resize", "Fenstergröße ändern")}</Text>
				<Switch checked={resize} onCheckedChange={setResize} />
			</Flex>
			<Flex align="center" justify="between" gap="2">
				<Text>{t("screenshot.width", "Breite")}</Text>
				<TextField.Root disabled={!resize} type="number" value={String(width)} onChange={(e) => setWidth(e.target.valueAsNumber || 0)}>
					<TextField.Slot side="right">px</TextField.Slot>
				</TextField.Root>
			</Flex>
			<Flex align="center" justify="between" gap="2">
				<Text>{t("screenshot.height", "Höhe")}</Text>
				<TextField.Root disabled={!resize} type="number" value={String(height)} onChange={(e) => setHeight(e.target.valueAsNumber || 0)}>
					<TextField.Slot side="right">px</TextField.Slot>
				</TextField.Root>
			</Flex>
			<Flex align="center" justify="between">
				<Text>{t("screenshot.recover", "Fenstergröße danach wiederherstellen")}</Text>
				<Switch disabled={!resize} checked={recover} onCheckedChange={setRecover} />
			</Flex>
			<Flex gap="2" justify="center" wrap="wrap">
				<Button onClick={capture}>{t("screenshot.take", "Screenshot")}</Button>
				<Button variant="soft" disabled={!data} onClick={copyPlain}>{t("screenshot.copy", "Bild kopieren")}</Button>
				<Button variant="soft" disabled={!data} onClick={copyWithShadow}>{t("screenshot.copyShadow", "Bild kopieren (mit Schatten)")}</Button>
				<Button variant="soft" disabled={!data} onClick={save}>{t("screenshot.save", "Speichern …")}</Button>
			</Flex>
			<Flex align="center" justify="center" style={{ flex: 1, minHeight: 0 }}>
				{data && (
					<svg id="screenshot-output" viewBox={`0 0 ${size.w + 200} ${size.h + 200}`} xmlns="http://www.w3.org/2000/svg" style={{ height: "100%", maxWidth: "100%" }}>
						<defs>
							<filter id="shadow1"><feDropShadow dx="0" dy="0" stdDeviation="20" floodColor="rgba(0,0,0,0.15)" /></filter>
							<filter id="shadow2"><feDropShadow dx="0" dy="25" stdDeviation="30" floodColor="rgba(0,0,0,0.25)" /></filter>
							<rect id="win-rect" x={100} y={80} width={size.w} height={size.h} rx="10" />
							<clipPath id="win-clip"><use href="#win-rect" /></clipPath>
						</defs>
						<use href="#win-rect" style={{ filter: "url(#shadow1)" }} />
						<use href="#win-rect" style={{ filter: "url(#shadow2)" }} />
						<image href={data} x={100} y={80} width={size.w} height={size.h} clipPath="url(#win-clip)" />
						<use href="#win-rect" stroke="#FFF4" fill="transparent" style={{ mixBlendMode: "plus-lighter" }} />
					</svg>
				)}
			</Flex>
		</Flex>
	);
};
