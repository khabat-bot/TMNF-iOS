// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 Jfishin, 125hz
// Madeira Converter Exception: see LICENSE-EXCEPTION.md
//
// The sign-in model is adapted from the account model built around Jfishin's
// Madeira Steam client (used with the author's permission, see
// docs/STEAM_SIGNIN.md, "Provenance"); the public API is 125hz's.
//
// TMNF-iOS: trimmed to the stored sign-in helpers. The SwiftUI sign-in sheet
// and the madeira.cfg flag lookup are replaced by the app's own UIKit panel
// (App/SteamPanelView.swift) and SteamPresenceController (App/SteamPresence.swift).

import Foundation

/// The public face of Steam sign-in. The sign-in token lives only in the iOS
/// Keychain (SteamTokenStore: this device only, available while unlocked).
enum SteamSignIn {
    /// Posted on the main queue after a sign-in is stored or removed.
    static let didChange = Notification.Name("TMNFSteamSignInDidChange")

    static var isSignedIn: Bool { credentialsForDock() != nil }

    static var accountName: String? { credentialsForDock()?.accountName }

    /// The stored account name and refresh token, or nil when there is no
    /// usable sign-in. A token whose own expiry time has passed counts as
    /// none. Valve still decides whether the token is accepted.
    static func credentialsForDock() -> (accountName: String, refreshToken: String)? {
        guard let tokens = SteamTokenStore().loadTokens() else { return nil }
        return usable(accountName: tokens.accountName, refreshToken: tokens.refreshToken, now: Date())
    }

    static func signOut() {
        SteamTokenStore().clearTokens()
        SteamLog.event("[steam-signin] signed out")
        notifyChange()
    }

    /// Stores a sign-in. Returns false when the Keychain did not keep it.
    static func store(accountName: String, refreshToken: String, accessToken: String) -> Bool {
        let store = SteamTokenStore()
        store.saveTokens(accountName: accountName, refreshToken: refreshToken, accessToken: accessToken, steamID: 0)
        let saved = store.loadTokens()?.refreshToken == refreshToken
        notifyChange()
        return saved
    }

    /// Pure check behind `credentialsForDock()`.
    static func usable(accountName: String, refreshToken: String, now: Date) -> (accountName: String, refreshToken: String)? {
        let name = accountName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !refreshToken.isEmpty else { return nil }
        if let expiry = expiry(of: refreshToken), expiry <= now { return nil }
        return (name, refreshToken)
    }

    /// The `exp` claim of a JWT, when there is one. Anything else is nil: the
    /// token is not validated here, only an expiry it states itself is honoured.
    static func expiry(of token: String) -> Date? {
        let parts = token.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[1].utf8.count <= 8192 else { return nil }
        var encoded = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        encoded += String(repeating: "=", count: (4 - encoded.count % 4) % 4)
        guard let data = Data(base64Encoded: encoded),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let exp = json["exp"] as? NSNumber else { return nil }
        return Date(timeIntervalSince1970: exp.doubleValue)
    }

    private static func notifyChange() {
        DispatchQueue.main.async { NotificationCenter.default.post(name: didChange, object: nil) }
    }

    // MARK: Messages

    static func message(_ error: Error) -> String {
        if let steam = error as? SteamError, let text = steam.errorDescription { return text }
        if let url = error as? URLError {
            switch url.code {
            case .notConnectedToInternet, .networkConnectionLost: return "No internet connection. Connect and try again."
            case .timedOut: return "Steam did not respond in time. Try again."
            default: return "A network error occurred (\(url.code.rawValue)). Try again."
            }
        }
        return error.localizedDescription
    }

    /// Short, credential-free reason for the log.
    static func reason(_ error: Error) -> String {
        switch error {
        case SteamError.invalidCredentials: return "credentials"
        case SteamError.rateLimited: return "rate-limited"
        case SteamError.accountDisabled: return "disabled"
        case SteamError.authSessionExpired: return "expired"
        case SteamError.qrCodeExpired: return "qr-expired"
        case SteamError.rsaKeyFetchFailed: return "rsa"
        case SteamError.protobufError: return "protobuf"
        case SteamError.authenticationFailed: return "refused"
        case let url as URLError: return "url-\(url.code.rawValue)"
        default: return String(describing: type(of: error))
        }
    }
}
