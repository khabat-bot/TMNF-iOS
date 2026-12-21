import UIKit

// MARK: - Layout model

/// One customizable on-screen button. Positions and sizes are stored as
/// fractions of the screen, so the layout keeps working on other devices.
struct ControlButtonSpec: Codable, Equatable {
    var id: String
    var label: String
    var keyCode: String
    var tapOnly: Bool
    var cx: CGFloat      // center X, 0...1 of screen width
    var cy: CGFloat      // center Y, 0...1 of screen height
    var size: CGFloat    // side length, fraction of screen height
    var opacity: CGFloat // 0.15...1

    static let storageKey = "tmnfControlButtonsV1"

    static func defaults() -> [ControlButtonSpec] {
        [
            ControlButtonSpec(id: "steerLeft", label: "◀", keyCode: "ArrowLeft", tapOnly: false, cx: 0.062, cy: 0.867, size: 0.215, opacity: 1),
            ControlButtonSpec(id: "steerRight", label: "▶", keyCode: "ArrowRight", tapOnly: false, cx: 0.173, cy: 0.867, size: 0.215, opacity: 1),
            ControlButtonSpec(id: "gas", label: "GAS", keyCode: "ArrowUp", tapOnly: false, cx: 0.938, cy: 0.867, size: 0.215, opacity: 1),
            ControlButtonSpec(id: "brake", label: "BRAKE", keyCode: "ArrowDown", tapOnly: false, cx: 0.835, cy: 0.885, size: 0.180, opacity: 1),
            ControlButtonSpec(id: "menuLeft", label: "◀", keyCode: "ArrowLeft", tapOnly: true, cx: 0.335, cy: 0.059, size: 0.113, opacity: 1),
            ControlButtonSpec(id: "menuUp", label: "▲", keyCode: "ArrowUp", tapOnly: true, cx: 0.394, cy: 0.059, size: 0.113, opacity: 1),
            ControlButtonSpec(id: "menuDown", label: "▼", keyCode: "ArrowDown", tapOnly: true, cx: 0.454, cy: 0.059, size: 0.113, opacity: 1),
            ControlButtonSpec(id: "menuRight", label: "▶", keyCode: "ArrowRight", tapOnly: true, cx: 0.513, cy: 0.059, size: 0.113, opacity: 1),
            ControlButtonSpec(id: "menuEnter", label: "Enter", keyCode: "Enter", tapOnly: true, cx: 0.581, cy: 0.059, size: 0.149, opacity: 1),
            ControlButtonSpec(id: "menuEsc", label: "Esc", keyCode: "Escape", tapOnly: true, cx: 0.649, cy: 0.059, size: 0.123, opacity: 1)
        ]
    }

    static func load() -> [ControlButtonSpec] {
        guard let data = UserDefaults.standard.data(forKey: storageKey),
              let list = try? JSONDecoder().decode([ControlButtonSpec].self, from: data),
              !list.isEmpty else {
            return defaults()
        }
        return list
    }

    static func save(_ list: [ControlButtonSpec]) {
        guard let data = try? JSONEncoder().encode(list) else { return }
        UserDefaults.standard.set(data, forKey: storageKey)
    }
}

/// Turns a short key name typed by the user (for example "F2", "G", "Enter")
/// into a button label and a `KeyboardEvent.code` value.
enum KeyCatalog {
    static func parse(_ raw: String) -> (label: String, code: String)? {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return nil }
        let lower = text.lowercased()

        let special: [String: (String, String)] = [
            "up": ("▲", "ArrowUp"), "arrowup": ("▲", "ArrowUp"), "↑": ("▲", "ArrowUp"),
            "down": ("▼", "ArrowDown"), "arrowdown": ("▼", "ArrowDown"), "↓": ("▼", "ArrowDown"),
            "left": ("◀", "ArrowLeft"), "arrowleft": ("◀", "ArrowLeft"), "←": ("◀", "ArrowLeft"),
            "right": ("▶", "ArrowRight"), "arrowright": ("▶", "ArrowRight"), "→": ("▶", "ArrowRight"),
            "enter": ("Enter", "Enter"), "return": ("Enter", "Enter"),
            "esc": ("Esc", "Escape"), "escape": ("Esc", "Escape"),
            "space": ("Space", "Space"), "spacebar": ("Space", "Space"),
            "tab": ("Tab", "Tab"),
            "backspace": ("Bksp", "Backspace"),
            "delete": ("Del", "Delete"), "del": ("Del", "Delete"),
            "insert": ("Ins", "Insert"), "home": ("Home", "Home"), "end": ("End", "End"),
            "pageup": ("PgUp", "PageUp"), "pagedown": ("PgDn", "PageDown"),
            "shift": ("Shift", "ShiftLeft"), "ctrl": ("Ctrl", "ControlLeft"), "control": ("Ctrl", "ControlLeft"),
            "alt": ("Alt", "AltLeft"), "option": ("Alt", "AltLeft"),
            "numpadenter": ("Enter", "NumpadEnter")
        ]
        if let found = special[lower] { return found }

        if lower.range(of: "^f([1-9]|1[0-2])$", options: .regularExpression) != nil {
            let code = lower.uppercased()
            return (code, code)
        }
        if lower.count == 1, let c = lower.first, c.isASCII {
            if c.isNumber { return (String(c), "Digit" + String(c)) }
            if c.isLetter {
                let up = String(c).uppercased()
                return (up, "Key" + up)
            }
        }
        let rawCodePattern = "^(Key[A-Z]|Digit[0-9]|Numpad[0-9A-Za-z]+|Shift(Left|Right)|Control(Left|Right)|Alt(Left|Right)|Bracket(Left|Right)|Semicolon|Quote|Comma|Period|Slash|Backslash|Minus|Equal|Backquote)$"
        if text.range(of: rawCodePattern, options: .regularExpression) != nil {
            return (labelFor(code: text), text)
        }
        return nil
    }

    private static func labelFor(code: String) -> String {
        if code.hasPrefix("Key"), code.count == 4 { return String(code.suffix(1)) }
        if code.hasPrefix("Digit"), code.count == 6 { return String(code.suffix(1)) }
        return code
    }
}
