import { CheckCircledIcon, CircleIcon, CopyIcon, ReloadIcon } from "@radix-ui/react-icons";
import { Badge, Box, Button, Card, Flex, SegmentedControl, Spinner, Text } from "@radix-ui/themes";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import QRCode from "qrcode";
import { type FC, type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { Group, NumberRow, Row, SwitchRow } from "../components/SettingsParts.tsx";
import {
	mobileEnabledAtom,
	mobileLanAtom,
	mobilePortAtom,
	mobileStatusAtom,
	mobileTokenAtom,
	newToken,
} from "../contexts/MobileBridge.tsx";
import type { IosAppInfo, TailscaleStatus } from "../global";

const QR: FC<{ text: string; size?: number }> = ({ text, size = 200 }) => {
	const [src, setSrc] = useState("");
	useEffect(() => {
		QRCode.toDataURL(text, { margin: 1, width: size * 2, errorCorrectionLevel: "M" }).then(setSrc);
	}, [text, size]);
	return src ? <img src={src} width={size} height={size} alt="QR-Code" style={{ borderRadius: 12, background: "#fff", padding: 6 }} /> : null;
};

const Step: FC<{ done: boolean; title: ReactNode; children?: ReactNode; active?: boolean }> = ({ done, title, children, active }) => (
	<Flex gap="3" py="2" style={{ opacity: !done && !active ? 0.55 : 1 }}>
		<Box pt="1" style={{ color: done ? "var(--green-9)" : "var(--gray-9)" }}>
			{done ? <CheckCircledIcon width={20} height={20} /> : <CircleIcon width={20} height={20} />}
		</Box>
		<Box style={{ flex: 1 }}>
			<Text as="div" weight="bold">
				{title}
			</Text>
			{!done && active && children && (
				<Box mt="1">
					<Text as="div" size="2" color="gray">
						{children}
					</Text>
				</Box>
			)}
		</Box>
	</Flex>
);

const PairCard: FC<{ url: string; note?: ReactNode; allowApp?: boolean }> = ({ url, note, allowApp = true }) => {
	const token = useAtomValue(mobileTokenAtom);
	const [mode, setMode] = useState<"app" | "web">(allowApp ? "app" : "web");
	const app = allowApp && mode === "app";
	const link = app ? `verse://pair?u=${encodeURIComponent(url)}&t=${encodeURIComponent(token)}` : `${url}/#pair=${token}`;
	return (
		<Card mt="2" className="settings-row">
			{allowApp && (
				<SegmentedControl.Root value={mode} onValueChange={(v) => setMode(v as "app" | "web")} size="1" mb="3">
					<SegmentedControl.Item value="app">Verse-App</SegmentedControl.Item>
					<SegmentedControl.Item value="web">Web-App (Safari)</SegmentedControl.Item>
				</SegmentedControl.Root>
			)}
			<Flex gap="4" align="center" wrap="wrap">
				<QR text={link} />
				<Box style={{ flex: 1, minWidth: 240 }}>
					<Text as="div" weight="bold" size="4">
						{app ? "Verse-App koppeln" : "Mit dem iPhone scannen"}
					</Text>
					<Text as="div" size="2" color="gray" mt="1" style={{ whiteSpace: "pre-line" }}>
						{app
							? "1. Kamera-App öffnen und auf den Code halten\n2. Auf „In Verse öffnen“ tippen\n\nDie App merkt sich deinen PC und verbindet sich ab dann von selbst – zu Hause und unterwegs."
							: "1. Kamera-App öffnen und auf den Code halten\n2. Den Link in Safari öffnen – Verse verbindet sich automatisch\n3. In Safari auf Teilen → „Zum Home-Bildschirm“ tippen\n\nDanach startet Verse wie eine normale App."}
					</Text>
					{note && (
						<Text as="div" size="2" color="orange" mt="2">
							{note}
						</Text>
					)}
					<Flex gap="2" mt="3" align="center" wrap="wrap">
						<Text size="2" style={{ fontFamily: "monospace" }}>
							{url}
						</Text>
						<Button
							size="1"
							variant="soft"
							onClick={() => {
								navigator.clipboard.writeText(app ? url : link);
								toast.success(app ? "Adresse kopiert" : "Link kopiert");
							}}
						>
							<CopyIcon /> {app ? "Adresse kopieren" : "Link kopieren"}
						</Button>
					</Flex>
				</Box>
			</Flex>
		</Card>
	);
};

const fmtSize = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Verse-App aufs iPhone bringen: AltStore + Quelle auf diesem PC */
const AppInstallGroup: FC<{ url?: string }> = ({ url }) => {
	const [info, setInfo] = useState<IosAppInfo | null | undefined>(undefined);
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		window.amll.mobile.appInfo().then(setInfo);
	}, []);
	const importApp = async () => {
		setBusy(true);
		try {
			const r = await window.amll.mobile.importApp();
			if (r && r !== info) toast.success(`Verse-App ${r.version} (${r.build}) hinterlegt`);
			setInfo(r);
		} catch (e) {
			toast.error(String((e as Error).message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
		}
		setBusy(false);
	};
	return (
		<Card mt="2" className="settings-row">
			<Flex justify="between" align="center" gap="3" wrap="wrap">
				<Box>
					<Text as="div" weight="bold">
						App-Datei
					</Text>
					<Text as="div" size="2" color="gray">
						{info ? `Version ${info.version} (Build ${info.build}) vom ${info.date} · ${fmtSize(info.size)}` : "Noch keine Verse-App (.ipa) hinterlegt."}
					</Text>
				</Box>
				<Button variant="soft" disabled={busy} onClick={importApp}>
					{busy ? <Spinner /> : null} {info ? "Neuere Version wählen …" : "Verse.ipa auswählen …"}
				</Button>
			</Flex>
			<Text as="div" size="2" color="gray" mt="3" style={{ whiteSpace: "pre-line" }}>
				{
					"So kommt die App aufs iPhone (einmalig, kostenlos mit deiner Apple-ID):\n1. AltServer für Windows installieren (dazu iTunes und iCloud direkt von Apple, nicht aus dem Microsoft Store) und starten.\n2. iPhone per Kabel anschließen, im Tray auf das AltServer-Symbol → „Install AltStore“ → dein iPhone.\n3. In iTunes beim iPhone „Mit diesem iPhone über WLAN synchronisieren“ einschalten – dann erneuert AltStore die App alle 7 Tage von selbst, solange der PC an ist.\n4. Den Code unten mit dem iPhone scannen und Verse über AltStore installieren.\n5. Beim ersten Start: Einstellungen → Datenschutz & Sicherheit → Entwicklermodus einschalten."
				}
			</Text>
			<Flex gap="2" mt="2" wrap="wrap">
				<Button size="1" variant="soft" onClick={() => window.amll.shell.openExternal("https://altstore.io")}>
					AltStore / AltServer
				</Button>
				<Button size="1" variant="soft" onClick={() => window.amll.shell.openExternal("https://www.apple.com/de/itunes/")}>
					iTunes von Apple
				</Button>
				<Button size="1" variant="soft" onClick={() => window.amll.shell.openExternal("https://support.apple.com/de-de/103232")}>
					iCloud für Windows
				</Button>
			</Flex>
			{url && info && (
				<Flex gap="4" align="center" mt="3" wrap="wrap">
					<QR text={`${url}/app`} size={150} />
					<Text size="2" color="gray" style={{ flex: 1, minWidth: 220 }}>
						Mit der iPhone-Kamera scannen → „Quelle zu AltStore hinzufügen“ → Verse installieren. Neue Versionen erscheinen danach von selbst in
						AltStore, sobald du hier eine neuere Datei auswählst.
					</Text>
				</Flex>
			)}
			{!url && info && (
				<Text as="div" size="2" color="orange" mt="2">
					Zum Installieren zuerst Tailscale einrichten und Verse freigeben (oben).
				</Text>
			)}
		</Card>
	);
};

export const MobileSettings: FC = () => {
	const { t } = useTranslation();
	const enabled = useAtomValue(mobileEnabledAtom);
	const port = useAtomValue(mobilePortAtom);
	const lan = useAtomValue(mobileLanAtom);
	const status = useAtomValue(mobileStatusAtom);
	const setToken = useSetAtom(mobileTokenAtom);
	const [ts, setTs] = useState<TailscaleStatus | null>(null);
	const [serving, setServing] = useState(false);
	const [pin, setPin] = useState<{ code: string; expires: number } | null>(null);
	const [now, setNow] = useState(Date.now());
	const [, setStatus] = useAtom(mobileStatusAtom);

	// Tailscale-Status regelmäßig prüfen, solange diese Seite offen ist
	useEffect(() => {
		if (!enabled) return;
		let alive = true;
		const load = () =>
			window.amll.tailscale.status(port).then((s) => {
				if (alive) setTs(s);
			});
		load();
		const timer = setInterval(load, 4000);
		const st = setInterval(() => window.amll.mobile.status().then(setStatus), 4000);
		return () => {
			alive = false;
			clearInterval(timer);
			clearInterval(st);
		};
	}, [enabled, port, setStatus]);

	useEffect(() => {
		if (!pin) return;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [pin]);

	const tsReady = !!ts?.installed && !!ts.loggedIn && !!ts.https && !!ts.magicDNS;
	const pinLeft = pin ? Math.max(0, Math.round((pin.expires - now) / 1000)) : 0;

	return (
		<>
			<Group title={t("mobile.title", "iPhone-App")}>
				<SwitchRow
					label={t("mobile.enable.label", "Verse aufs iPhone bringen")}
					description={t(
						"mobile.enable.desc",
						"Dein PC stellt deine Bibliothek fürs iPhone bereit: streamen, Lyrics, Playlists, Downloads für unterwegs. Lieblingssongs, Playlists und Hörstatistik bleiben auf beiden Geräten gleich.",
					)}
					configAtom={mobileEnabledAtom}
				/>
				{enabled && (
					<Flex gap="2" mt="2" align="center">
						{status.running ? (
							<Badge color="green">Server läuft</Badge>
						) : status.error ? (
							<Badge color="red">{status.error}</Badge>
						) : (
							<Badge color="gray">Startet …</Badge>
						)}
						{status.clients > 0 && <Badge color="blue">{status.clients === 1 ? "1 Gerät verbunden" : `${status.clients} Geräte verbunden`}</Badge>}
					</Flex>
				)}
			</Group>

			{enabled && (
				<Group title={t("mobile.tailscale", "Verbindung über Tailscale (zu Hause und unterwegs)")}>
					<Card mt="2" className="settings-row">
						<Text as="p" size="2" color="gray" mb="2">
							Tailscale verbindet iPhone und PC verschlüsselt – im WLAN und über mobile Daten, ohne dass dein PC offen im Internet
							steht. Einmalige Einrichtung, ca. 5 Minuten. Kostenlos.
						</Text>
						{!ts ? (
							<Flex gap="2" align="center">
								<Spinner /> <Text size="2">Prüfe Tailscale …</Text>
							</Flex>
						) : (
							<>
								<Step done={ts.installed} active title="1. Tailscale auf dem PC installieren">
									<Button size="1" mt="1" onClick={() => window.amll.shell.openExternal("https://tailscale.com/download/windows")}>
										Tailscale für Windows herunterladen
									</Button>
								</Step>
								<Step done={!!ts.loggedIn} active={ts.installed} title="2. Am PC bei Tailscale anmelden">
									Tailscale-Symbol unten rechts in der Taskleiste anklicken → „Log in“ (z. B. mit Google oder Apple).
									{ts.backendState && ts.backendState !== "Running" ? ` Status: ${ts.backendState}` : ""}
								</Step>
								<Step done={!!ts.magicDNS && !!ts.https} active={!!ts.loggedIn} title="3. HTTPS einschalten (für Downloads und die Homescreen-App)">
									In der Tailscale-Verwaltung unter „DNS“: <b>MagicDNS</b> aktivieren und ganz unten bei <b>HTTPS Certificates</b> auf „Enable“
									klicken.
									<br />
									<Button size="1" mt="1" onClick={() => window.amll.shell.openExternal("https://login.tailscale.com/admin/dns")}>
										Tailscale-DNS-Einstellungen öffnen
									</Button>
								</Step>
								<Step done={!!ts.iphoneOnline} active={tsReady} title="4. Tailscale auf dem iPhone installieren und mit demselben Konto anmelden">
									<Button size="1" mt="1" onClick={() => window.amll.shell.openExternal("https://apps.apple.com/app/tailscale/id1470499037")}>
										Tailscale im App Store
									</Button>{" "}
									Danach in der Tailscale-App „Connect“ antippen. (Dieser Schritt wird abgehakt, sobald das iPhone verbunden ist.)
								</Step>
								<Step done={!!ts.serving} active={tsReady} title="5. Verse in Tailscale freigeben">
									<Button
										size="1"
										mt="1"
										disabled={serving}
										onClick={async () => {
											setServing(true);
											try {
												await window.amll.tailscale.serve(port);
												setTs(await window.amll.tailscale.status(port));
												toast.success("Verse ist jetzt über Tailscale erreichbar");
											} catch (e) {
												toast.error(String((e as Error).message ?? e));
											}
											setServing(false);
										}}
									>
										{serving ? <Spinner /> : null} Jetzt freigeben
									</Button>
								</Step>
							</>
						)}
					</Card>
					{ts?.serving && ts.url && <PairCard url={ts.url} />}
					{ts?.serving && (
						<Button
							mt="2"
							size="1"
							variant="ghost"
							color="gray"
							onClick={async () => {
								await window.amll.tailscale.unserve();
								setTs(await window.amll.tailscale.status(port));
							}}
						>
							Freigabe in Tailscale beenden
						</Button>
					)}
				</Group>
			)}

			{enabled && (
				<Group title={t("mobile.app", "Verse-App installieren")}>
					<AppInstallGroup url={ts?.serving ? ts.url : undefined} />
				</Group>
			)}

			{enabled && (
				<Group title={t("mobile.devices", "Geräte koppeln")}>
					<Row
						label="Code fürs iPhone"
						description="Falls die installierte App nach „Verbinden“ fragt: Code anzeigen und am iPhone eintippen (5 Minuten gültig)."
					>
						{pin && pinLeft > 0 ? (
							<Flex align="center" gap="3">
								<Text size="7" weight="bold" style={{ fontFamily: "monospace", letterSpacing: "0.15em" }}>
									{pin.code.slice(0, 3)} {pin.code.slice(3)}
								</Text>
								<Text size="1" color="gray">
									{Math.floor(pinLeft / 60)}:{String(pinLeft % 60).padStart(2, "0")}
								</Text>
							</Flex>
						) : (
							<Button variant="soft" onClick={() => window.amll.mobile.newPin().then(setPin)}>
								Code anzeigen
							</Button>
						)}
					</Row>
					<Row label="Alle Geräte abmelden" description="Erzeugt einen neuen geheimen Schlüssel. Alle iPhones müssen sich danach neu verbinden.">
						<Button
							variant="soft"
							color="red"
							onClick={() => {
								if (confirm("Alle verbundenen Geräte abmelden?")) {
									setToken(newToken());
									toast.success("Alle Geräte wurden abgemeldet");
								}
							}}
						>
							<ReloadIcon /> Abmelden
						</Button>
					</Row>
				</Group>
			)}

			{enabled && (
				<Group title={t("mobile.lan", "Heimnetz ohne Tailscale")}>
					<SwitchRow
						label="Auch im WLAN ohne Tailscale erreichbar"
						description="Web-App: zum Ausprobieren, nur zu Hause, nur Streaming. Verse-App: nimmt zu Hause automatisch diesen direkten Weg. Windows fragt beim ersten Mal nach der Firewall-Freigabe."
						configAtom={mobileLanAtom}
					/>
					{lan && status.lanAddresses[0] && (
						<PairCard url={`http://${status.lanAddresses[0]}:${port}`} allowApp={false} note="Nur im selben WLAN. Downloads gehen hier nicht." />
					)}
					<NumberRow label="Port" description="Nur ändern, wenn 47800 schon belegt ist." configAtom={mobilePortAtom} min={1024} max={65535} step={1} />
				</Group>
			)}
		</>
	);
};
