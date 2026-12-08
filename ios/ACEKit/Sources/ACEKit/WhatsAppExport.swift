import Foundation

/// Reads the text of a WhatsApp chat export (iPhone `[D/M/YY, H:MM:SS AM] Name: text` or Android
/// `D/M/YY, H:MM am - Name: text`). Pure: no I/O. A text that is not a chat gives nil; it never traps.
public enum WhatsAppExport {
    public struct Day: Sendable, Hashable, Comparable, CustomStringConvertible {
        public var year: Int
        public var month: Int
        public var day: Int

        public init(year: Int, month: Int, day: Int) {
            self.year = year
            self.month = month
            self.day = day
        }

        public static func < (a: Day, b: Day) -> Bool {
            (a.year, a.month, a.day) < (b.year, b.month, b.day)
        }

        /// `2026-12-08`.
        public var description: String { "\(year)-\(pad(month))-\(pad(day))" }
    }

    public struct Time: Sendable, Hashable {
        /// 0 to 23.
        public var hour: Int
        public var minute: Int
        public var second: Int

        public init(hour: Int, minute: Int, second: Int = 0) {
            self.hour = hour
            self.minute = minute
            self.second = second
        }
    }

    public struct Message: Sendable, Hashable {
        public var day: Day
        public var time: Time
        public var name: String
        /// Line breaks inside a message are `\n`. A media message is `[media]`.
        public var text: String

        public init(day: Day, time: Time, name: String, text: String) {
            self.day = day
            self.time = time
            self.name = name
            self.text = text
        }
    }

    public struct Chat: Sendable, Hashable {
        public var messages: [Message]
        public var count: Int
        public var lastDay: Day

        public init(messages: [Message], count: Int, lastDay: Day) {
            self.messages = messages
            self.count = count
            self.lastDay = lastDay
        }

        /// One line per message, `{D Mon} {HH:MM} {name}: {text}`; line breaks inside a text become ` / `.
        /// The oldest lines are dropped until at most `maxMessages` lines and `maxCharacters` characters
        /// (lines joined by one line break) remain. If even the newest line is too long it is cut to fit.
        public func formatted(maxMessages: Int = 200, maxCharacters: Int = 12000) -> String {
            guard maxMessages > 0, maxCharacters > 0 else { return "" }
            var kept: [String] = []
            var used = 0
            for m in messages.reversed() {
                if kept.count >= maxMessages { break }
                let line = Self.line(m)
                let cost = line.count + (kept.isEmpty ? 0 : 1)
                if used + cost > maxCharacters {
                    if kept.isEmpty { kept.append(String(line.prefix(maxCharacters))) }
                    break
                }
                kept.append(line)
                used += cost
            }
            return kept.reversed().joined(separator: "\n")
        }

        private static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

        private static func line(_ m: Message) -> String {
            let month = (1...12).contains(m.day.month) ? months[m.day.month - 1] : "?"
            let body = m.text
                .split(whereSeparator: \.isNewline)
                .map { $0.trimmingCharacters(in: .whitespaces) }
                .filter { !$0.isEmpty }
                .joined(separator: " / ")
            return "\(m.day.day) \(month) \(pad(m.time.hour)):\(pad(m.time.minute)) \(m.name): \(body)"
        }
    }

    // MARK: parsing

    /// Nil when fewer than two messages are found.
    public static func parse(_ text: String) -> Chat? {
        let lines = text.unicodeScalars.split(whereSeparator: { $0 == "\n" || $0 == "\r" })
        var heads: [Header?] = []
        heads.reserveCapacity(lines.count)
        var monthFirst = false
        for line in lines {
            let h = header(line)
            if let h, h.second > 12 { monthFirst = true }
            heads.append(h)
        }

        struct Draft {
            var day: Day
            var time: Time
            var name: String
            var text: String
        }
        var drafts: [Draft] = []
        var open = false  // the line before belongs to a message (not to a system line)
        for (i, line) in lines.enumerated() {
            if let h = heads[i] {
                let (d, m) = monthFirst ? (h.second, h.first) : (h.first, h.second)
                if (1...12).contains(m), (1...31).contains(d) {
                    if let name = h.name {
                        drafts.append(Draft(day: Day(year: h.year, month: m, day: d), time: h.time, name: name, text: h.text))
                        open = true
                    } else {
                        open = false
                    }
                    continue
                }
            }
            if open, !drafts.isEmpty {
                drafts[drafts.count - 1].text += "\n" + String(String.UnicodeScalarView(line))
            }
        }

        let messages = drafts.map { d in
            Message(day: d.day, time: d.time, name: d.name, text: cleaned(d.text))
        }
        guard messages.count >= 2, let last = messages.last else { return nil }
        return Chat(messages: messages, count: messages.count, lastDay: last.day)
    }

    private struct Header {
        var first: Int
        var second: Int
        var year: Int
        var time: Time
        /// Nil for a system line (no "Name: ").
        var name: String?
        var text: String
    }

    private static let invisible: Set<Unicode.Scalar> = ["\u{200E}", "\u{200F}", "\u{FEFF}"]

    private static func isSpace(_ s: Unicode.Scalar) -> Bool {
        s == " " || s == "\u{00A0}" || s == "\u{202F}" || s == "\t"
    }

    private static func cleaned(_ s: String) -> String {
        var v = String.UnicodeScalarView()
        for u in s.unicodeScalars where u != "\u{200E}" { v.append(u) }
        var t = String(v).trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = t.lowercased()
        if lower == "<media omitted>" || lower.hasSuffix(" omitted") || lower.hasPrefix("<attached:") { t = "[media]" }
        return t
    }

    private static func header(_ line: Substring.UnicodeScalarView) -> Header? {
        var c = Cursor(v: line)
        while let u = c.peek, invisible.contains(u) { c.advance() }
        let bracket = c.eat("[")
        guard let a = c.number(1...2), c.eatAny(["/", "."]),
              let b = c.number(1...2), c.eatAny(["/", "."]),
              let yRaw = c.digits(), yRaw.count == 2 || yRaw.count == 4,
              c.eat(",") else { return nil }
        let year = yRaw.count == 2 ? 2000 + yRaw.value : yRaw.value
        c.skip(isSpace)
        guard let hRaw = c.number(1...2), c.eat(":"), let minute = c.number(2...2) else { return nil }
        var second = 0
        if c.eat(":") {
            guard let s = c.number(2...2) else { return nil }
            second = s
        }
        // AM or PM, after one or more spaces.
        var hour = hRaw
        let save = c.i
        c.skip(isSpace)
        if c.i != save, let p = c.meridiem() {
            guard (1...12).contains(hRaw) else { return nil }
            hour = hRaw % 12 + (p ? 12 : 0)
        } else {
            c.i = save
        }
        guard hour < 24, minute < 60, second < 60, (1...31).contains(a), (1...31).contains(b) else { return nil }
        if bracket {
            guard c.eat("]") else { return nil }
            c.skip(isSpace)
        } else {
            c.skip(isSpace)
            guard c.eat("-"), let n = c.peek, isSpace(n) else { return nil }
        }
        c.skip { isSpace($0) || $0 == "\u{200E}" }
        let rest = String(String.UnicodeScalarView(line[c.i...]))
        let time = Time(hour: hour, minute: minute, second: second)
        guard let r = rest.range(of: ": ") else {
            return Header(first: a, second: b, year: year, time: time, name: nil, text: "")
        }
        let name = cleaned(String(rest[..<r.lowerBound]))
        guard !name.isEmpty else {
            return Header(first: a, second: b, year: year, time: time, name: nil, text: "")
        }
        return Header(first: a, second: b, year: year, time: time, name: name, text: String(rest[r.upperBound...]))
    }

    private struct Cursor {
        let v: Substring.UnicodeScalarView
        var i: Substring.UnicodeScalarView.Index

        init(v: Substring.UnicodeScalarView) {
            self.v = v
            i = v.startIndex
        }

        var peek: Unicode.Scalar? { i < v.endIndex ? v[i] : nil }

        mutating func advance() { i = v.index(after: i) }

        mutating func eat(_ s: Unicode.Scalar) -> Bool {
            guard peek == s else { return false }
            advance()
            return true
        }

        mutating func eatAny(_ set: [Unicode.Scalar]) -> Bool {
            guard let p = peek, set.contains(p) else { return false }
            advance()
            return true
        }

        mutating func skip(_ pred: (Unicode.Scalar) -> Bool) {
            while let p = peek, pred(p) { advance() }
        }

        /// Up to 4 ASCII digits.
        mutating func digits() -> (count: Int, value: Int)? {
            var n = 0, value = 0
            while let p = peek, p.value >= 48, p.value <= 57, n < 5 {
                value = value * 10 + Int(p.value - 48)
                n += 1
                advance()
            }
            return n >= 1 && n <= 4 ? (n, value) : nil
        }

        mutating func number(_ digitCount: ClosedRange<Int>) -> Int? {
            let save = i
            guard let d = digits(), digitCount.contains(d.count) else {
                i = save
                return nil
            }
            return d.value
        }

        /// `AM`, `PM`, `a.m.` and `p.m.` in any case: true for PM; nil (cursor unmoved) if neither.
        mutating func meridiem() -> Bool? {
            let save = i
            guard let p = peek else { return nil }
            let l = Character(p).lowercased()
            guard l == "a" || l == "p" else { return nil }
            advance()
            _ = eat(".")
            guard let m = peek, Character(m).lowercased() == "m" else {
                i = save
                return nil
            }
            advance()
            _ = eat(".")
            return l == "p"
        }
    }
}

private func pad(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }
