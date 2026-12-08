import Foundation
import Testing
@testable import ACEKit

@Suite("Shortcut wait")
struct ShortcutWaitTests {
    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private func started(_ message: String = "m1", _ button: String = "device:shortcut:0") -> ShortcutWait {
        var wait = ShortcutWait()
        wait.start(message: message, button: button, now: t0)
        return wait
    }

    @Test("nothing waiting gives nil")
    func nothing() {
        var wait = ShortcutWait()
        #expect(wait.take(now: t0) == nil)
    }

    @Test("an answer at 0, 1 and 600 seconds is taken", arguments: [0.0, 1, 600])
    func inside(seconds: TimeInterval) {
        var wait = started()
        let card = wait.take(now: t0.addingTimeInterval(seconds))
        #expect(card?.message == "m1")
        #expect(card?.button == "device:shortcut:0")
    }

    @Test("an answer at 601 seconds is not")
    func late() {
        var wait = started()
        #expect(wait.take(now: t0.addingTimeInterval(601)) == nil)
    }

    @Test("a second answer gives nil even inside the window")
    func once() {
        var wait = started()
        #expect(wait.take(now: t0.addingTimeInterval(5)) != nil)
        #expect(wait.take(now: t0.addingTimeInterval(6)) == nil)
    }

    @Test("a late answer also forgets the card; a fresh start is taken alone")
    func lateForgets() {
        var wait = started("old", "device:shortcut:0")
        #expect(wait.take(now: t0.addingTimeInterval(601)) == nil)
        #expect(wait.take(now: t0.addingTimeInterval(602)) == nil)
        let later = t0.addingTimeInterval(1000)
        wait.start(message: "fresh", button: "device:shortcut:1", now: later)
        let card = wait.take(now: later.addingTimeInterval(10))
        #expect(card?.message == "fresh")
        #expect(card?.button == "device:shortcut:1")
        #expect(wait.take(now: later.addingTimeInterval(11)) == nil)
    }

    @Test("a new start replaces the old card")
    func replaced() {
        var wait = started("a", "device:shortcut:0")
        wait.start(message: "b", button: "device:shortcut:2", now: t0.addingTimeInterval(30))
        let card = wait.take(now: t0.addingTimeInterval(40))
        #expect(card?.message == "b")
        #expect(card?.button == "device:shortcut:2")
    }

    @Test("a clock set back gives nil")
    func clockBack() {
        var wait = started()
        #expect(wait.take(now: t0.addingTimeInterval(-1)) == nil)
    }
}
