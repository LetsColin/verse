import {
	fftDataAtom,
	isLyricPageOpenedAtom,
	lowFreqVolumeAtom,
} from "@applemusic-like-lyrics/react-full";
import { useAtomValue, useStore } from "jotai";
import { type FC, useEffect } from "react";
import { requestFrame } from "../utils/frame-limit.ts";

/** Berechnet aus den FFT-Daten den Tiefton-Pegel, der den Hintergrund pulsieren lässt */
export const FFTToLowPassContext: FC = () => {
	const store = useStore();
	const isLyricPageOpened = useAtomValue(isLyricPageOpenedAtom);

	useEffect(() => {
		if (!isLyricPageOpened) return;
		let curValue = 1;
		let lt = 0;
		const gradient: number[] = [];
		const toLevel = (a: number) => 0.5 * Math.log10(a / 255 + 1);
		const calc = (fft: number[]) => {
			const volume = (toLevel(fft[0] ?? 0) + toLevel(fft[1] ?? 0)) * 0.5;
			if (gradient.length < 10 && !gradient.includes(volume)) {
				gradient.push(volume);
				return 0;
			}
			gradient.shift();
			gradient.push(volume);
			const max = Math.max(...gradient) ** 2;
			const min = Math.min(...gradient);
			return max - min > 0.35 ? max : min * 0.25;
		};
		let stopped = false;
		const onFrame = (t: number) => {
			if (stopped) return;
			const delta = t - lt;
			const value = calc(store.get(fftDataAtom));
			const step = (value - curValue) * 0.003 * delta;
			curValue = curValue < value ? Math.min(value, curValue + step) : Math.max(value, curValue + step);
			if (Number.isNaN(curValue)) curValue = 1;
			// nur weitergeben, wenn sich sichtbar etwas ändert (sonst würde der Hintergrund jedes Bild neu gerendert)
			if (Math.abs(curValue - store.get(lowFreqVolumeAtom)) > 0.002) store.set(lowFreqVolumeAtom, curValue);
			lt = t;
			requestFrame(onFrame);
		};
		requestFrame(onFrame);
		return () => {
			stopped = true;
		};
	}, [store, isLyricPageOpened]);

	return null;
};
