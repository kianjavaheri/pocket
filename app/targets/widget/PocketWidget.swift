import AppIntents
import SwiftUI
import WidgetKit

@main
struct PocketWidgets: WidgetBundle {
  var body: some Widget {
    LatestWidget()
    if #available(iOS 18.0, *) {
      PlayLatestControl()
    }
  }
}

// MARK: - Data (written by the app: src/lib/widget.ts)

struct WidgetTrack: Decodable, Identifiable {
  let id: String
  let title: String
  let letter: String
  let tint: String
  let version: Int
  /// When the newest version was uploaded (ms since 1970).
  let at: Double
}

struct WidgetData: Decodable {
  let tracks: [WidgetTrack]
  let todos: Int

  static func load() -> WidgetData? {
    guard let json = UserDefaults(suiteName: PocketGroup.id)?.string(forKey: "widget"),
          let data = json.data(using: .utf8) else { return nil }
    return try? JSONDecoder().decode(WidgetData.self, from: data)
  }

  static let preview = WidgetData(
    tracks: [
      WidgetTrack(id: "1", title: "he returns", letter: "H", tint: "#7CC4E8", version: 3, at: Date().timeIntervalSince1970 * 1000 - 7_200_000),
      WidgetTrack(id: "2", title: "coco", letter: "C", tint: "#F2B880", version: 2, at: Date().timeIntervalSince1970 * 1000 - 86_400_000),
      WidgetTrack(id: "3", title: "got heart", letter: "G", tint: "#C3A6F2", version: 5, at: Date().timeIntervalSince1970 * 1000 - 259_200_000),
      WidgetTrack(id: "4", title: "f3-1", letter: "F", tint: "#9FD8A4", version: 1, at: Date().timeIntervalSince1970 * 1000 - 604_800_000),
    ],
    todos: 2)
}

struct Entry: TimelineEntry {
  let date: Date
  let data: WidgetData?
}

struct Provider: TimelineProvider {
  func placeholder(in context: Context) -> Entry { Entry(date: .now, data: .preview) }

  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
    completion(Entry(date: .now, data: context.isPreview ? (WidgetData.load() ?? .preview) : WidgetData.load()))
  }

  /// The app reloads the widget whenever the library changes; extra entries only keep "2h ago" fresh.
  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    let data = WidgetData.load()
    let now = Date()
    let entries = (0..<8).map { Entry(date: now.addingTimeInterval(Double($0) * 1800), data: data) }
    completion(Timeline(entries: entries, policy: .atEnd))
  }
}

// MARK: - Widget

struct LatestWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "PocketLatest", provider: Provider()) { entry in
      LatestView(entry: entry)
        .containerBackground(for: .widget) { Palette.bg }
    }
    .configurationDisplayName("Latest export")
    .description("Your newest track, one tap from playing.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
  }
}

enum Palette {
  static let bg = Color(hex: "#0A0A0B")
  static let text = Color(hex: "#F4F2EC")
  static let dim = Color(hex: "#8E8C88")
  static let faint = Color(hex: "#5C5B58")
  static let accent = Color(hex: "#F2EFE6")
  static let accentText = Color(hex: "#111111")
}

enum Links {
  static func play(_ t: WidgetTrack) -> URL { URL(string: "pocket://play/\(t.id)")! }
  static let todo = URL(string: "pocket://todo")!
  static let app = URL(string: "pocket://")!
}

struct LatestView: View {
  let entry: Entry
  @Environment(\.widgetFamily) var family

  var body: some View {
    if let data = entry.data, let latest = data.tracks.first {
      switch family {
      case .accessoryRectangular: lockScreen(latest)
      case .systemMedium: medium(latest, data)
      default: small(latest).widgetURL(Links.play(latest))
      }
    } else {
      empty
    }
  }

  func ago(_ t: WidgetTrack) -> String { RelativeTime.short(Date(timeIntervalSince1970: t.at / 1000), now: entry.date) }

  func small(_ t: WidgetTrack) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top) {
        Monogram(track: t, size: 42)
        Spacer()
        PlayGlyph(size: 30)
      }
      Spacer(minLength: 8)
      Text(t.title)
        .font(.system(size: 15, weight: .semibold))
        .foregroundStyle(Palette.text)
        .lineLimit(2)
      Text("v\(t.version) · \(ago(t))")
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(Palette.dim)
        .lineLimit(1)
        .padding(.top, 2)
    }
  }

  func medium(_ latest: WidgetTrack, _ data: WidgetData) -> some View {
    let rest = Array(data.tracks.dropFirst().prefix(data.todos > 0 ? 2 : 3))
    return HStack(spacing: 16) {
      Link(destination: Links.play(latest)) { small(latest) }
        .frame(maxWidth: .infinity, alignment: .leading)
      VStack(alignment: .leading, spacing: 9) {
        ForEach(rest) { t in
          Link(destination: Links.play(t)) {
            HStack(spacing: 8) {
              Monogram(track: t, size: 26)
              VStack(alignment: .leading, spacing: 1) {
                Text(t.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Palette.text).lineLimit(1)
                Text(ago(t)).font(.system(size: 11, weight: .medium)).foregroundStyle(Palette.dim).lineLimit(1)
              }
              Spacer(minLength: 0)
            }
          }
        }
        Spacer(minLength: 0)
        if data.todos > 0 {
          Link(destination: Links.todo) {
            Label(data.todos == 1 ? "1 to-do" : "\(data.todos) to-dos", systemImage: "checklist")
              .font(.system(size: 12, weight: .medium))
              .foregroundStyle(Palette.dim)
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  func lockScreen(_ t: WidgetTrack) -> some View {
    VStack(alignment: .leading, spacing: 1) {
      Label("Latest export", systemImage: "play.fill")
        .font(.system(size: 12, weight: .semibold))
        .widgetAccentable()
      Text(t.title).font(.headline).lineLimit(1)
      Text("v\(t.version) · \(ago(t))").font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(1)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .widgetURL(Links.play(t))
  }

  var empty: some View {
    VStack(alignment: .leading, spacing: 4) {
      Spacer()
      Text(entry.data == nil ? "Open Pocket to get started" : "Your exports show up here")
        .font(.system(size: family == .accessoryRectangular ? 13 : 14, weight: .semibold))
        .foregroundStyle(family == .accessoryRectangular ? .primary : Palette.text)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .widgetURL(Links.app)
  }
}

struct Monogram: View {
  let track: WidgetTrack
  let size: CGFloat

  var body: some View {
    let tint = Color(hex: track.tint)
    RoundedRectangle(cornerRadius: max(6, size * 0.18), style: .continuous)
      .fill(tint.opacity(0.14))
      .overlay(
        RoundedRectangle(cornerRadius: max(6, size * 0.18), style: .continuous)
          .strokeBorder(tint.opacity(0.1), lineWidth: 1))
      .overlay(Text(track.letter).font(.system(size: size * 0.42, weight: .semibold)).foregroundStyle(tint))
      .frame(width: size, height: size)
  }
}

struct PlayGlyph: View {
  let size: CGFloat
  var body: some View {
    Circle()
      .fill(Palette.accent)
      .overlay(Image(systemName: "play.fill").font(.system(size: size * 0.4, weight: .bold)).foregroundStyle(Palette.accentText).offset(x: size * 0.03))
      .frame(width: size, height: size)
  }
}

enum RelativeTime {
  static func short(_ date: Date, now: Date) -> String {
    let s = max(0, now.timeIntervalSince(date))
    if s < 60 { return "just now" }
    if s < 3600 { return "\(Int(s / 60))m ago" }
    if s < 86_400 { return "\(Int(s / 3600))h ago" }
    if s < 7 * 86_400 { return "\(Int(s / 86_400))d ago" }
    let f = DateFormatter()
    f.setLocalizedDateFormatFromTemplate("MMM d")
    return f.string(from: date)
  }
}

extension Color {
  init(hex: String) {
    let v = UInt64(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0
    self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
  }
}

// MARK: - Control Center / Action button

@available(iOS 18.0, *)
struct PlayLatestControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "PocketPlayLatest") {
      ControlWidgetButton(action: PlayLatestExportIntent()) {
        Label("Play Latest", systemImage: "play.fill")
      }
    }
    .displayName("Play Latest Export")
    .description("Opens Pocket and plays your newest track.")
  }
}

#Preview(as: .systemMedium) {
  LatestWidget()
} timeline: {
  Entry(date: .now, data: .preview)
}
