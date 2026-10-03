import { PlayIcon, ReloadIcon, TrackNextIcon } from "@radix-ui/react-icons";
import { Button, Flex, IconButton, Text, Tooltip } from "@radix-ui/themes";
import { useLiveQuery } from "dexie-react-hooks";
import { useAtom, useAtomValue } from "jotai";
import { type CSSProperties, type FC, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { db } from "../db.ts";
import { queueManager } from "../store.ts";
import { useBlobUrl } from "../utils/hooks.ts";
import { pickSongOfDay, reasonOf, songOfDayEnabledAtom, songOfDayPickAtom, todayKey } from "../utils/song-of-day.ts";
import { FavoriteButton } from "./Favorite.tsx";

/** „Song des Tages“ auf der Startseite: jeden Tag ein Song, den du lange nicht gehört hast */
export const SongOfTheDay: FC = () => {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const enabled = useAtomValue(songOfDayEnabledAtom);
	const [pick, setPick] = useAtom(songOfDayPickAtom);
	const today = todayKey();
	const valid = pick?.date === today;
	// undefined = lädt noch, null = Song existiert nicht mehr
	const song = useLiveQuery(
		() => (valid && pick ? db.songs.get(pick.songId).then((s) => s ?? null) : null),
		[valid, pick?.songId],
	);
	const songCount = useLiveQuery(() => db.songs.count(), []);
	const cover = useBlobUrl(song?.cover);
	const needsPick = enabled && !!songCount && (!valid || song === null);

	// Neuer Tag (oder der Song wurde gelöscht) → neu auswählen
	useEffect(() => {
		if (!needsPick) return;
		let cancelled = false;
		const rolls = valid && pick ? pick.rolls + 1 : 0;
		pickSongOfDay(today, rolls).then((s) => {
			if (!cancelled && s) setPick({ date: today, songId: s.id, rolls });
		});
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [needsPick, today]);

	if (!enabled || !song) return null;
	const { reason, days } = reasonOf(song);
	const reasonText = {
		never: t("songOfDay.never", "Hast du noch nie gehört"),
		favorite: t("songOfDay.favorite", "Ein Lieblingssong – seit {{days}} Tagen nicht gehört", { days }),
		forgotten: t("songOfDay.forgotten", "Seit {{days}} Tagen nicht gehört", { days }),
		random: t("songOfDay.random", "Zufällig aus deiner Bibliothek"),
	}[reason];

	const reroll = async () => {
		const rolls = (pick?.rolls ?? 0) + 1;
		const next = await pickSongOfDay(today, rolls, song.id);
		if (next) setPick({ date: today, songId: next.id, rolls });
	};

	return (
		<div className="song-of-day" style={cover ? ({ "--sod-cover": `url(${cover})` } as CSSProperties) : undefined}>
			<div className="song-of-day-bg" />
			<button type="button" className="song-of-day-cover" onClick={() => queueManager.playNow(song)} title={t("songOfDay.play", "Abspielen")}>
				{cover ? <img src={cover} alt="" /> : <div className="song-of-day-placeholder">♪</div>}
				<span className="song-of-day-play">
					<PlayIcon width={28} height={28} />
				</span>
			</button>
			<Flex direction="column" gap="1" style={{ minWidth: 0, flex: 1, position: "relative" }}>
				<Text size="1" weight="bold" className="song-of-day-label">
					{t("songOfDay.title", "Song des Tages")}
				</Text>
				<Text size="6" weight="bold" truncate style={{ cursor: "pointer" }} onClick={() => navigate(`/song/${song.id}`)}>
					{song.songName}
				</Text>
				<Text size="2" truncate className="song-of-day-sub">
					{song.songArtists}
					{song.songAlbum ? ` · ${song.songAlbum}` : ""}
				</Text>
				<Text size="1" className="song-of-day-sub">
					{reasonText}
				</Text>
				<Flex gap="2" mt="2" align="center" wrap="wrap">
					<Button onClick={() => queueManager.playNow(song)}>
						<PlayIcon />
						{t("songOfDay.play", "Abspielen")}
					</Button>
					<Button
						variant="soft"
						onClick={() => {
							queueManager.playNext(song);
							toast.success(t("songOfDay.queued", "Wird als Nächstes gespielt"), { autoClose: 1500 });
						}}
					>
						<TrackNextIcon />
						{t("songOfDay.next", "Als Nächstes")}
					</Button>
					<Tooltip content={t("songOfDay.reroll", "Anderer Vorschlag")}>
						<IconButton variant="soft" onClick={reroll}>
							<ReloadIcon />
						</IconButton>
					</Tooltip>
					<FavoriteButton songId={song.id} size={20} />
				</Flex>
			</Flex>
		</div>
	);
};
