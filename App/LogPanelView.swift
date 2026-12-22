import UIKit

/// Floating session log panel (opened from the "Log" pill in the menu bar).
/// It shows the log recorded by the page while logging is on, with Start/Stop,
/// Clear, Share and Close. Logging is off by default.
final class LogPanelView: UIView {

    var onToggle: ((Bool) -> Void)?
    var onClear: (() -> Void)?
    var onShare: ((String) -> Void)?
    var onClose: (() -> Void)?

    private let bar = UIView()
    private let titleLabel = UILabel()
    private let toggleButton = UIButton(type: .system)
    private let clearButton = UIButton(type: .system)
    private let shareButton = UIButton(type: .system)
    private let closeButton = UIButton(type: .system)
    private let textView = UITextView()
    private var isLogging = false
    private var lastText = ""

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(white: 0.04, alpha: 0.88)
        layer.cornerRadius = 12
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
        layer.borderColor = UIColor(white: 1, alpha: 0.25).cgColor

        bar.backgroundColor = .clear

        titleLabel.text = "Session log"
        titleLabel.textColor = .white
        titleLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        titleLabel.numberOfLines = 1
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        for button in [toggleButton, clearButton, shareButton, closeButton] {
            button.titleLabel?.font = .systemFont(ofSize: 12, weight: .semibold)
            button.setTitleColor(.white, for: .normal)
            button.backgroundColor = UIColor(white: 0.12, alpha: 0.9)
            button.layer.cornerRadius = 7
            button.layer.cornerCurve = .continuous
            button.layer.borderWidth = 1
            button.layer.borderColor = UIColor(white: 1, alpha: 0.25).cgColor
            button.contentEdgeInsets = UIEdgeInsets(top: 4, left: 8, bottom: 4, right: 8)
        }
        toggleButton.setTitle("Logging: Off", for: .normal)
        clearButton.setTitle("Clear", for: .normal)
        shareButton.setTitle("Share", for: .normal)
        closeButton.setTitle("Close", for: .normal)

        let stack = UIStackView(arrangedSubviews: [titleLabel, toggleButton, clearButton, shareButton, closeButton])
        stack.axis = .horizontal
        stack.alignment = .center
        stack.spacing = 6
        stack.translatesAutoresizingMaskIntoConstraints = false
        bar.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 10),
            stack.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -10),
            stack.topAnchor.constraint(equalTo: bar.topAnchor, constant: 6),
            stack.bottomAnchor.constraint(equalTo: bar.bottomAnchor, constant: -6)
        ])
        addSubview(bar)

        textView.backgroundColor = UIColor(white: 0.02, alpha: 0.9)
        textView.textColor = .white
        textView.font = .monospacedSystemFont(ofSize: 10.5, weight: .regular)
        textView.isEditable = false
        textView.isSelectable = true
        textView.alwaysBounceVertical = true
        textView.showsVerticalScrollIndicator = true
        textView.textContainerInset = UIEdgeInsets(top: 6, left: 6, bottom: 6, right: 6)
        textView.layer.cornerRadius = 8
        textView.autocorrectionType = .no
        textView.autocapitalizationType = .none
        addSubview(textView)

        toggleButton.addTarget(self, action: #selector(handleToggle), for: .touchUpInside)
        clearButton.addTarget(self, action: #selector(handleClear), for: .touchUpInside)
        shareButton.addTarget(self, action: #selector(handleShare), for: .touchUpInside)
        closeButton.addTarget(self, action: #selector(handleClose), for: .touchUpInside)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setLogging(_ on: Bool) {
        isLogging = on
        toggleButton.setTitle(on ? "Logging: On" : "Logging: Off", for: .normal)
    }

    func setVersion(_ version: String) {
        titleLabel.text = "Session log · \(version)"
    }

    func setText(_ text: String) {
        guard text != lastText else { return }
        lastText = text
        textView.text = text
        if !text.isEmpty {
            let end = NSRange(location: (text as NSString).length, length: 0)
            textView.scrollRangeToVisible(end)
        }
    }

    func place(in bounds: CGRect, safeInsets: UIEdgeInsets) {
        guard bounds.width > 0, bounds.height > 0 else { return }
        let ins = safeInsets
        let width = min(max(320, bounds.width - 2 * max(12, max(ins.left, ins.right))), 720)
        let height = min(max(180, bounds.height * 0.45), 340)
        frame = CGRect(x: (bounds.width - width) / 2, y: ins.top + 6, width: width, height: height)
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let barHeight: CGFloat = 42
        bar.frame = CGRect(x: 0, y: 0, width: bounds.width, height: barHeight)
        textView.frame = CGRect(
            x: 8,
            y: barHeight,
            width: max(0, bounds.width - 16),
            height: max(0, bounds.height - barHeight - 8)
        )
    }

    @objc private func handleToggle() {
        setLogging(!isLogging)
        onToggle?(isLogging)
    }

    @objc private func handleClear() {
        onClear?()
    }

    @objc private func handleShare() {
        onShare?(lastText)
    }

    @objc private func handleClose() {
        onClose?()
    }
}
