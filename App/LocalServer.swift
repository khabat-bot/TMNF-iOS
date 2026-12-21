import Foundation
import Darwin

/// Tiny loopback-only HTTP/1.1 file server (GET/HEAD, byte ranges).
///
/// The web port runs on http://127.0.0.1:<port>/ so WKWebView gets a stable
/// secure origin. The Origin Private File System (OPFS) storage of the port is
/// kept per origin, so the port number is fixed (8787) when possible.
final class LocalServer {

    private struct NativeExeInfo: Encodable {
        let name: String
        let size: Int64
    }

    private struct NativeAddonInfo: Encodable {
        let name: String
    }

    private static let preferredPorts = [8787, 8788, 8789, 8790]

    private let webRoot: URL
    private let acceptQueue = DispatchQueue(label: "com.khabat.tmnf.server.accept", qos: .userInitiated)
    private let clientQueue = DispatchQueue(label: "com.khabat.tmnf.server.clients", qos: .userInitiated, attributes: .concurrent)
    private let stateLock = NSLock()

    private var listenFD: Int32 = -1
    private var exeURL: URL?
    private var addonURL: URL?
    private(set) var port: Int = 0

    init(webRoot: URL) {
        self.webRoot = webRoot
    }

    // MARK: - Native setup file

    func setNativeExe(_ url: URL?) {
        stateLock.lock()
        exeURL = url
        stateLock.unlock()
    }

    private func currentExe() -> URL? {
        stateLock.lock()
        defer { stateLock.unlock() }
        return exeURL
    }

    // MARK: - Native add-on file (car skin / mod .zip)

    func setNativeAddon(_ url: URL?) {
        stateLock.lock()
        addonURL = url
        stateLock.unlock()
    }

    private func currentAddon() -> URL? {
        stateLock.lock()
        defer { stateLock.unlock() }
        return addonURL
    }

    // MARK: - Lifecycle

    /// Starts the listener. Returns the bound port, or 0 on failure.
    @discardableResult
    func start() -> Int {
        signal(SIGPIPE, SIG_IGN)

        stateLock.lock()
        defer { stateLock.unlock() }

        if listenFD >= 0 { return port }

        var candidates = Self.preferredPorts
        if port > 0 && !candidates.contains(port) {
            candidates.insert(port, at: 0)
        }
        candidates.append(0) // last resort: any free port

        for candidate in candidates {
            let fd = Self.makeListener(port: candidate)
            guard fd >= 0 else { continue }

            var addr = sockaddr_in()
            var len = socklen_t(MemoryLayout<sockaddr_in>.size)
            let ok = withUnsafeMutablePointer(to: &addr) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                    getsockname(fd, sa, &len)
                }
            }
            var actual = candidate
            if ok == 0 {
                actual = Int(UInt16(bigEndian: addr.sin_port))
            }

            listenFD = fd
            port = actual
            acceptQueue.async { [weak self] in self?.acceptLoop(fd: fd) }
            return actual
        }
        return 0
    }

    /// Restarts the listener after the app returns from the background.
    @discardableResult
    func ensureRunning() -> Int {
        stateLock.lock()
        let alive = listenFD >= 0
        stateLock.unlock()
        if alive { return port }
        return start()
    }

    private static func makeListener(port: Int) -> Int32 {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return -1 }

        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = UInt16(port).bigEndian
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

        let bound = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                bind(fd, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bound == 0, listen(fd, 64) == 0 else {
            close(fd)
            return -1
        }
        return fd
    }

    private func acceptLoop(fd: Int32) {
        while true {
            var addr = sockaddr_in()
            var len = socklen_t(MemoryLayout<sockaddr_in>.size)
            let cfd = withUnsafeMutablePointer(to: &addr) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                    accept(fd, sa, &len)
                }
            }
            if cfd < 0 {
                if errno == EINTR { continue }
                break
            }
            var yes: Int32 = 1
            setsockopt(cfd, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
            clientQueue.async { [weak self] in
                self?.handle(client: cfd)
                close(cfd)
            }
        }
        stateLock.lock()
        if listenFD == fd {
            close(fd)
            listenFD = -1
        }
        stateLock.unlock()
    }

    // MARK: - Request handling

    private func handle(client cfd: Int32) {
        var timeout = timeval(tv_sec: 15, tv_usec: 0)
        setsockopt(cfd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))

        let marker = Data("\r\n\r\n".utf8)
        var request = Data()
        var buf = [UInt8](repeating: 0, count: 8192)
        while request.count < 65536 {
            let n = recv(cfd, &buf, buf.count, 0)
            if n <= 0 { break }
            request.append(contentsOf: buf[0..<n])
            if request.range(of: marker) != nil { break }
        }
        guard let headerEnd = request.range(of: marker) else {
            sendError(cfd, status: 400, reason: "Bad Request")
            return
        }
        let head = request.subdata(in: 0..<headerEnd.lowerBound)
        guard let headText = String(data: head, encoding: .isoLatin1) else {
            sendError(cfd, status: 400, reason: "Bad Request")
            return
        }
        let lines = headText.components(separatedBy: "\r\n")
        guard let requestLine = lines.first else {
            sendError(cfd, status: 400, reason: "Bad Request")
            return
        }
        let parts = requestLine.split(separator: " ")
        guard parts.count >= 2 else {
            sendError(cfd, status: 400, reason: "Bad Request")
            return
        }
        let method = String(parts[0]).uppercased()
        guard method == "GET" || method == "HEAD" else {
            sendError(cfd, status: 405, reason: "Method Not Allowed")
            return
        }

        var target = String(parts[1])
        if let q = target.firstIndex(of: "?") { target = String(target[..<q]) }
        guard let path = target.removingPercentEncoding else {
            sendError(cfd, status: 400, reason: "Bad Request")
            return
        }

        var rangeHeader: String?
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            let name = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
            if name == "range" {
                rangeHeader = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            }
        }

        let headOnly = method == "HEAD"

        // Native-picked setup exe: info + byte ranges.
        if path == "/__native_exe__/info" {
            guard let exe = currentExe(),
                  let attrs = try? FileManager.default.attributesOfItem(atPath: exe.path),
                  let size = attrs[.size] as? NSNumber else {
                sendError(cfd, status: 404, reason: "Not Found")
                return
            }
            let info = NativeExeInfo(name: exe.lastPathComponent, size: size.int64Value)
            let body = (try? JSONEncoder().encode(info)) ?? Data("{}".utf8)
            sendRaw(cfd, status: 200, reason: "OK", contentType: "application/json", body: body, headOnly: headOnly, cache: "no-store")
            return
        }
        if path == "/__native_exe__" {
            guard let exe = currentExe() else {
                sendError(cfd, status: 404, reason: "Not Found")
                return
            }
            serveFile(cfd, url: exe, contentType: "application/octet-stream", rangeHeader: rangeHeader, headOnly: headOnly)
            return
        }

        // Native-picked add-on .zip, read by the add-on worker.
        if path == "/__addon__/info" {
            guard let addon = currentAddon() else {
                sendError(cfd, status: 404, reason: "Not Found")
                return
            }
            let info = NativeAddonInfo(name: addon.lastPathComponent)
            let body = (try? JSONEncoder().encode(info)) ?? Data("{}".utf8)
            sendRaw(cfd, status: 200, reason: "OK", contentType: "application/json", body: body, headOnly: headOnly, cache: "no-store")
            return
        }
        if path == "/__addon__" {
            guard let addon = currentAddon() else {
                sendError(cfd, status: 404, reason: "Not Found")
                return
            }
            serveFile(cfd, url: addon, contentType: "application/zip", rangeHeader: rangeHeader, headOnly: headOnly)
            return
        }

        // Static files from the bundled Web/ folder.
        var rel = path
        if rel == "/" { rel = "/index.html" }
        let components = rel.split(separator: "/").map(String.init)
        if components.isEmpty || components.contains("..") || components.contains(".") || rel.contains("\\") {
            sendError(cfd, status: 403, reason: "Forbidden")
            return
        }
        let rootPath = webRoot.standardizedFileURL.path
        let fileURL = webRoot.appendingPathComponent(components.joined(separator: "/")).standardizedFileURL
        guard fileURL.path.hasPrefix(rootPath + "/") else {
            sendError(cfd, status: 403, reason: "Forbidden")
            return
        }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: fileURL.path, isDirectory: &isDir), !isDir.boolValue else {
            sendError(cfd, status: 404, reason: "Not Found")
            return
        }
        serveFile(cfd, url: fileURL, contentType: Self.mimeType(for: fileURL.pathExtension.lowercased()), rangeHeader: rangeHeader, headOnly: headOnly)
    }

    private func serveFile(_ cfd: Int32, url: URL, contentType: String, rangeHeader: String?, headOnly: Bool) {
        guard let fh = try? FileHandle(forReadingFrom: url) else {
            sendError(cfd, status: 404, reason: "Not Found")
            return
        }
        defer { try? fh.close() }

        let total: Int64
        do {
            total = Int64(try fh.seekToEnd())
        } catch {
            sendError(cfd, status: 500, reason: "Internal Server Error")
            return
        }

        var start: Int64 = 0
        var end: Int64 = total - 1
        var partial = false
        if let rh = rangeHeader, !rh.isEmpty {
            guard let parsed = Self.parseRange(rh, total: total) else {
                let head = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */\(total)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                sendAll(cfd, Data(head.utf8))
                return
            }
            start = parsed.0
            end = parsed.1
            partial = true
        }

        let length = max(0, end - start + 1)
        var head = partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n"
        head += "Content-Type: \(contentType)\r\n"
        head += "Content-Length: \(length)\r\n"
        head += "Accept-Ranges: bytes\r\n"
        if partial {
            head += "Content-Range: bytes \(start)-\(end)/\(total)\r\n"
        }
        head += "Cache-Control: no-cache\r\n"
        head += "Connection: close\r\n\r\n"
        guard sendAll(cfd, Data(head.utf8)) else { return }
        if headOnly || length == 0 { return }

        do {
            try fh.seek(toOffset: UInt64(start))
        } catch {
            return
        }
        var remaining = length
        while remaining > 0 {
            let want = Int(min(Int64(262144), remaining))
            guard let chunk = try? fh.read(upToCount: want), !chunk.isEmpty else { break }
            guard sendAll(cfd, chunk) else { break }
            remaining -= Int64(chunk.count)
        }
    }

    // MARK: - Helpers

    private func sendRaw(_ cfd: Int32, status: Int, reason: String, contentType: String, body: Data, headOnly: Bool, cache: String) {
        var head = "HTTP/1.1 \(status) \(reason)\r\n"
        head += "Content-Type: \(contentType)\r\n"
        head += "Content-Length: \(body.count)\r\n"
        head += "Cache-Control: \(cache)\r\n"
        head += "Connection: close\r\n\r\n"
        guard sendAll(cfd, Data(head.utf8)) else { return }
        if !headOnly && !body.isEmpty {
            sendAll(cfd, body)
        }
    }

    private func sendError(_ cfd: Int32, status: Int, reason: String) {
        sendRaw(cfd, status: status, reason: reason, contentType: "text/plain; charset=utf-8", body: Data("\(status) \(reason)\n".utf8), headOnly: false, cache: "no-store")
    }

    @discardableResult
    private func sendAll(_ fd: Int32, _ data: Data) -> Bool {
        var sent = 0
        return data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> Bool in
            guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return true }
            while sent < data.count {
                let n = send(fd, base + sent, data.count - sent, 0)
                if n > 0 {
                    sent += n
                    continue
                }
                if n < 0 && errno == EINTR { continue }
                return false
            }
            return true
        }
    }

    private static func parseRange(_ header: String, total: Int64) -> (Int64, Int64)? {
        guard total > 0 else { return nil }
        let h = header.trimmingCharacters(in: .whitespaces).lowercased()
        guard h.hasPrefix("bytes=") else { return nil }
        let spec = h.dropFirst(6).split(separator: ",").first.map(String.init) ?? ""
        let parts = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
            .map { $0.trimmingCharacters(in: .whitespaces) }
        guard parts.count == 2 else { return nil }
        if parts[0].isEmpty {
            guard let suffix = Int64(parts[1]), suffix > 0 else { return nil }
            let len = min(suffix, total)
            return (total - len, total - 1)
        }
        guard let s = Int64(parts[0]), s >= 0, s < total else { return nil }
        if parts[1].isEmpty { return (s, total - 1) }
        guard let e = Int64(parts[1]), e >= s else { return nil }
        return (s, min(e, total - 1))
    }

    private static func mimeType(for ext: String) -> String {
        switch ext {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "webmanifest": return "application/manifest+json; charset=utf-8"
        case "wasm": return "application/wasm"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "svg": return "image/svg+xml"
        case "ico": return "image/x-icon"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }
}
