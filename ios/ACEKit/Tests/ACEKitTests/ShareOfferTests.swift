import Foundation
import Testing
@testable import ACEKit

@Suite struct ShareOfferTests {
    private let day = WhatsAppExport.Day(year: 2026, month: 12, day: 8)

    @Test func zipIsAChatWithTheTitleFromTheFileName() {
        let offer = ShareOffer.decide(text: nil, fileName: "WhatsApp Chat - Site Team.zip", fileData: ZipSamples.deflated)
        guard case let .chat(title, text, count, lastDay) = offer else { Issue.record("not a chat: \(offer)"); return }
        #expect(title == "Site Team")
        #expect(count == 18)
        #expect(lastDay == day)
        #expect(text.hasSuffix("8 Dec 21:23 Ravi Kumar: [media]"))
    }
    @Test func storedZipWorksToo() {
        guard case let .chat(_, _, count, _) = ShareOffer.decide(text: nil, fileName: "x.zip", fileData: ZipSamples.stored) else {
            Issue.record("not a chat"); return
        }
        #expect(count == 18)
    }
    @Test func zipWithoutAKnownNameGivesTheFallbackTitle() {
        guard case let .chat(title, _, _, _) = ShareOffer.decide(text: nil, fileName: nil, fileData: ZipSamples.stored) else {
            Issue.record("not a chat"); return
        }
        #expect(title == "Shared chat")
    }
    @Test func txtFileIsAChat() {
        let data = Data(WhatsAppExportTests.iPhone().utf8)
        let offer = ShareOffer.decide(text: nil, fileName: "WhatsApp Chat - Ravi Kumar.txt", fileData: data)
        #expect(offer == .chat(title: "Ravi Kumar", text: WhatsAppExportTests.expected, count: 6, lastDay: day))
    }
    @Test func pastedTextThatParsesIsAChat() {
        let offer = ShareOffer.decide(text: WhatsAppExportTests.android(), fileName: nil, fileData: nil)
        #expect(offer == .chat(title: "Shared chat", text: WhatsAppExportTests.expected, count: 6, lastDay: day))
    }
    @Test func longPlainTextIsLongText() {
        let text = "First line of a long note\n" + String(repeating: "word ", count: 100)
        let offer = ShareOffer.decide(text: text, fileName: nil, fileData: nil)
        #expect(offer == .longText(title: "First line of a long note", text: text))
    }
    @Test func longTextIsCutTo12000() {
        let text = String(repeating: "a", count: 20_000)
        guard case let .longText(_, cut) = ShareOffer.decide(text: text, fileName: nil, fileData: nil) else {
            Issue.record("not long text"); return
        }
        #expect(cut.count == 12_000)
    }
    @Test func exactly280IsStillAnItem() {
        let text = String(repeating: "a", count: 280)
        guard case .item = ShareOffer.decide(text: text, fileName: nil, fileData: nil) else { Issue.record("not an item"); return }
        guard case .longText = ShareOffer.decide(text: text + "a", fileName: nil, fileData: nil) else { Issue.record("not long"); return }
    }
    @Test func shortTextIsAnItem() {
        #expect(ShareOffer.decide(text: "Call the plumber", fileName: nil, fileData: nil) == .item(title: "Call the plumber"))
    }
    @Test func nothingIsUnreadable() {
        #expect(ShareOffer.decide(text: nil, fileName: nil, fileData: nil) == .unreadable)
        #expect(ShareOffer.decide(text: "  \n ", fileName: nil, fileData: nil) == .unreadable)
    }
    @Test func aFileThatIsNoneOfTheseIsUnreadable() {
        let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0])
        #expect(ShareOffer.decide(text: nil, fileName: "a.png", fileData: png) == .unreadable)
        #expect(ShareOffer.decide(text: nil, fileName: "a.zip", fileData: Data()) == .unreadable)
        #expect(ShareOffer.decide(text: nil, fileName: "a.zip", fileData: ZipSamples.otherName) == .unreadable)
        #expect(ShareOffer.decide(text: nil, fileName: "a.zip", fileData: ZipSamples.claims6MB) == .unreadable)
        #expect(ShareOffer.decide(text: nil, fileName: "a.txt", fileData: Data([0xFF, 0xFE, 0xFD])) == .unreadable)
    }
    @Test func aShortTextFileIsUnreadableButALongOneIsLongText() {
        #expect(ShareOffer.decide(text: nil, fileName: "n.txt", fileData: Data("short note".utf8)) == .unreadable)
        let long = Data(String(repeating: "note ", count: 100).utf8)
        guard case .longText = ShareOffer.decide(text: nil, fileName: "n.txt", fileData: long) else { Issue.record("not long"); return }
    }
    @Test func textThatCameWithAnUnreadableFileIsStillUsed() {
        let png = Data([0x89, 0x50, 0x4E, 0x47])
        #expect(ShareOffer.decide(text: "Buy cement", fileName: "a.png", fileData: png) == .item(title: "Buy cement"))
    }
    @Test func titleFromFileName() {
        #expect(ShareOffer.chatTitle("WhatsApp Chat - Site Team.zip") == "Site Team")
        #expect(ShareOffer.chatTitle("WhatsApp Chat - Site Team.TXT") == "Site Team")
        #expect(ShareOffer.chatTitle("Site Team.zip") == "Site Team")
        #expect(ShareOffer.chatTitle("_chat.txt") == "Shared chat")
        #expect(ShareOffer.chatTitle("WhatsApp Chat - .zip") == "Shared chat")
        #expect(ShareOffer.chatTitle("") == "Shared chat")
        #expect(ShareOffer.chatTitle(nil) == "Shared chat")
        #expect(ShareOffer.chatTitle("/tmp/x/WhatsApp Chat - Dev.zip") == "Dev")
    }
    @Test func titleIsCutTo80() {
        let t = ShareOffer.chatTitle("WhatsApp Chat - " + String(repeating: "n", count: 200) + ".zip")
        #expect(t.count == 80)
    }
    @Test func cutOffZipGivesNoCrash() {
        let cut = ZipSamples.deflated.prefix(ZipSamples.deflated.count - 10)
        #expect(ShareOffer.decide(text: nil, fileName: "a.zip", fileData: Data(cut)) == .unreadable)
    }
}
