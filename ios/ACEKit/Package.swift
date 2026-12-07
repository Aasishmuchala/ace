// swift-tools-version: 6.2
// ACEKit: the app's models, API protocol, fixture and live clients, and the action runner.
// No dependencies. Most Swift checks run here with `swift test` on the Mac.
import PackageDescription

let package = Package(
    name: "ACEKit",
    platforms: [.iOS(.v26), .macOS(.v14)],
    products: [
        .library(name: "ACEKit", targets: ["ACEKit"])
    ],
    targets: [
        .target(name: "ACEKit"),
        .testTarget(
            name: "ACEKitTests",
            dependencies: ["ACEKit"],
            resources: [.copy("Fixtures")]
        )
    ],
    swiftLanguageModes: [.v6]
)
