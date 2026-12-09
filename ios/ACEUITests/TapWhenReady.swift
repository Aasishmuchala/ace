import XCTest

extension XCUIElement {
    /// Taps the element once it can be hit.
    ///
    /// After typing, the composer is still moving with the keyboard. On a loaded machine a test reached for the send
    /// button before it had settled: XCUITest found no hit point, the tap landed nowhere, and nothing was sent. This
    /// waits and then taps once. There is no second tap, so nothing can be sent twice.
    func tapWhenReady(timeout: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
        let ready = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == true AND isHittable == true"), object: self)
        XCTAssertEqual(XCTWaiter().wait(for: [ready], timeout: timeout), .completed,
                       "\(self) cannot be tapped", file: file, line: line)
        tap()
    }
}
