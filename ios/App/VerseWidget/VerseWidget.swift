import ActivityKit
import SwiftUI
import WidgetKit

// Verse – Live-Aktivität auf dem Sperrbildschirm (und in der Dynamic Island)

private extension Color {
    init(hex: String) {
        var v: UInt64 = 0
        Scanner(string: hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))).scanHexInt64(&v)
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}

@available(iOS 16.2, *)
private extension VerseActivityAttributes.ContentState {
    /// Veraltete Aktivität (App wurde beendet, kein Update mehr): als pausiert zeigen statt „spielt gerade“
    func settled(_ stale: Bool) -> VerseActivityAttributes.ContentState {
        guard stale else { return self }
        var s = self
        s.playing = false
        s.levels = []
        s.lyric = ""
        return s
    }
}

@available(iOS 16.2, *)
private struct Progress: View {
    let state: VerseActivityAttributes.ContentState

    var body: some View {
        let tint = Color(hex: state.tint)
        if state.playing, state.duration > 0 {
            let start = state.at.addingTimeInterval(-state.elapsed)
            let end = start.addingTimeInterval(state.duration)
            if end > Date() {
                ProgressView(timerInterval: start...end, countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }
                    .progressViewStyle(.linear)
                    .tint(tint)
            } else {
                ProgressView(value: 1).progressViewStyle(.linear).tint(tint)
            }
        } else {
            ProgressView(value: state.duration > 0 ? min(1, state.elapsed / state.duration) : 0)
                .progressViewStyle(.linear)
                .tint(tint)
        }
    }
}

/// Pegel-Balken (mittig, wachsen nach oben und unten – wie das Wellen-Symbol von Apple Music)
@available(iOS 16.2, *)
private struct LevelBars: View {
    let levels: [Double]
    let playing: Bool
    let color: Color
    var height: CGFloat = 14
    var barWidth: CGFloat = 3

    /// Ruhebild, falls (noch) keine Pegel da sind
    private static let idle: [Double] = [0.4, 0.7, 1, 0.65, 0.35]

    private func level(_ i: Int) -> Double {
        guard playing else { return 0.2 }
        let v = i < levels.count ? levels[i] : LevelBars.idle[i]
        return max(0.18, min(1, v))
    }

    var body: some View {
        HStack(alignment: .center, spacing: barWidth * 0.75) {
            ForEach(0..<5, id: \.self) { i in
                Capsule(style: .continuous)
                    .fill(color)
                    .frame(width: barWidth, height: max(barWidth, height * CGFloat(level(i))))
            }
        }
        .frame(height: height)
        .animation(.easeInOut(duration: 0.9), value: levels)
        .animation(.spring(response: 0.4, dampingFraction: 0.8), value: playing)
    }
}

/// Cover aus den Daten der Aktivität (sonst eine Farbfläche mit Wellen-Symbol)
@available(iOS 16.2, *)
private struct Artwork: View {
    let art: Data?
    let tint: String
    let playing: Bool
    var size: CGFloat = 52
    var radius: CGFloat? = nil

    var body: some View {
        let r = radius ?? size * 0.22
        Group {
            if let art = art, let image = UIImage(data: art) {
                Image(uiImage: image)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
            } else {
                ZStack {
                    LinearGradient(colors: [Color(hex: tint), Color(hex: tint).opacity(0.55)], startPoint: .topLeading, endPoint: .bottomTrailing)
                    Image(systemName: playing ? "waveform" : "pause.fill")
                        .font(.system(size: size * 0.42, weight: .bold))
                        .foregroundColor(.white)
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: r, style: .continuous))
    }
}

@available(iOS 16.2, *)
private struct LockScreenView: View {
    let state: VerseActivityAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Artwork(art: state.art, tint: state.tint, playing: state.playing)
                VStack(alignment: .leading, spacing: 2) {
                    Text(state.title)
                        .font(.system(size: 16, weight: .bold))
                        .lineLimit(1)
                    Text(state.artist)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundColor(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                LevelBars(levels: state.levels, playing: state.playing, color: Color(hex: state.tint), height: 22, barWidth: 4)
            }
            if !state.lyric.isEmpty {
                Text(state.lyric)
                    .font(.system(size: 17, weight: .semibold))
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                    .transition(.opacity)
            }
            Progress(state: state)
        }
        .padding(16)
        .activityBackgroundTint(Color.black.opacity(0.55))
        .activitySystemActionForegroundColor(.white)
    }
}

@available(iOS 16.2, *)
struct VerseLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: VerseActivityAttributes.self) { context in
            LockScreenView(state: context.state.settled(context.isStale))
        } dynamicIsland: { context in
            let state = context.state.settled(context.isStale)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Artwork(art: state.art, tint: state.tint, playing: state.playing, size: 52, radius: 12)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    LevelBars(levels: state.levels, playing: state.playing, color: Color(hex: state.tint), height: 24, barWidth: 4)
                        .frame(maxHeight: .infinity)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(state.title).font(.system(size: 15, weight: .bold)).lineLimit(1)
                        Text(state.artist).font(.system(size: 12)).foregroundColor(.secondary).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        if !state.lyric.isEmpty {
                            Text(state.lyric).font(.system(size: 15, weight: .semibold)).lineLimit(2)
                        }
                        Progress(state: state)
                    }
                }
            } compactLeading: {
                LevelBars(levels: state.levels, playing: state.playing, color: Color(hex: state.tint), height: 14, barWidth: 3)
                    .padding(.leading, 2)
            } compactTrailing: {
                Artwork(art: state.art, tint: state.tint, playing: state.playing, size: 23, radius: 6)
            } minimal: {
                Artwork(art: state.art, tint: state.tint, playing: state.playing, size: 22, radius: 11)
            }
            .keylineTint(Color(hex: state.tint))
        }
    }
}

@main
struct VerseWidgetBundle: WidgetBundle {
    var body: some Widget {
        VerseLiveActivity()
    }
}
