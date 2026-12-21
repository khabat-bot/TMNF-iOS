import UIKit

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
/// `pad` = trackpad-style virtual cursor (relative movement + tap to click).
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

/// Button that stays held from touch down to touch up (for the mouse button).
final class HoldButton: UIButton {
    var onDown: (() -> Void)?
    var onUp: (() -> Void)?

    private weak var activeTouch: UITouch?
    private var active = false
    private let idleColor = UIColor(white: 0.04, alpha: 0.5)
    private let activeColor = UIColor(red: 0.48, green: 0.93, blue: 0.18, alpha: 0.62)

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard activeTouch == nil, !active, let touch = touches.first else { return }
        activeTouch = touch
        active = true
        backgroundColor = activeColor
        onDown?()
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {}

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
        backgroundColor = idleColor
        onUp?()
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
