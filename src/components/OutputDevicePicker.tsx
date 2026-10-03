import { CheckIcon, SpeakerLoudIcon } from "@radix-ui/react-icons";
import { Flex, Text } from "@radix-ui/themes";
import { useAtom, useAtomValue } from "jotai";
import { type FC, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { audioOutputDeviceAtom, MusicContextMode, musicContextModeAtom } from "../states/appAtoms.ts";

/** Auswahl des Audio-Ausgabegeräts (über die AirPlay-Taste der Lyrics-Seite) */
export const OutputDevicePicker: FC<{ anchor: DOMRect; onClose: () => void }> = ({ anchor, onClose }) => {
	const { t } = useTranslation();
	const [device, setDevice] = useAtom(audioOutputDeviceAtom);
	const mode = useAtomValue(musicContextModeAtom);
	const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);

	useEffect(() => {
		const load = () =>
			navigator.mediaDevices
				.enumerateDevices()
				.then((d) => setDevices(d.filter((x) => x.kind === "audiooutput" && x.deviceId && x.deviceId !== "default" && x.deviceId !== "communications")));
		load();
		navigator.mediaDevices.addEventListener("devicechange", load);
		return () => navigator.mediaDevices.removeEventListener("devicechange", load);
	}, []);

	const width = 300;
	const left = Math.min(Math.max(12, anchor.left + anchor.width / 2 - 24), window.innerWidth - width - 12);
	const bottom = window.innerHeight - anchor.top + 10;

	const options = [{ id: "", label: t("page.settings.audio.defaultDevice", "Systemstandard") }, ...devices.map((d) => ({ id: d.deviceId, label: d.label || d.deviceId }))];

	return (
		<div className="queue-card lyric output-picker" style={{ left, right: "auto", bottom, width, height: "auto", maxHeight: "60vh" }}>
			<Flex align="center" gap="2" p="3" pb="2">
				<SpeakerLoudIcon />
				<Text weight="bold" size="3">
					{t("amll.outputPicker.title", "Audio-Ausgabe")}
				</Text>
			</Flex>
			{mode === MusicContextMode.WSProtocol && (
				<Text as="div" size="1" style={{ opacity: 0.7, padding: "0 12px 8px" }}>
					{t("amll.outputPicker.wsHint", "Im WS-Modus spielt der verbundene Player den Ton ab – die Auswahl gilt für die lokale Wiedergabe.")}
				</Text>
			)}
			<div className="queue-list" style={{ paddingBottom: 8 }}>
				{options.map((o) => (
					<div
						key={o.id || "default"}
						className="song-row"
						style={{ cursor: "pointer" }}
						onClick={() => {
							setDevice(o.id);
							toast.success(t("amll.outputPicker.switched", "Ausgabe: {{name}}", { name: o.label }), { toastId: "output-device" });
							onClose();
						}}
					>
						<div className="meta">
							<div className="song-name">{o.label}</div>
						</div>
						{device === o.id && <CheckIcon width={18} height={18} />}
					</div>
				))}
			</div>
		</div>
	);
};
