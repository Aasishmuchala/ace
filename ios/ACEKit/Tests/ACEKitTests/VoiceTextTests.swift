import Testing
@testable import ACEKit

@Suite("VoiceText.tidy")
struct VoiceTextTests {
    @Test func planSentenceOne() {
        #expect(VoiceText.tidy("arun sends the render farm quote by thursday")
                == "Arun sends the render farm quote by thursday.")
    }

    @Test func planSentenceTwo() {
        #expect(VoiceText.tidy("add the site visit to today") == "Add the site visit to today.")
    }

    @Test func planSentenceThree() {
        #expect(VoiceText.tidy("what does ravi owe me") == "What does ravi owe me.")
    }

    @Test func questionKeepsItsMark() {
        #expect(VoiceText.tidy("what does Ravi owe me?") == "What does Ravi owe me?")
    }

    @Test func exclamationKeepsItsMark() {
        #expect(VoiceText.tidy("call the bank now!") == "Call the bank now!")
    }

    @Test func extraSpacesAndNewlinesCollapse() {
        #expect(VoiceText.tidy("  add   the site\n\nvisit \t to today  \n") == "Add the site visit to today.")
    }

    @Test func alreadyTidyUnchanged() {
        let text = "Arun sends the render farm quote by Thursday."
        #expect(VoiceText.tidy(text) == text)
    }

    @Test func emptyInput() {
        #expect(VoiceText.tidy("") == "")
    }

    @Test func whitespaceOnlyInput() {
        #expect(VoiceText.tidy(" \n\t  ") == "")
    }

    @Test func leadingDigitUntouched() {
        #expect(VoiceText.tidy("3 invoices due today") == "3 invoices due today.")
    }

    @Test func singleWord() {
        #expect(VoiceText.tidy("yes") == "Yes.")
    }

    @Test func onlyFirstLetterCapitalised() {
        #expect(VoiceText.tidy("tell arun and ravi about the IST call")
                == "Tell arun and ravi about the IST call.")
    }
}
