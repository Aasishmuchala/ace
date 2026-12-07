import Foundation

// Mirrors contract 4.5 `State`. Every string is finished copy from the server; the app never builds labels.

public struct ACEState: Sendable, Hashable, Codable {
    public var now: String
    public var today: String
    public var header: Header
    public var brief: Brief
    public var todayScreen: TodayPage
    public var peopleScreen: PeoplePage
    public var laterCount: Int
    public var profile: Profile

    enum CodingKeys: String, CodingKey {
        case now, today, header, brief, profile
        case todayScreen = "today_screen"
        case peopleScreen = "people_screen"
        case laterCount = "later_count"
    }
}

public struct Header: Sendable, Hashable, Codable {
    public var dateLabel: String
    public var timeLabel: String

    enum CodingKeys: String, CodingKey {
        case dateLabel = "date_label"
        case timeLabel = "time_label"
    }
}

public struct Profile: Sendable, Hashable, Codable {
    public var displayName: String

    enum CodingKeys: String, CodingKey { case displayName = "display_name" }
}

// MARK: Brief

public struct Brief: Sendable, Hashable, Codable {
    public var greeting: String
    public var count: Int
    public var countCaption: String
    public var summary: String
    public var day: DayCard
    public var choices: [ChoiceRow]
    public var close: CloseCard?
    public var rows: [BriefRow]
    /// Stage 6. Absent from the JSON when there is nothing to draw.
    public var desk: DeskCard?

    enum CodingKeys: String, CodingKey {
        case greeting, count, summary, day, choices, close, rows, desk
        case countCaption = "count_caption"
    }
}

public struct DayCard: Sendable, Hashable, Codable {
    public struct Segment: Sendable, Hashable, Codable {
        public var minutes: Int
        public var free: Bool
    }

    public var calendarKnown: Bool
    public var freeMinutes: Int
    public var freeLabel: String
    public var segments: [Segment]
    public var tickLabels: [String]
    public var neededMinutes: Int
    public var lineAccent: String
    public var lineRest: String
    public var buttons: [ACEButton]

    enum CodingKeys: String, CodingKey {
        case segments, buttons
        case calendarKnown = "calendar_known"
        case freeMinutes = "free_minutes"
        case freeLabel = "free_label"
        case tickLabels = "tick_labels"
        case neededMinutes = "needed_minutes"
        case lineAccent = "line_accent"
        case lineRest = "line_rest"
    }
}

public struct BriefRow: Sendable, Hashable, Codable, Identifiable {
    public enum Kind: String, Sendable, Hashable, Codable { case decide, chase }

    public var itemID: String
    public var kind: Kind
    public var label: String
    public var labelDetail: String
    public var detailAccent: Bool
    public var title: String
    public var buttons: [ACEButton]

    public var id: String { itemID }

    enum CodingKeys: String, CodingKey {
        case kind, label, title, buttons
        case itemID = "item_id"
        case labelDetail = "label_detail"
        case detailAccent = "detail_accent"
    }
}

public struct ChoiceRow: Sendable, Hashable, Codable, Identifiable {
    public var itemID: String
    public var label: String
    public var title: String
    public var buttons: [ACEButton]

    public var id: String { itemID }

    enum CodingKeys: String, CodingKey {
        case label, title, buttons
        case itemID = "item_id"
    }
}

public struct CloseCard: Sendable, Hashable, Codable {
    public struct Row: Sendable, Hashable, Codable, Identifiable {
        public var itemID: String
        public var title: String
        public var buttons: [ACEButton]

        public var id: String { itemID }

        enum CodingKeys: String, CodingKey {
            case title, buttons
            case itemID = "item_id"
        }
    }

    public var label: String
    public var line: String
    public var rows: [Row]
}

// MARK: Desk (Stage 6, contract 4.12)

public struct DeskCard: Sendable, Hashable, Codable {
    public enum Status: String, Sendable, Hashable, Codable { case none, ok, keyOff = "key_off" }

    public struct Stat: Sendable, Hashable, Codable {
        public var value: String
        public var label: String
        public var accent: Bool
    }

    public struct Row: Sendable, Hashable, Codable {
        public var label: String
        public var value: String
        public var accent: Bool
    }

    public var connected: Bool
    public var status: Status
    public var label: String
    public var lineAccent: String
    public var lineRest: String
    public var stats: [Stat]
    public var rows: [Row]
    public var moreLabel: String?
    public var suggestions: [DeskSuggestion]
    public var source: String?
    public var connectLabel: String?
    public var buttons: [ACEButton]

    enum CodingKeys: String, CodingKey {
        case connected, status, label, stats, rows, suggestions, source, buttons
        case lineAccent = "line_accent"
        case lineRest = "line_rest"
        case moreLabel = "more_label"
        case connectLabel = "connect_label"
    }
}

public struct DeskSuggestion: Sendable, Hashable, Codable, Identifiable {
    public var ref: String
    public var label: String
    public var labelDetail: String
    public var detailAccent: Bool
    public var title: String
    public var sub: String
    public var buttons: [ACEButton]

    public var id: String { ref }

    enum CodingKeys: String, CodingKey {
        case ref, label, title, sub, buttons
        case labelDetail = "label_detail"
        case detailAccent = "detail_accent"
    }
}

// MARK: Today

public struct TodayPage: Sendable, Hashable, Codable {
    public struct Tile: Sendable, Hashable, Codable {
        public var count: Int
        public var note: String
        public var noteAccent: Bool

        enum CodingKeys: String, CodingKey {
            case count, note
            case noteAccent = "note_accent"
        }
    }

    public struct Tiles: Sendable, Hashable, Codable {
        public var decisions: Tile
        public var chase: Tile
    }

    public var title: String
    public var subtitle: String
    public var progressLabel: String
    public var items: [TodayItem]
    public var allDone: Bool
    public var closedLabel: String
    public var tiles: Tiles
    public var canDayChange: Bool

    enum CodingKeys: String, CodingKey {
        case title, subtitle, items, tiles
        case progressLabel = "progress_label"
        case allDone = "all_done"
        case closedLabel = "closed_label"
        case canDayChange = "can_day_change"
    }
}

public struct TodayItem: Sendable, Hashable, Codable, Identifiable {
    public var itemID: String
    public var slot: Int
    public var numberLabel: String
    public var title: String
    public var detail: String
    public var done: Bool

    public var id: String { itemID }

    enum CodingKeys: String, CodingKey {
        case slot, title, detail, done
        case itemID = "item_id"
        case numberLabel = "number_label"
    }
}

// MARK: People

public struct PeoplePage: Sendable, Hashable, Codable {
    public var title: String
    public var owedToYou: Int
    public var youOwe: Int
    public var people: [PersonCard]

    enum CodingKeys: String, CodingKey {
        case title, people
        case owedToYou = "owed_to_you"
        case youOwe = "you_owe"
    }
}

public struct PersonCard: Sendable, Hashable, Codable, Identifiable {
    public struct Entry: Sendable, Hashable, Codable, Identifiable {
        public var itemID: String
        public var title: String
        public var dueLabel: String
        public var dueAccent: Bool

        public var id: String { itemID }

        enum CodingKeys: String, CodingKey {
            case title
            case itemID = "item_id"
            case dueLabel = "due_label"
            case dueAccent = "due_accent"
        }
    }

    public var personID: String
    public var name: String
    public var initial: String
    public var summary: String
    public var owesYouCount: Int
    public var youOweCount: Int
    public var owesYou: [Entry]
    public var youOwe: [Entry]
    public var chaseButton: ACEButton?

    public var id: String { personID }

    enum CodingKeys: String, CodingKey {
        case name, initial, summary
        case personID = "person_id"
        case owesYouCount = "owes_you_count"
        case youOweCount = "you_owe_count"
        case owesYou = "owes_you"
        case youOwe = "you_owe"
        case chaseButton = "chase_button"
    }
}
