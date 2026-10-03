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

@available(iOS 16.2, *)
private struct Artwork: View {
    let tint: String
    let playing: Bool
    var size: CGFloat = 52

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
                .fill(LinearGradient(colors: [Color(hex: tint), Color(hex: tint).opacity(0.55)], startPoint: .topLeading, endPoint: .bottomTrailing))
            Image(systemName: playing ? "waveform" : "pause.fill")
                .font(.system(size: size * 0.42, weight: .bold))
                .foregroundColor(.white)
        }
        .frame(width: size, height: size)
    }
}

@available(iOS 16.2, *)
private struct LockScreenView: View {
    let state: VerseActivityAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Artwork(tint: state.tint, playing: state.playing)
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
                Text("Verse")
                    .font(.system(size: 11, weight: .heavy))
                    .foregroundColor(Color(hex: state.tint))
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
            LockScreenView(state: context.state)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Artwork(tint: context.state.tint, playing: context.state.playing, size: 44)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(context.state.title).font(.system(size: 15, weight: .bold)).lineLimit(1)
                        Text(context.state.artist).font(.system(size: 12)).foregroundColor(.secondary).lineLimit(1)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        if !context.state.lyric.isEmpty {
                            Text(context.state.lyric).font(.system(size: 15, weight: .semibold)).lineLimit(2)
                        }
                        Progress(state: context.state)
                    }
                }
            } compactLeading: {
                Image(systemName: context.state.playing ? "waveform" : "pause.fill")
                    .foregroundColor(Color(hex: context.state.tint))
            } compactTrailing: {
                Text(context.state.title).font(.system(size: 12, weight: .semibold)).lineLimit(1).frame(maxWidth: 70)
            } minimal: {
                Image(systemName: "waveform").foregroundColor(Color(hex: context.state.tint))
            }
        }
    }
}

@main
struct VerseWidgetBundle: WidgetBundle {
    var body: some Widget {
        VerseLiveActivity()
    }
}
