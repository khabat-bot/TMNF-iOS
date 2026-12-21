import Foundation
import UIKit

/// Encodes the CMsgClientGamesPlayed message (EMsg 742) that tells Steam
/// which game the account is playing. Field numbers are Valve's:
///   CMsgClientGamesPlayed { repeated GamePlayed games_played = 1; }
///   GamePlayed { optional fixed64 game_id = 2; ... }
/// An empty games_played list clears the playing status.
enum SteamPresenceMessage {
    static func gamesPlayed(appID: UInt64?) -> Data {
        var body = ProtobufEncoder()
        if let appID = appID, appID != 0 {
            var game = ProtobufEncoder()
            game.writeFixed64(fieldNumber: 2, value: appID)
            body.writeSubmessage(fieldNumber: 1, value: game.data)
        }
        return body.data
    }
}

/// Steam "playing" presence for the port.
///
/// It signs in with the SwiftSteam code from Madeira (password or QR code,
/// Steam Guard, CM WebSocket) and, while TMNF runs and the "Show me playing
/// TMNF" switch is on, sends CMsgClientGamesPlayed for app 11020. When the
/// user stops the game, turns the switch off, signs out or leaves the app, it
/// sends an empty CMsgClientGamesPlayed and logs off.
///
/// Everything runs off the game loop: the timer only checks a few values and
/// network work happens in Tasks, so the game never blocks. Errors are kept
/// short and only shown in the Steam panel. If Steam is unreachable, the game
/// keeps running and the relay is not touched.
@MainActor
final class SteamPresenceController {

    /// TrackMania Nations Forever on Steam (free game).
    static let tmnfAppID: UInt64 = 11020
    private static let enabledKey = "steamPresenceEnabled"
    private static let accountKey = "steamSavedAccount"

    let session = SteamSession()
    private let defaults = UserDefaults.standard
    private let credentials = SteamCredentialAuth()
    private let qrAuth = SteamQRAuth()

    /// "Show me playing TMNF" switch, saved between launches.
    private(set) var enabled: Bool
    private(set) var gameRunning = false
    private(set) var appActive = true

    // Sign-in state for the panel
    private(set) var busy = false
    private(set) var guardPrompt: SteamGuardPrompt?
    private(set) var qrActive = false
    private(set) var qrImage: UIImage?
    private(set) var qrLink: URL?
    private(set) var errorText: String?

    /// True while Steam has our "playing TMNF" message for the current game session.
    private(set) var presenceSent = false

    /// Called on the main thread when any state changes, so the panel refreshes.
    var onUpdate: (() -> Void)?

    private var signInTask: Task<Void, Never>?
    private var connectTask: Task<Void, Never>?
    private var timer: Timer?
    private var lastConnectAttempt = Date.distantPast
    private var lastKeepAlive = Date.distantPast
    private var stopping = false
    private var presenceEpoch = 0

    var signedIn: Bool { SteamSignIn.isSignedIn }
    var accountName: String? { SteamSignIn.accountName }

    /// Account name typed last time (not a secret). Used to prefill the field.
    var savedAccountName: String? {
        get { defaults.string(forKey: Self.accountKey) }
        set {
            if let newValue, !newValue.isEmpty {
                defaults.set(newValue, forKey: Self.accountKey)
            } else {
                defaults.removeObject(forKey: Self.accountKey)
            }
        }
    }

    init() {
        if defaults.object(forKey: Self.enabledKey) != nil {
            enabled = defaults.bool(forKey: Self.enabledKey)
        } else {
            enabled = true
        }
        let t = Timer(timeInterval: 1.0, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in self?.tick() }
        }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    // MARK: - Game and app state

    func setGameRunning(_ running: Bool) {
        guard gameRunning != running else { return }
        gameRunning = running
        if running {
            tick()
        } else {
            stopPresence()
        }
        onUpdate?()
    }

    func setAppActive(_ active: Bool) {
        guard appActive != active else { return }
        appActive = active
        if active {
            tick()
        } else {
            stopPresence()
        }
        onUpdate?()
    }

    func setEnabled(_ on: Bool) {
        enabled = on
        defaults.set(on, forKey: Self.enabledKey)
        if on {
            tick()
        } else {
            stopPresence()
        }
        onUpdate?()
    }

    // MARK: - Sign in

    func signIn(account: String, password: String, rememberPassword: Bool) {
        cancelAuth()
        let name = account.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !password.isEmpty else { return }
        busy = true
        errorText = nil
        onUpdate?()
        signInTask = Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let prompt = try await self.credentials.begin(username: name, password: password)
                self.guardPrompt = prompt
                self.busy = prompt == nil
                self.onUpdate?()
                let tokens = try await self.credentials.pollForTokens()
                self.finishSignIn(
                    account: tokens.accountName,
                    refresh: tokens.refreshToken,
                    access: tokens.accessToken,
                    method: "password",
                    passwordToStore: password,
                    rememberPassword: rememberPassword,
                    enteredAccount: name
                )
            } catch is CancellationError {
            } catch {
                if !Task.isCancelled { self.failSignIn(error, method: "password") }
            }
        }
    }

    /// Submit a Steam Guard code; the running poll task receives the tokens.
    func submitGuardCode(_ code: String) {
        guard let type = guardPrompt?.codeType else { return }
        let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !busy else { return }
        busy = true
        errorText = nil
        onUpdate?()
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                try await self.credentials.submitSteamGuardCode(trimmed, type: type)
                // Polling keeps running; finishSignIn or failSignIn updates the UI.
            } catch {
                self.errorText = SteamSignIn.message(error)
                self.busy = false
                SteamLog.event("[steam-signin] guard code refused")
                self.onUpdate?()
            }
        }
    }

    func beginQR() {
        cancelAuth()
        busy = true
        qrActive = true
        errorText = nil
        qrImage = nil
        qrLink = nil
        onUpdate?()
        qrAuth.onNewChallenge = { [weak self] image, url in
            self?.qrImage = image
            self?.qrLink = URL(string: url)
            self?.onUpdate?()
        }
        signInTask = Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let image = try await self.qrAuth.beginQRAuth()
                self.qrImage = image
                if case .showingQR(_, let url) = self.qrAuth.authState { self.qrLink = URL(string: url) }
                self.busy = false
                self.onUpdate?()
                let tokens = try await self.qrAuth.pollForConfirmation()
                self.finishSignIn(
                    account: tokens.accountName,
                    refresh: tokens.refreshToken,
                    access: tokens.accessToken,
                    method: "qr"
                )
            } catch is CancellationError {
            } catch {
                if !Task.isCancelled { self.failSignIn(error, method: "qr") }
            }
        }
    }

    func cancelAuth() {
        signInTask?.cancel()
        signInTask = nil
        qrAuth.cancel()
        qrAuth.onNewChallenge = nil
        busy = false
        guardPrompt = nil
        qrActive = false
        qrImage = nil
        qrLink = nil
        onUpdate?()
    }

    func signOut() {
        cancelAuth()
        stopPresence()
        SteamCredentialStore.clear()
        savedAccountName = nil
        SteamSignIn.signOut()
        errorText = nil
        onUpdate?()
    }

    private func finishSignIn(
        account: String,
        refresh: String,
        access: String,
        method: String,
        passwordToStore: String? = nil,
        rememberPassword: Bool? = nil,
        enteredAccount: String = ""
    ) {
        signInTask = nil
        qrAuth.onNewChallenge = nil
        qrActive = false
        qrImage = nil
        qrLink = nil
        guardPrompt = nil
        busy = false
        guard SteamSignIn.store(accountName: account, refreshToken: refresh, accessToken: access) else {
            errorText = "Steam accepted the sign-in, but this device's Keychain did not keep it. Try again."
            SteamLog.event("[steam-signin] keychain-store failed method=\(method)")
            onUpdate?()
            return
        }
        errorText = nil
        if method == "password", let rememberPassword = rememberPassword {
            // The password goes only to the Keychain; never to logs or files.
            if rememberPassword, let passwordToStore = passwordToStore {
                SteamCredentialStore.savePassword(passwordToStore)
            } else {
                SteamCredentialStore.clear()
            }
        }
        if !account.isEmpty { savedAccountName = account }
        SteamLog.event("[steam-signin] signed in method=\(method)")
        lastConnectAttempt = .distantPast
        onUpdate?()
        tick()
    }

    private func failSignIn(_ error: Error, method: String) {
        signInTask = nil
        qrAuth.onNewChallenge = nil
        qrActive = false
        qrImage = nil
        qrLink = nil
        guardPrompt = nil
        busy = false
        errorText = SteamSignIn.message(error)
        SteamLog.event("[steam-signin] failed method=\(method) reason=\(SteamSignIn.reason(error))")
        onUpdate?()
    }

    // MARK: - Presence loop

    private var wantsPresence: Bool {
        enabled && gameRunning && appActive && signedIn
    }

    private func tick() {
        guard wantsPresence else {
            stopPresence()
            return
        }
        switch session.connectionState {
        case .authenticated:
            stopping = false
            if !presenceSent {
                lastKeepAlive = Date()
                presenceSent = true
                sendPresence(playing: true)
            } else if Date().timeIntervalSince(lastKeepAlive) >= 20 {
                // Keeps SteamSession's 60 s idle timer from disconnecting us.
                lastKeepAlive = Date()
                connectTask = Task { @MainActor [weak self] in
                    guard let self else { return }
                    do {
                        try await self.session.ensureConnected()
                    } catch {
                        self.presenceSent = false
                    }
                }
            }
        case .disconnected:
            presenceSent = false
            if Date().timeIntervalSince(lastConnectAttempt) >= 10 {
                lastConnectAttempt = Date()
                connectTask = Task { @MainActor [weak self] in
                    guard let self else { return }
                    do {
                        try await self.session.ensureConnected()
                    } catch {
                        SteamLog.event("[steam-presence] connect failed reason=\(SteamSignIn.reason(error))")
                    }
                    self.onUpdate?()
                    self.tick()
                }
            }
        default:
            // connecting / connected / reconnecting: wait for authenticated.
            break
        }
    }

    private func sendPresence(playing: Bool) {
        presenceEpoch += 1
        let epoch = presenceEpoch
        let body = SteamPresenceMessage.gamesPlayed(appID: playing ? Self.tmnfAppID : nil)
        Task { @MainActor [weak self] in
            guard let self, self.presenceEpoch == epoch else { return }
            do {
                try await self.session.sendMessage(eMsg: .clientGamesPlayed, body: body)
                SteamLog.event(playing ? "[steam-presence] playing app \(Self.tmnfAppID)" : "[steam-presence] cleared")
            } catch {
                SteamLog.event("[steam-presence] send failed reason=\(SteamSignIn.reason(error))")
                if playing { self.presenceSent = false }
            }
            self.onUpdate?()
        }
    }

    /// Clears the playing status (if we set it) and logs off. Safe to call often.
    private func stopPresence() {
        guard !stopping else { return }
        presenceSent = false
        let state = session.connectionState
        guard state != .disconnected || connectTask != nil else { return }
        stopping = true
        presenceEpoch += 1
        let epoch = presenceEpoch
        connectTask?.cancel()
        connectTask = nil
        let session = self.session
        let wasAuthenticated = state == .authenticated
        Task { @MainActor [weak self] in
            guard let self else { return }
            if wasAuthenticated, self.presenceEpoch == epoch {
                let body = SteamPresenceMessage.gamesPlayed(appID: nil)
                do {
                    try await session.sendMessage(eMsg: .clientGamesPlayed, body: body)
                    SteamLog.event("[steam-presence] cleared")
                } catch {
                    SteamLog.event("[steam-presence] clear failed reason=\(SteamSignIn.reason(error))")
                }
                try? await Task.sleep(nanoseconds: 250_000_000)
            }
            if self.presenceEpoch == epoch {
                await session.disconnectGracefully()
            }
            self.stopping = false
            self.onUpdate?()
        }
    }
}
