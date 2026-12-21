import UIKit

/// Small floating Steam panel, opened from the "Steam" pill in the draggable
/// menu bar. It holds sign-in (account + password or QR code), the Steam Guard
/// code field, the "Show me playing TMNF" switch and the current status.
/// The game keeps running while the panel is open or when Steam is unreachable.
@MainActor
final class SteamPanelView: UIView, UITextFieldDelegate {

    static let preferredHeight: CGFloat = 210

    var onClose: (() -> Void)?

    private let controller: SteamPresenceController
    private let defaults = UserDefaults.standard
    private static let rememberKey = "steamRememberPassword"

    private let titleLabel = UILabel()
    private let statusLabel = UILabel()
    private let toggleLabel = UILabel()
    private let toggleSwitch = UISwitch()
    private let signOutButton = SteamPanelView.makeButton("Sign out")
    private let closeButton = SteamPanelView.makeButton("×")
    private let accountField = UITextField()
    private let passwordField = UITextField()
    private let rememberLabel = UILabel()
    private let rememberSwitch = UISwitch()
    private let signInButton = SteamPanelView.makeButton("Sign in")
    private let qrButton = SteamPanelView.makeButton("QR code")
    private let guardLabel = UILabel()
    private let guardField = UITextField()
    private let guardButton = SteamPanelView.makeButton("Send")
    private let messageLabel = UILabel()
    private let qrImageView = UIImageView()
    private let qrHintLabel = UILabel()
    private let qrOpenButton = SteamPanelView.makeButton("Open in Steam app")
    private let qrBackButton = SteamPanelView.makeButton("Back")

    init(controller: SteamPresenceController) {
        self.controller = controller
        super.init(frame: .zero)

        backgroundColor = UIColor(white: 0.04, alpha: 0.92)
        layer.cornerRadius = 14
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
        layer.borderColor = UIColor(white: 1, alpha: 0.28).cgColor
        isMultipleTouchEnabled = true

        titleLabel.text = "Steam"
        titleLabel.textColor = .white
        titleLabel.font = .systemFont(ofSize: 15, weight: .bold)

        statusLabel.textColor = UIColor(white: 1, alpha: 0.88)
        statusLabel.font = .systemFont(ofSize: 11.5, weight: .semibold)
        statusLabel.numberOfLines = 1
        statusLabel.adjustsFontSizeToFitWidth = true
        statusLabel.minimumScaleFactor = 0.75

        toggleLabel.text = "Show me playing TMNF"
        toggleLabel.textColor = UIColor(white: 1, alpha: 0.85)
        toggleLabel.font = .systemFont(ofSize: 11, weight: .semibold)
        toggleLabel.textAlignment = .right
        toggleLabel.adjustsFontSizeToFitWidth = true
        toggleLabel.minimumScaleFactor = 0.7

        toggleSwitch.onTintColor = UIColor(red: 0.36, green: 0.68, blue: 0.98, alpha: 1)
        toggleSwitch.addTarget(self, action: #selector(handleToggle), for: .valueChanged)

        self.signOutButton.addTarget(self, action: #selector(handleSignOut), for: .touchUpInside)
        closeButton.titleLabel?.font = .systemFont(ofSize: 20, weight: .semibold)
        closeButton.addTarget(self, action: #selector(handleClose), for: .touchUpInside)

        SteamPanelView.styleField(accountField, placeholder: "Steam account")
        accountField.textContentType = .username
        accountField.autocapitalizationType = .none
        accountField.returnKeyType = .next
        accountField.delegate = self
        accountField.addTarget(self, action: #selector(handleFieldChange), for: .editingChanged)

        SteamPanelView.styleField(passwordField, placeholder: "Password")
        passwordField.isSecureTextEntry = true
        passwordField.textContentType = .password
        passwordField.returnKeyType = .go
        passwordField.delegate = self
        passwordField.addTarget(self, action: #selector(handleFieldChange), for: .editingChanged)

        rememberLabel.text = "Save password"
        rememberLabel.textColor = UIColor(white: 1, alpha: 0.7)
        rememberLabel.font = .systemFont(ofSize: 10.5, weight: .medium)
        rememberLabel.adjustsFontSizeToFitWidth = true
        rememberLabel.minimumScaleFactor = 0.7
        rememberSwitch.transform = CGAffineTransform(scaleX: 0.82, y: 0.82)
        rememberSwitch.isOn = defaults.object(forKey: Self.rememberKey) as? Bool ?? true

        signInButton.addTarget(self, action: #selector(handleSignIn), for: .touchUpInside)
        qrButton.addTarget(self, action: #selector(handleQR), for: .touchUpInside)

        guardLabel.textColor = UIColor(white: 1, alpha: 0.88)
        guardLabel.font = .systemFont(ofSize: 11, weight: .semibold)
        guardLabel.numberOfLines = 1
        guardLabel.adjustsFontSizeToFitWidth = true
        guardLabel.minimumScaleFactor = 0.7

        SteamPanelView.styleField(guardField, placeholder: "Guard code")
        guardField.textContentType = .oneTimeCode
        guardField.autocapitalizationType = .allCharacters
        guardField.returnKeyType = .go
        guardField.font = .monospacedSystemFont(ofSize: 13, weight: .semibold)
        guardField.delegate = self
        guardField.addTarget(self, action: #selector(handleFieldChange), for: .editingChanged)

        guardButton.addTarget(self, action: #selector(handleGuard), for: .touchUpInside)

        messageLabel.textColor = UIColor(white: 1, alpha: 0.78)
        messageLabel.font = .systemFont(ofSize: 11, weight: .medium)
        messageLabel.numberOfLines = 2
        messageLabel.adjustsFontSizeToFitWidth = true
        messageLabel.minimumScaleFactor = 0.8

        qrImageView.contentMode = .scaleAspectFit
        qrImageView.backgroundColor = .white
        qrImageView.layer.cornerRadius = 8
        qrImageView.layer.cornerCurve = .continuous
        qrImageView.clipsToBounds = true
        qrImageView.layer.magnificationFilter = .nearest

        qrHintLabel.textColor = UIColor(white: 1, alpha: 0.85)
        qrHintLabel.font = .systemFont(ofSize: 11.5, weight: .medium)
        qrHintLabel.numberOfLines = 3

        qrOpenButton.addTarget(self, action: #selector(handleQROpen), for: .touchUpInside)
        qrBackButton.addTarget(self, action: #selector(handleQRBack), for: .touchUpInside)

        let all: [UIView] = [
            titleLabel, statusLabel, toggleLabel, toggleSwitch, signOutButton, closeButton,
            accountField, passwordField, rememberLabel, rememberSwitch, signInButton, qrButton,
            guardLabel, guardField, guardButton, messageLabel,
            qrImageView, qrHintLabel, qrOpenButton, qrBackButton
        ]
        for view in all { addSubview(view) }

        controller.onUpdate = { [weak self] in self?.refresh() }
        refresh()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Call before showing the panel: prefill the saved account and password
    /// (the password comes from the Keychain only).
    func prepareToShow() {
        if !controller.signedIn {
            if (accountField.text ?? "").isEmpty {
                accountField.text = controller.savedAccountName
            }
            if (passwordField.text ?? "").isEmpty, rememberSwitch.isOn {
                passwordField.text = SteamCredentialStore.loadPassword()
            }
        }
        refresh()
    }

    // MARK: - Refresh

    func refresh() {
        let signedIn = controller.signedIn
        let busy = controller.busy
        let prompt = controller.guardPrompt
        let qrActive = controller.qrActive

        if signedIn {
            let name = controller.accountName ?? ""
            statusLabel.text = "Signed in as \(name) — \(statusText())"
        } else {
            statusLabel.text = busy ? "Signing in…" : "Not signed in"
        }

        toggleSwitch.isOn = controller.enabled
        signOutButton.isHidden = !signedIn

        let showPasswordForm = !signedIn && !qrActive
        accountField.isHidden = !showPasswordForm
        passwordField.isHidden = !showPasswordForm
        rememberSwitch.isHidden = !showPasswordForm
        rememberLabel.isHidden = !showPasswordForm
        signInButton.isHidden = !showPasswordForm
        qrButton.isHidden = !showPasswordForm
        signInButton.setTitle(busy ? "Signing…" : "Sign in", for: .normal)
        let hasCreds = !(accountField.text ?? "").trimmingCharacters(in: .whitespaces).isEmpty
            && !(passwordField.text ?? "").isEmpty
        signInButton.isEnabled = hasCreds && !busy

        let needsCode = !signedIn && !qrActive && prompt?.codeType != nil
        guardLabel.isHidden = !needsCode
        guardField.isHidden = !needsCode
        guardButton.isHidden = !needsCode
        if let type = prompt?.codeType {
            guardLabel.text = type == .device ? "Steam Guard code (app)" : "Steam Guard code (email)"
        }
        let codeOK = (guardField.text ?? "").trimmingCharacters(in: .whitespaces).count >= 5
        guardButton.isEnabled = codeOK && !busy

        qrImageView.isHidden = !qrActive
        qrHintLabel.isHidden = !qrActive
        qrOpenButton.isHidden = !(qrActive && controller.qrLink != nil)
        qrBackButton.isHidden = !qrActive
        qrImageView.image = qrActive ? controller.qrImage : nil
        if qrActive {
            qrHintLabel.text = controller.qrImage == nil
                ? "Getting a Steam sign-in QR code…"
                : "In the Steam app on your alt account: Steam Guard → Scan QR code. Or open the link on this phone."
        }
        messageLabel.isHidden = qrActive

        if let error = controller.errorText {
            messageLabel.textColor = UIColor(red: 1.0, green: 0.55, blue: 0.5, alpha: 1)
            messageLabel.text = error
        } else {
            messageLabel.textColor = UIColor(white: 1, alpha: 0.78)
            if !signedIn {
                if let prompt = prompt, prompt.codeType != nil, !prompt.hint.isEmpty {
                    messageLabel.text = "Type the code from your email (\(prompt.hint))." + (prompt.canApprove ? " Or approve it in the Steam app." : "")
                } else if prompt?.canApprove == true {
                    messageLabel.text = "Approve this sign-in in the Steam app on your phone, or type the code."
                } else if busy {
                    messageLabel.text = "Talking to Steam…"
                } else {
                    messageLabel.text = "Use your second (alt) Steam account. TMNF must be in its library."
                }
            } else if !controller.enabled {
                messageLabel.text = "Status is off. Turn the switch on to show TMNF as playing."
            } else if controller.gameRunning {
                messageLabel.text = controller.presenceSent
                    ? "Your Steam friends see TrackMania Nations Forever as playing."
                    : "Connecting to Steam to show TMNF as playing…"
            } else {
                messageLabel.text = "Start the game to show TMNF as playing on Steam."
            }
        }

        // The password is never kept in the field after a successful sign-in.
        if signedIn && !passwordField.isHidden { passwordField.text = nil }
        // Button visibility changes the header layout.
        setNeedsLayout()
    }

    private func statusText() -> String {
        if !controller.enabled { return "status off" }
        if controller.presenceSent { return "playing TMNF on Steam" }
        if controller.gameRunning { return "connecting…" }
        return "not playing"
    }

    // MARK: - Layout

    override func layoutSubviews() {
        super.layoutSubviews()
        let pad: CGFloat = 10
        let w = bounds.width
        let h = bounds.height
        let innerW = w - pad * 2

        // Header: title, status, toggle, sign out, close.
        titleLabel.frame = CGRect(x: pad, y: 6, width: 46, height: 32)
        closeButton.frame = CGRect(x: w - pad - 30, y: 6, width: 30, height: 32)
        signOutButton.frame = CGRect(x: closeButton.frame.minX - 6 - 62, y: 6, width: 62, height: 32)
        let switchW: CGFloat = 51
        let rightEdge = signOutButton.isHidden ? closeButton.frame.minX : signOutButton.frame.minX
        toggleSwitch.frame = CGRect(x: rightEdge - 6 - switchW, y: 6.5, width: switchW, height: 31)
        let toggleW: CGFloat = 126
        toggleLabel.frame = CGRect(x: toggleSwitch.frame.minX - 4 - toggleW, y: 6, width: toggleW, height: 32)
        let statusX = titleLabel.frame.maxX + 8
        statusLabel.frame = CGRect(x: statusX, y: 6, width: max(40, toggleLabel.frame.minX - 6 - statusX), height: 32)

        // Sign-in row.
        let gap: CGFloat = 6
        let signW: CGFloat = 58
        let qrW: CGFloat = 62
        let remLabelW: CGFloat = 74
        let remW = remLabelW + 2 + switchW
        let fieldW = max(70, (innerW - signW - qrW - remW - gap * 4) / 2)
        var x = pad
        accountField.frame = CGRect(x: x, y: 42, width: fieldW, height: 32)
        x += fieldW + gap
        passwordField.frame = CGRect(x: x, y: 42, width: fieldW, height: 32)
        x += fieldW + gap
        signInButton.frame = CGRect(x: x, y: 42, width: signW, height: 32)
        x += signW + gap
        qrButton.frame = CGRect(x: x, y: 42, width: qrW, height: 32)
        rememberSwitch.center = CGPoint(x: w - pad - remLabelW - 2 - switchW / 2, y: 58)
        rememberLabel.frame = CGRect(x: w - pad - remLabelW, y: 42, width: remLabelW, height: 32)

        // Steam Guard row.
        guardLabel.frame = CGRect(x: pad, y: 78, width: 168, height: 32)
        guardField.frame = CGRect(x: pad + 172, y: 78, width: 118, height: 32)
        guardButton.frame = CGRect(x: pad + 296, y: 78, width: 56, height: 32)

        // Message line.
        messageLabel.frame = CGRect(x: pad, y: 170, width: innerW, height: 32)

        // QR area.
        let qrSide = min(148, h - 56)
        qrImageView.frame = CGRect(x: pad + 2, y: 40, width: qrSide, height: qrSide)
        let qrTextX = qrImageView.frame.maxX + 10
        let qrTextW = w - pad - qrTextX
        qrHintLabel.frame = CGRect(x: qrTextX, y: 44, width: qrTextW, height: 58)
        qrOpenButton.frame = CGRect(x: qrTextX, y: 108, width: min(190, qrTextW), height: 30)
        qrBackButton.frame = CGRect(x: qrTextX, y: 144, width: min(90, qrTextW), height: 30)
    }

    // MARK: - Actions

    @objc private func handleClose() {
        endEditing(true)
        onClose?()
    }

    @objc private func handleToggle() {
        controller.setEnabled(toggleSwitch.isOn)
    }

    @objc private func handleSignOut() {
        controller.signOut()
        passwordField.text = nil
        guardField.text = nil
        refresh()
    }

    @objc private func handleSignIn() {
        let account = (accountField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let password = passwordField.text ?? ""
        guard !account.isEmpty, !password.isEmpty, !controller.busy else { return }
        if rememberSwitch.isOn != (defaults.object(forKey: Self.rememberKey) as? Bool ?? true) {
            defaults.set(rememberSwitch.isOn, forKey: Self.rememberKey)
        }
        controller.signIn(account: account, password: password, rememberPassword: rememberSwitch.isOn)
        passwordField.text = nil
        accountField.resignFirstResponder()
        passwordField.resignFirstResponder()
    }

    @objc private func handleQR() {
        endEditing(true)
        passwordField.text = nil
        controller.beginQR()
    }

    @objc private func handleGuard() {
        let code = (guardField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !code.isEmpty else { return }
        controller.submitGuardCode(code)
        guardField.text = nil
    }

    @objc private func handleQROpen() {
        if let link = controller.qrLink {
            UIApplication.shared.open(link)
        }
    }

    @objc private func handleQRBack() {
        controller.cancelAuth()
    }

    @objc private func handleFieldChange() {
        if rememberSwitch.isOn != (defaults.object(forKey: Self.rememberKey) as? Bool ?? true) {
            defaults.set(rememberSwitch.isOn, forKey: Self.rememberKey)
        }
        refresh()
    }

    // MARK: - UITextFieldDelegate

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if textField === accountField {
            passwordField.becomeFirstResponder()
        } else if textField === passwordField {
            handleSignIn()
        } else if textField === guardField {
            handleGuard()
        } else {
            textField.resignFirstResponder()
        }
        return true
    }

    // MARK: - Factory

    private static func styleField(_ field: UITextField, placeholder: String) {
        field.attributedPlaceholder = NSAttributedString(
            string: placeholder,
            attributes: [.foregroundColor: UIColor(white: 1, alpha: 0.45)]
        )
        field.textColor = .white
        field.font = .systemFont(ofSize: 13, weight: .medium)
        field.backgroundColor = UIColor(white: 1, alpha: 0.12)
        field.layer.cornerRadius = 7
        field.layer.cornerCurve = .continuous
        field.layer.borderWidth = 1
        field.layer.borderColor = UIColor(white: 1, alpha: 0.2).cgColor
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.spellCheckingType = .no
        field.keyboardAppearance = .dark
        field.clearButtonMode = .whileEditing
        field.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 7, height: 1))
        field.leftViewMode = .always
    }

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
