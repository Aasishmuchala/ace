import SwiftUI
import UIKit
import Vision
import VisionKit

/// VisionKit's live scanner, set to QR codes only, one item at a time, wrapped for SwiftUI.
///
/// Each recognised payload is handed to `onPayload` at once and kept nowhere here. When `onPayload` returns true
/// (the payload passed the code rules) scanning stops before anything else happens; it starts again when the
/// screen sets `isScanning` back to true. Show it only when `DeskScannerView.isReady`.
struct DeskScannerView: UIViewControllerRepresentable {
    /// Whether the camera should be reading codes now.
    var isScanning: Bool
    /// Called with each new QR payload; return true to stop scanning.
    var onPayload: @MainActor (String) -> Bool

    /// The device has the scanner (the simulator does not).
    @MainActor static var isSupported: Bool { DataScannerViewController.isSupported }

    /// The device has the scanner and the camera may be used.
    @MainActor static var isReady: Bool {
        DataScannerViewController.isSupported && DataScannerViewController.isAvailable
    }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])],
            qualityLevel: .balanced,
            recognizesMultipleItems: false,
            isHighFrameRateTrackingEnabled: false,
            isPinchToZoomEnabled: true,
            isGuidanceEnabled: true,
            isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
        context.coordinator.onPayload = onPayload
        if isScanning, !scanner.isScanning {
            try? scanner.startScanning()
        } else if !isScanning, scanner.isScanning {
            scanner.stopScanning()
        }
    }

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.stopScanning()
        scanner.delegate = nil
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(onPayload: onPayload)
    }

    @MainActor
    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        var onPayload: @MainActor (String) -> Bool

        init(onPayload: @escaping @MainActor (String) -> Bool) {
            self.onPayload = onPayload
        }

        func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem],
                         allItems: [RecognizedItem]) {
            for item in addedItems {
                guard case .barcode(let barcode) = item, let payload = barcode.payloadStringValue else { continue }
                if onPayload(payload) {
                    dataScanner.stopScanning()
                    return
                }
            }
        }

        func dataScanner(_ dataScanner: DataScannerViewController, didTapOn item: RecognizedItem) {
            guard case .barcode(let barcode) = item, let payload = barcode.payloadStringValue else { return }
            if onPayload(payload) { dataScanner.stopScanning() }
        }
    }
}
