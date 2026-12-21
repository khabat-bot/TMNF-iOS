import Foundation

/// Runs the bundled TrackMania online relay on 127.0.0.1, inside the app.
///
/// The relay is the upstream `src/relay/tmnf_relay.c` (with mbedTLS 2.28) plus
/// the small wrapper in `Relay/tmnf_relay_ios.c`. It bridges the page's
/// WebSocket/HTTP calls (`/api/net-ws`, `/api/dns`, `/api/local-ip`,
/// `/api/http-proxy`, `/health`) to raw TCP, UDP, DNS and legacy TLS 1.0 for
/// the Nadeo master servers and game servers. No computer helper is needed.
///
/// It listens on loopback only. The preferred port is 8090; if that port is
/// busy, the relay binds a free loopback port and reports the real port, and
/// the page URL gets that port in its `relay` parameter.
final class RelayServer {

    private static let preferredPort: Int32 = 8090

    private let lock = NSLock()
    private var running = false
    private var boundPort: Int = 0

    deinit {
        stop()
    }

    /// Relay URL for the page `relay` parameter, or nil when the relay is not
    /// running. Example: `http://127.0.0.1:8090`.
    var url: String? {
        lock.lock()
        defer { lock.unlock() }
        guard running, boundPort > 0 else { return nil }
        return "http://127.0.0.1:\(boundPort)"
    }

    /// Starts the relay on a background thread if it is not running.
    /// Returns the bound port, or 0 on failure.
    @discardableResult
    func start() -> Int {
        lock.lock()
        defer { lock.unlock() }
        if running && tmnf_relay_is_running() != 0 && boundPort > 0 {
            return boundPort
        }
        var actual: Int32 = 0
        let rc = tmnf_relay_start(Self.preferredPort, &actual)
        guard rc == 0, actual > 0 else {
            running = false
            boundPort = 0
            return 0
        }
        running = true
        boundPort = Int(actual)
        return boundPort
    }

    /// Stops the relay listener.
    func stop() {
        lock.lock()
        defer { lock.unlock() }
        tmnf_relay_stop()
        running = false
    }
}
