export interface AudioQualityInfo {
	codec: string;
	codecProfile: string;
	container: string;
	sampleRate: number;
	bitsPerSample: number;
	channels: number;
	bitrate: number;
	lossless: boolean;
	sampleFormat: string;
}

export interface MusicMetadata {
	mtime: number;
	name: string;
	artist: string;
	album: string;
	duration: number;
	cover: Uint8Array | null;
	coverMime: string;
	lyric: string;
	lyricFormat: string;
	quality: AudioQualityInfo;
}

export interface AutoSyncWorkerStatus {
	/** stopped = nicht gestartet, starting = startet/richtet ein, ready = bereit, missing = uv fehlt, error = abgestürzt */
	state: "stopped" | "starting" | "ready" | "missing" | "error";
	/** gpu = Grafikkarten-Umgebung, uv = normale Umgebung */
	kind: "gpu" | "uv" | null;
	python: string | null;
	error: string | null;
	gpuEnv?: boolean;
}

/** Meldungen des Auto-Sync-Prozesses (siehe autosync/bridge.py) */
export type AutoSyncEvent =
	| { t: "status"; status: AutoSyncWorkerStatus }
	| { t: "ready"; python: string; gpuEnv: boolean }
	| { t: "warm" }
	| { t: "text"; s: string }
	| { t: "raw"; s: string }
	| { t: "prog"; stage: string; frac: number }
	| { t: "song"; n: number; total: number; name: string; file: string }
	| { t: "weights"; w: number[] }
	| { t: "done"; file: string; ttml: string; score: number | null; rows: number; seconds: number }
	| { t: "out"; dir: string }
	| { t: "end"; results: [string, string, number, number, number | null][]; total: number; cancelled: boolean }
	| { t: "gpu_done"; ok: boolean; msg: string }
	| { t: "models"; loaded: boolean; minutes?: number }
	| { t: "exit"; error: string | null };

export interface MobileServerStatus {
	running: boolean;
	clients: number;
	lanAddresses: string[];
}

export interface IosAppInfo {
	version: string;
	build: string;
	date: string;
	notes: string;
	size: number;
}

export interface TailscaleStatus {
	installed: boolean;
	running?: boolean;
	loggedIn?: boolean;
	backendState?: string;
	dnsName?: string;
	magicDNS?: boolean;
	https?: boolean;
	serving?: boolean;
	url?: string;
	peers?: { name: string; os: string; online: boolean }[];
	iphoneOnline?: boolean;
	error?: string;
}

export interface OnlineQuizTrack {
	id: string;
	title: string;
	artist: string;
	album: string;
	cover: string;
	preview: string;
	link: string;
	duration: number;
}

export interface TTMLSearchResult {
	file_path: string;
	title: string;
	artist: string;
	album: string;
	author: string;
	matched_line_preview: string[];
}

export interface TTMLSyncResult {
	status: "Skipped" | "Updated" | "Empty" | "Failed";
	count?: number;
	error?: string;
	strategy?: "full" | "incremental";
}

type Unlisten = () => void;

export interface DiscordStatus {
	connected: boolean;
	user: { name: string; id: string } | null;
	error?: string | null;
}

export interface AmllBridge {
	platform: string;
	getPathForFile(file: File): string;
	dialog: {
		openFiles(options?: {
			multiple?: boolean;
			title?: string;
			filters?: { name: string; extensions: string[] }[];
		}): Promise<string[]>;
		openFolder(title?: string): Promise<string | null>;
		saveFile(defaultName: string, data: Uint8Array): Promise<string | null>;
	};
	fs: {
		readText(path: string): Promise<string>;
		readBinary(path: string): Promise<Uint8Array>;
		exists(path: string): Promise<boolean>;
		writeBinary(path: string, data: Uint8Array): Promise<void>;
		list(dir: string): Promise<{ name: string; path: string; size: number; mtime: number }[]>;
		remove(path: string): Promise<void>;
	};
	music: {
		readMetadata(path: string): Promise<MusicMetadata>;
		scanFolder(path: string): Promise<{ path: string; mtime: number }[]>;
		onScanProgress(cb: (folder: string, count: number) => void): Unlisten;
		/** Ordner beobachten (ersetzt die bisherige Liste); gibt die Zahl der beobachteten Ordner zurück */
		watch(folders: string[]): Promise<number>;
		/** Neue/geänderte Audiodateien in einem beobachteten Ordner (erst nach einer Ruhepause) */
		onFolderChanged(cb: (folder: string) => void): Unlisten;
		transcode(path: string): Promise<string>;
		mediaUrl(path: string): string;
	};
	shell: {
		openPath(path: string): Promise<string>;
		showItem(path: string): Promise<void>;
		openExternal(url: string): Promise<void>;
	};
	app: {
		getVersion(): Promise<string>;
		getPath(name: "documents" | "userData" | "music" | "home"): Promise<string>;
		restart(): Promise<void>;
		/** Dateien, mit denen Verse gestartet wurde („Öffnen mit“) – nur einmal abrufbar */
		takeOpenFiles(): Promise<string[]>;
		onOpenFiles(cb: (files: string[]) => void): Unlisten;
	};
	system: {
		fileAssocStatus(): Promise<{ registered: boolean; current: boolean }>;
		setFileAssoc(enabled: boolean, labels?: { play?: string; typeName?: string }): Promise<{ registered: boolean; current: boolean }>;
		getAutostart(): Promise<{ enabled: boolean; minimized: boolean }>;
		setAutostart(opts: { enabled: boolean; minimized: boolean }): Promise<{ enabled: boolean; minimized: boolean }>;
		openDefaultApps(): Promise<void>;
	};
	/** Auto-Sync: Python-Arbeitsprozess für Wort-für-Wort-Lyrics */
	autosync: {
		call<T = unknown>(cmd: string, payload?: Record<string, unknown>): Promise<T>;
		status(): Promise<AutoSyncWorkerStatus>;
		ensure(): Promise<AutoSyncWorkerStatus>;
		restart(): Promise<AutoSyncWorkerStatus>;
		stop(): Promise<void>;
		logDir(): Promise<string>;
		/** Genauigkeits-Test: Kopie eines Songs im Verse-Ordner (Pfad bleibt je Song gleich) */
		accuracyCopy(src: string, id: string): Promise<string>;
		accuracyClear(): Promise<void>;
		onEvent(cb: (ev: AutoSyncEvent) => void): Unlisten;
	};
	mobile: {
		start(cfg: { port: number; lan: boolean; token: string }): Promise<MobileServerStatus>;
		stop(): Promise<MobileServerStatus>;
		status(): Promise<MobileServerStatus>;
		libraryChanged(): Promise<void>;
		newPin(): Promise<{ code: string; expires: number }>;
		/** Hinterlegte Verse-App fürs iPhone (für AltStore) */
		appInfo(): Promise<IosAppInfo | null>;
		importApp(filePath?: string): Promise<IosAppInfo | null>;
		onRequest(handler: (method: string, params: Record<string, unknown>) => Promise<unknown>): Unlisten;
	};
	tailscale: {
		status(port: number): Promise<TailscaleStatus>;
		serve(port: number): Promise<boolean>;
		unserve(): Promise<boolean>;
	};
	quiz: {
		tracks(source: { kind: "chart"; genre?: number } | { kind: "artist"; name: string; related?: boolean }): Promise<OnlineQuizTrack[]>;
	};
	shortcuts: {
		/** Registriert globale Tastenkürzel; liefert die IDs, die bereits belegt sind */
		setGlobal(list: { id: string; accel: string }[]): Promise<string[]>;
	};
	win: {
		minimize(): Promise<void>;
		toggleMaximize(): Promise<void>;
		close(): Promise<void>;
		isMaximized(): Promise<boolean>;
		onMaximized(cb: (v: boolean) => void): Unlisten;
		onFullscreen(cb: (v: boolean) => void): Unlisten;
		/** Drosselung im Hintergrund (an = spart Leistung, aus = exakte Timer während der Wiedergabe) */
		setBackgroundThrottling(enabled: boolean): Promise<void>;
		setAlwaysOnTop(v: boolean): Promise<void>;
		toggleFullscreen(): Promise<boolean>;
		isFullscreen(): Promise<boolean>;
		openDevTools(): Promise<void>;
		setThemeSource(src: "system" | "light" | "dark"): Promise<boolean>;
		shouldUseDark(): Promise<boolean>;
		onThemeChanged(cb: (dark: boolean) => void): Unlisten;
	};
	ws: {
		start(addr: string, token: string): Promise<void>;
		stop(): Promise<void>;
		broadcast(payload: unknown): Promise<void>;
		connections(): Promise<string[]>;
		onPayload(cb: (payload: any) => void): Unlisten;
		onConnected(cb: (addr: string) => void): Unlisten;
		onDisconnected(cb: (addr: string) => void): Unlisten;
		onError(cb: (msg: string) => void): Unlisten;
	};
	taskbar: {
		setEnabled(enabled: boolean, settings?: Record<string, string>): Promise<void>;
		setSettings(settings: Record<string, string>): Promise<void>;
		getSettings(): Promise<Record<string, any>>;
		sendState(state: unknown): void;
		onState(cb: (state: any) => void): Unlisten;
		onSettings(cb: (settings: any, systemDark: boolean) => void): Unlisten;
		requestState(): void;
		onRequestState(cb: () => void): Unlisten;
		openDevTools(): Promise<void>;
	};
	screenshot: {
		openWindow(): Promise<void>;
		capture(opts: {
			resize?: boolean;
			width?: number;
			height?: number;
			recover?: boolean;
		}): Promise<string>;
		getMainSize(): Promise<{ width: number; height: number }>;
	};
	ext: {
		dir(): Promise<string>;
		list(): Promise<{ fileName: string; scriptData: string; hash?: string; trusted?: boolean }[]>;
		checkTrust(fileName: string, hash: string): Promise<boolean>;
		install(files: string[]): Promise<void>;
		setEnabled(fileName: string, enabled: boolean): Promise<boolean>;
		remove(fileName: string): Promise<void>;
		openDir(): Promise<string>;
		createWindow(extId: string, windowId: string, options?: unknown): Promise<string>;
		windowOp(label: string, op: string, args?: unknown[]): Promise<boolean>;
		listWindows(prefix: string): Promise<string[]>;
	};
	ttmldb: {
		sync(): Promise<TTMLSyncResult>;
		search(filters: { field: string; keyword: string }[]): Promise<TTMLSearchResult[]>;
		get(file: string): Promise<string | null>;
		count(): Promise<number>;
		match(songs: { id: string; title: string; artist: string }[]): Promise<{ id: string; file: string; title: string; artist: string; author?: string }[]>;
	};
	cover: {
		url(query: { title: string; artist: string; album?: string }): Promise<string | null>;
		find(query: {
			title: string;
			artist: string;
			album?: string;
			allowArtist?: boolean;
			useItunes?: boolean;
			/** Künstlerbild aus 5–10 Bildern wählen (je `seed` ein anderes) */
			multiArtist?: boolean;
			seed?: string;
		}): Promise<{
			data: Uint8Array;
			mime: string;
			url: string;
			source: "deezer" | "itunes" | "artist";
			matched: { title?: string; artist?: string; album?: string };
			/** Anzahl Bilder des Künstlers (nur bei Künstlerbildern) */
			count?: number;
		} | null>;
	};
	discord: {
		configure(clientId: string): Promise<void>;
		setActivity(activity: unknown): Promise<void>;
		status(): Promise<DiscordStatus>;
		onStatus(cb: (status: DiscordStatus) => void): Unlisten;
	};
	onShortcut(cb: (id: string) => void): Unlisten;
}

declare global {
	interface Window {
		amll: AmllBridge;
	}
}
