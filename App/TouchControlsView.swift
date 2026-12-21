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

    override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
        if isEditing { return false }
        let keep = super.beginTracking(touch, with: event)
        if keep && !active {
            active = true
            refreshLook()
            if isTapOnly {
                onTap?(keyCode)
            } else {
                onDown?(keyCode)
            }
        }
        return keep
    }

    override func endTracking(_ touch: UITouch?, with event: UIEvent?) {
        super.endTracking(touch, with: event)
        finish()
    }

    override func cancelTracking(with event: UIEvent?) {
        super.cancelTracking(with: event)
        finish()
    }

    func finish() {
        guard active else { return }
        active = false
        refreshLook()
        if !isTapOnly {
            onUp?(keyCode)
        }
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

    private var specs: [ControlButtonSpec] = []
    private var buttons: [String: KeyButton] = [:]
    private var selectedID: String?
    private(set) var isEditing = false
    private var controlsVisible = false
    private var pinchBaseSize: CGFloat = 0

    private let setupButton = TouchControlsView.makePill("Setup file")
    private let keysButton = TouchControlsView.makePill("Hide keys")
    private let fpsButton = TouchControlsView.makePill("FPS: 60")
    private let editButton = TouchControlsView.makePill("Edit")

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

        for pill in [setupButton, keysButton, fpsButton, editButton] {
            addSubview(pill)
        }
        setupButton.addTarget(self, action: #selector(handleSetupTap), for: .touchUpInside)
        keysButton.addTarget(self, action: #selector(handleKeysTap), for: .touchUpInside)
        fpsButton.addTarget(self, action: #selector(handleFpsTap), for: .touchUpInside)
        editButton.addTarget(self, action: #selector(handleEditTap), for: .touchUpInside)

        buildEditPanel()
        addSubview(editPanel)
        editPanel.isHidden = true

        setControlsVisible(false)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Public API

    /// Show or hide the driving and menu buttons. The launcher pills stay
    /// visible all the time.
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
        isEditing = on
        editButton.setTitle(on ? "Done" : "Edit", for: .normal)
        selectedID = nil
        for button in buttons.values {
            button.isEditing = on
            button.isSelectedForEdit = false
            button.finish()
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
            slider.preferredMaxLayoutWidth = 96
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

    private func saveSpecs() {
        ControlButtonSpec.save(specs)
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

        // Launcher pills, bottom-center.
        let pillHeight: CGFloat = 30
        let widths: [CGFloat] = [92, 88, 84, 58]
        let pills = [setupButton, keysButton, fpsButton, editButton]
        let pillGap: CGFloat = 6
        let total = widths.reduce(0, +) + pillGap * CGFloat(pills.count - 1)
        var px = (w - total) / 2
        let py = h - ins.bottom - 6 - pillHeight
        for (pill, width) in zip(pills, widths) {
            pill.frame = CGRect(x: px, y: py, width: width, height: pillHeight)
            px += width + pillGap
        }

        // Edit panel, top-center.
        let panelWidth = min(max(200, w - 2 * max(12, max(ins.left, ins.right)) - 12), 640)
        editPanel.frame = CGRect(x: (w - panelWidth) / 2, y: ins.top + 52, width: panelWidth, height: 42)
    }

    /// Pass through touches that do not land on a control.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit === self ? nil : hit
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
