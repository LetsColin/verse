import {
	isShuffleActiveAtom,
	musicAlbumNameAtom,
	musicArtistsAtom,
	musicCoverAtom,
	musicDurationAtom,
	musicIdAtom,
	musicLyricLinesAtom,
	musicNameAtom,
	musicPlayingAtom,
	musicPlayingPositionAtom,
	musicVolumeAtom,
	onChangeVolumeAtom,
	onPlayOrResumeAtom,
	onRequestNextSongAtom,
	onRequestPrevSongAtom,
	onSeekPositionAtom,
	repeatModeAtom,
} from "@applemusic-like-lyrics/react-full";
import { InfoCircledIcon } from "@radix-ui/react-icons";
import { Badge, Box, Button, Callout, Card, Flex, Text, TextField } from "@radix-ui/themes";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { type FC, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageContainer } from "../components/LibraryParts.tsx";
import { queueManager } from "../store.ts";
import {
	MusicContextMode,
	musicContextModeAtom,
	wsProtocolConnectedAddrsAtom,
	wsProtocolListenAddrAtom,
	wsProtocolAccessTokenAtom,
} from "../states/appAtoms.ts";

/** Seite „Als WS-Protokoll-Empfänger“ – startet den WS-Server und zeigt verbundene Clients */
export const WSRecvPage: FC = () => {
	const { t } = useTranslation();
	const [addr, setAddr] = useAtom(wsProtocolListenAddrAtom);
	const token = useAtomValue(wsProtocolAccessTokenAtom);
	const connectionUrl = `ws://${addr || "127.0.0.1:11444"}/?token=${encodeURIComponent(token)}`;
	const [draft, setDraft] = useState(addr);
	const connected = useAtomValue(wsProtocolConnectedAddrsAtom);
	const setMode = useSetAtom(musicContextModeAtom);
	const [error, setError] = useState("");
	const list = useMemo(() => [...connected], [connected]);

	useEffect(() => {
		setMode(MusicContextMode.WSProtocol);
		const off = window.amll.ws.onError(setError);
		return () => {
			off();
			setMode(MusicContextMode.Local);
		};
	}, [setMode]);

	return (
		<PageContainer back title={t("page.ws.recv.title", "WS-Protokoll-Empfänger")}>
			<Card>
				<Flex align="center" gap="3" wrap="wrap">
					<Text style={{ flex: 1 }}>{t("page.ws.recv.openNetworkAddress", "Lausch-Adresse")}</Text>
					<TextField.Root placeholder="127.0.0.1:11444" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && setAddr(draft)} />
					<Button onClick={() => { setError(""); setAddr(draft); }} disabled={draft === addr}>
						{t("page.ws.recv.apply", "Übernehmen")}
					</Button>
				</Flex>
			</Card>
			<Callout.Root mt="2">
				<Callout.Icon>
					<InfoCircledIcon />
				</Callout.Icon>
				<Callout.Text>
					{t(
						"page.ws.recv.tip",
						"Der Empfänger ist nur auf diesem PC erreichbar und benötigt einen Zugangsschlüssel. Kopiere die vollständige Verbindungsadresse in deinen Client. Nach dem Verbinden musst du eventuell einmal den Song wechseln.",
					)}
				</Callout.Text>
			</Callout.Root>
			<Button mt="2" variant="soft" onClick={() => navigator.clipboard.writeText(connectionUrl)}>
				{t("page.ws.recv.copyConnection", "Verbindungsadresse kopieren")}
			</Button>
			{error && (
				<Callout.Root mt="2" color="red">
					<Callout.Text>{error}</Callout.Text>
				</Callout.Root>
			)}
			<Card mt="2">
				<Text weight="bold">{t("page.ws.recv.connectedClients", "Verbundene Clients")}</Text>
				{list.map((a) => (
					<Box key={a}>
						<Text color="gray">{a}</Text>
					</Box>
				))}
				{list.length === 0 && (
					<Box>
						<Text color="gray">{t("page.ws.recv.noClients", "Keine Clients verbunden")}</Text>
					</Box>
				)}
			</Card>
			<Text as="p" size="1" color="gray" mt="3">
				{t("page.ws.recv.hint", "Klicke unten auf das Cover in der Wiedergabeleiste, um die Lyrics-Seite zu öffnen. Beim Verlassen dieser Seite wechselt der Player zurück in den lokalen Modus.")}
			</Text>
		</PageContainer>
	);
};

async function blobUrlToBase64(url: string): Promise<{ data: string; mimeType: string } | null> {
	try {
		const blob = await (await fetch(url)).blob();
		const buf = new Uint8Array(await blob.arrayBuffer());
		let bin = "";
		for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
		return { data: btoa(bin), mimeType: blob.type || "image/jpeg" };
	} catch {
		return null;
	}
}

/**
 * Seite „Als WS-Protokoll-Sender“: verbindet sich mit einem anderen AMLL-kompatiblen Empfänger
 * (z. B. einem zweiten AMLL Player/Clone) und überträgt die lokale Wiedergabe per HybridV2-Protokoll.
 */
export const WSSendPage: FC = () => {
	const { t } = useTranslation();
	const store = useStore();
	const [target, setTarget] = useState(() => localStorage.getItem("amll-clone.wsSendTarget") ?? "ws://127.0.0.1:11444");
	const [status, setStatus] = useState<"idle" | "connecting" | "connected" | "error">("idle");
	const wsRef = useRef<WebSocket | null>(null);

	const musicId = useAtomValue(musicIdAtom);
	const name = useAtomValue(musicNameAtom);
	const album = useAtomValue(musicAlbumNameAtom);
	const artists = useAtomValue(musicArtistsAtom);
	const duration = useAtomValue(musicDurationAtom);
	const cover = useAtomValue(musicCoverAtom);
	const lines = useAtomValue(musicLyricLinesAtom);
	const playing = useAtomValue(musicPlayingAtom);
	const volume = useAtomValue(musicVolumeAtom);
	const repeat = useAtomValue(repeatModeAtom);
	const shuffle = useAtomValue(isShuffleActiveAtom);

	const send = (value: unknown) => {
		const ws = wsRef.current;
		if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "state", value }));
	};

	const connect = () => {
		wsRef.current?.close();
		localStorage.setItem("amll-clone.wsSendTarget", target);
		setStatus("connecting");
		let url = target.trim();
		if (!/^wss?:\/\//.test(url)) url = `ws://${url}`;
		const ws = new WebSocket(url);
		wsRef.current = ws;
		ws.onopen = () => {
			ws.send(JSON.stringify({ type: "initialize" }));
			setStatus("connected");
		};
		ws.onerror = () => setStatus("error");
		ws.onclose = () => setStatus((s) => (s === "error" ? s : "idle"));
		ws.onmessage = (e) => {
			try {
				const msg = JSON.parse(String(e.data));
				if (msg.type === "ping") ws.send(JSON.stringify({ type: "pong" }));
				if (msg.type !== "command") return;
				const c = msg.value;
				switch (c.command) {
					case "pause":
						if (store.get(musicPlayingAtom)) store.get(onPlayOrResumeAtom).onEmit?.();
						break;
					case "resume":
						if (!store.get(musicPlayingAtom)) store.get(onPlayOrResumeAtom).onEmit?.();
						break;
					case "forwardSong": store.get(onRequestNextSongAtom).onEmit?.(); break;
					case "backwardSong": store.get(onRequestPrevSongAtom).onEmit?.(); break;
					case "setVolume": store.get(onChangeVolumeAtom).onEmit?.(c.volume); break;
					case "seekPlayProgress": store.get(onSeekPositionAtom).onEmit?.(c.progress); break;
					case "setRepeatMode": queueManager.setRepeatMode(c.mode); break;
					case "setShuffleMode":
						if (queueManager.isShuffleActive() !== c.enabled) queueManager.toggleShuffle();
						break;
				}
			} catch {}
		};
	};

	useEffect(() => () => wsRef.current?.close(), []);

	// Zustände übertragen
	useEffect(() => {
		if (status !== "connected") return;
		send({ update: "setMusic", musicId, musicName: name, albumId: "", albumName: album, artists, duration });
	}, [status, musicId, name, album, artists, duration]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		if (status !== "connected" || !cover) return;
		if (cover.startsWith("blob:")) {
			blobUrlToBase64(cover).then((img) => img && send({ update: "setCover", source: "data", image: img }));
		} else {
			send({ update: "setCover", source: "uri", url: cover });
		}
	}, [status, cover]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		if (status !== "connected") return;
		send({
			update: "setLyric",
			format: "structured",
			lines: lines.map((l) => ({
				startTime: l.startTime,
				endTime: l.endTime,
				words: l.words.map((w) => ({ startTime: w.startTime, endTime: w.endTime, word: w.word, romanWord: w.romanWord ?? "" })),
				translatedLyric: l.translatedLyric,
				romanLyric: l.romanLyric,
				isBG: l.isBG,
				isDuet: l.isDuet,
			})),
		});
	}, [status, lines]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		if (status === "connected") send({ update: playing ? "resumed" : "paused" });
	}, [status, playing]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		if (status === "connected") send({ update: "volume", volume });
	}, [status, volume]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		if (status === "connected") send({ update: "modeChanged", repeat, shuffle });
	}, [status, repeat, shuffle]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		if (status !== "connected") return;
		const timer = setInterval(() => send({ update: "progress", progress: store.get(musicPlayingPositionAtom) }), 500);
		return () => clearInterval(timer);
	}, [status, store]); // eslint-disable-line react-hooks/exhaustive-deps

	const color = { idle: "gray", connecting: "amber", connected: "green", error: "red" } as const;
	const label = {
		idle: t("page.ws.send.idle", "Nicht verbunden"),
		connecting: t("page.ws.send.connecting", "Verbinde …"),
		connected: t("page.ws.send.connected", "Verbunden"),
		error: t("page.ws.send.error", "Verbindung fehlgeschlagen"),
	};

	return (
		<PageContainer back title={t("page.ws.send.title", "WS-Protokoll-Sender")}>
			<Card>
				<Flex align="center" gap="3" wrap="wrap">
					<Text style={{ flex: 1 }}>{t("page.ws.send.target", "Adresse des Empfängers")}</Text>
					<TextField.Root style={{ minWidth: 240 }} value={target} onChange={(e) => setTarget(e.target.value)} />
					{status === "connected" ? (
						<Button color="red" variant="soft" onClick={() => wsRef.current?.close()}>
							{t("page.ws.send.disconnect", "Trennen")}
						</Button>
					) : (
						<Button onClick={connect}>{t("page.ws.send.connect", "Verbinden")}</Button>
					)}
				</Flex>
				<Flex mt="2" gap="2" align="center">
					<Badge color={color[status]}>{label[status]}</Badge>
				</Flex>
			</Card>
			<Callout.Root mt="2">
				<Callout.Icon>
					<InfoCircledIcon />
				</Callout.Icon>
				<Callout.Text>
					{t(
						"page.ws.send.tip",
						"Überträgt Song-Infos, Cover, Lyrics, Fortschritt und Wiedergabestatus des lokalen Players an einen anderen AMLL-kompatiblen Empfänger (Protokoll HybridV2). Befehle des Empfängers (Pause, Weiter, Lautstärke …) werden hier ausgeführt.",
					)}
				</Callout.Text>
			</Callout.Root>
		</PageContainer>
	);
};
