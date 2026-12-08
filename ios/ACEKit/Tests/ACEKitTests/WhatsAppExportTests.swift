import Foundation
import Testing
@testable import ACEKit

@Suite struct WhatsAppExportTests {
    static let lrm = "\u{200E}"

    /// The vector from the plan: six messages in seven lines.
    static func iPhone(space: String = " ") -> String {
        [
            "[08/12/26, 9:15:02\(space)AM] Ravi Kumar: Sir, the site photos are uploaded",
            "[08/12/26, 9:15:40\(space)AM] Ravi Kumar: Can you approve the slab pour for Thursday?",
            "[08/12/26, 9:20:11\(space)AM] Dev Owner: Will check",
            "and confirm by evening",
            "[08/12/26, 9:21:00\(space)AM] Ravi Kumar: \(lrm)<attached: 00000012-PHOTO-2026-12-08-09-21-00.jpg>",
            "[08/12/26, 9:22:30\(space)AM] +91 98123 45678: Invoice 0042 is still open",
            "\(lrm)[08/12/26, 9:23:00\(space)PM] Ravi Kumar: \(lrm)image omitted",
        ].joined(separator: "\n")
    }

    static func android(space: String = " ") -> String {
        [
            "08/12/26, 9:15\(space)am - Ravi Kumar: Sir, the site photos are uploaded",
            "08/12/26, 9:15\(space)am - Ravi Kumar: Can you approve the slab pour for Thursday?",
            "08/12/26, 9:20\(space)am - Dev Owner: Will check",
            "and confirm by evening",
            "08/12/26, 9:21\(space)am - Ravi Kumar: \(lrm)<attached: 00000012-PHOTO-2026-12-08-09-21-00.jpg>",
            "08/12/26, 9:22\(space)am - +91 98123 45678: Invoice 0042 is still open",
            "\(lrm)08/12/26, 9:23\(space)pm - Ravi Kumar: \(lrm)image omitted",
        ].joined(separator: "\n")
    }

    static let expected = [
        "8 Dec 09:15 Ravi Kumar: Sir, the site photos are uploaded",
        "8 Dec 09:15 Ravi Kumar: Can you approve the slab pour for Thursday?",
        "8 Dec 09:20 Dev Owner: Will check / and confirm by evening",
        "8 Dec 09:21 Ravi Kumar: [media]",
        "8 Dec 09:22 +91 98123 45678: Invoice 0042 is still open",
        "8 Dec 21:23 Ravi Kumar: [media]",
    ].joined(separator: "\n")

    private let dec8 = WhatsAppExport.Day(year: 2026, month: 12, day: 8)

    @Test func vectorIPhone() throws {
        let chat = try #require(WhatsAppExport.parse(Self.iPhone()))
        #expect(chat.formatted() == Self.expected)
        #expect(chat.count == 6)
        #expect(chat.lastDay == dec8)
        #expect(chat.lastDay.description == "2026-12-08")
    }
    @Test func vectorAndroid() throws {
        let chat = try #require(WhatsAppExport.parse(Self.android()))
        #expect(chat.formatted() == Self.expected)
        #expect(chat.count == 6)
        #expect(chat.lastDay == dec8)
    }
    @Test func vectorWithNoBreakSpaces() throws {
        for space in ["\u{00A0}", "\u{202F}"] {
            let a = try #require(WhatsAppExport.parse(Self.iPhone(space: space)))
            let b = try #require(WhatsAppExport.parse(Self.android(space: space)))
            #expect(a.formatted() == Self.expected)
            #expect(b.formatted() == Self.expected)
        }
    }
    @Test func vectorWithWindowsLineBreaks() throws {
        let chat = try #require(WhatsAppExport.parse(Self.iPhone().replacingOccurrences(of: "\n", with: "\r\n")))
        #expect(chat.formatted() == Self.expected)
    }
    @Test func messageFieldsAreParsed() throws {
        let chat = try #require(WhatsAppExport.parse(Self.iPhone()))
        let m = chat.messages[2]
        #expect(m.name == "Dev Owner")
        #expect(m.text == "Will check\nand confirm by evening")
        #expect(m.time == WhatsAppExport.Time(hour: 9, minute: 20, second: 11))
        #expect(m.day == dec8)
        #expect(chat.messages[5].time.hour == 21)
    }
    @Test func fewerThanTwoMessagesIsNil() {
        #expect(WhatsAppExport.parse("") == nil)
        #expect(WhatsAppExport.parse("hello there") == nil)
        #expect(WhatsAppExport.parse("[08/12/26, 9:15:02 AM] Ravi: only one") == nil)
    }
    @Test func systemLinesAreDropped() throws {
        let t = """
        [08/12/26, 9:00:00 AM] Messages and calls are end-to-end encrypted.
        [08/12/26, 9:01:00 AM] Ravi: one
        [08/12/26, 9:02:00 AM] Ravi added Dev
        and this line belongs to the system line
        [08/12/26, 9:03:00 AM] Dev: two
        """
        let chat = try #require(WhatsAppExport.parse(t))
        #expect(chat.count == 2)
        #expect(chat.formatted() == "8 Dec 09:01 Ravi: one\n8 Dec 09:03 Dev: two")
    }
    @Test func linesBeforeTheFirstMessageAreIgnored() throws {
        let t = "some header\n08/12/26, 9:01 am - Ravi: one\n08/12/26, 9:02 am - Dev: two"
        #expect(try #require(WhatsAppExport.parse(t)).count == 2)
    }
    @Test func monthFirstWhenASecondNumberIsAbove12() throws {
        let t = "[12/25/26, 9:00:00 AM] A: x\n[12/08/26, 9:01:00 AM] B: y"
        let chat = try #require(WhatsAppExport.parse(t))
        #expect(chat.messages[0].day == WhatsAppExport.Day(year: 2026, month: 12, day: 25))
        #expect(chat.lastDay == WhatsAppExport.Day(year: 2026, month: 12, day: 8))
    }
    @Test func dayFirstWhenNothingIsAbove12() throws {
        let t = "[03/04/26, 9:00:00 AM] A: x\n[04/04/26, 9:01:00 AM] B: y"
        let chat = try #require(WhatsAppExport.parse(t))
        #expect(chat.messages[0].day == WhatsAppExport.Day(year: 2026, month: 4, day: 3))
    }
    @Test func dotsFourDigitYearsAndOneDigitParts() throws {
        let t = "8.2.2026, 9:15 - A: x\n9.2.2026, 10:15 - B: y"
        let chat = try #require(WhatsAppExport.parse(t))
        #expect(chat.messages[0].day == WhatsAppExport.Day(year: 2026, month: 2, day: 8))
        #expect(chat.formatted() == "8 Feb 09:15 A: x\n9 Feb 10:15 B: y")
    }
    @Test func twelveHourClockEdges() throws {
        let t = "[08/12/26, 12:05:00 AM] A: x\n[08/12/26, 12:05:00 PM] B: y\n[08/12/26, 11:59:00 PM] C: z"
        let chat = try #require(WhatsAppExport.parse(t))
        #expect(chat.messages.map(\.time.hour) == [0, 12, 23])
    }
    @Test func twentyFourHourClockWithNoMeridiem() throws {
        let t = "[08/12/26, 18:05:00] A: x\n[08/12/26, 19:05:00] B: y"
        #expect(try #require(WhatsAppExport.parse(t)).messages.map(\.time.hour) == [18, 19])
    }
    @Test func mixedCaseMeridiem() throws {
        let t = "08/12/26, 9:15 Pm - A: x\n08/12/26, 9:16 aM - B: y"
        #expect(try #require(WhatsAppExport.parse(t)).messages.map(\.time.hour) == [21, 9])
    }
    @Test func mediaOmittedForms() throws {
        let t = "08/12/26, 9:15 am - A: <Media omitted>\n08/12/26, 9:16 am - B: video omitted\n08/12/26, 9:17 am - A: sticker omitted\n08/12/26, 9:18 am - B: omitted nothing here"
        let chat = try #require(WhatsAppExport.parse(t))
        #expect(chat.messages.map(\.text) == ["[media]", "[media]", "[media]", "omitted nothing here"])
    }
    @Test func nameWithColonInTextKeepsTheText() throws {
        let t = "08/12/26, 9:15 am - A: time is 9:30: ok\n08/12/26, 9:16 am - B: y"
        #expect(try #require(WhatsAppExport.parse(t)).messages[0].text == "time is 9:30: ok")
    }
    @Test func invalidTimesAreContinuationLines() throws {
        let t = "08/12/26, 9:15 am - A: x\n08/12/26, 25:99 am - A: not a header\n08/12/26, 9:16 am - B: y"
        let chat = try #require(WhatsAppExport.parse(t))
        #expect(chat.count == 2)
        #expect(chat.messages[0].text.contains("not a header"))
    }
    @Test func formattedKeepsTheNewestMessages() throws {
        var lines: [String] = []
        for i in 0..<10 { lines.append("08/12/26, 9:\(10 + i) am - A: m\(i)") }
        let chat = try #require(WhatsAppExport.parse(lines.joined(separator: "\n")))
        let out = chat.formatted(maxMessages: 3)
        #expect(out == "8 Dec 09:17 A: m7\n8 Dec 09:18 A: m8\n8 Dec 09:19 A: m9")
        #expect(chat.count == 10)
    }
    @Test func formattedKeepsUnderTheCharacterLimit() throws {
        var lines: [String] = []
        for i in 0..<50 { lines.append("08/12/26, 9:\(10 + i % 40) am - A: message number \(i)") }
        let chat = try #require(WhatsAppExport.parse(lines.joined(separator: "\n")))
        let out = chat.formatted(maxMessages: 200, maxCharacters: 200)
        #expect(out.count <= 200)
        #expect(out.hasSuffix("message number 49"))
        #expect(!out.contains("message number 0\n"))
    }
    @Test func formattedCutsAnOversizeNewestLine() throws {
        let t = "08/12/26, 9:15 am - A: x\n08/12/26, 9:16 am - B: \(String(repeating: "y", count: 500))"
        let out = try #require(WhatsAppExport.parse(t)).formatted(maxCharacters: 100)
        #expect(out.count == 100)
        #expect(out.hasPrefix("8 Dec 09:16 B: y"))
    }
    @Test func blankLinesInsideAMessageDoNotLeaveEmptyParts() throws {
        let t = "08/12/26, 9:15 am - A: one\n\n\ntwo\n08/12/26, 9:16 am - B: y"
        #expect(try #require(WhatsAppExport.parse(t)).formatted().hasPrefix("8 Dec 09:15 A: one / two\n"))
    }
    @Test func hostileInputsGiveNilOrAChatNeverACrash() {
        #expect(WhatsAppExport.parse(String(repeating: "[", count: 100_000)) == nil)
        #expect(WhatsAppExport.parse(String(repeating: "9", count: 1_000_000)) == nil)
        #expect(WhatsAppExport.parse(String(repeating: "\n", count: 100_000)) == nil)
        #expect(WhatsAppExport.parse("[99999999999999999999/1/1, 1:1:1 AM] A: x") == nil)
        #expect(WhatsAppExport.parse("\u{200E}\u{200E}\u{200E}[") == nil)
        #expect(WhatsAppExport.parse("[08/12/26, 9:15:02 AM") == nil)
        #expect(WhatsAppExport.parse("[08/12/26, 9:15:02 AM]") == nil)
        #expect(WhatsAppExport.parse("08/12/26, 9:15 am -") == nil)
    }
    @Test func manyTinyMessagesAreFast() throws {
        let line = "08/12/26, 9:15 am - A: x\n"
        let chat = try #require(WhatsAppExport.parse(String(repeating: line, count: 50_000)))
        #expect(chat.count == 50_000)
        #expect(chat.formatted().split(separator: "\n").count == 200)
    }
}
