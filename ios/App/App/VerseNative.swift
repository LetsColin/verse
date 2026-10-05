import AVFoundation
import AVKit
import Capacitor
import MediaPlayer
import UIKit

// Verse – nativer Teil der iPhone-App
// • Wiedergabe über AVQueuePlayer: der nächste Song liegt schon bereit → nahtlose Übergänge,
//   läuft im Hintergrund weiter, Sperrbildschirm/Kontrollzentrum/AirPlay
// • Überblenden: zwei Player („Decks“) – der nächste Song startet leise auf dem anderen Deck
// • Equalizer (VerseAudio.swift), Live-Aktivität und Siri (VerseLive.swift)
// • Dateien (Downloads, Cover, Lyrics) im App-Speicher – iOS räumt sie nicht von selbst weg

/// Startpunkt der WebView: meldet das Verse-Plugin an
class VerseViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(VerseNativePlugin())
    }
}

private func number(_ value: JSValue?) -> Double? {
    if let n = value as? NSNumber { return n.doubleValue }
    if let d = value as? Double { return d }
    if let i = value as? Int { return Double(i) }
    return nil
}

private struct QueueItem {
    let id: String
    let url: URL
    let title: String
    let artist: String
    let album: String
    let artwork: String
    let duration: Double
}

private final class VerseItem: AVPlayerItem {
    var queueIndex: Int
    let songId: String

    init(url: URL, index: Int, songId: String) {
        queueIndex = index
        self.songId = songId
        super.init(asset: AVURLAsset(url: url), automaticallyLoadedAssetKeys: ["playable", "duration"])
    }
}

private struct PlaySession {
    let id: String
    let start: Double
    var listened: Double
}

@objc(VerseNativePlugin)
public class VerseNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "VerseNativePlugin"
    public let jsName = "VerseNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setQueue", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "skipTo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "next", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "previous", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seek", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setRepeat", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takePlayLog", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showAirPlayPicker", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAirPlayButton", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getRoute", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "debugLive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareImage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPaths", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "download", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeText", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readText", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "usage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setEqualizer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCrossfade", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setLiveActivity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setLyrics", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takeCommands", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "autoSyncAnalyze", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "autoSyncCancel", returnType: CAPPluginReturnPromise),
    ]

    /// Zwei Player für Überblendungen; `player` ist immer der gerade aktive
    private let decks = [AVQueuePlayer(), AVQueuePlayer()]
    private var deckIndex = 0
    private var player: AVQueuePlayer { decks[deckIndex] }
    private var crossfadeSeconds: Double = 0
    private var fadingDeck: AVQueuePlayer?
    private var fadeStart: CFTimeInterval = 0
    private var fadeTimer: Timer?
    private var boundaryObserver: (deck: AVQueuePlayer, token: Any)?
    private let live = LiveActivityController()
    private var artworkTint = "#E93D82"
    private var items: [QueueItem] = []
    private var index = -1
    private var repeatMode = "off"
    private var wantsPlaying = false
    private var pendingSeek: Double?
    private var failures = 0
    private weak var lastItem: VerseItem?
    private var timeObserver: Any?
    private var observations: [NSKeyValueObservation] = []
    private var statusObservation: NSKeyValueObservation?
    private var session: PlaySession?
    private var lastTick = CACurrentMediaTime()
    private var artwork: (key: String, art: MPMediaItemArtwork)?
    private var routePicker: AVRoutePickerView?
    /// echter AirPlay-Knopf, unsichtbar über dem Knopf der Oberfläche
    private var airPlayButton: AVRoutePickerView?
    /// kleines Cover für die Live-Aktivität
    private var liveArt: (key: String, data: Data?)?

    private let downloads: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 900
        cfg.httpMaximumConnectionsPerHost = 4
        return URLSession(configuration: cfg)
    }()

    private let baseDir: URL = {
        let lib = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        var dir = lib.appendingPathComponent("Verse", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        return dir
    }()

    // MARK: - Start

    override public func load() {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, policy: .longFormAudio, options: [])
        for deck in decks {
            deck.automaticallyWaitsToMinimizeStalling = true
            observations.append(deck.observe(\.timeControlStatus, options: [.new]) { [weak self] p, _ in
                DispatchQueue.main.async {
                    guard let self = self, p === self.player else { return }
                    self.lastTick = CACurrentMediaTime()
                    self.emitState()
                    self.updateNowPlaying()
                }
            })
            observations.append(deck.observe(\.currentItem, options: [.new]) { [weak self] p, _ in
                DispatchQueue.main.async {
                    guard let self = self, p === self.player else { return }
                    self.currentItemChanged()
                }
            })
            _ = deck.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 1000), queue: .main) { [weak self, weak deck] _ in
                guard let self = self, deck === self.player else { return }
                self.tick()
            }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(commandArrived), name: VerseCommands.notification, object: nil)

        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(itemEnded(_:)), name: AVPlayerItem.didPlayToEndTimeNotification, object: nil)
        nc.addObserver(self, selector: #selector(itemFailed(_:)), name: AVPlayerItem.failedToPlayToEndTimeNotification, object: nil)
        nc.addObserver(self, selector: #selector(interrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(appWillResignActive), name: UIApplication.willResignActiveNotification, object: nil)
        nc.addObserver(self, selector: #selector(routeChanged(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
        nc.addObserver(self, selector: #selector(appWillTerminate), name: UIApplication.willTerminateNotification, object: nil)
        live.levelsProvider = { AudioMeter.shared.read() }

        setupRemoteCommands()
    }

    // MARK: - Warteschlange

    private func parseItem(_ obj: JSObject) -> QueueItem? {
        guard let id = obj["id"] as? String, let raw = obj["url"] as? String, let url = resolveUrl(raw) else { return nil }
        return QueueItem(
            id: id,
            url: url,
            title: obj["title"] as? String ?? "",
            artist: obj["artist"] as? String ?? "",
            album: obj["album"] as? String ?? "",
            artwork: obj["artwork"] as? String ?? "",
            duration: number(obj["duration"]) ?? 0
        )
    }

    private func resolveUrl(_ raw: String) -> URL? {
        if raw.hasPrefix("local:") { return file(String(raw.dropFirst(6))) }
        return URL(string: raw)
    }

    @objc func setQueue(_ call: CAPPluginCall) {
        let list = (call.getArray("items") ?? []).compactMap { $0 as? JSObject }.compactMap(parseItem)
        let idx = call.getInt("index") ?? 0
        let position = call.getDouble("position") ?? 0
        let autoplay = call.getBool("play") ?? false
        let keepCurrent = call.getBool("keepCurrent") ?? false
        DispatchQueue.main.async {
            guard idx >= 0, idx < list.count else {
                self.clear()
                call.resolve()
                return
            }
            // Gleicher Song läuft weiter (z. B. Zufall umgeschaltet, Song eingereiht) → nur das Danach neu aufbauen
            if keepCurrent, let cur = self.player.currentItem as? VerseItem, cur.songId == list[idx].id {
                self.items = list
                self.index = idx
                cur.queueIndex = idx
                for it in self.player.items() where it !== cur { self.player.remove(it) }
                self.enqueueNext()
                self.updateNowPlaying()
                call.resolve()
                return
            }
            self.items = list
            self.start(at: idx, position: position, play: autoplay)
            call.resolve()
        }
    }

    private func clear() {
        finishSession()
        cancelFade()
        removeBoundary()
        for deck in decks { deck.removeAllItems() }
        live.end()
        items = []
        index = -1
        wantsPlaying = false
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    private func makeItem(_ i: Int) -> VerseItem {
        let item = VerseItem(url: items[i].url, index: i, songId: items[i].id)
        EqualizerTap.attach(to: item)
        return item
    }

    private func nextIndex(after i: Int) -> Int? {
        if i + 1 < items.count { return i + 1 }
        if repeatMode == "all" && !items.isEmpty { return 0 }
        return nil
    }

    private func start(at i: Int, position: Double, play: Bool) {
        guard i >= 0, i < items.count else { return }
        finishSession()
        cancelFade()
        removeBoundary()
        for deck in decks where deck !== player { deck.removeAllItems() }
        player.volume = 1
        player.removeAllItems()
        index = i
        pendingSeek = position > 0.5 ? position : nil
        player.insert(makeItem(i), after: nil)
        currentItemChanged()
        if play { doPlay() } else {
            wantsPlaying = false
            player.pause()
        }
        emitState()
    }

    /// Den Song danach schon laden (für nahtlose Übergänge)
    private func enqueueNext() {
        if repeatMode == "one" {
            player.actionAtItemEnd = .none
            return
        }
        player.actionAtItemEnd = .advance
        // Überblenden: der nächste Song startet später auf dem anderen Deck
        if crossfadeSeconds > 0 {
            scheduleFade()
            return
        }
        guard let cur = player.currentItem as? VerseItem, player.items().count < 2, let n = nextIndex(after: cur.queueIndex) else { return }
        player.insert(makeItem(n), after: cur)
    }

    private func currentItemChanged() {
        let cur = player.currentItem as? VerseItem
        if cur === lastItem { return }
        lastItem = cur
        statusObservation = nil
        finishSession()
        guard let cur = cur else {
            // Überblenden war eingestellt, kam aber nicht zum Zug (z. B. ans Ende gespult) → normal weiter
            if crossfadeSeconds > 0, wantsPlaying, index >= 0, let n = nextIndex(after: index) {
                start(at: n, position: 0, play: true)
                return
            }
            // Ende der Warteschlange
            wantsPlaying = false
            notify("ended", ["index": index])
            emitState()
            updateNowPlaying()
            return
        }
        index = cur.queueIndex
        statusObservation = cur.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
            DispatchQueue.main.async { self?.itemStatusChanged(item) }
        }
        enqueueNext()
        notify("trackChange", ["index": index, "id": cur.songId])
        updateNowPlaying()
        emitState()
    }

    private func itemStatusChanged(_ item: AVPlayerItem) {
        guard item === player.currentItem else { return }
        switch item.status {
        case .readyToPlay:
            failures = 0
            if let seek = pendingSeek {
                pendingSeek = nil
                player.seek(to: CMTime(seconds: seek, preferredTimescale: 1000)) { [weak self] _ in
                    DispatchQueue.main.async {
                        self?.emitState()
                        self?.updateNowPlaying()
                    }
                }
            }
            updateNowPlaying()
            emitState()
            if crossfadeSeconds > 0 { scheduleFade() }
        case .failed:
            handleFailure(item)
        default:
            break
        }
    }

    private func handleFailure(_ item: AVPlayerItem) {
        guard let cur = item as? VerseItem, cur === player.currentItem else { return }
        notify("error", ["index": cur.queueIndex, "id": cur.songId, "message": item.error?.localizedDescription ?? ""])
        failures += 1
        // Nicht abspielbar (z. B. offline und nicht geladen) → nächsten versuchen
        if failures < 5, let n = nextIndex(after: cur.queueIndex), n != cur.queueIndex {
            start(at: n, position: 0, play: wantsPlaying)
        } else {
            wantsPlaying = false
            player.pause()
            emitState()
        }
    }

    @objc private func itemEnded(_ note: Notification) {
        DispatchQueue.main.async {
            guard let item = note.object as? AVPlayerItem, item === self.player.currentItem else { return }
            if self.repeatMode == "one" {
                self.finishSession()
                self.player.seek(to: .zero) { [weak self] _ in
                    DispatchQueue.main.async { self?.player.play() }
                }
            }
        }
    }

    @objc private func itemFailed(_ note: Notification) {
        DispatchQueue.main.async {
            guard let item = note.object as? AVPlayerItem else { return }
            self.handleFailure(item)
        }
    }

    // MARK: - Steuerung

    private func doPlay() {
        try? AVAudioSession.sharedInstance().setActive(true)
        wantsPlaying = true
        if player.currentItem == nil, index >= 0, index < items.count {
            start(at: index, position: 0, play: true)
            return
        }
        player.play()
    }

    private func doPause() {
        wantsPlaying = false
        cancelFade()
        player.pause()
    }

    private func skipForward() {
        guard index >= 0 else { return }
        cancelFade()
        if player.items().count > 1 {
            wantsPlaying = true
            player.advanceToNextItem()
            doPlay()
        } else if let n = nextIndex(after: index) {
            start(at: n, position: 0, play: true)
        }
    }

    private func skipBack() {
        guard index >= 0 else { return }
        if currentSeconds() > 4 {
            seekTo(0)
        } else if index > 0 {
            start(at: index - 1, position: 0, play: true)
        } else if repeatMode == "all" && !items.isEmpty {
            start(at: items.count - 1, position: 0, play: true)
        } else {
            seekTo(0)
        }
    }

    private func seekTo(_ seconds: Double) {
        cancelFade()
        player.seek(to: CMTime(seconds: max(0, seconds), preferredTimescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            DispatchQueue.main.async {
                self?.emitState()
                self?.updateNowPlaying()
                if (self?.crossfadeSeconds ?? 0) > 0 { self?.scheduleFade() }
            }
        }
    }

    // MARK: - Überblenden

    private func removeBoundary() {
        if let b = boundaryObserver { b.deck.removeTimeObserver(b.token) }
        boundaryObserver = nil
    }

    /// Zeitpunkt vormerken, an dem der nächste Song einsetzen soll
    private func scheduleFade() {
        removeBoundary()
        guard crossfadeSeconds > 0, repeatMode != "one", fadingDeck == nil,
              let cur = player.currentItem as? VerseItem, nextIndex(after: cur.queueIndex) != nil else { return }
        let duration = currentDuration()
        guard duration > crossfadeSeconds * 2 + 2 else { return }
        let at = duration - crossfadeSeconds
        guard currentSeconds() < at - 0.3 else { return }
        let deck = player
        let token = deck.addBoundaryTimeObserver(forTimes: [NSValue(time: CMTime(seconds: at, preferredTimescale: 1000))], queue: .main) { [weak self] in
            self?.beginFade()
        }
        boundaryObserver = (deck, token)
    }

    private func beginFade() {
        removeBoundary()
        guard crossfadeSeconds > 0, fadingDeck == nil, wantsPlaying, let n = nextIndex(after: index) else { return }
        let old = player
        deckIndex = 1 - deckIndex
        let fresh = player
        fresh.removeAllItems()
        fresh.volume = 0
        fresh.actionAtItemEnd = .advance
        fresh.insert(makeItem(n), after: nil)
        fresh.play()
        fadingDeck = old
        fadeStart = CACurrentMediaTime()
        fadeTimer?.invalidate()
        let timer = Timer(timeInterval: 1.0 / 30, repeats: true) { [weak self] _ in self?.fadeStep() }
        RunLoop.main.add(timer, forMode: .common)
        fadeTimer = timer
        currentItemChanged()
    }

    private func fadeStep() {
        guard let old = fadingDeck else {
            fadeTimer?.invalidate()
            return
        }
        let p = min(1, (CACurrentMediaTime() - fadeStart) / max(0.5, crossfadeSeconds))
        // gleich laute Summe (sin/cos), damit es in der Mitte nicht leiser wird
        player.volume = Float(sin(p * Double.pi / 2))
        old.volume = Float(cos(p * Double.pi / 2))
        if p >= 1 { finishFade() }
    }

    private func finishFade() {
        fadeTimer?.invalidate()
        fadeTimer = nil
        if let old = fadingDeck {
            old.pause()
            old.removeAllItems()
            old.volume = 1
        }
        fadingDeck = nil
        player.volume = 1
    }

    /// Laufende Überblendung sofort beenden (Spulen, Pause, Songwechsel)
    private func cancelFade() {
        if fadingDeck != nil { finishFade() }
    }

    @objc func setCrossfade(_ call: CAPPluginCall) {
        let seconds = max(0, min(12, call.getDouble("seconds") ?? 0))
        DispatchQueue.main.async {
            self.crossfadeSeconds = seconds
            self.cancelFade()
            self.removeBoundary()
            if let cur = self.player.currentItem {
                for it in self.player.items() where it !== cur { self.player.remove(it) }
            }
            self.enqueueNext()
            call.resolve()
        }
    }

    // MARK: - Equalizer, Live-Aktivität, Siri

    @objc func setEqualizer(_ call: CAPPluginCall) {
        let gains = (call.getArray("gains") ?? []).compactMap { number($0) }
        EqualizerSettings.shared.update(enabled: call.getBool("enabled") ?? false, preamp: call.getDouble("preamp") ?? 0, gains: gains)
        call.resolve()
    }

    @objc func setLiveActivity(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? true
        let lyrics = call.getBool("lyrics") ?? true
        let levels = call.getBool("levels") ?? true
        DispatchQueue.main.async {
            self.live.enabled = enabled
            self.live.showLyrics = lyrics
            self.live.animateLevels = levels
            if enabled { self.updateLive() } else { self.live.end() }
            call.resolve()
        }
    }

    @objc func setLyrics(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        let lines: [(Double, String)] = (call.getArray("lines") ?? []).compactMap { v in
            guard let o = v as? JSObject, let t = number(o["t"]), let text = o["text"] as? String else { return nil }
            return (t, text)
        }
        DispatchQueue.main.async {
            self.live.setLyrics(id: id, lines: lines)
            self.updateLive()
            call.resolve()
        }
    }

    private func updateLive() {
        guard index >= 0, index < items.count, let cur = player.currentItem as? VerseItem else {
            live.end()
            return
        }
        let q = items[index]
        let art = liveArt?.key == q.artwork ? liveArt?.data : nil
        live.update(
            songId: cur.songId, title: q.title, artist: q.artist,
            playing: player.timeControlStatus != .paused, elapsed: currentSeconds(), duration: currentDuration(), tint: artworkTint, art: art
        )
    }

    @objc private func commandArrived() {
        let list = VerseCommands.take()
        guard !list.isEmpty else { return }
        // Die Oberfläche holt sie mit takeCommands ab; ist sie schon bereit, gleich melden
        pendingCommands.append(contentsOf: list)
        notifyListeners("command", data: [:])
    }

    private var pendingCommands: [[String: String]] = []

    @objc func takeCommands(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.pendingCommands.append(contentsOf: VerseCommands.take())
            let list: JSArray = self.pendingCommands.map { c in
                var o = JSObject()
                for (k, v) in c { o[k] = v }
                return o
            }
            self.pendingCommands = []
            call.resolve(["commands": list])
        }
    }

    @objc func skipTo(_ call: CAPPluginCall) {
        let i = call.getInt("index") ?? 0
        let play = call.getBool("play") ?? true
        DispatchQueue.main.async {
            self.start(at: i, position: 0, play: play)
            call.resolve()
        }
    }

    @objc func next(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.skipForward()
            call.resolve()
        }
    }

    @objc func previous(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.skipBack()
            call.resolve()
        }
    }

    @objc func play(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.doPlay()
            call.resolve()
        }
    }

    @objc func pause(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.doPause()
            call.resolve()
        }
    }

    @objc func seek(_ call: CAPPluginCall) {
        let pos = call.getDouble("position") ?? 0
        DispatchQueue.main.async {
            self.seekTo(pos)
            call.resolve()
        }
    }

    @objc func setRepeat(_ call: CAPPluginCall) {
        let mode = call.getString("mode") ?? "off"
        DispatchQueue.main.async {
            self.repeatMode = mode
            if let cur = self.player.currentItem {
                for it in self.player.items() where it !== cur { self.player.remove(it) }
            }
            self.enqueueNext()
            call.resolve()
        }
    }

    @objc func getState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var state = self.stateObject()
            state["queueLength"] = self.items.count
            call.resolve(state)
        }
    }

    // MARK: - Zustand an die Oberfläche

    private func currentSeconds() -> Double {
        let t = player.currentTime().seconds
        return t.isFinite ? max(0, t) : 0
    }

    private func currentDuration() -> Double {
        if let d = player.currentItem?.duration.seconds, d.isFinite, d > 0 { return d }
        if index >= 0, index < items.count { return items[index].duration }
        return 0
    }

    private func stateObject() -> JSObject {
        let cur = player.currentItem as? VerseItem
        return [
            "playing": player.timeControlStatus != .paused,
            "buffering": player.timeControlStatus == .waitingToPlayAtSpecifiedRate,
            "position": currentSeconds(),
            "duration": currentDuration(),
            "index": cur?.queueIndex ?? index,
            "id": cur?.songId ?? "",
        ]
    }

    private func emitState() {
        notify("state", stateObject())
    }

    /// Nur an die Oberfläche melden, wenn sie sichtbar ist – im Hintergrund holt sie sich den Zustand beim Zurückkehren
    private func notify(_ event: String, _ data: JSObject) {
        guard UIApplication.shared.applicationState == .active else { return }
        notifyListeners(event, data: data)
    }

    @objc private func appWillResignActive() {
        // Position fürs Kontrollzentrum aktuell halten
        updateNowPlaying()
    }

    // MARK: - Hörstatistik (wird beim Öffnen der App an den PC übertragen)

    private func tick() {
        let now = CACurrentMediaTime()
        let delta = min(5, now - lastTick)
        lastTick = now
        guard player.timeControlStatus == .playing, let cur = player.currentItem as? VerseItem else { return }
        if session?.id != cur.songId {
            finishSession()
            session = PlaySession(id: cur.songId, start: Date().timeIntervalSince1970 * 1000, listened: 0)
        }
        session?.listened += delta
        if UIApplication.shared.applicationState == .active { emitState() }
    }

    private func finishSession() {
        guard let s = session else { return }
        session = nil
        guard s.listened >= 10 else { return }
        var log = UserDefaults.standard.array(forKey: "verse.playLog") as? [[String: Any]] ?? []
        log.append(["songId": s.id, "time": s.start, "listened": s.listened.rounded()])
        if log.count > 5000 { log.removeFirst(log.count - 5000) }
        UserDefaults.standard.set(log, forKey: "verse.playLog")
    }

    @objc func takePlayLog(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let log = UserDefaults.standard.array(forKey: "verse.playLog") as? [[String: Any]] ?? []
            UserDefaults.standard.removeObject(forKey: "verse.playLog")
            let entries: JSArray = log.map { e in
                [
                    "songId": e["songId"] as? String ?? "",
                    "time": (e["time"] as? NSNumber)?.doubleValue ?? 0,
                    "listened": (e["listened"] as? NSNumber)?.doubleValue ?? 0,
                ] as JSObject
            }
            call.resolve(["entries": entries])
        }
    }

    // MARK: - Sperrbildschirm / Kontrollzentrum

    private func setupRemoteCommands() {
        let rc = MPRemoteCommandCenter.shared()
        rc.playCommand.addTarget { [weak self] _ in
            self?.doPlay()
            return .success
        }
        rc.pauseCommand.addTarget { [weak self] _ in
            self?.doPause()
            return .success
        }
        rc.togglePlayPauseCommand.addTarget { [weak self] _ in
            guard let self = self else { return .commandFailed }
            if self.player.timeControlStatus == .paused { self.doPlay() } else { self.doPause() }
            return .success
        }
        rc.nextTrackCommand.addTarget { [weak self] _ in
            self?.skipForward()
            return .success
        }
        rc.previousTrackCommand.addTarget { [weak self] _ in
            self?.skipBack()
            return .success
        }
        rc.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let e = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            self?.seekTo(e.positionTime)
            return .success
        }
        rc.skipForwardCommand.isEnabled = false
        rc.skipBackwardCommand.isEnabled = false
    }

    private func updateNowPlaying() {
        guard index >= 0, index < items.count, player.currentItem != nil else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            live.end()
            return
        }
        defer { updateLive() }
        let q = items[index]
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: q.title,
            MPMediaItemPropertyArtist: q.artist,
            MPMediaItemPropertyAlbumTitle: q.album,
            MPMediaItemPropertyPlaybackDuration: currentDuration(),
            MPNowPlayingInfoPropertyElapsedPlaybackTime: currentSeconds(),
            MPNowPlayingInfoPropertyPlaybackRate: player.timeControlStatus == .playing ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
        ]
        if let art = artwork, art.key == q.artwork {
            info[MPMediaItemPropertyArtwork] = art.art
        } else if !q.artwork.isEmpty {
            loadArtwork(q.artwork)
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func loadArtwork(_ key: String) {
        guard let url = resolveUrl(key) else { return }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard let data = try? Data(contentsOf: url), let image = UIImage(data: data) else { return }
            let art = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
            let tint = averageColorHex(of: image)
            let thumb = liveThumbnail(of: image)
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.artwork = (key, art)
                self.artworkTint = tint
                self.liveArt = (key, thumb)
                if self.index >= 0, self.index < self.items.count, self.items[self.index].artwork == key { self.updateNowPlaying() }
            }
        }
    }

    @objc private func interrupted(_ note: Notification) {
        guard let info = note.userInfo,
              let raw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        DispatchQueue.main.async {
            if type == .ended, self.wantsPlaying,
               let opts = info[AVAudioSessionInterruptionOptionKey] as? UInt,
               AVAudioSession.InterruptionOptions(rawValue: opts).contains(.shouldResume) {
                self.doPlay()
            }
            self.emitState()
        }
    }

    // MARK: - AirPlay

    @objc func showAirPlayPicker(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let view = self.bridge?.viewController?.view else {
                call.resolve()
                return
            }
            let picker = self.routePicker ?? AVRoutePickerView(frame: CGRect(x: view.bounds.midX, y: view.bounds.maxY - 80, width: 1, height: 1))
            picker.alpha = 0.02
            if picker.superview == nil { view.addSubview(picker) }
            self.routePicker = picker
            func press(_ v: UIView) -> Bool {
                if let b = v as? UIButton {
                    b.sendActions(for: .touchUpInside)
                    return true
                }
                return v.subviews.contains { press($0) }
            }
            _ = press(picker)
            call.resolve()
        }
    }

    /// Der echte AirPlay-Knopf von iOS liegt durchsichtig genau über dem Knopf im Player:
    /// Tippen öffnet die Ausgabeauswahl direkt am Knopf – wie in Apple Music.
    @objc func setAirPlayButton(_ call: CAPPluginCall) {
        let visible = call.getBool("visible") ?? false
        let frame = CGRect(
            x: call.getDouble("x") ?? 0, y: call.getDouble("y") ?? 0,
            width: call.getDouble("width") ?? 44, height: call.getDouble("height") ?? 44
        )
        DispatchQueue.main.async {
            guard visible, frame.width > 0, let host = self.bridge?.viewController?.view else {
                self.airPlayButton?.isHidden = true
                call.resolve()
                return
            }
            let picker = self.airPlayButton ?? {
                let p = AVRoutePickerView()
                p.tintColor = .clear
                p.activeTintColor = .clear
                p.backgroundColor = .clear
                p.prioritizesVideoDevices = false
                return p
            }()
            self.airPlayButton = picker
            if picker.superview !== host { host.addSubview(picker) }
            picker.frame = frame
            picker.isHidden = false
            host.bringSubviewToFront(picker)
            call.resolve()
        }
    }

    // MARK: - Teilen

    /// Bild (z. B. Rückblick) über das iOS-Teilen-Menü teilen
    @objc func shareImage(_ call: CAPPluginCall) {
        guard let b64 = call.getString("data"), let data = Data(base64Encoded: b64) else {
            call.reject("Kein Bild")
            return
        }
        let name = (call.getString("name") ?? "Verse.png").replacingOccurrences(of: "/", with: "-")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do { try data.write(to: url, options: .atomic) } catch {
            call.reject("Bild konnte nicht gespeichert werden")
            return
        }
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else {
                call.reject("Keine Ansicht")
                return
            }
            let items: [Any] = [UIImage(data: data) ?? url]
            let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
            if let pop = sheet.popoverPresentationController {
                pop.sourceView = vc.view
                pop.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.maxY - 80, width: 1, height: 1)
            }
            sheet.completionWithItemsHandler = { _, _, _, _ in
                try? FileManager.default.removeItem(at: url)
                call.resolve()
            }
            vc.present(sheet, animated: true)
        }
    }

    // MARK: - Tonausgabe

    private func routeInfo() -> [String: Any] {
        guard let out = AVAudioSession.sharedInstance().currentRoute.outputs.first else {
            return ["name": "iPhone", "kind": "speaker"]
        }
        let kind: String
        switch out.portType {
        case .builtInSpeaker, .builtInReceiver: kind = "speaker"
        case .headphones, .usbAudio: kind = "headphones"
        case .bluetoothA2DP, .bluetoothLE, .bluetoothHFP: kind = "bluetooth"
        case .airPlay: kind = "airplay"
        case .carAudio: kind = "car"
        default: kind = "other"
        }
        return ["name": kind == "speaker" ? "iPhone" : out.portName, "kind": kind]
    }

    /// Für den Selbsttest: misst der Audio-Tap, was kommt in der Live-Aktivität an?
    @objc func debugLive(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var info = self.live.debugInfo()
            info["meterFrames"] = AudioMeter.shared.totalFrames
            info["meterLevels"] = AudioMeter.shared.lastLevels
            info["freshLevels"] = AudioMeter.shared.read()
            info["hasArt"] = self.liveArt?.data != nil
            call.resolve(info)
        }
    }

    @objc func getRoute(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.routeInfo()) }
    }

    @objc private func appWillTerminate() {
        live.endNow()
    }

    @objc private func routeChanged(_ note: Notification) {
        DispatchQueue.main.async { self.notifyListeners("route", data: self.routeInfo()) }
    }

    // MARK: - Dateien

    private func file(_ rel: String) -> URL? {
        let parts = rel.split(separator: "/").map(String.init)
        guard !parts.isEmpty, !parts.contains(".."), !parts.contains(".") else { return nil }
        return parts.reduce(baseDir) { $0.appendingPathComponent($1) }
    }

    private static let extensions: [String: String] = [
        "audio/mpeg": "mp3", "audio/mp3": "mp3",
        "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/m4a": "m4a",
        "audio/aac": "aac", "audio/flac": "flac", "audio/x-flac": "flac",
        "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav",
        "audio/aiff": "aif", "audio/x-aiff": "aif",
        "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
    ]

    @objc func getPaths(_ call: CAPPluginCall) {
        var result: JSObject = ["base": baseDir.path]
        // Nur für den automatischen Test (Simulator-Start mit -VerseCIServer <Adresse> -VerseCIToken <Schlüssel>)
        if let server = UserDefaults.standard.string(forKey: "VerseCIServer") {
            result["ciServer"] = server
            result["ciToken"] = UserDefaults.standard.string(forKey: "VerseCIToken") ?? ""
        }
        call.resolve(result)
    }

    @objc func download(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw), let rel = call.getString("path"), file(rel) != nil else {
            call.reject("Ungültige Angaben")
            return
        }
        let fallbackExt = call.getString("ext")
        let task = downloads.downloadTask(with: url) { [weak self] tmp, response, error in
            guard let self = self else { return }
            if let error = error {
                call.reject(error.localizedDescription)
                return
            }
            guard let http = response as? HTTPURLResponse, let tmp = tmp else {
                call.reject("Keine Antwort")
                return
            }
            guard (200..<300).contains(http.statusCode) else {
                call.reject("HTTP \(http.statusCode)")
                return
            }
            var target = rel
            if let fallbackExt = fallbackExt {
                let ext = VerseNativePlugin.extensions[(http.mimeType ?? "").lowercased()] ?? fallbackExt
                target += "." + ext
            }
            guard let dest = self.file(target) else {
                call.reject("Ungültiger Pfad")
                return
            }
            do {
                let fm = FileManager.default
                try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
                if fm.fileExists(atPath: dest.path) { try fm.removeItem(at: dest) }
                try fm.moveItem(at: tmp, to: dest)
                let size = (try? fm.attributesOfItem(atPath: dest.path)[.size] as? NSNumber)?.doubleValue ?? 0
                call.resolve(["path": target, "size": size])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
        task.resume()
    }

    @objc func list(_ call: CAPPluginCall) {
        let rel = call.getString("dir") ?? ""
        DispatchQueue.global(qos: .utility).async {
            guard let dir = self.file(rel),
                  let names = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.fileSizeKey]) else {
                call.resolve(["files": JSArray()])
                return
            }
            let files: JSArray = names.map { url in
                let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
                return ["name": url.lastPathComponent, "size": size] as JSObject
            }
            call.resolve(["files": files])
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let rel = call.getString("path"), let url = file(rel) else {
            call.resolve()
            return
        }
        try? FileManager.default.removeItem(at: url)
        call.resolve()
    }

    @objc func writeText(_ call: CAPPluginCall) {
        guard let rel = call.getString("path"), let url = file(rel), let text = call.getString("text") else {
            call.reject("Ungültige Angaben")
            return
        }
        DispatchQueue.global(qos: .utility).async {
            do {
                try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                try text.write(to: url, atomically: true, encoding: .utf8)
                call.resolve()
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func readText(_ call: CAPPluginCall) {
        guard let rel = call.getString("path"), let url = file(rel) else {
            call.resolve([:])
            return
        }
        DispatchQueue.global(qos: .utility).async {
            if let text = try? String(contentsOf: url, encoding: .utf8) {
                call.resolve(["text": text])
            } else {
                call.resolve([:])
            }
        }
    }

    // MARK: Auto-Sync (VerseAutoSync.swift)

    @objc func autoSyncAnalyze(_ call: CAPPluginCall) {
        guard let rel = call.getString("path"), let url = file(rel), FileManager.default.fileExists(atPath: url.path) else {
            call.reject("Songdatei nicht gefunden")
            return
        }
        let lang = call.getString("lang") ?? "en-US"
        let hints = call.getArray("hints")?.compactMap { $0 as? String } ?? []
        let onDeviceOnly = call.getBool("onDeviceOnly") ?? true
        let useSpeech = call.getBool("speech") ?? true
        Task.detached(priority: .userInitiated) { [weak self] in
            do {
                let r = try await VerseAutoSync.shared.analyze(url: url, lang: lang, hints: hints, onDeviceOnly: onDeviceOnly, useSpeech: useSpeech) { phase, frac in
                    DispatchQueue.main.async { self?.notifyListeners("autoSync", data: ["phase": phase, "frac": frac]) }
                }
                let words: JSArray = r.words.map { ["t": $0.text, "s": $0.start, "d": $0.duration, "c": $0.confidence] as JSObject }
                var out: JSObject = [
                    "duration": r.duration, "rate": r.envRate, "env": r.env, "words": words,
                    "engine": r.engine, "chunks": r.chunks, "seconds": r.seconds,
                ]
                if let e = r.speechError { out["speechError"] = e }
                call.resolve(out)
            } catch {
                call.reject((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
            }
        }
    }

    @objc func autoSyncCancel(_ call: CAPPluginCall) {
        VerseAutoSync.shared.cancel()
        call.resolve()
    }

    @objc func usage(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .utility).async {
            var used = 0
            if let en = FileManager.default.enumerator(at: self.baseDir, includingPropertiesForKeys: [.fileSizeKey]) {
                for case let url as URL in en {
                    used += (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
                }
            }
            let home = URL(fileURLWithPath: NSHomeDirectory())
            let free = (try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage) ?? 0
            call.resolve(["used": used, "free": Double(free)])
        }
    }
}
