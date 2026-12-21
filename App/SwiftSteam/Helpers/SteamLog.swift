// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 125hz
// Madeira Converter Exception: see LICENSE-EXCEPTION.md
//
// TMNF-iOS: replaced Madeira's LogStore and madeira.cfg flag lookup with NSLog
// and a process environment variable. Trace lines are off by default.

import Foundation

/// Logging for Steam sign-in.
///
/// `event` lines are the always-on, low-volume record ([steam-signin],
/// [steam-presence]). They never contain tokens, passwords, Steam Guard codes,
/// account names, Steam IDs or message payloads.
///
/// `trace` lines are protocol-level detail, off by default. Enable with
/// `TMNF_STEAM_TRACE=1` in the scheme environment. They are still written
/// without credentials or payload bytes.
enum SteamLog {
    static let tracing = ProcessInfo.processInfo.environment["TMNF_STEAM_TRACE"] == "1"

    static func trace(_ message: @autoclosure () -> String) {
        guard tracing else { return }
        NSLog("[steam-trace] %@", message())
    }

    static func event(_ message: String) {
        NSLog("%@", message)
    }
}
