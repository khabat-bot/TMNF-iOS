import UIKit

/// A button that reports press and release, so several buttons can be held
/// at the same time (steering + accelerate + brake).
final class KeyButton: UIButton {
    var keyCode: String = ""
    var isTapOnly: Bool = false
    var fixedCornerRadius: CGFloat = 0
    var onDown: ((String) -> Void)?
    var onUp: ((String) -> Void)?
    var onTap: ((String) -> Void)?

    private var active = false
    private let idleColor = UIColor(white: 0.04, alpha: 0.42)
    private let activeColor = UIColor(red: 0.48, green: 0.93, blue: 0.18, alpha: 0.62)

    override var isHighlighted: Bool {
        didSet { refreshLook() }
    }

    private func refreshLook() {
        backgroundColor = (isHighlighted || active) ? activeColor : idleColor
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = fixedCornerRadius > 0 ? fixedCornerRadius : min(bounds.width, bounds.height) / 2
    }

    override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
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

    private func finish() {
        guard active else { return }
        active = false
        refreshLook()
        if !isTapOnly {
            onUp?(keyCode)
        }
    }
}

/// Transparent overlay with the touch controls. Touches outside the buttons
/// pass through to the web view underneath.
final class TouchControlsView: UIView {
    var onKeyDown: ((String) -> Void)?
    var onKeyUp: ((String) -> Void)?
    var onTap: ((String) -> Void)?
    var onPickSetup: (() -> Void)?
    var onToggleKeys: (() -> Void)?

    private let steerLeft: KeyButton
    private let steerRight: KeyButton
    private let gasButton: KeyButton
    private let brakeButton: KeyButton
    private let menuLeft: KeyButton
    private let menuUp: KeyButton
    private let menuDown: KeyButton
    private let menuRight: KeyButton
    private let menuEnter: KeyButton
    private let menuEsc: KeyButton
    private let setupButton: UIButton
    private let keysButton: UIButton

    private var drivingViews: [UIView] = []

    override init(frame: CGRect) {
        steerLeft = TouchControlsView.makeKeyButton("◀", code: "ArrowLeft", tapOnly: false, fontSize: 30)
        steerRight = TouchControlsView.makeKeyButton("▶", code: "ArrowRight", tapOnly: false, fontSize: 30)
        gasButton = TouchControlsView.makeKeyButton("GAS", code: "ArrowUp", tapOnly: false, fontSize: 17)
        brakeButton = TouchControlsView.makeKeyButton("BRAKE", code: "ArrowDown", tapOnly: false, fontSize: 13)
        menuLeft = TouchControlsView.makeKeyButton("◀", code: "ArrowLeft", tapOnly: true, fontSize: 16, fixedRadius: 8)
        menuUp = TouchControlsView.makeKeyButton("▲", code: "ArrowUp", tapOnly: true, fontSize: 16, fixedRadius: 8)
        menuDown = TouchControlsView.makeKeyButton("▼", code: "ArrowDown", tapOnly: true, fontSize: 16, fixedRadius: 8)
        menuRight = TouchControlsView.makeKeyButton("▶", code: "ArrowRight", tapOnly: true, fontSize: 16, fixedRadius: 8)
        menuEnter = TouchControlsView.makeKeyButton("Enter", code: "Enter", tapOnly: true, fontSize: 13, fixedRadius: 8)
        menuEsc = TouchControlsView.makeKeyButton("Esc", code: "Escape", tapOnly: true, fontSize: 13, fixedRadius: 8)
        setupButton = TouchControlsView.makePill("Setup file")
        keysButton = TouchControlsView.makePill("Hide keys")

        super.init(frame: frame)

        backgroundColor = .clear
        isOpaque = false
        isMultipleTouchEnabled = true
        autoresizingMask = [.flexibleWidth, .flexibleHeight]

        drivingViews = [steerLeft, steerRight, gasButton, brakeButton, menuLeft, menuUp, menuDown, menuRight, menuEnter, menuEsc]
        for v in drivingViews {
            addSubview(v)
        }
        addSubview(setupButton)
        addSubview(keysButton)

        setupButton.addTarget(self, action: #selector(handleSetupTap), for: .touchUpInside)
        keysButton.addTarget(self, action: #selector(handleKeysTap), for: .touchUpInside)

        for case let button as KeyButton in drivingViews {
            button.onDown = { [weak self] code in self?.onKeyDown?(code) }
            button.onUp = { [weak self] code in self?.onKeyUp?(code) }
            button.onTap = { [weak self] code in self?.onTap?(code) }
        }

        setControlsVisible(false)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Show or hide the driving and menu buttons. The two launcher pills stay
    /// visible all the time.
    func setControlsVisible(_ visible: Bool) {
        for v in drivingViews {
            v.isHidden = !visible
            v.isUserInteractionEnabled = visible
        }
    }

    func setKeysTitle(_ title: String) {
        keysButton.setTitle(title, for: .normal)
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

    override func layoutSubviews() {
        super.layoutSubviews()

        let w = bounds.width
        let h = bounds.height
        let ins = safeAreaInsets
        let compact = h < 380
        let gap: CGFloat = 10
        let margin: CGFloat = 10

        // Steering, bottom-left.
        let steer: CGFloat = compact ? 72 : 84
        steerLeft.frame = CGRect(x: ins.left + margin, y: h - ins.bottom - margin - steer, width: steer, height: steer)
        steerRight.frame = CGRect(x: steerLeft.frame.maxX + gap, y: steerLeft.frame.minY, width: steer, height: steer)

        // Brake and gas, bottom-right.
        let gas: CGFloat = compact ? 72 : 84
        let brake: CGFloat = compact ? 60 : 70
        gasButton.frame = CGRect(x: w - ins.right - margin - gas, y: h - ins.bottom - margin - gas, width: gas, height: gas)
        brakeButton.frame = CGRect(x: gasButton.frame.minX - gap - brake, y: h - ins.bottom - margin - brake, width: brake, height: brake)

        // Menu keys, top-center: arrows, Enter, Esc.
        let menu: [(KeyButton, CGFloat)] = [
            (menuLeft, 44), (menuUp, 44), (menuDown, 44), (menuRight, 44), (menuEnter, 58), (menuEsc, 48)
        ]
        let spacing: CGFloat = 6
        let itemHeight: CGFloat = 34
        let total = menu.reduce(CGFloat(0)) { $0 + $1.1 } + spacing * CGFloat(menu.count - 1)
        var x = (w - total) / 2
        let y = ins.top + 6
        for (button, width) in menu {
            button.frame = CGRect(x: x, y: y, width: width, height: itemHeight)
            x += width + spacing
        }

        // Launcher pills, bottom-center: native setup file picker and key toggle.
        let pillHeight: CGFloat = 32
        let setupWidth: CGFloat = 98
        let keysWidth: CGFloat = 92
        let pillGap: CGFloat = 8
        let px = (w - (setupWidth + keysWidth + pillGap)) / 2
        let py = h - ins.bottom - 8 - pillHeight
        setupButton.frame = CGRect(x: px, y: py, width: setupWidth, height: pillHeight)
        keysButton.frame = CGRect(x: px + setupWidth + pillGap, y: py, width: keysWidth, height: pillHeight)
    }

    // MARK: - Actions

    @objc private func handleSetupTap() {
        onPickSetup?()
    }

    @objc private func handleKeysTap() {
        onToggleKeys?()
    }

    // MARK: - Factory

    private static func makeKeyButton(_ title: String, code: String, tapOnly: Bool, fontSize: CGFloat, fixedRadius: CGFloat = 0) -> KeyButton {
        let button = KeyButton(frame: .zero)
        button.keyCode = code
        button.isTapOnly = tapOnly
        button.fixedCornerRadius = fixedRadius
        button.setTitle(title, for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: fontSize, weight: tapOnly ? .bold : .heavy)
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.55
        button.layer.borderWidth = 1.5
        button.layer.borderColor = UIColor(white: 1, alpha: 0.30).cgColor
        button.layer.cornerCurve = .continuous
        button.isMultipleTouchEnabled = true
        return button
    }

    private static func makePill(_ title: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 13, weight: .semibold)
        button.backgroundColor = UIColor(white: 0.04, alpha: 0.55)
        button.layer.cornerRadius = 9
        button.layer.cornerCurve = .continuous
        button.layer.borderWidth = 1
        button.layer.borderColor = UIColor(white: 1, alpha: 0.25).cgColor
        button.isMultipleTouchEnabled = true
        return button
    }
}
