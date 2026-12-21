import UIKit

/// Floating "Files & Mods" panel, opened from the "Files" pill in the menu bar.
/// Lists imported car skins, mods and GameData files, and lets the user pick a
/// .zip from the iPhone Files app. The file is written into the game's OPFS
/// storage by AddonScripts/addon_worker.js; a replaced game file is backed up
/// and comes back when the add-on is removed.
@MainActor
final class FilesPanelView: UIView, UITextFieldDelegate, UIGestureRecognizerDelegate {

    static let preferredHeight: CGFloat = 214

    struct Item: Equatable {
        let id: String
        let name: String
        let detail: String
    }

    var onClose: (() -> Void)?
    /// kind: "skin", "mod" or "override"; overridePath is a path under GameData.
    var onImport: ((String, String) -> Void)?
    var onRemove: ((String) -> Void)?

    private let defaults = UserDefaults.standard
    private static let cxKey = "filesPanelCx"
    private static let cyKey = "filesPanelCy"
    private static let kindKey = "filesTargetKind"

    private let titleLabel = UILabel()
    private let kindControl = UISegmentedControl(items: ["Car skin", "Mod", "GameData"])
    private let importButton = FilesPanelView.makeButton("Import .zip")
    private let closeButton = FilesPanelView.makeButton("×")
    private let destinationLabel = UILabel()
    private let overrideField = UITextField()
    private let scrollView = UIScrollView()
    private let emptyLabel = UILabel()
    private let statusLabel = UILabel()

    private var items: [Item] = []
    private var rowViews: [UIView] = []
    private var needsRows = false
    private var busy = false
    private var messageText: String?
    private var messageIsError = false
    private var centerFraction: CGPoint?

    private static let rowHeight: CGFloat = 34

    override init(frame: CGRect) {
        super.init(frame: frame)

        backgroundColor = UIColor(white: 0.04, alpha: 0.92)
        layer.cornerRadius = 14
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

        titleLabel.text = "Files & Mods"
        titleLabel.textColor = .white
        titleLabel.font = .systemFont(ofSize: 14, weight: .bold)

        kindControl.selectedSegmentIndex = 0
        kindControl.backgroundColor = UIColor(white: 1, alpha: 0.14)
        kindControl.selectedSegmentTintColor = UIColor(red: 0.48, green: 0.93, blue: 0.18, alpha: 0.85)
        kindControl.setTitleTextAttributes([.foregroundColor: UIColor.white, .font: UIFont.systemFont(ofSize: 11.5, weight: .semibold)], for: .normal)
        kindControl.setTitleTextAttributes([.foregroundColor: UIColor.black, .font: UIFont.systemFont(ofSize: 11.5, weight: .bold)], for: .selected)
        kindControl.addTarget(self, action: #selector(handleKindChanged), for: .valueChanged)

        importButton.addTarget(self, action: #selector(handleImport), for: .touchUpInside)
        closeButton.titleLabel?.font = .systemFont(ofSize: 20, weight: .semibold)
        closeButton.addTarget(self, action: #selector(handleClose), for: .touchUpInside)

        destinationLabel.textColor = UIColor(white: 1, alpha: 0.78)
        destinationLabel.font = .systemFont(ofSize: 11, weight: .medium)
        destinationLabel.numberOfLines = 1
        destinationLabel.adjustsFontSizeToFitWidth = true
        destinationLabel.minimumScaleFactor = 0.7

        overrideField.attributedPlaceholder = NSAttributedString(
            string: "Path under GameData, e.g. Stadium/Media/Texture/Image/LoadScreen.dds",
            attributes: [.foregroundColor: UIColor(white: 1, alpha: 0.45)]
        )
        overrideField.textColor = .white
        overrideField.font = .systemFont(ofSize: 12, weight: .medium)
        overrideField.backgroundColor = UIColor(white: 1, alpha: 0.12)
        overrideField.layer.cornerRadius = 7
        overrideField.layer.cornerCurve = .continuous
        overrideField.layer.borderWidth = 1
        overrideField.layer.borderColor = UIColor(white: 1, alpha: 0.2).cgColor
        overrideField.autocapitalizationType = .none
        overrideField.autocorrectionType = .no
        overrideField.spellCheckingType = .no
        overrideField.smartQuotesType = .no
        overrideField.keyboardAppearance = .dark
        overrideField.returnKeyType = .done
        overrideField.clearButtonMode = .whileEditing
        overrideField.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 7, height: 1))
        overrideField.leftViewMode = .always
        overrideField.delegate = self
        overrideField.isHidden = true

        scrollView.backgroundColor = UIColor(white: 1, alpha: 0.05)
        scrollView.layer.cornerRadius = 8
        scrollView.layer.cornerCurve = .continuous
        scrollView.alwaysBounceVertical = true
        scrollView.showsVerticalScrollIndicator = true

        emptyLabel.text = "No add-ons installed yet."
        emptyLabel.textColor = UIColor(white: 1, alpha: 0.55)
        emptyLabel.font = .systemFont(ofSize: 11.5, weight: .medium)
        emptyLabel.textAlignment = .center

        statusLabel.textColor = UIColor(white: 1, alpha: 0.72)
        statusLabel.font = .systemFont(ofSize: 10.5, weight: .medium)
        statusLabel.numberOfLines = 2
        statusLabel.adjustsFontSizeToFitWidth = true
        statusLabel.minimumScaleFactor = 0.8

        let all: [UIView] = [
            titleLabel, kindControl, importButton, closeButton,
            destinationLabel, overrideField, scrollView, emptyLabel, statusLabel
        ]
        for view in all { addSubview(view) }
        scrollView.addSubview(emptyLabel)

        let savedKind = defaults.string(forKey: Self.kindKey) ?? "skin"
        setKind(savedKind, save: false)
        refreshStatus()

        let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
        pan.maximumNumberOfTouches = 1
        pan.delegate = self
        addGestureRecognizer(pan)

        let tap = UITapGestureRecognizer(target: self, action: #selector(handlePanelTap))
        tap.cancelsTouchesInView = false
        tap.delegate = self
        addGestureRecognizer(tap)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Public API

    func setItems(_ newItems: [Item]) {
        items = newItems
        needsRows = true
        setNeedsLayout()
    }

    func setMessage(_ text: String?, error: Bool) {
        messageText = text
        messageIsError = error
        refreshStatus()
    }

    func setBusy(_ newBusy: Bool) {
        busy = newBusy
        importButton.isEnabled = !busy
        importButton.setTitle(busy ? "Importing…" : "Import .zip", for: .normal)
        importButton.alpha = busy ? 0.6 : 1
        refreshStatus()
    }

    var selectedKind: String {
        switch kindControl.selectedSegmentIndex {
        case 1: return "mod"
        case 2: return "override"
        default: return "skin"
        }
    }

    var overridePath: String {
        (overrideField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func setKind(_ kind: String) {
        setKind(kind, save: true)
    }

    // MARK: - Kind and destination

    private func setKind(_ kind: String, save: Bool) {
        let index = kind == "mod" ? 1 : (kind == "override" ? 2 : 0)
        if kindControl.selectedSegmentIndex != index {
            kindControl.selectedSegmentIndex = index
        }
        if save { defaults.set(kind, forKey: Self.kindKey) }
        let isOverride = kind == "override"
        overrideField.isHidden = !isOverride
        destinationLabel.isHidden = isOverride
        switch kind {
        case "mod":
            destinationLabel.text = "Goes to: GameData/Skins/Stadium/Mod/<name>.zip (pick it in the editor)"
        case "override":
            destinationLabel.text = "Goes to: GameData/<path you type>"
        default:
            destinationLabel.text = "Goes to: GameData/Skins/Vehicles/StadiumCar/<name>.zip (the original is backed up)"
        }
        if !isOverride {
            overrideField.resignFirstResponder()
        }
        refreshStatus()
    }

    @objc private func handleKindChanged() {
        setKind(selectedKind, save: true)
    }

    private func refreshStatus() {
        if let message = messageText {
            statusLabel.textColor = messageIsError
                ? UIColor(red: 1.0, green: 0.55, blue: 0.5, alpha: 1)
                : UIColor(red: 0.7, green: 0.95, blue: 0.6, alpha: 1)
            statusLabel.text = message
            return
        }
        statusLabel.textColor = UIColor(white: 1, alpha: 0.72)
        statusLabel.text = "Restart the game after an import so it reads the new files. Car skins: pick the car or skin in your profile. Mods: pick the mod in the editor. Code plugins (.asi, .dll) do not work."
    }

    // MARK: - Actions

    @objc private func handleImport() {
        guard !busy else { return }
        endEditing(true)
        onImport?(selectedKind, selectedKind == "override" ? overridePath : "")
    }

    @objc private func handleRemove(_ sender: UIButton) {
        guard !busy, sender.tag >= 0, sender.tag < items.count else { return }
        onRemove?(items[sender.tag].id)
    }

    @objc private func handleClose() {
        endEditing(true)
        onClose?()
    }

    // MARK: - Place and drag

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

    override func layoutSubviews() {
        super.layoutSubviews()
        let pad: CGFloat = 10
        let w = bounds.width
        let innerW = w - pad * 2

        closeButton.frame = CGRect(x: w - pad - 30, y: 6, width: 30, height: 32)
        importButton.frame = CGRect(x: closeButton.frame.minX - 6 - 86, y: 6, width: 86, height: 32)
        titleLabel.frame = CGRect(x: pad, y: 6, width: 96, height: 32)
        let kindX = titleLabel.frame.maxX + 4
        let kindW = max(120, importButton.frame.minX - 6 - kindX)
        kindControl.frame = CGRect(x: kindX, y: 9, width: kindW, height: 27)

        destinationLabel.frame = CGRect(x: pad, y: 42, width: innerW, height: 28)
        overrideField.frame = CGRect(x: pad, y: 42, width: innerW, height: 30)

        scrollView.frame = CGRect(x: pad, y: 76, width: innerW, height: 84)
        emptyLabel.frame = CGRect(x: 0, y: 0, width: innerW, height: 84)
        statusLabel.frame = CGRect(x: pad, y: 164, width: innerW, height: 44)

        if needsRows {
            needsRows = false
            rebuildRows(innerW: innerW)
        }
    }

    private func rebuildRows(innerW: CGFloat) {
        for v in rowViews { v.removeFromSuperview() }
        rowViews.removeAll()
        emptyLabel.isHidden = !items.isEmpty
        let listW = max(80, innerW - 10)
        for (index, item) in items.enumerated() {
            let row = UIView()
            let y = CGFloat(index) * Self.rowHeight
            row.frame = CGRect(x: 5, y: y, width: listW, height: Self.rowHeight - 4)
            row.backgroundColor = UIColor(white: 1, alpha: 0.07)
            row.layer.cornerRadius = 6
            row.layer.cornerCurve = .continuous

            let removeW: CGFloat = 60
            let nameLabel = UILabel()
            nameLabel.text = item.name
            nameLabel.textColor = .white
            nameLabel.font = .systemFont(ofSize: 12, weight: .semibold)
            nameLabel.lineBreakMode = .byTruncatingMiddle
            nameLabel.frame = CGRect(x: 6, y: 2, width: listW - removeW - 14, height: 15)

            let detailLabel = UILabel()
            detailLabel.text = item.detail
            detailLabel.textColor = UIColor(white: 1, alpha: 0.62)
            detailLabel.font = .systemFont(ofSize: 10, weight: .medium)
            detailLabel.lineBreakMode = .byTruncatingMiddle
            detailLabel.frame = CGRect(x: 6, y: 16, width: listW - removeW - 14, height: 13)

            let remove = FilesPanelView.makeButton("Remove")
            remove.frame = CGRect(x: listW - removeW - 4, y: 2, width: removeW, height: 26)
            remove.tag = index
            remove.backgroundColor = UIColor(red: 0.75, green: 0.22, blue: 0.2, alpha: 0.75)
            remove.addTarget(self, action: #selector(handleRemove(_:)), for: .touchUpInside)

            row.addSubview(nameLabel)
            row.addSubview(detailLabel)
            row.addSubview(remove)
            scrollView.addSubview(row)
            rowViews.append(row)
        }
        scrollView.contentSize = CGSize(width: listW, height: max(1, CGFloat(items.count) * Self.rowHeight))
        scrollView.setContentOffset(.zero, animated: false)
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
        endEditing(true)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        // Never take touches from buttons, the text field or the list scroller.
        var view: UIView? = touch.view
        while let cur = view {
            if cur is UIControl { return false }
            if cur === scrollView || cur.isDescendant(of: scrollView) { return false }
            if cur === self { break }
            view = cur.superview
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }

    // MARK: - UITextFieldDelegate

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return true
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
        button.contentEdgeInsets = UIEdgeInsets(top: 0, left: 4, bottom: 0, right: 4)
        button.isMultipleTouchEnabled = true
        return button
    }
}
