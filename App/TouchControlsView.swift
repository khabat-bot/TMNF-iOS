import UIKit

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
    var onPointerClick: (() -> Void)?

    private var specs: [ControlButtonSpec] = []
    private var buttons: [String: KeyButton] = [:]
    private var selectedID: String?
    private(set) var isEditing = false
    private var controlsVisible = false
    private var pinchBaseSize: CGFloat = 0
    private(set) var pointerMode: PointerMode = PointerMode.load()

    private let setupButton = TouchControlsView.makePill("Setup file")
    private let keysButton = TouchControlsView.makePill("Hide keys")
    private let fpsButton = TouchControlsView.makePill("FPS: 60")
    private let pointerButton = TouchControlsView.makePill("Pointer: Pad")
    private let editButton = TouchControlsView.makePill("Edit")
    private let clickButton = HoldButton(frame: .zero)
    private let cursorView = PointerCursorView(frame: .zero)

    private var cursorPoint = CGPoint.zero
    private var cursorHiddenWork: DispatchWorkItem?
    private weak var padTouch: UITouch?
    private var padTouchStart = CGPoint.zero
    private var padTouchLast = CGPoint.zero
    private var padTouchStartTime: TimeInterval = 0
    private var padTouchMoved = false
    private var clickHeld = false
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

        for pill in [setupButton, keysButton, fpsButton, pointerButton, editButton] {
            addSubview(pill)
        }
        setupButton.addTarget(self, action: #selector(handleSetupTap), for: .touchUpInside)
        keysButton.addTarget(self, action: #selector(handleKeysTap), for: .touchUpInside)
        fpsButton.addTarget(self, action: #selector(handleFpsTap), for: .touchUpInside)
        pointerButton.addTarget(self, action: #selector(handlePointerTap), for: .touchUpInside)
        editButton.addTarget(self, action: #selector(handleEditTap), for: .touchUpInside)

        clickButton.setTitle("Click", for: .normal)
        clickButton.setTitleColor(.white, for: .normal)
        clickButton.titleLabel?.font = .systemFont(ofSize: 15, weight: .bold)
        clickButton.backgroundColor = UIColor(white: 0.04, alpha: 0.5)
        clickButton.layer.cornerCurve = .continuous
        clickButton.layer.borderWidth = 1.5
        clickButton.layer.borderColor = UIColor(white: 1, alpha: 0.35).cgColor
        clickButton.layer.shadowColor = UIColor.black.cgColor
        clickButton.layer.shadowOpacity = 0.35
        clickButton.layer.shadowRadius = 4
        clickButton.layer.shadowOffset = CGSize(width: 0, height: 2)
        clickButton.isMultipleTouchEnabled = true
        clickButton.onDown = { [weak self] in
            guard let self = self else { return }
            self.clickHeld = true
            self.showCursor()
            self.onPointerDown?()
        }
        clickButton.onUp = { [weak self] in
            guard let self = self else { return }
            self.clickHeld = false
            self.onPointerUp?()
            self.scheduleCursorHide(after: 1.2)
        }
        addSubview(clickButton)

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

    private func saveSpecs() {
        ControlButtonSpec.save(specs)
    }

    // MARK: - Trackpad pointer

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard pointerMode == .pad, !isEditing, padTouch == nil, let touch = touches.first else { return }
        padTouch = touch
        let loc = touch.location(in: self)
        padTouchStart = loc
        padTouchLast = loc
        padTouchStartTime = touch.timestamp
        padTouchMoved = false
        clampCursor()
        showCursor()
        onPointerSetPos?(cursorPoint)
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let owner = padTouch, let touch = touches.first(where: { $0 === owner }) else { return }
        let loc = touch.location(in: self)
        let dx = loc.x - padTouchLast.x
        let dy = loc.y - padTouchLast.y
        padTouchLast = loc
        if hypot(loc.x - padTouchStart.x, loc.y - padTouchStart.y) > 8 { padTouchMoved = true }
        if dx != 0 || dy != 0 {
            moveCursor(dx: dx, dy: dy)
            onPointerMove?(CGPoint(x: dx, y: dy))
        }
        showCursor()
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let owner = padTouch, let touch = touches.first(where: { $0 === owner }) else { return }
        padTouch = nil
        let loc = touch.location(in: self)
        let moved = padTouchMoved || hypot(loc.x - padTouchStart.x, loc.y - padTouchStart.y) > 10
        let duration = touch.timestamp - padTouchStartTime
        if !moved && duration < 0.45 {
            // A short tap without movement is a left click at the cursor.
            showCursor()
            onPointerClick?()
        }
        scheduleCursorHide(after: 1.2)
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let owner = padTouch, touches.contains(where: { $0 === owner }) else { return }
        padTouch = nil
        scheduleCursorHide(after: 1.2)
    }

    private func updatePointerUI() {
        pointerButton.setTitle(pointerMode == .pad ? "Pointer: Pad" : "Pointer: Touch", for: .normal)
        clickButton.isHidden = pointerMode != .pad
        if pointerMode != .pad { hideCursor() }
        setNeedsLayout()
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
            if self.padTouch == nil && !self.clickHeld { self.cursorView.isHidden = true }
        }
        cursorHiddenWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    /// Ends any pointer press (used for edit mode, app switch, mode change).
    func cancelPointerPress() {
        padTouch = nil
        clickHeld = false
        clickButton.finish()
        hideCursor()
    }

    @objc private func handlePointerTap() {
        pointerMode = pointerMode == .pad ? .touch : .pad
        pointerMode.save()
        cancelPointerPress()
        updatePointerUI()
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
        let widths: [CGFloat] = [84, 88, 104, 92, 56]
        let pills = [setupButton, keysButton, fpsButton, pointerButton, editButton]
        let pillGap: CGFloat = 5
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

        // Mouse click button (press and hold = drag), right side, pad mode only.
        let clickSide: CGFloat = 64
        clickButton.frame = CGRect(
            x: w - ins.right - 12 - clickSide,
            y: h * 0.42 - clickSide / 2,
            width: clickSide,
            height: clickSide
        )
        clickButton.layer.cornerRadius = clickSide / 2
        clampCursor()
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
