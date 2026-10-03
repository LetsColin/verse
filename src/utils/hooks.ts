import { useEffect, useState } from "react";

/** Erzeugt eine Objekt-URL für einen Blob und gibt sie beim Unmount wieder frei */
export function useBlobUrl(blob?: Blob | null): string | undefined {
	const [url, setUrl] = useState<string>();
	useEffect(() => {
		if (!blob) {
			setUrl(undefined);
			return;
		}
		const u = URL.createObjectURL(blob);
		setUrl(u);
		return () => URL.revokeObjectURL(u);
	}, [blob]);
	return url;
}

export function formatDuration(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
	const s = Math.floor(seconds);
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = String(s % 60).padStart(2, "0");
	return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

export function errorMessage(e: unknown): string {
	if (e instanceof Error) return e.message;
	return String(e);
}
