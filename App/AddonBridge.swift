import Foundation

/// JavaScript injected at document start for the "Files" panel.
/// It loads AddonScripts/addon_worker.js (the OPFS writer, which must run in a
/// worker on iOS) and AddonScripts/addon_bridge.js (the main-thread bridge
/// `window.__tmnfFiles`) from the app bundle.
enum AddonBridge {
    static let script: String = build()

    private static func build() -> String {
        var parts: [String] = []
        let worker = load("addon_worker")
        let bridge = load("addon_bridge")
        if !worker.isEmpty,
           let data = try? JSONSerialization.data(withJSONObject: worker, options: [.fragmentsAllowed]),
           let literal = String(data: data, encoding: .utf8) {
            parts.append("window.__tmnfAddonWorkerSource = \(literal);")
        }
        if !bridge.isEmpty {
            parts.append(bridge)
        }
        return parts.joined(separator: "\n")
    }

    private static func load(_ name: String) -> String {
        if let url = Bundle.main.url(forResource: name, withExtension: "js", subdirectory: "AddonScripts"),
           let text = try? String(contentsOf: url, encoding: .utf8) {
            return text
        }
        // Fallback: if the script is copied flat into the bundle resources.
        if let url = Bundle.main.url(forResource: name, withExtension: "js"),
           let text = try? String(contentsOf: url, encoding: .utf8) {
            return text
        }
        return ""
    }
}
