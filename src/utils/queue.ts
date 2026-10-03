import {
	isShuffleActiveAtom,
	musicPlayingPositionAtom,
	RepeatMode,
	repeatModeAtom,
} from "@applemusic-like-lyrics/react-full";
import type { createStore } from "jotai";
import { audioEngine } from "../audio/engine.ts";
import { db, type Song } from "../db.ts";
import {
	queueCurrentIndexAtom,
	queuePlaylistAtom,
	queuePlaylistIdAtom,
} from "../states/appAtoms.ts";
import { findPlayerSource } from "../extensions/player-sources.ts";

type Store = ReturnType<typeof createStore>;

interface PersistedQueueState {
	songIds: string[];
	originalSongIds: string[];
	currentIndex: number;
	repeatMode: RepeatMode;
	shuffleActive: boolean;
	playlistId: number | null;
	position: number;
}

const STORAGE_KEY = "amll-clone.playQueue";

function shuffleArray<T>(arr: readonly T[]): T[] {
	const result = [...arr];
	for (let i = result.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[result[i], result[j]] = [result[j], result[i]];
	}
	return result;
}

export class PlayQueueManager extends EventTarget {
	private originalList: Song[] = [];
	private playList: Song[] = [];
	private currentIndex = -1;
	private repeatMode = RepeatMode.Off;
	private shuffleActive = false;
	private playlistId: number | null = null;

	constructor(private store: Store) {
		super();
	}

	private sync() {
		this.store.set(queuePlaylistAtom, [...this.playList]);
		this.store.set(queueCurrentIndexAtom, this.currentIndex);
		this.store.set(queuePlaylistIdAtom, this.playlistId);
		this.store.set(repeatModeAtom, this.repeatMode);
		this.store.set(isShuffleActiveAtom, this.shuffleActive);
		this.persist();
		this.updateUpcoming();
	}

	/** Index des Songs, der nach dem aktuellen automatisch folgt (-1 = keiner) */
	private peekNextIndex(): number {
		if (this.playList.length === 0 || this.currentIndex < 0) return -1;
		if (this.repeatMode === RepeatMode.One) return this.currentIndex;
		const next = this.currentIndex + 1;
		if (next < this.playList.length) return next;
		return this.repeatMode === RepeatMode.All ? 0 : -1;
	}

	/** Teilt der Engine den nächsten Song mit, damit sie ihn vorladen kann (nahtlos/Crossfade) */
	private updateUpcoming() {
		const current = this.playList[this.currentIndex];
		const idx = this.peekNextIndex();
		const next = this.playList[idx];
		if (!current || !next || findPlayerSource(current.id) || findPlayerSource(next.id)) {
			audioEngine.setUpcoming(null);
			return;
		}
		const sameAlbum =
			idx === this.currentIndex + 1 &&
			!!current.songAlbum &&
			current.songAlbum.trim().toLowerCase() === next.songAlbum.trim().toLowerCase();
		audioEngine.setUpcoming(next.filePath, sameAlbum);
	}

	/** Die Engine hat selbst zum vorgeladenen Song übergeblendet */
	onEngineAdvanced() {
		const idx = this.peekNextIndex();
		if (idx < 0) return;
		this.currentIndex = idx;
		this.sync();
		this.dispatchEvent(new CustomEvent("songchange", { detail: this.playList[idx] }));
		if (this.playlistId !== null) db.playlists.update(this.playlistId, { playTime: Date.now() });
	}

	private frozen = false;

	/** Nach dem Wiederherstellen eines Backups nichts mehr in localStorage schreiben */
	private lastPersisted = "";

	freeze() {
		this.frozen = true;
	}

	persist() {
		if (this.frozen) return;
		const state: PersistedQueueState = {
			songIds: this.playList.map((s) => s.id),
			originalSongIds: this.originalList.map((s) => s.id),
			currentIndex: this.currentIndex,
			repeatMode: this.repeatMode,
			shuffleActive: this.shuffleActive,
			playlistId: this.playlistId,
			position: this.store.get(musicPlayingPositionAtom) / 1000,
		};
		// Position auf ganze Sekunden runden und nur bei Änderungen schreiben (pausiert = gar nicht)
		state.position = Math.floor(state.position);
		const json = JSON.stringify(state);
		if (json === this.lastPersisted) return;
		this.lastPersisted = json;
		try {
			localStorage.setItem(STORAGE_KEY, json);
		} catch {}
	}

	private playSongAt(index: number, autoplay = true) {
		if (index < 0 || index >= this.playList.length) return;
		this.currentIndex = index;
		this.sync();
		const song = this.playList[index];
		this.dispatchEvent(new CustomEvent("songchange", { detail: song }));
		const source = findPlayerSource(song.id);
		if (source) {
			audioEngine.stop();
			source.dispatchEvent(new CustomEvent("play-song", { detail: { song, autoplay } }));
			return;
		}
		audioEngine.load(song.filePath, autoplay).then(() => this.updateUpcoming());
		if (this.playlistId !== null) {
			db.playlists.update(this.playlistId, { playTime: Date.now() });
		}
	}

	setQueue(songs: Song[], playlistId?: number, startIndex = 0) {
		if (songs.length === 0) return;
		this.originalList = [...songs];
		this.playlistId = playlistId ?? null;
		if (this.shuffleActive) {
			const first = songs[startIndex];
			const rest = shuffleArray(songs.filter((_, i) => i !== startIndex));
			this.playList = first ? [first, ...rest] : rest;
			this.playSongAt(0);
		} else {
			this.playList = [...songs];
			this.playSongAt(startIndex);
		}
	}

	/** Playlist in zufälliger Reihenfolge abspielen */
	setQueueShuffled(songs: Song[], playlistId?: number) {
		if (songs.length === 0) return;
		this.shuffleActive = true;
		this.originalList = [...songs];
		this.playlistId = playlistId ?? null;
		this.playList = shuffleArray(songs);
		this.playSongAt(0);
	}

	replaceQueueAndPlay(song: Song) {
		this.originalList = [song];
		this.playList = [song];
		this.playlistId = null;
		this.playSongAt(0);
	}

	addToQueue(song: Song) {
		if (this.originalList.some((s) => s.id === song.id)) return;
		this.originalList.push(song);
		if (this.shuffleActive) this.playList.splice(this.currentIndex + 1, 0, song);
		else this.playList.push(song);
		this.sync();
	}

	/** Song sofort abspielen; die restliche Warteschlange läuft danach weiter */
	playNow(song: Song) {
		if (this.playList.length === 0 || this.currentIndex < 0) {
			this.replaceQueueAndPlay(song);
			return;
		}
		if (this.playList[this.currentIndex]?.id === song.id) {
			this.playAt(this.currentIndex);
			return;
		}
		this.playNext(song);
		this.playAt(this.currentIndex + 1);
	}

	playNext(song: Song) {
		const existing = this.playList.findIndex((s) => s.id === song.id);
		if (existing >= 0) {
			this.playList.splice(existing, 1);
			if (existing < this.currentIndex) this.currentIndex--;
		} else {
			this.originalList.push(song);
		}
		this.playList.splice(this.currentIndex + 1, 0, song);
		this.sync();
	}

	playAt(index: number) {
		this.playSongAt(index);
	}

	advanceForUser() {
		if (this.playList.length === 0) return;
		this.playSongAt((this.currentIndex + 1) % this.playList.length);
	}

	retreatForUser() {
		if (this.playList.length === 0) return;
		// Wie bei üblichen Playern: nach 3 Sekunden springt "Zurück" an den Songanfang
		if (audioEngine.hasSource && audioEngine.position > 3) {
			audioEngine.seek(0);
			return;
		}
		this.playSongAt(this.currentIndex - 1 < 0 ? this.playList.length - 1 : this.currentIndex - 1);
	}

	advanceForAutoEnd() {
		if (this.playList.length === 0) return;
		if (this.repeatMode === RepeatMode.One) {
			this.playSongAt(this.currentIndex);
			return;
		}
		const next = this.currentIndex + 1;
		if (next >= this.playList.length) {
			if (this.repeatMode === RepeatMode.All) this.playSongAt(0);
			else audioEngine.pause();
			return;
		}
		this.playSongAt(next);
	}

	setRepeatMode(mode: RepeatMode) {
		this.repeatMode = mode;
		this.sync();
	}

	cycleRepeatMode() {
		this.setRepeatMode(
			this.repeatMode === RepeatMode.Off
				? RepeatMode.All
				: this.repeatMode === RepeatMode.All
					? RepeatMode.One
					: RepeatMode.Off,
		);
	}

	toggleShuffle() {
		const currentId = this.playList[this.currentIndex]?.id;
		this.shuffleActive = !this.shuffleActive;
		if (this.shuffleActive) {
			const current = this.playList[this.currentIndex];
			const rest = shuffleArray(this.originalList.filter((s) => s.id !== currentId));
			this.playList = current ? [current, ...rest] : rest;
			this.currentIndex = current ? 0 : this.currentIndex;
		} else {
			this.playList = [...this.originalList];
			if (currentId) this.currentIndex = Math.max(0, this.playList.findIndex((s) => s.id === currentId));
		}
		this.sync();
	}

	removeSong(songId: string) {
		const idx = this.playList.findIndex((s) => s.id === songId);
		if (idx === -1) return;
		this.originalList = this.originalList.filter((s) => s.id !== songId);
		this.playList.splice(idx, 1);
		if (idx < this.currentIndex) {
			this.currentIndex--;
		} else if (idx === this.currentIndex) {
			if (this.playList.length === 0) {
				this.currentIndex = -1;
				audioEngine.stop();
			} else {
				if (this.currentIndex >= this.playList.length) this.currentIndex = 0;
				this.playSongAt(this.currentIndex, !audioEngine.paused);
				return;
			}
		}
		this.sync();
	}

	/** Verschiebt einen Eintrag in der Warteschlange (Drag & Drop) */
	move(from: number, to: number) {
		if (from === to || from < 0 || to < 0 || from >= this.playList.length || to >= this.playList.length) return;
		const [item] = this.playList.splice(from, 1);
		this.playList.splice(to, 0, item);
		if (this.currentIndex === from) this.currentIndex = to;
		else if (from < this.currentIndex && to >= this.currentIndex) this.currentIndex--;
		else if (from > this.currentIndex && to <= this.currentIndex) this.currentIndex++;
		if (!this.shuffleActive) this.originalList = [...this.playList];
		this.sync();
	}

	clear() {
		this.originalList = [];
		this.playList = [];
		this.currentIndex = -1;
		this.playlistId = null;
		audioEngine.stop();
		this.sync();
	}

	/** Aktualisiert Song-Daten in der Warteschlange nach Bearbeitung */
	async refreshSongs() {
		const ids = [...new Set([...this.playList, ...this.originalList].map((s) => s.id))];
		const songs = await db.songs.bulkGet(ids);
		const map = new Map(songs.filter((s): s is Song => !!s).map((s) => [s.id, s]));
		this.playList = this.playList.map((s) => map.get(s.id) ?? s);
		this.originalList = this.originalList.map((s) => map.get(s.id) ?? s);
		this.store.set(queuePlaylistAtom, [...this.playList]);
	}

	async restore(): Promise<{ restored: boolean; position: number }> {
		let persisted: PersistedQueueState | null = null;
		try {
			persisted = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
		} catch {}
		if (!persisted || persisted.songIds.length === 0) return { restored: false, position: 0 };
		const ids = [...new Set([...persisted.songIds, ...persisted.originalSongIds])];
		const songs = await db.songs.bulkGet(ids);
		const map = new Map(songs.filter((s): s is Song => !!s).map((s) => [s.id, s]));
		this.playList = persisted.songIds.map((id) => map.get(id)).filter((s): s is Song => !!s);
		this.originalList = persisted.originalSongIds.map((id) => map.get(id)).filter((s): s is Song => !!s);
		if (this.originalList.length === 0) this.originalList = [...this.playList];
		if (this.playList.length === 0) return { restored: false, position: 0 };
		this.repeatMode = persisted.repeatMode;
		this.shuffleActive = persisted.shuffleActive;
		this.playlistId = persisted.playlistId;
		this.currentIndex = Math.max(0, Math.min(persisted.currentIndex, this.playList.length - 1));
		this.sync();
		return { restored: true, position: persisted.position ?? 0 };
	}

	getCurrentSong(): Song | null {
		return this.playList[this.currentIndex] ?? null;
	}

	getRepeatMode() {
		return this.repeatMode;
	}

	isShuffleActive() {
		return this.shuffleActive;
	}
}
