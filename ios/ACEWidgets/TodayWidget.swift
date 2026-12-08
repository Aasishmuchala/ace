import ACEKit
import SwiftUI
import WidgetKit

/// "Today's three": small shows the Brief count over its caption (tap: Brief); medium shows "Three things.", up to
/// three rows and the progress label (tap: Today). When `snapshot.json` is missing, unreadable or not for today
/// (IST), or the build has no App Group, both show "Open ACE" over "Nothing loaded today."
struct TodayWidget: Widget {
    static let kind = "com.aasish.ace.today"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: Self.kind, provider: TodayProvider()) { entry in
            TodayWidgetView(entry: entry)
        }
        .configurationDisplayName("Today's three")
        .description("Your Brief count and today's three things.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct TodayEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?

    /// The snapshot, only when it is for this entry's day.
    var fresh: WidgetSnapshot? {
        guard let snapshot, snapshot.isFresh(now: date) else { return nil }
        return snapshot
    }
}

struct TodayProvider: TimelineProvider {
    func placeholder(in context: Context) -> TodayEntry {
        TodayEntry(date: Date(), snapshot: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
        completion(TodayEntry(date: Date(), snapshot: Self.read()))
    }

    /// Now, and again just after the next IST midnight (when the snapshot stops being fresh). The app asks for a
    /// new timeline after each load.
    func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
        let now = Date()
        let snapshot = Self.read()
        var entries = [TodayEntry(date: now, snapshot: snapshot)]
        if let midnight = Self.nextISTMidnight(after: now) {
            entries.append(TodayEntry(date: midnight.addingTimeInterval(1), snapshot: snapshot))
        }
        completion(Timeline(entries: entries, policy: .never))
    }

    /// `snapshot.json` in the App Group, through the one lookup that may be nil.
    static func read() -> WidgetSnapshot? {
        guard let directory = ShareInbox.shared?.directory else { return nil }
        return WidgetSnapshot.read(from: directory)
    }

    static func nextISTMidnight(after date: Date) -> Date? {
        var calendar = Calendar(identifier: .gregorian)
        guard let ist = TimeZone(identifier: "Asia/Kolkata") else { return nil }
        calendar.timeZone = ist
        return calendar.nextDate(after: date, matching: DateComponents(hour: 0, minute: 0, second: 0),
                                 matchingPolicy: .nextTime)
    }
}

struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TodayEntry

    var body: some View {
        Group {
            if let snapshot = entry.fresh {
                if family == .systemSmall { small(snapshot) } else { medium(snapshot) }
            } else {
                empty
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .containerBackground(for: .widget) { background }
        .widgetURL(URL(string: family == .systemSmall ? "ace://open/brief" : "ace://open/today"))
    }

    // MARK: Faces

    private func small(_ s: WidgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            wordmark
            Spacer(minLength: 4)
            Text(String(s.count))
                .textStyle(Style.count)
                .foregroundStyle(s.count == 0 ? ACEColor.dim : ACEColor.ivory)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            Text(s.countCaption)
                .textStyle(Style.caption)
                .foregroundStyle(ACEColor.secondary)
                .lineLimit(2)
                .padding(.top, 2)
        }
    }

    private func medium(_ s: WidgetSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                Text("Three things.")
                    .textStyle(Style.title)
                    .foregroundStyle(ACEColor.ivory)
                Spacer(minLength: 8)
                wordmark
            }
            Spacer(minLength: 6)
            if s.items.isEmpty {
                Text("Nothing is set for today.")
                    .textStyle(Style.row)
                    .foregroundStyle(ACEColor.secondary)
            } else {
                VStack(alignment: .leading, spacing: 5) {
                    ForEach(Array(s.items.prefix(3).enumerated()), id: \.offset) { _, item in
                        row(item)
                    }
                }
            }
            Spacer(minLength: 6)
            Text(s.progressLabel)
                .textStyle(ACEType.label)
                .foregroundStyle(ACEColor.muted)
                .lineLimit(1)
        }
    }

    private func row(_ item: WidgetSnapshot.Item) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(item.numberLabel)
                .textStyle(Style.number)
                .foregroundStyle(ACEColor.dim)
                .frame(width: 24, alignment: .leading)
            Text(item.title)
                .textStyle(Style.row)
                .foregroundStyle(item.done ? ACEColor.muted : ACEColor.ivory)
                .lineLimit(1)
            Spacer(minLength: 4)
            if item.done {
                Image(systemName: "checkmark")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(ACEColor.accent)
                    .accessibilityLabel("Done")
            }
        }
    }

    private var empty: some View {
        VStack(alignment: .leading, spacing: 0) {
            wordmark
            Spacer(minLength: 4)
            Text("Open ACE")
                .textStyle(Style.title)
                .foregroundStyle(ACEColor.ivory)
            Text("Nothing loaded today.")
                .textStyle(Style.note)
                .foregroundStyle(ACEColor.secondary)
                .padding(.top, 4)
        }
    }

    private var wordmark: some View {
        Text("ACE")
            .textStyle(ACEType.wordmark)
            .foregroundStyle(ACEColor.muted)
    }

    /// Slate ground with the app's warm glow in one corner.
    private var background: some View {
        ZStack {
            ACEColor.ground
            RadialGradient(colors: [ACEColor.accentGlow(0.16), .clear], center: .topLeading,
                           startRadius: 0, endRadius: 180)
        }
    }

    /// The widget's type, from the app's families at widget sizes.
    private enum Style {
        static let count = TextStyle(.newsreader, 58, weight: 300, lineHeight: 0.9, lining: true)
        static let caption = TextStyle(.newsreader, 16, weight: 400, lineHeight: 1.12)
        static let title = TextStyle(.newsreader, 22, weight: 400)
        static let number = TextStyle(.newsreader, 18, weight: 300, lining: true)
        static let row = TextStyle(.manrope, 14, tracking: -0.01)
        static let note = TextStyle(.inter, 13)
    }
}
