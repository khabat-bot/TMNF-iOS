import UIKit

/// Floating "Type" panel for the game's own text boxes (Nadeo account name,
/// password, chat). It is a native text field with the iPhone keyboard, plus
/// buttons for Paste, Tab, Enter, Backspace, Done and close (×).
///
/// The panel mirrors the text typed since it was opened and sends the changes
/// to the page as real key events (`window.__tmnfType` in KeyBridge.swift), so
/// the game gets WM_KEYDOWN / WM_CHAR / WM_KEYUP and DirectInput keys exactly
/// like a desktop keyboard. Edits at any caret position are sent as arrow keys,
/// Backspace and the new text.
///
/// The panel sits at the top by default (clear of the login box), can be
/// dragged anywhere, saves its position, and closes the keyboard on Done, ×,
/// a tap outside the field, after 60 s without typing, or when the game stops.
@MainActor
final class TypePanelView: UIView, UITextFieldDelegate, UIGestureRecognizerDelegate {

    static let preferredHeight: CGFloat = 92

    var onClose: (() -> Void)?
    /// Text to type in the game (one key event per character).
    var onTypeText: ((String) -> Void)?
    /// Special keys: "Enter", "Tab", "Backspace", "ArrowLeft", "ArrowRight".
    var onSpecialKey: ((String) -> Void)?

    private static let cxKey = "typePanelCx"
    private static let cyKey = "typePanelCy"
    private static let idleLimit: TimeInterval = 60

    private let defaults = UserDefaults.standard

    private let gripLabel = UILabel()
    private let titleLabel = UILabel()
    private let textField = UITextField()
    private let pasteButton = TypePanelView.makeButton("Paste")
    private let tabButton = TypePanelView.makeButton("Tab")
    private let enterButton = TypePanelView.makeButton("Enter")
    private let backspaceButton = TypePanelView.makeButton("⌫")
    private let doneButton = TypePanelView.makeButton("Done")
    private let closeButton = TypePanelView.makeButton("×")
    private let hintLabel = UILabel()

    private var centerFraction: CGPoint?
    /// Text sent to the game since the panel was opened, and where the game's
    /// caret is inside it (UTF-16 units).
    private var lastText = ""
    private var gameCaret = 0
    private var suppressSync = false
    private var idleWork: DispatchWorkItem?
    private var hintOverride: String?

    var isKeyboardVisible: Bool { textField.isFirstResponder }

    override init(frame: CGRect) {
        super.init(frame: frame)

        backgroundColor = UIColor(white: 0.04, alpha: 0.92)
        layer.cornerRadius = 12
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
        layer.borderColor = UIColor(white: 1, alpha: 0.28).cgColor
        isMultipleTouchEnabled = true

        if defaults.object(forKey: Self.cxKey) != nil, defaults.object(forKey: Self.cyKey) != nil {
            centerFraction = CGPoint(
                x: CGFloat(defaults.double(forKey: Self.cxKey)),
                y: CGFloat(defaults.double(forKey: Self.cyKey))
            )
        }

        gripLabel.text = "⋮⋮"
        gripLabel.textColor = UIColor(white: 1, alpha: 0.55)
        gripLabel.font = .systemFont(ofSize: 13, weight: .bold)
        gripLabel.textAlignment = .center

        titleLabel.text = "Type"
        titleLabel.textColor = .white
        titleLabel.font = .systemFont(ofSize: 14, weight: .bold)

        textField.attributedPlaceholder = NSAttributedString(
            string: "Type here…",
            attributes: [.foregroundColor: UIColor(white: 1, alpha: 0.45)]
        )
        textField.textColor = .white
        textField.tintColor = UIColor(red: 0.48, green: 0.93, blue: 0.18, alpha: 1)
        textField.font = .systemFont(ofSize: 14, weight: .semibold)
        textField.backgroundColor = UIColor(white: 1, alpha: 0.14)
        textField.layer.cornerRadius = 7
        textField.layer.cornerCurve = .continuous
        textField.layer.borderWidth = 1
        textField.layer.borderColor = UIColor(white: 1, alpha: 0.24).cgColor
        textField.autocapitalizationType = .none
        textField.autocorrectionType = .no
        textField.spellCheckingType = .no
        textField.smartQuotesType = .no
        textField.smartDashesType = .no
        textField.smartInsertDeleteType = .no
        textField.keyboardAppearance = .dark
        textField.returnKeyType = .default
        textField.clearButtonMode = .whileEditing
        textField.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 8, height: 1))
        textField.leftViewMode = .always
        textField.delegate = self
        textField.addTarget(self, action: #selector(handleTextChanged), for: .editingChanged)

        pasteButton.addTarget(self, action: #selector(handlePaste), for: .touchUpInside)
        tabButton.addTarget(self, action: #selector(handleTab), for: .touchUpInside)
        enterButton.addTarget(self, action: #selector(handleEnterTap), for: .touchUpInside)
        backspaceButton.addTarget(self, action: #selector(handleBackspace), for: .touchUpInside)
        doneButton.addTarget(self, action: #selector(handleDone), for: .touchUpInside)
        closeButton.titleLabel?.font = .systemFont(ofSize: 19, weight: .semibold)
        closeButton.addTarget(self, action: #selector(handleClose), for: .touchUpInside)

        hintLabel.textColor = UIColor(white: 1, alpha: 0.72)
        hintLabel.font = .systemFont(ofSize: 11, weight: .medium)
        hintLabel.numberOfLines = 2
        hintLabel.adjustsFontSizeToFitWidth = true
        hintLabel.minimumScaleFactor = 0.8

        let all: [UIView] = [
            gripLabel, titleLabel, textField, pasteButton, tabButton,
            enterButton, backspaceButton, doneButton, closeButton, hintLabel
        ]
        for view in all { addSubview(view) }

        let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
        pan.maximumNumberOfTouches = 1
        pan.delegate = self
        addGestureRecognizer(pan)

        let tap = UITapGestureRecognizer(target: self, action: #selector(handlePanelTap))
        tap.cancelsTouchesInView = false
        tap.delegate = self
        addGestureRecognizer(tap)

        refreshHint()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Open, close, place

    /// Starts a fresh typing session: empty field and fresh mirror.
    func open() {
        idleWork?.cancel()
        idleWork = nil
        hintOverride = nil
        clearFieldAndMirror()
        refreshHint()
        setNeedsLayout()
    }

    func focusField() {
        textField.becomeFirstResponder()
        resetIdleTimer()
        refreshHint()
    }

    /// Closes the keyboard only; the panel stays open.
    func dismissKeyboard() {
        idleWork?.cancel()
        idleWork = nil
        textField.resignFirstResponder()
        refreshHint()
    }

    /// Closes the keyboard and ends the typing session (panel is hidden by the owner).
    func close() {
        idleWork?.cancel()
        idleWork = nil
        hintOverride = nil
        textField.resignFirstResponder()
        clearFieldAndMirror()
    }

    /// Sets the frame for the host view: top center by default, or the saved
    /// dragged position, always kept inside the safe area.
    func place(in hostBounds: CGRect, safeInsets ins: UIEdgeInsets) {
        let w = min(max(320, hostBounds.width - 24), 620)
        let h = Self.preferredHeight
        bounds = CGRect(x: 0, y: 0, width: w, height: h)
        let defaultCenter = CGPoint(x: hostBounds.midX, y: ins.top + 8 + h / 2)
        let base = centerFraction.map { CGPoint(x: $0.x * hostBounds.width, y: $0.y * hostBounds.height) } ?? defaultCenter
        center = clampCenter(base)
    }

    private func clampCenter(_ p: CGPoint) -> CGPoint {
        guard let host = superview, host.bounds.width > 0, host.bounds.height > 0 else { return p }
        let b = host.bounds
        let ins = host.safeAreaInsets
        let halfW = bounds.width / 2
        let halfH = bounds.height / 2
        let minX = max(4, ins.left) + halfW
        let maxX = b.width - max(4, ins.right) - halfW
        let minY = max(4, ins.top) + halfH
        let maxY = b.height - max(4, ins.bottom) - halfH
        let x = maxX >= minX ? min(max(p.x, minX), maxX) : b.midX
        let y = maxY >= minY ? min(max(p.y, minY), maxY) : b.midY
        return CGPoint(x: x, y: y)
    }

    // MARK: - Dragging and taps

    @objc private func handlePan(_ gesture: UIPanGestureRecognizer) {
        let t = gesture.translation(in: superview)
        gesture.setTranslation(.zero, in: superview)
        let c = clampCenter(CGPoint(x: center.x + t.x, y: center.y + t.y))
        center = c
        switch gesture.state {
        case .ended, .cancelled, .failed:
            guard let host = superview, host.bounds.width > 0, host.bounds.height > 0 else { return }
            let fx = c.x / host.bounds.width
            let fy = c.y / host.bounds.height
            centerFraction = CGPoint(x: fx, y: fy)
            defaults.set(Double(fx), forKey: Self.cxKey)
            defaults.set(Double(fy), forKey: Self.cyKey)
        default:
            break
        }
    }

    @objc private func handlePanelTap() {
        // Tapping the panel background (not the field or a button) closes the keyboard.
        dismissKeyboard()
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        // Never take touches from the text field or buttons.
        var view: UIView? = touch.view
        while let cur = view {
            if cur is UIControl { return false }
            if cur === self { break }
            view = cur.superview
        }
        return true
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        true
    }

    // MARK: - Text field edits

    @objc private func handleTextChanged() {
        guard !suppressSync else { return }
        hintOverride = nil
        resetIdleTimer()
        syncToGame()
        refreshHint()
    }

    /// Brings the game's text in line with the native field: move the game's
    /// caret with arrow keys, delete the old middle part with Backspace, then
    /// type the new middle part. Typing at the end sends no arrow keys.
    private func syncToGame() {
        let newText = textField.text ?? ""
        let old = Array(lastText.utf16)
        let new = Array(newText.utf16)
        if old == new { return }

        var prefix = 0
        while prefix < old.count && prefix < new.count && old[prefix] == new[prefix] { prefix += 1 }
        var suffix = 0
        while suffix < old.count - prefix && suffix < new.count - prefix
                && old[old.count - 1 - suffix] == new[new.count - 1 - suffix] {
            suffix += 1
        }
        let removeCount = old.count - prefix - suffix
        let inserted = Array(new[prefix..<(new.count - suffix)])

        let targetCaret = prefix + removeCount
        var delta = targetCaret - gameCaret
        while delta < 0 {
            onSpecialKey?("ArrowLeft")
            delta += 1
        }
        while delta > 0 {
            onSpecialKey?("ArrowRight")
            delta -= 1
        }
        for _ in 0..<removeCount {
            onSpecialKey?("Backspace")
        }
        if !inserted.isEmpty {
            onTypeText?(String(decoding: inserted, as: UTF16.self))
        }
        lastText = newText
        gameCaret = prefix + inserted.count
    }

    private func clearFieldAndMirror() {
        suppressSync = true
        textField.text = ""
        suppressSync = false
        lastText = ""
        gameCaret = 0
    }

    // MARK: - Buttons

    @objc private func handlePaste() {
        hintOverride = nil
        resetIdleTimer()
        let pasted = UIPasteboard.general.string ?? ""
        guard !pasted.isEmpty else {
            hintOverride = "Nothing to paste, or paste is not allowed."
            refreshHint()
            return
        }
        if !textField.isFirstResponder { textField.becomeFirstResponder() }
        textField.insertText(pasted)
        // insertText posts editingChanged; call sync as well (it does nothing twice).
        syncToGame()
        resetIdleTimer()
        refreshHint()
    }

    @objc private func handleTab() {
        hintOverride = nil
        onSpecialKey?("Tab")
        clearFieldAndMirror()
        resetIdleTimer()
        refreshHint()
    }

    @objc private func handleEnterTap() {
        sendEnter()
    }

    private func sendEnter() {
        hintOverride = nil
        onSpecialKey?("Enter")
        clearFieldAndMirror()
        resetIdleTimer()
        refreshHint()
    }

    @objc private func handleBackspace() {
        hintOverride = nil
        resetIdleTimer()
        let text = textField.text ?? ""
        let hasSelection = textField.selectedTextRange.map { !$0.isEmpty } ?? false
        if text.isEmpty && !hasSelection {
            // Nothing typed in this session: delete one character before the
            // game's caret (for example text typed before the panel opened).
            onSpecialKey?("Backspace")
            return
        }
        textField.deleteBackward()
        // deleteBackward posts editingChanged; sync as well (no-op if already done).
        syncToGame()
        refreshHint()
    }

    @objc private func handleDone() {
        dismissKeyboard()
    }

    @objc private func handleClose() {
        close()
        onClose?()
    }

    // MARK: - Idle close

    private func resetIdleTimer() {
        idleWork?.cancel()
        idleWork = nil
        guard textField.isFirstResponder, !isHidden else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self = self, self.textField.isFirstResponder, !self.isHidden else { return }
            // Never let the keyboard stay open without use.
            self.textField.resignFirstResponder()
            self.refreshHint()
        }
        idleWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.idleLimit, execute: work)
    }

    private func refreshHint() {
        if let override = hintOverride {
            hintLabel.text = override
            return
        }
        hintLabel.text = textField.isFirstResponder
            ? "What you type goes to the game. Enter, Tab and ⌫ send keys. Tap outside, Done or × to close the keyboard."
            : "Keyboard is closed. Tap the field to type again, or tap × to close this panel."
    }

    // MARK: - UITextFieldDelegate

    func textFieldDidBeginEditing(_ textField: UITextField) {
        hintOverride = nil
        resetIdleTimer()
        refreshHint()
    }

    func textFieldDidEndEditing(_ textField: UITextField) {
        idleWork?.cancel()
        idleWork = nil
        refreshHint()
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        // The return key sends Enter to the game; the keyboard stays open.
        sendEnter()
        return false
    }

    // MARK: - Layout

    override func layoutSubviews() {
        super.layoutSubviews()
        let pad: CGFloat = 8
        let w = bounds.width
        let gap: CGFloat = 5
        let gripW: CGFloat = 16
        let titleW: CGFloat = 34

        // Right side buttons: × Done ⌫ Enter Tab Paste
        var rx = w - pad
        closeButton.frame = CGRect(x: rx - 30, y: 8, width: 30, height: 32)
        rx -= 30 + gap
        doneButton.frame = CGRect(x: rx - 46, y: 8, width: 46, height: 32)
        rx -= 46 + gap
        backspaceButton.frame = CGRect(x: rx - 34, y: 8, width: 34, height: 32)
        rx -= 34 + gap
        enterButton.frame = CGRect(x: rx - 46, y: 8, width: 46, height: 32)
        rx -= 46 + gap
        tabButton.frame = CGRect(x: rx - 34, y: 8, width: 34, height: 32)
        rx -= 34 + gap
        pasteButton.frame = CGRect(x: rx - 48, y: 8, width: 48, height: 32)
        rx -= 48 + gap

        gripLabel.frame = CGRect(x: pad, y: 8, width: gripW, height: 32)
        titleLabel.frame = CGRect(x: gripLabel.frame.maxX + 4, y: 8, width: titleW, height: 32)
        let fieldX = titleLabel.frame.maxX + 6
        let fieldW = max(90, rx - fieldX)
        textField.frame = CGRect(x: fieldX, y: 8, width: fieldW, height: 32)

        hintLabel.frame = CGRect(x: pad + 2, y: 46, width: w - (pad + 2) * 2, height: 38)
    }

    // MARK: - Factory

    private static func makeButton(_ title: String) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.setTitleColor(.white, for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
        button.titleLabel?.adjustsFontSizeToFitWidth = true
        button.titleLabel?.minimumScaleFactor = 0.7
        button.backgroundColor = UIColor(white: 1, alpha: 0.14)
        button.layer.cornerRadius = 7
        button.layer.cornerCurve = .continuous
        button.layer.borderWidth = 1
        button.layer.borderColor = UIColor(white: 1, alpha: 0.22).cgColor
        button.contentEdgeInsets = UIEdgeInsets(top: 0, left: 3, bottom: 0, right: 3)
        button.isMultipleTouchEnabled = true
        return button
    }
}
