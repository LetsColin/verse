import { musicIdAtom } from "@applemusic-like-lyrics/react-full";
import classNames from "classnames";
import { useLiveQuery } from "dexie-react-hooks";
import { useAtomValue } from "jotai";
import type { CSSProperties, FC, MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { db } from "../db.ts";

export async function toggleFavorite(songId: string, silent = false) {
	const song = await db.songs.get(songId);
	if (!song) return;
	const fav = !song.favoritedAt;
	await db.songs.update(songId, { favoritedAt: fav ? Date.now() : undefined });
	if (!silent) {
		toast(fav ? `❤ ${song.songName}` : `♡ ${song.songName}`, { toastId: "favorite", autoClose: 1500 });
	}
	return fav;
}

export function useIsFavorite(songId?: string) {
	return !!useLiveQuery(async () => (songId ? !!(await db.songs.get(songId))?.favoritedAt : false), [songId]);
}

export const HeartIcon: FC<{ filled: boolean; size?: number }> = ({ filled, size = 18 }) => (
	<svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
		<path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 8 3.3 4.5 6.9 4.5c2 0 3.6 1.1 5.1 3 1.5-1.9 3.1-3 5.1-3 3.6 0 5.5 3.5 4.2 6.8-1.8 4.6-9.3 9.2-9.3 9.2Z" />
	</svg>
);

/** Herz-Button zum Markieren als Lieblingssong */
export const FavoriteButton: FC<{
	songId?: string;
	size?: number;
	className?: string;
	style?: CSSProperties;
	/** nur sichtbar, wenn markiert oder beim Überfahren der Zeile */
	subtle?: boolean;
}> = ({ songId, size = 18, className, style, subtle }) => {
	const { t } = useTranslation();
	const fav = useIsFavorite(songId);
	if (!songId) return null;
	return (
		<button
			type="button"
			className={classNames("fav-btn", fav && "on", subtle && "subtle", className)}
			style={style}
			title={fav ? t("favorite.remove", "Aus Lieblingssongs entfernen") : t("favorite.add", "Zu Lieblingssongs hinzufügen")}
			onClick={(e: MouseEvent) => {
				e.stopPropagation();
				toggleFavorite(songId, true);
			}}
			onDoubleClick={(e) => e.stopPropagation()}
		>
			<HeartIcon filled={fav} size={size} />
		</button>
	);
};

/** Herz für den aktuellen Song – wird über einen Platzhalter neben „…“ in die Lyrics-Seite eingesetzt */
export const LyricPageFavorite: FC<{ variant?: "lyric" | "bar" }> = ({ variant = "lyric" }) => {
	const musicId = useAtomValue(musicIdAtom);
	const known = useLiveQuery(async () => (musicId ? !!(await db.songs.get(musicId)) : false), [musicId]);
	if (!known) return null;
	return <FavoriteButton songId={musicId} size={variant === "lyric" ? 20 : 18} className={variant === "lyric" ? "lyric" : undefined} />;
};
