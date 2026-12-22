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

// MARK: - Key button

/// A button that reports press and release, so several buttons can be held
/// at the same time (steering + accelerate + brake).
final class KeyButton: UIButton {
    var specID: String = ""
    var keyCode: String = ""
    var isTapOnly: Bool = false
    var fixedCornerRadius: CGFloat = 0
    var isEditing: Bool = false
    var isSelectedForEdit: Bool = false {
        didSet { refreshLook() }
    }
    var onDown: ((String) -> Void)?
    var onUp: ((String) -> Void)?
    var onTap: ((String) -> Void)?

    private weak var activeTouch: UITouch?
    private var active = false
    private let idleColor = UIColor(white: 0.04, alpha: 0.42)
    private let activeColor = UIColor(red: 0.48, green: 0.93, blue: 0.18, alpha: 0.62)
    private let normalBorder = UIColor(white: 1, alpha: 0.30).cgColor
    private let editBorder = UIColor(white: 1, alpha: 0.85).cgColor
    private let selectedBorder = UIColor(red: 1.0, green: 0.85, blue: 0.2, alpha: 1).cgColor

    override var isHighlighted: Bool {
        didSet { refreshLook() }
    }

    func apply(spec: ControlButtonSpec) {
        specID = spec.id
        keyCode = spec.keyCode
        isTapOnly = spec.tapOnly
        fixedCornerRadius = spec.tapOnly ? 9 : 0
        alpha = max(0.15, min(1, spec.opacity))
        setTitle(spec.label, for: .normal)
        setNeedsLayout()
        refreshLook()
    }

    func refreshLook() {
        backgroundColor = (isHighlighted || active) && !isEditing ? activeColor : idleColor
        if isEditing {
            layer.borderColor = isSelectedForEdit ? selectedBorder : editBorder
            layer.borderWidth = isSelectedForEdit ? 2.5 : 2
        } else {
            layer.borderColor = normalBorder
            layer.borderWidth = 1.5
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let side = min(bounds.width, bounds.height)
        layer.cornerRadius = fixedCornerRadius > 0 ? min(fixedCornerRadius, side / 2) : side / 2
        let count = title(for: .normal)?.count ?? 1
        let ratio: CGFloat
        if isTapOnly {
            ratio = count <= 1 ? 0.40 : (count <= 3 ? 0.32 : 0.26)
        } else {
            ratio = count <= 1 ? 0.38 : (count <= 4 ? 0.24 : 0.17)
        }
        titleLabel?.font = .systemFont(ofSize: max(9, side * ratio), weight: isTapOnly ? .bold : .heavy)
    }

    // Touch handling uses the identity of the finger (UITouch) that pressed
    // the button. The key stays held until that same finger lifts or the touch
    // is cancelled, even when the finger slides off the button. A finger that
    // slides onto the button from elsewhere never presses it.
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard !isEditing, activeTouch == nil, !active else { return }
        guard let touch = touches.first else { return }
        activeTouch = touch
        active = true
        refreshLook()
        if isTapOnly {
            onTap?(keyCode)
        } else {
            onDown?(keyCode)
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        // Do nothing. The press continues while the owning finger moves.
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let owner = activeTouch, touches.contains(where: { $0 === owner }) else { return }
        finish()
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let owner = activeTouch, touches.contains(where: { $0 === owner }) else { return }
        finish()
    }

    func finish() {
        activeTouch = nil
        guard active else { return }
        active = false
        refreshLook()
        if !isTapOnly {
            onUp?(keyCode)
        }
    }
}

// MARK: - Pointer mode and helpers

/// How a finger on the game area controls the in-game mouse.
/// `pad` = trackpad-style virtual cursor (relative movement, tap to click,
/// hold or second tap to drag).
/// `touch` = direct touch (the finger point is the mouse point).
enum PointerMode: String {
    case pad
    case touch

    static let storageKey = "pointerMode"

    static func load() -> PointerMode {
        guard let raw = UserDefaults.standard.string(forKey: storageKey),
              let mode = PointerMode(rawValue: raw) else { return .pad }
        return mode
    }

    func save() {
        UserDefaults.standard.set(rawValue, forKey: PointerMode.storageKey)
    }
}

/// Visible mouse cursor for the trackpad pointer. The hot spot is the arrow tip.
final class PointerCursorView: UIView {
    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        isOpaque = false
        isUserInteractionEnabled = false
        contentMode = .redraw
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.55
        layer.shadowRadius = 3
        layer.shadowOffset = CGSize(width: 0, height: 1)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func draw(_ rect: CGRect) {
        // Classic arrow, drawn in a 24 x 24 box and scaled to the view.
        let s = min(bounds.width, bounds.height) / 24.0
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x * s, y: y * s) }
        let path = UIBezierPath()
        path.move(to: p(1, 1))
        path.addLine(to: p(1, 21))
        path.addLine(to: p(6.2, 16.2))
        path.addLine(to: p(9.6, 23.2))
        path.addLine(to: p(12.6, 21.8))
        path.addLine(to: p(9.2, 15))
        path.addLine(to: p(15.6, 14.6))
        path.close()
        UIColor.white.setFill()
        path.fill()
        UIColor.black.setStroke()
        path.lineWidth = max(1.5, 1.4 * s)
        path.lineJoinStyle = .round
        path.stroke()
    }
}

// MARK: - Overlay

/// Transparent overlay with the touch controls. Touches outside the buttons
/// pass through to the web view underneath.
final class TouchControlsView: UIView {

    var onKeyDown: ((String) -> Void)?
    var onKeyUp: ((String) -> Void)?
    var onTap: ((String) -> Void)?
    var onPickSetup: (() -> Void)?
    var onToggleKeys: (() -> Void)?
    var onPickFps: (() -> Void)?
    var onRequestAddKey: (() -> Void)?
    var onEditModeChanged: ((Bool) -> Void)?
    var onPointerSetPos: ((CGPoint) -> Void)?
    var onPointerMove: ((CGPoint) -> Void)?
    var onPointerDown: (() -> Void)?
    var onPointerUp: (() -> Void)?
    var onPointerClick: ((CGPoint) -> Void)?
    /// Two-finger scroll in cursor mode: (page scroll delta, finger midpoint).
    var onPointerScroll: ((CGPoint, CGPoint) -> Void)?
    var onToggleSteam: (() -> Void)?
    var onToggleType: (() -> Void)?
    var onToggleFiles: (() -> Void)?
    var onTogglePageMenu: (() -> Void)?
    var onToggleLog: (() -> Void)?

    private var specs: [ControlButtonSpec] = []
    private var buttons: [String: KeyButton] = [:]
    private var selectedID: String?
    private(set) var isEditing = false
    private var controlsVisible = false
    private var pinchBaseSize: CGFloat = 0
    private(set) var pointerMode: PointerMode = PointerMode.load()

    private let setupButton = TouchControlsView.makePill("Setup")
    private let keysButton = TouchControlsView.makePill("Hide keys")
    private let fpsButton = TouchControlsView.makePill("FPS: 60")
    private let pointerButton = TouchControlsView.makePill("Cursor")
    private let moreButton = TouchControlsView.makePill("More")
    private let editButton = TouchControlsView.makePill("Edit")
    private let steamButton = TouchControlsView.makePill("Steam")
    private let typeButton = TouchControlsView.makePill("Type")
    private let filesButton = TouchControlsView.makePill("Files")
    private let logButton = TouchControlsView.makePill("Log")
    // One floating menu bar that holds all overlay controls. It can be
    // dragged anywhere on the screen, collapsed to a small handle, and its
    // position and collapsed state are saved.
    private let menuBar = UIView()
    private let collapseButton = TouchControlsView.makePill("")
    private let expandButton = TouchControlsView.makePill("")
    private let menuGrip = UILabel()
    private var menuCollapsed = false
    private var menuCenterFraction: CGPoint?
    private let cursorView = PointerCursorView(frame: .zero)

    private static let menuPillWidths: [CGFloat] = [52, 78, 100, 62, 50, 46, 52, 46, 46, 44]
    private static let menuGripWidth: CGFloat = 12
    private static let menuCollapseWidth: CGFloat = 30
    private static let menuGap: CGFloat = 5
    private static let menuPadding: CGFloat = 6
    private static let menuHeight: CGFloat = 40
    private let expandSide: CGFloat = 38
    private static let menuCxKey = "menuBarCx"
    private static let menuCyKey = "menuBarCy"
    private static let menuCollapsedKey = "menuBarCollapsed"

    private var menuBarWidth: CGFloat {
        let pills = TouchControlsView.menuPillWidths.reduce(0, +)
        let gaps = CGFloat(TouchControlsView.menuPillWidths.count + 1) * TouchControlsView.menuGap
        return TouchControlsView.menuGripWidth + pills + TouchControlsView.menuCollapseWidth + gaps + 2 * TouchControlsView.menuPadding
    }

    private var cursorPoint = CGPoint.zero
    private var cursorHiddenWork: DispatchWorkItem?
    private weak var padTouch: UITouch?
    private var padTouchStart = CGPoint.zero
    private var padTouchLast = CGPoint.zero
    private var padTouchStartTime: TimeInterval = 0
    private var padTouchMoved = false
    private var padDragging = false
    private var padQuickDragArmed = false
    private var padTapTime: TimeInterval = 0
    private var padHoldWork: DispatchWorkItem?
    private var scrollTouches: [UITouch] = []
    private var scrollLastMid = CGPoint.zero
    private var scrollActive = false
    private weak var lingeringTouch: UITouch?
    private let cursorSide: CGFloat = 30

    private let editPanel = UIView()
    private let hintLabel = UILabel()
    private let sizeLabel = UILabel()
    private let sizeSlider = UISlider()
    private let opacityLabel = UILabel()
    private let opacitySlider = UISlider()
    private let tapButton = TouchControlsView.makePill("Tap: Off")
    private let deleteButton = TouchControlsView.makePill("Delete")
    private let addButton = TouchControlsView.makePill("+ Add key")
    private let doneButton = TouchControlsView.makePill("Done")
    private var selectionControls: [UIView] = []

    override init(frame: CGRect) {
        super.init(frame: frame)

        backgroundColor = .clear
        isOpaque = false
        isMultipleTouchEnabled = true
        autoresizingMask = [.flexibleWidth, .flexibleHeight]

        specs = ControlButtonSpec.load()
        for spec in specs {
            let button = makeButton(for: spec)
            buttons[spec.id] = button
            addSubview(button)
        }

        let defaults = UserDefaults.standard
        if defaults.object(forKey: Self.menuCxKey) != nil, defaults.object(forKey: Self.menuCyKey) != nil {
            menuCenterFraction = CGPoint(
                x: CGFloat(defaults.double(forKey: Self.menuCxKey)),
                y: CGFloat(defaults.double(forKey: Self.menuCyKey))
            )
        }
        menuCollapsed = defaults.bool(forKey: Self.menuCollapsedKey)
        buildMenu()
        addSubview(menuBar)
        addSubview(expandButton)
        menuBar.isHidden = menuCollapsed
        expandButton.isHidden = !menuCollapsed

        buildEditPanel()
        addSubview(editPanel)
        editPanel.isHidden = true

        cursorView.frame = CGRect(x: 0, y: 0, width: cursorSide, height: cursorSide)
        cursorView.isHidden = true
        addSubview(cursorView)
        updatePointerUI()

        setControlsVisible(false)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Public API

    /// Show or hide the driving and menu buttons. The floating menu bar
    /// stays visible all the time.
    func setControlsVisible(_ visible: Bool) {
        controlsVisible = visible
        for button in buttons.values {
            button.isHidden = !visible
            button.isUserInteractionEnabled = visible
        }
        editPanel.isHidden = !(isEditing && visible)
    }

    func setKeysTitle(_ title: String) {
        keysButton.setTitle(title, for: .normal)
    }

    func setFpsTitle(_ title: String) {
        fpsButton.setTitle(title, for: .normal)
    }

    /// Adds a new button bound to the given key and selects it for editing.
    @discardableResult
    func addKey(label: String, code: String) -> Bool {
        let spec = ControlButtonSpec(
            id: "key-" + UUID().uuidString,
            label: label,
            keyCode: code,
            tapOnly: false,
            cx: 0.5,
            cy: 0.5,
            size: 0.18,
            opacity: 1
        )
        specs.append(spec)
        let button = makeButton(for: spec)
        buttons[spec.id] = button
        insertSubview(button, at: 0)
        if isEditing {
            button.isEditing = true
            button.isHidden = !controlsVisible
            button.isUserInteractionEnabled = controlsVisible
        }
        button.refreshLook()
        select(spec.id)
        saveSpecs()
        applyFrames()
        return true
    }

    func setEditing(_ on: Bool) {
        guard isEditing != on else { return }
        if on { cancelPointerPress() }
        isEditing = on
        editButton.setTitle(on ? "Done" : "Edit", for: .normal)
        selectedID = nil
        for button in buttons.values {
            button.isEditing = on
            button.isSelectedForEdit = false
            button.finish()
            button.gestureRecognizers?.forEach { $0.isEnabled = on }
            button.refreshLook()
        }
        editPanel.isHidden = !(on && controlsVisible)
        updatePanel()
        if on { bringSubviewToFront(editPanel) }
        if !on { saveSpecs() }
    }

    // MARK: - Button creation

    private func makeButton(for spec: ControlButtonSpec) -> KeyButton {
        let button = KeyButton(frame: .zero)
        button.apply(spec: spec)
        button.setTitleColor(.white, for: .normal)
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.5
        button.layer.cornerCurve = .continuous
        button.layer.borderWidth = 1.5
        button.layer.borderColor = UIColor(white: 1, alpha: 0.30).cgColor
        button.isMultipleTouchEnabled = true
        button.onDown = { [weak self] code in self?.onKeyDown?(code) }
        button.onUp = { [weak self] code in self?.onKeyUp?(code) }
        button.onTap = { [weak self] code in self?.onTap?(code) }

        let tap = UITapGestureRecognizer(target: self, action: #selector(handleButtonTap(_:)))
        let pan = UIPanGestureRecognizer(target: self, action: #selector(handleButtonPan(_:)))
        pan.maximumNumberOfTouches = 1
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(handleButtonPinch(_:)))
        tap.requiresExclusiveTouchType = false
        pan.requiresExclusiveTouchType = false
        pinch.requiresExclusiveTouchType = false
        // Edit gestures stay off during play, so they never cancel a held key.
        tap.isEnabled = false
        pan.isEnabled = false
        pinch.isEnabled = false
        tap.cancelsTouchesInView = false
        pan.cancelsTouchesInView = false
        pinch.cancelsTouchesInView = false
        button.addGestureRecognizer(tap)
        button.addGestureRecognizer(pan)
        button.addGestureRecognizer(pinch)
        return button
    }

    // MARK: - Edit panel

    private func buildEditPanel() {
        editPanel.backgroundColor = UIColor(white: 0.04, alpha: 0.86)
        editPanel.layer.cornerRadius = 12
        editPanel.layer.cornerCurve = .continuous
        editPanel.layer.borderWidth = 1
        editPanel.layer.borderColor = UIColor(white: 1, alpha: 0.28).cgColor

        hintLabel.text = "Drag a button to move it. Pinch or use the sliders to resize."
        hintLabel.textColor = .white
        hintLabel.font = .systemFont(ofSize: 12, weight: .medium)
        hintLabel.numberOfLines = 1
        hintLabel.adjustsFontSizeToFitWidth = true
        hintLabel.minimumScaleFactor = 0.7

        for label in [sizeLabel, opacityLabel] {
            label.textColor = UIColor(white: 1, alpha: 0.85)
            label.font = .systemFont(ofSize: 12, weight: .semibold)
        }
        sizeLabel.text = "Size"
        opacityLabel.text = "Opacity"

        sizeSlider.minimumValue = 36
        sizeSlider.maximumValue = 220
        sizeSlider.addTarget(self, action: #selector(handleSizeSlider), for: .valueChanged)
        opacitySlider.minimumValue = 0.15
        opacitySlider.maximumValue = 1.0
        opacitySlider.addTarget(self, action: #selector(handleOpacitySlider), for: .valueChanged)
        for slider in [sizeSlider, opacitySlider] {
            slider.widthAnchor.constraint(equalToConstant: 96).isActive = true
        }

        tapButton.addTarget(self, action: #selector(handleTapToggle), for: .touchUpInside)
        deleteButton.addTarget(self, action: #selector(handleDelete), for: .touchUpInside)
        addButton.addTarget(self, action: #selector(handleAddKey), for: .touchUpInside)
        doneButton.addTarget(self, action: #selector(handleDone), for: .touchUpInside)

        selectionControls = [sizeLabel, sizeSlider, opacityLabel, opacitySlider, tapButton, deleteButton]
        let stack = UIStackView(arrangedSubviews: [hintLabel] + selectionControls + [addButton, doneButton])
        stack.axis = .horizontal
        stack.alignment = .center
        stack.spacing = 6
        stack.translatesAutoresizingMaskIntoConstraints = false
        editPanel.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: editPanel.leadingAnchor, constant: 10),
            stack.trailingAnchor.constraint(equalTo: editPanel.trailingAnchor, constant: -10),
            stack.topAnchor.constraint(equalTo: editPanel.topAnchor, constant: 6),
            stack.bottomAnchor.constraint(equalTo: editPanel.bottomAnchor, constant: -6)
        ])
        editPanel.translatesAutoresizingMaskIntoConstraints = true
        updatePanel()
    }

    private func updatePanel() {
        let hasSelection = selectedIndex() != nil
        for view in selectionControls {
            view.isHidden = !hasSelection
        }
        hintLabel.isHidden = hasSelection
        guard let idx = selectedIndex() else { return }
        let spec = specs[idx]
        let height = max(1, bounds.height)
        let side = max(36, min(220, spec.size * height))
        sizeSlider.value = Float(side)
        opacitySlider.value = Float(max(0.15, min(1, spec.opacity)))
        tapButton.setTitle(spec.tapOnly ? "Tap: On" : "Tap: Off", for: .normal)
        deleteButton.setTitle("Delete \(spec.label)", for: .normal)
    }

    private func selectedIndex() -> Int? {
        guard let id = selectedID else { return nil }
        return specs.firstIndex(where: { $0.id == id })
    }

    private func select(_ id: String?) {
        selectedID = id
        for (buttonID, button) in buttons {
            button.isSelectedForEdit = (buttonID == id)
        }
        updatePanel()
    }

    // MARK: - Editing gestures and controls

    @objc private func handleButtonTap(_ gesture: UITapGestureRecognizer) {
        guard isEditing, let button = gesture.view as? KeyButton else { return }
        select(button.specID)
    }

    @objc private func handleButtonPan(_ gesture: UIPanGestureRecognizer) {
        guard isEditing, let button = gesture.view as? KeyButton,
              let idx = specs.firstIndex(where: { $0.id == button.specID }) else { return }
        if selectedID != button.specID { select(button.specID) }
        let w = max(1, bounds.width)
        let h = max(1, bounds.height)
        switch gesture.state {
        case .began, .changed:
            let t = gesture.translation(in: self)
            gesture.setTranslation(.zero, in: self)
            let nx = min(max(specs[idx].cx * w + t.x, 0), w)
            let ny = min(max(specs[idx].cy * h + t.y, 0), h)
            specs[idx].cx = nx / w
            specs[idx].cy = ny / h
            applyFrames()
        case .ended, .cancelled, .failed:
            saveSpecs()
        default:
            break
        }
    }

    @objc private func handleButtonPinch(_ gesture: UIPinchGestureRecognizer) {
        guard isEditing, let button = gesture.view as? KeyButton,
              let idx = specs.firstIndex(where: { $0.id == button.specID }) else { return }
        if selectedID != button.specID { select(button.specID) }
        let h = max(1, bounds.height)
        switch gesture.state {
        case .began:
            pinchBaseSize = specs[idx].size * h
        case .changed:
            let side = min(max(pinchBaseSize * gesture.scale, 36), 220)
            specs[idx].size = side / h
            applyFrames()
            updatePanel()
        case .ended, .cancelled, .failed:
            saveSpecs()
        default:
            break
        }
    }

    @objc private func handleSizeSlider() {
        guard let idx = selectedIndex() else { return }
        let h = max(1, bounds.height)
        specs[idx].size = CGFloat(sizeSlider.value) / h
        applyFrames()
    }

    @objc private func handleOpacitySlider() {
        guard let idx = selectedIndex() else { return }
        specs[idx].opacity = CGFloat(opacitySlider.value)
        applyFrames()
    }

    @objc private func handleTapToggle() {
        guard let idx = selectedIndex() else { return }
        specs[idx].tapOnly.toggle()
        let spec = specs[idx]
        buttons[spec.id]?.apply(spec: spec)
        buttons[spec.id]?.isEditing = true
        buttons[spec.id]?.isSelectedForEdit = true
        updatePanel()
        applyFrames()
        saveSpecs()
    }

    @objc private func handleDelete() {
        guard let idx = selectedIndex() else { return }
        let spec = specs[idx]
        specs.remove(at: idx)
        buttons[spec.id]?.removeFromSuperview()
        buttons[spec.id] = nil
        selectedID = nil
        updatePanel()
        applyFrames()
        saveSpecs()
    }

    @objc private func handleAddKey() {
        saveSpecs()
        onRequestAddKey?()
    }

    @objc private func handleDone() {
        setEditing(false)
        onEditModeChanged?(false)
    }

    @objc private func handleEditTap() {
        let next = !isEditing
        setEditing(next)
        onEditModeChanged?(next)
    }

    @objc private func handleSteamTap() {
        onToggleSteam?()
    }

    @objc private func handleTypeTap() {
        onToggleType?()
    }

    @objc private func handleFilesTap() {
        onToggleFiles?()
    }

    @objc private func handleLogTap() {
        onToggleLog?()
    }

    private func saveSpecs() {
        ControlButtonSpec.save(specs)
    }

    // MARK: - Trackpad pointer

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard pointerMode == .pad, !isEditing else { return }
        if scrollActive { return }
        if let owner = padTouch {
            // A second finger starts a two-finger scroll, like on a Mac
            // trackpad. It does not move the cursor or press the mouse.
            guard let second = touches.first(where: { $0 !== owner }) else { return }
            beginPadScroll(first: owner, second: second)
            return
        }
        guard let touch = touches.first else { return }
        if let lingering = lingeringTouch {
            if touch === lingering { return }
            lingeringTouch = nil
        }
        padTouch = touch
        let loc = touch.location(in: self)
        padTouchStart = loc
        padTouchLast = loc
        padTouchStartTime = touch.timestamp
        padTouchMoved = false
        padDragging = false
        clampCursor()
        showCursor()
        onPointerSetPos?(cursorPoint)
        let sinceLastTap = touch.timestamp - padTapTime
        if padTapTime > 0 && sinceLastTap >= 0 && sinceLastTap < 0.35 {
            // A second quick press can start a drag. Do not press the mouse
            // button until the finger moves: a click followed by a quick move
            // must be one click, not a second click at the move's start.
            padQuickDragArmed = true
        } else {
            let work = DispatchWorkItem { [weak self] in
                guard let self = self, let owner = self.padTouch, owner === touch, !self.padTouchMoved else { return }
                // Press and hold, then slide, gives a mouse drag.
                self.startPadDrag()
            }
            padHoldWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: work)
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        if scrollActive {
            guard scrollTouches.count == 2 else { return }
            let mid = midpoint(of: scrollTouches[0], scrollTouches[1])
            let dx = mid.x - scrollLastMid.x
            let dy = mid.y - scrollLastMid.y
            scrollLastMid = mid
            if dx != 0 || dy != 0 {
                // Natural scrolling: sliding two fingers up moves the page down.
                onPointerScroll?(CGPoint(x: -dx, y: -dy), mid)
            }
            return
        }
        guard let owner = padTouch, let touch = touches.first(where: { $0 === owner }) else { return }
        let loc = touch.location(in: self)
        let dx = loc.x - padTouchLast.x
        let dy = loc.y - padTouchLast.y
        padTouchLast = loc
        if hypot(loc.x - padTouchStart.x, loc.y - padTouchStart.y) > 8 {
            padTouchMoved = true
            padHoldWork?.cancel()
            padHoldWork = nil
        }
        if padQuickDragArmed && !padDragging && padTouchMoved {
            padQuickDragArmed = false
            startPadDrag()
        }
        if dx != 0 || dy != 0 {
            moveCursor(dx: dx, dy: dy)
            onPointerMove?(CGPoint(x: dx, y: dy))
        }
        showCursor()
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        if scrollActive {
            endScrollTouches(touches)
            return
        }
        if let lingering = lingeringTouch, touches.contains(where: { $0 === lingering }) {
            lingeringTouch = nil
            return
        }
        guard let owner = padTouch, let touch = touches.first(where: { $0 === owner }) else { return }
        padTouch = nil
        padHoldWork?.cancel()
        padHoldWork = nil
        padQuickDragArmed = false
        if padDragging {
            endPadDrag()
            scheduleCursorHide(after: 1.2)
            return
        }
        let loc = touch.location(in: self)
        let moved = padTouchMoved || hypot(loc.x - padTouchStart.x, loc.y - padTouchStart.y) > 10
        let duration = touch.timestamp - padTouchStartTime
        if !moved && duration < 0.45 {
            // A short tap without movement is a left click at the cursor.
            showCursor()
            onPointerClick?(cursorPoint)
            padTapTime = touch.timestamp
        }
        scheduleCursorHide(after: 1.2)
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        if scrollActive {
            scrollTouches = []
            scrollActive = false
            lingeringTouch = nil
            scheduleCursorHide(after: 1.2)
            return
        }
        guard let owner = padTouch, touches.contains(where: { $0 === owner }) else { return }
        padTouch = nil
        padHoldWork?.cancel()
        padHoldWork = nil
        padQuickDragArmed = false
        if padDragging { endPadDrag() }
        padTapTime = 0
        scheduleCursorHide(after: 1.2)
    }

    /// Starts a two-finger scroll and cancels the cursor press/drag.
    private func beginPadScroll(first: UITouch, second: UITouch) {
        padHoldWork?.cancel()
        padHoldWork = nil
        padQuickDragArmed = false
        if padDragging { endPadDrag() }
        padTouch = nil
        padTouchMoved = true
        padTapTime = 0
        scrollTouches = [first, second]
        scrollActive = true
        scrollLastMid = midpoint(of: first, second)
        scheduleCursorHide(after: 1.2)
    }

    /// The scroll stays off until the fingers leave. The last finger down
    /// does not start a cursor move or a click.
    private func endScrollTouches(_ touches: Set<UITouch>) {
        scrollTouches.removeAll { t in touches.contains(where: { $0 === t }) }
        if scrollTouches.count < 2 {
            if let left = scrollTouches.first { lingeringTouch = left }
            scrollTouches = []
            scrollActive = false
        }
    }

    private func midpoint(of a: UITouch, _ b: UITouch) -> CGPoint {
        let p1 = a.location(in: self)
        let p2 = b.location(in: self)
        return CGPoint(x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2)
    }

    /// Holds the mouse button down at the cursor (start of a drag).
    private func startPadDrag() {
        padHoldWork?.cancel()
        padHoldWork = nil
        guard !padDragging else { return }
        padDragging = true
        padTapTime = 0
        showCursor()
        onPointerDown?()
    }

    private func endPadDrag() {
        guard padDragging else { return }
        padDragging = false
        padTapTime = 0
        onPointerUp?()
    }

    private func updatePointerUI() {
        pointerButton.setTitle(pointerMode == .pad ? "Cursor" : "Touch", for: .normal)
        if pointerMode != .pad { hideCursor() }
    }

    private func moveCursor(dx: CGFloat, dy: CGFloat) {
        cursorPoint.x = min(max(cursorPoint.x + dx, 0), max(0, bounds.width))
        cursorPoint.y = min(max(cursorPoint.y + dy, 0), max(0, bounds.height))
        positionCursor()
    }

    private func clampCursor() {
        guard bounds.width > 0, bounds.height > 0 else { return }
        if cursorPoint == .zero { cursorPoint = CGPoint(x: bounds.midX, y: bounds.midY) }
        cursorPoint.x = min(max(cursorPoint.x, 0), bounds.width)
        cursorPoint.y = min(max(cursorPoint.y, 0), bounds.height)
        positionCursor()
    }

    private func positionCursor() {
        let scale = cursorSide / 24.0
        cursorView.frame = CGRect(
            x: cursorPoint.x - scale,
            y: cursorPoint.y - scale,
            width: cursorSide,
            height: cursorSide
        )
    }

    private func showCursor() {
        guard pointerMode == .pad else { return }
        cursorHiddenWork?.cancel()
        cursorHiddenWork = nil
        cursorView.isHidden = false
    }

    private func hideCursor() {
        cursorHiddenWork?.cancel()
        cursorHiddenWork = nil
        cursorView.isHidden = true
    }

    private func scheduleCursorHide(after delay: TimeInterval) {
        cursorHiddenWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            if self.padTouch == nil && !self.padDragging { self.cursorView.isHidden = true }
        }
        cursorHiddenWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    /// Ends any pointer press (used for edit mode, app switch, mode change).
    func cancelPointerPress() {
        padHoldWork?.cancel()
        padHoldWork = nil
        padTouch = nil
        padDragging = false
        padQuickDragArmed = false
        padTapTime = 0
        scrollTouches = []
        scrollActive = false
        lingeringTouch = nil
        hideCursor()
    }

    @objc private func handlePointerTap() {
        pointerMode = pointerMode == .pad ? .touch : .pad
        pointerMode.save()
        cancelPointerPress()
        updatePointerUI()
    }

    @objc private func handleMoreTap() {
        onTogglePageMenu?()
    }

    // MARK: - Layout

    private func applyFrames() {
        let w = bounds.width
        let h = bounds.height
        guard w > 0, h > 0 else { return }
        for spec in specs {
            guard let button = buttons[spec.id] else { continue }
            let side = max(36, min(0.75 * h, spec.size * h))
            button.frame = CGRect(
                x: spec.cx * w - side / 2,
                y: spec.cy * h - side / 2,
                width: side,
                height: side
            )
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        applyFrames()

        let w = bounds.width
        let h = bounds.height
        let ins = safeAreaInsets

        // Edit panel, top-center.
        let panelWidth = min(max(200, w - 2 * max(12, max(ins.left, ins.right)) - 12), 640)
        editPanel.frame = CGRect(x: (w - panelWidth) / 2, y: ins.top + 52, width: panelWidth, height: 42)

        // Floating menu bar, default bottom-center. The saved center is a
        // fraction of the screen, so it stays in place on other sizes.
        let menuSize = CGSize(width: menuBarWidth, height: Self.menuHeight)
        let defaultCenter = CGPoint(x: w / 2, y: h - ins.bottom - 6 - menuSize.height / 2)
        let baseCenter = menuCenterFraction.map { CGPoint(x: $0.x * w, y: $0.y * h) } ?? defaultCenter
        menuBar.bounds = CGRect(origin: .zero, size: menuSize)
        menuBar.center = clampMenuCenter(baseCenter, size: menuSize)
        let handleSize = CGSize(width: expandSide, height: expandSide)
        let handleCenter = clampMenuCenter(baseCenter, size: handleSize)
        expandButton.frame = CGRect(
            x: handleCenter.x - expandSide / 2,
            y: handleCenter.y - expandSide / 2,
            width: expandSide,
            height: expandSide
        )
        expandButton.layer.cornerRadius = expandSide / 2
        clampCursor()
    }

    // MARK: - Floating menu bar

    private func buildMenu() {
        menuBar.backgroundColor = UIColor(white: 0.04, alpha: 0.72)
        menuBar.layer.cornerRadius = 12
        menuBar.layer.cornerCurve = .continuous
        menuBar.layer.borderWidth = 1
        menuBar.layer.borderColor = UIColor(white: 1, alpha: 0.22).cgColor
        menuBar.isMultipleTouchEnabled = true

        menuGrip.text = "⋮⋮"
        menuGrip.textColor = UIColor(white: 1, alpha: 0.55)
        menuGrip.font = .systemFont(ofSize: 13, weight: .bold)
        menuGrip.textAlignment = .center
        menuGrip.isUserInteractionEnabled = false
        menuGrip.translatesAutoresizingMaskIntoConstraints = false

        // Symbols instead of text glyphs, so the icon is centered on both axes.
        let chevron = UIImage(systemName: "chevron.down", withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .bold))
        collapseButton.setImage(chevron, for: .normal)
        collapseButton.tintColor = .white
        collapseButton.accessibilityLabel = "Collapse menu"
        let menuIcon = UIImage(systemName: "line.3.horizontal", withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .bold))
        expandButton.setImage(menuIcon, for: .normal)
        expandButton.tintColor = .white
        expandButton.accessibilityLabel = "Show menu"
        expandButton.backgroundColor = UIColor(white: 0.04, alpha: 0.72)
        expandButton.layer.borderColor = UIColor(white: 1, alpha: 0.28).cgColor

        let pills = [setupButton, keysButton, fpsButton, pointerButton, moreButton, editButton, steamButton, typeButton, filesButton, logButton, collapseButton]
        let widths = Self.menuPillWidths + [Self.menuCollapseWidth]
        for pill in pills {
            pill.translatesAutoresizingMaskIntoConstraints = false
            pill.heightAnchor.constraint(equalToConstant: 30).isActive = true
        }
        for (pill, width) in zip(pills, widths) {
            pill.widthAnchor.constraint(equalToConstant: width).isActive = true
        }
        menuGrip.widthAnchor.constraint(equalToConstant: Self.menuGripWidth).isActive = true

        let stack = UIStackView(arrangedSubviews: [menuGrip, setupButton, keysButton, fpsButton, pointerButton, moreButton, editButton, steamButton, typeButton, filesButton, logButton, collapseButton])
        stack.axis = .horizontal
        stack.alignment = .center
        stack.spacing = Self.menuGap
        stack.translatesAutoresizingMaskIntoConstraints = false
        menuBar.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: menuBar.leadingAnchor, constant: Self.menuPadding),
            stack.trailingAnchor.constraint(equalTo: menuBar.trailingAnchor, constant: -Self.menuPadding),
            stack.topAnchor.constraint(equalTo: menuBar.topAnchor, constant: 5),
            stack.bottomAnchor.constraint(equalTo: menuBar.bottomAnchor, constant: -5)
        ])

        setupButton.addTarget(self, action: #selector(handleSetupTap), for: .touchUpInside)
        keysButton.addTarget(self, action: #selector(handleKeysTap), for: .touchUpInside)
        fpsButton.addTarget(self, action: #selector(handleFpsTap), for: .touchUpInside)
        pointerButton.addTarget(self, action: #selector(handlePointerTap), for: .touchUpInside)
        moreButton.addTarget(self, action: #selector(handleMoreTap), for: .touchUpInside)
        editButton.addTarget(self, action: #selector(handleEditTap), for: .touchUpInside)
        steamButton.addTarget(self, action: #selector(handleSteamTap), for: .touchUpInside)
        typeButton.addTarget(self, action: #selector(handleTypeTap), for: .touchUpInside)
        filesButton.addTarget(self, action: #selector(handleFilesTap), for: .touchUpInside)
        logButton.addTarget(self, action: #selector(handleLogTap), for: .touchUpInside)
        collapseButton.addTarget(self, action: #selector(handleCollapseTap), for: .touchUpInside)
        expandButton.addTarget(self, action: #selector(handleExpandTap), for: .touchUpInside)

        // Drag the bar or the collapsed handle anywhere on the screen.
        for view in [menuBar, expandButton] as [UIView] {
            let pan = UIPanGestureRecognizer(target: self, action: #selector(handleMenuPan(_:)))
            pan.maximumNumberOfTouches = 1
            view.addGestureRecognizer(pan)
        }
    }

    @objc private func handleMenuPan(_ gesture: UIPanGestureRecognizer) {
        let active: UIView = menuCollapsed ? expandButton : menuBar
        let size = menuCollapsed
            ? CGSize(width: expandSide, height: expandSide)
            : CGSize(width: menuBarWidth, height: Self.menuHeight)
        let t = gesture.translation(in: self)
        gesture.setTranslation(.zero, in: self)
        let center = clampMenuCenter(CGPoint(x: active.center.x + t.x, y: active.center.y + t.y), size: size)
        active.center = center
        switch gesture.state {
        case .ended, .cancelled, .failed:
            saveMenuCenter(center, size: size)
        default:
            break
        }
    }

    @objc private func handleCollapseTap() {
        setMenuCollapsed(true)
    }

    @objc private func handleExpandTap() {
        setMenuCollapsed(false)
    }

    private func setMenuCollapsed(_ collapsed: Bool) {
        menuCollapsed = collapsed
        UserDefaults.standard.set(collapsed, forKey: Self.menuCollapsedKey)
        menuBar.isHidden = collapsed
        expandButton.isHidden = !collapsed
        setNeedsLayout()
    }

    /// Keeps the menu bar or its handle fully on screen, inside the safe area.
    private func clampMenuCenter(_ point: CGPoint, size: CGSize) -> CGPoint {
        let w = bounds.width
        let h = bounds.height
        guard w > 0, h > 0 else { return point }
        let ins = safeAreaInsets
        let minX = max(4, ins.left) + size.width / 2
        let maxX = w - max(4, ins.right) - size.width / 2
        let minY = max(4, ins.top) + size.height / 2
        let maxY = h - max(4, ins.bottom) - size.height / 2
        let x = maxX >= minX ? min(max(point.x, minX), maxX) : w / 2
        let y = maxY >= minY ? min(max(point.y, minY), maxY) : h / 2
        return CGPoint(x: x, y: y)
    }

    private func saveMenuCenter(_ center: CGPoint, size: CGSize) {
        guard bounds.width > 0, bounds.height > 0 else { return }
        let c = clampMenuCenter(center, size: size)
        let fx = c.x / bounds.width
        let fy = c.y / bounds.height
        menuCenterFraction = CGPoint(x: fx, y: fy)
        let defaults = UserDefaults.standard
        defaults.set(Double(fx), forKey: Self.menuCxKey)
        defaults.set(Double(fy), forKey: Self.menuCyKey)
    }

    /// Pass through touches that do not land on a control (direct-touch mode).
    /// In pad mode the overlay takes empty-area touches to move the pointer.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        if hit === self { return pointerMode == .pad ? self : nil }
        return hit
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        setNeedsLayout()
    }

    // MARK: - Actions

    @objc private func handleSetupTap() {
        onPickSetup?()
    }

    @objc private func handleKeysTap() {
        onToggleKeys?()
    }

    @objc private func handleFpsTap() {
        onPickFps?()
    }

    // MARK: - Factory

    private static func makePill(_ title: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.7
        button.titleLabel?.textAlignment = .center
        button.contentHorizontalAlignment = .center
        button.contentVerticalAlignment = .center
        button.imageView?.contentMode = .center
        button.contentEdgeInsets = UIEdgeInsets(top: 0, left: 6, bottom: 0, right: 6)
        button.backgroundColor = UIColor(white: 0.04, alpha: 0.55)
        button.layer.cornerRadius = 9
        button.layer.cornerCurve = .continuous
        button.layer.borderWidth = 1
        button.layer.borderColor = UIColor(white: 1, alpha: 0.25).cgColor
        button.isMultipleTouchEnabled = true
        return button
    }
}
