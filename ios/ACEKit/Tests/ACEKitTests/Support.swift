import Foundation
@testable import ACEKit

/// Fixtures copied in by `scripts/sync-fixtures.sh`.
enum Fixtures {
    static var directory: URL {
        Bundle.module.resourceURL!.appendingPathComponent("Fixtures")
    }

    static func data(_ name: String) throws -> Data {
        try Data(contentsOf: directory.appendingPathComponent(name))
    }

    static func designState() throws -> ACEState {
        try ACEJSON.decoder().decode(ACEState.self, from: data("state.design.json"))
    }

    static func designMessages() throws -> [Message] {
        try ACEJSON.decoder().decode([Message].self, from: data("messages.design.json"))
    }

    static func allJSONNames() throws -> [String] {
        try FileManager.default.contentsOfDirectory(atPath: directory.path)
            .filter { $0.hasSuffix(".json") }
            .sorted()
    }
}
