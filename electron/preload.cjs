// Sichere Brücke zwischen Renderer und Hauptprozess (window.amll)
const { contextBridge, ipcRenderer, webUtils } = require("electron");

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (callback) => {
	const listener = (_e, ...args) => callback(...args);
	ipcRenderer.on(channel, listener);
	return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld("amll", {
	platform: process.platform,
	getPathForFile: (file) => webUtils.getPathForFile(file),
	dialog: {
		openFiles: invoke("dialog:openFiles"),
		openFolder: invoke("dialog:openFolder"),
		saveFile: invoke("dialog:saveFile"),
	},
	fs: {
		readText: invoke("fs:readText"),
		readBinary: invoke("fs:readBinary"),
		exists: invoke("fs:exists"),
		writeBinary: invoke("fs:writeBinary"),
		list: invoke("fs:list"),
		remove: invoke("fs:remove"),
	},
	music: {
		readMetadata: invoke("music:readMetadata"),
		scanFolder: invoke("music:scanFolder"),
		onScanProgress: on("music:scanProgress"),
		watch: invoke("music:watch"),
		onFolderChanged: on("music:folderChanged"),
		transcode: invoke("music:transcode"),
		mediaUrl: (filePath) => `amll-media://local/?p=${encodeURIComponent(filePath)}`,
	},
	shell: {
		openPath: invoke("shell:openPath"),
		showItem: invoke("shell:showItem"),
		openExternal: invoke("shell:openExternal"),
	},
	app: {
		getVersion: invoke("app:getVersion"),
		getPath: invoke("app:getPath"),
		restart: invoke("app:restart"),
		takeOpenFiles: invoke("app:takeOpenFiles"),
		onOpenFiles: on("app:openFiles"),
	},
	system: {
		fileAssocStatus: invoke("system:fileAssocStatus"),
		setFileAssoc: invoke("system:setFileAssoc"),
		getAutostart: invoke("system:getAutostart"),
		setAutostart: invoke("system:setAutostart"),
		openDefaultApps: invoke("system:openDefaultApps"),
	},
	autosync: {
		call: invoke("autosync:call"),
		status: invoke("autosync:status"),
		ensure: invoke("autosync:ensure"),
		restart: invoke("autosync:restart"),
		stop: invoke("autosync:stop"),
		logDir: invoke("autosync:logDir"),
		accuracyCopy: invoke("autosync:accuracyCopy"),
		accuracyClear: invoke("autosync:accuracyClear"),
		onEvent: on("autosync:event"),
	},
	mobile: {
		start: invoke("mobile:start"),
		stop: invoke("mobile:stop"),
		status: invoke("mobile:status"),
		libraryChanged: invoke("mobile:libraryChanged"),
		newPin: invoke("mobile:newPin"),
		appInfo: invoke("mobile:appInfo"),
		importApp: invoke("mobile:importApp"),
		onRequest: (handler) => {
			const listener = async (_e, id, method, params) => {
				try {
					ipcRenderer.send("mobile:response", id, await handler(method, params), null);
				} catch (e) {
					ipcRenderer.send("mobile:response", id, null, String(e?.message || e));
				}
			};
			ipcRenderer.on("mobile:request", listener);
			return () => ipcRenderer.removeListener("mobile:request", listener);
		},
	},
	tailscale: {
		status: invoke("tailscale:status"),
		serve: invoke("tailscale:serve"),
		unserve: invoke("tailscale:unserve"),
	},
	quiz: {
		tracks: invoke("quiz:tracks"),
	},
	shortcuts: {
		setGlobal: invoke("shortcuts:setGlobal"),
	},
	win: {
		minimize: invoke("win:minimize"),
		toggleMaximize: invoke("win:toggleMaximize"),
		close: invoke("win:close"),
		isMaximized: invoke("win:isMaximized"),
		onMaximized: on("win:maximized"),
		onFullscreen: on("win:fullscreen"),
		setAlwaysOnTop: invoke("win:setAlwaysOnTop"),
		setBackgroundThrottling: invoke("win:setBackgroundThrottling"),
		toggleFullscreen: invoke("win:toggleFullscreen"),
		isFullscreen: invoke("win:isFullscreen"),
		openDevTools: invoke("win:openDevTools"),
		setThemeSource: invoke("win:setThemeSource"),
		shouldUseDark: invoke("win:shouldUseDark"),
		onThemeChanged: on("win:themeChanged"),
	},
	ws: {
		start: invoke("ws:start"),
		stop: invoke("ws:stop"),
		broadcast: invoke("ws:broadcast"),
		connections: invoke("ws:connections"),
		onPayload: on("ws:payload"),
		onConnected: on("ws:connected"),
		onDisconnected: on("ws:disconnected"),
		onError: on("ws:error"),
	},
	taskbar: {
		setEnabled: invoke("taskbar:setEnabled"),
		setSettings: invoke("taskbar:settings"),
		getSettings: invoke("taskbar:getSettings"),
		sendState: (state) => ipcRenderer.send("taskbar:state", state),
		onState: on("taskbar:state"),
		onSettings: on("taskbar:settings"),
		requestState: () => ipcRenderer.send("taskbar:requestState"),
		onRequestState: on("taskbar:requestState"),
		openDevTools: invoke("taskbar:openDevTools"),
	},
	screenshot: {
		openWindow: invoke("screenshot:openWindow"),
		capture: invoke("screenshot:capture"),
		getMainSize: invoke("screenshot:getMainSize"),
	},
	ext: {
		checkTrust: invoke("ext:checkTrust"),
		dir: invoke("ext:dir"),
		list: invoke("ext:list"),
		install: invoke("ext:install"),
		setEnabled: invoke("ext:setEnabled"),
		remove: invoke("ext:remove"),
		openDir: invoke("ext:openDir"),
		createWindow: invoke("extwin:create"),
		windowOp: invoke("extwin:op"),
		listWindows: invoke("extwin:list"),
	},
	ttmldb: {
		sync: invoke("ttmldb:sync"),
		search: invoke("ttmldb:search"),
		get: invoke("ttmldb:get"),
		count: invoke("ttmldb:count"),
		match: invoke("ttmldb:match"),
	},
	cover: {
		find: invoke("cover:find"),
		url: invoke("cover:url"),
	},
	discord: {
		configure: invoke("discord:configure"),
		setActivity: invoke("discord:setActivity"),
		status: invoke("discord:status"),
		onStatus: on("discord:status"),
	},
	onShortcut: on("shortcut"),
});
