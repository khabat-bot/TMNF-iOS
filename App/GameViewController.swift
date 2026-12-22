import UIKit
import WebKit
import UniformTypeIdentifiers
import AVFoundation
import QuartzCore

final class GameViewController: UIViewController {

    private let server: LocalServer
    private var webView: WKWebView!
    private var overlay: TouchControlsView!
    private var pollTimer: Timer?
    private var serverPort: Int = 0
    /// In-app online relay on 127.0.0.1 (for multiplayer, no computer helper).
    private let relay = RelayServer()
    /// Optional Steam "playing TMNF" presence (SwiftSteam from Madeira).
    private let steam = SteamPresenceController()
    private var steamPanel: SteamPanelView!
    /// Native text input panel for the game's own text boxes ("Type" pill).
    private var typePanel: TypePanelView!
    /// Car skins / mods / GameData files panel ("Files" pill).
    private var filesPanel: FilesPanelView!
    private var logPanel: LogPanelView!
    private var logEnabled = false
    private var logPollCounter = 0
    private var addonPickerActive = false
    private var pendingAddonKind = "skin"
    private var pendingAddonOverride = ""

    private var gameStarted = false
    private var keysVisible = true
    private var manualShow = false
    private var pressedKeys: Set<String> = []
    /// Frame rate limit: 30, 60, 90, 120, or 0 for uncapped. Default 60.
    private var fpsLimit: Int = 60
    /// Measured values reported by the page (frames presented per second and
    /// the WebView requestAnimationFrame rate).
    private var measuredFps: Double = 0
    private var measuredRafHz: Double = 0
    private var measuredStepMs: Double = 0
    private var measuredPresentMs: Double = 0
    private var measuredFrameMs: Double = 0
    private var measuredCallbackMs: Double = 0
    private var measuredOutsideMs: Double = 0
    private var measuredReadPixelMs: Double = 0
    private var measuredDraws: Double = 0
    private var measuredUploads: Int = 0
    private var measuredReadbacks: Int = 0
    private var measuredReadbackSyncs: Int = 0
    private var measuredRbSlices: Int = 0
    private var measuredRbFull: Int = 0
    private var measuredRbPerFrame: Double = 0
    private var measuredRbSyncPerFrame: Double = 0
    private var measuredRbFullPerFrame: Double = 0
    private var measuredRbSlicePerFrame: Double = 0
    private var measuredD3d9Ms: Double = 0
    private var measuredGlDrawMs: Double = 0
    private var measuredFlushMs: Double = 0
    private var measuredShaderMs: Double = 0
    private var measuredTexMs: Double = 0
    private var measuredCanvasCopies: Int = 0
    private var measuredCanvasW: Int = 0
    private var measuredCanvasH: Int = 0
    private var measuredGlTex: Int = 0
    private var measuredGlTexMB: Double = 0
    private var measuredGlBuf: Int = 0
    private var measuredGlVB: Int = 0
    private var measuredGlIB: Int = 0
    private var measuredVaoEvict: Int = 0
    private var measuredGlVao: Int = 0
    private var measuredGlProg: Int = 0
    private var measuredGlProgs: Int = 0
    private var measuredGlFbo: Int = 0
    private var measuredGlQuery: Int = 0
    private var missingTextures: [String] = []
    private var unknownFormats: [String] = []

    private var exeURL: URL?
    private var exeScopeActive = false
    private var didReportLoadError = false
    private var audioObserver: NSObjectProtocol?
    /// No-op display link that asks the system for 60-120 Hz and measures the
    /// native display link rate (the WebView rAF was seen halving to 30 Hz).
    private var rateLink: CADisplayLink?
    private var rateLinkProxy: DisplayLinkProxy?
    private var rateLinkTicks = 0
    private var rateLinkLastLog = 0.0
    private var rateLinkLastTicks = 0
    /// Round 28: native wake heartbeat. Bit 1 = evaluateJavaScript("0")
    /// every 0.25 s, bit 2 = a hidden 1x1 view animating in the window;
    /// off by default from round 29 (it did not stop the drop; the native
    /// nudge below replaces it). Live-switchable from the page's Test
    /// switches (window.__tmnfSetWakeMode) or ?wake=0..3.
    private var wakeMode = 0
    private var wakeTimer: Timer?
    private var wakeEvalCount = 0
    private var wakeEvalCountLast = 0
    private var wakeView: UIView?
    private var wakeAnimating = false
    /// Round 29: native nudge, mimicking the Log panel -> Share -> close
    /// that brought rAF back to 60 after the round 28 wake heartbeat failed
    /// (rAF settles at ~25 ms, WebKit's 40 Hz fallback refresh timer).
    /// Every 1 s: bit 1 = add and remove a 1x1 clear overlay view in front
    /// of the web view, bit 2 = relayout the web view (setNeedsLayout +
    /// layoutIfNeeded), bit 4 = toggle webView.alpha 0.999 and back,
    /// bit 16 = setNeedsDisplay on the web view. On every native display
    /// link tick: bit 8 = call the private WKWebView
    /// _updateVisibleContentRects (the capacitor-high-refresh-rate high
    /// refresh wake) when it responds. Default 31 (all on). Live-switchable
    /// from the page's Test switches (window.__tmnfSetNudgeMode) or
    /// ?nudge=0..31.
    private var nudgeMode = 31
    private var nudgeTimer: Timer?
    private var nudgeOverlay: UIView?
    private var nudgeCount = 0
    private var nudgeRectsCount = 0
    private var nudgeRectsCountLast = 0
    private var nudgeAlphaLow = false
    private static let nudgeRectsSelector = Selector("_updateVisibleContentRects")
    /// Round 31: cover / visibility test. The Log panel (a full size native
    /// view over the web view) -> Share -> close restored rAF to 60 while the
    /// round 29/30 nudges did not, so cover the web view or hide it briefly.
    /// Bits: 1 = a full size black view over the web view for 100 ms,
    /// 2 = a full size view with a snapshot of the last frame for 100 ms
    /// (black if the snapshot fails; takes priority over 1), 4 = webView
    /// isHidden = true for 50 ms, 8 = webView.alpha = 0 for 50 ms,
    /// 16 = run every 15 s, 32 = run when fps drops below 50 (once per
    /// drop, after fps was 58 or more). Off by default from round 32 (the
    /// page stall test is the default; tick the cover switches to try the
    /// cover). Live-switchable or ?cover=0..63.
    private var coverMode = 0
    private var coverTimer: Timer?
    private var coverView: UIView?
    private var coverActive = false
    private var coverCount = 0
    private var coverLastAt = 0.0
    private var coverDropLatch = false
    private var coverSeenGood = false

    init() {
        let webRoot = Bundle.main.url(forResource: "Web", withExtension: nil)
            ?? Bundle.main.bundleURL.appendingPathComponent("Web")
        server = LocalServer(webRoot: webRoot)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Lifecycle

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        keysVisible = UserDefaults.standard.object(forKey: "keysVisible") as? Bool ?? true
        // Round 12: the saved limit read 120 while the default and the
        // requested option is 60; reset it once to 60.
        if !UserDefaults.standard.bool(forKey: "fpsLimit60Migrated") {
            UserDefaults.standard.set(true, forKey: "fpsLimit60Migrated")
            UserDefaults.standard.set(60, forKey: "fpsLimit")
        }
        if UserDefaults.standard.object(forKey: "fpsLimit") != nil {
            fpsLimit = UserDefaults.standard.integer(forKey: "fpsLimit")
        }

        serverPort = server.start()
        guard serverPort > 0 else {
            showFatal("Could not start the local web server.")
            return
        }

        let userContent = WKUserContentController()
        userContent.addUserScript(WKUserScript(source: KeyBridge.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        userContent.addUserScript(WKUserScript(source: AddonBridge.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        // One menu bar only: hide the page's own header bar, but keep the
        // header element itself. The settings drawer (#controlsDrawer) is a
        // child of the header, so hiding the header with display:none would
        // also hide the drawer. Instead the header becomes a zero-height
        // transparent box and only its brand/buttons are hidden. The drawer
        // (graphics, sound, stats, pause) opens from our "More" pill.
        let nativeCSS = """
        header {
          min-height: 0 !important;
          height: 0 !important;
          padding: 0 !important;
          border: none !important;
          background: transparent !important;
          overflow: visible !important;
        }
        header > .brand-group,
        header > .header-mobile-actions { display: none !important; }
        :root { --header-h: 0px !important; }
        #btnImmersiveMenu { display: none !important; }
        #btnFullscreen, #btnImmersive { display: none !important; }
        """
        if let cssLit = Self.jsStringLiteral(nativeCSS) {
            let cssJS = "(function(){var s=document.createElement('style');s.id='tmnf-native-ui';s.textContent=\(cssLit);(document.head||document.documentElement).appendChild(s);})();"
            userContent.addUserScript(WKUserScript(source: cssJS, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }

        let config = WKWebViewConfiguration()
        // Let requestAnimationFrame run above 60 Hz on ProMotion phones.
        PromotionSupport.enableHighRefreshRate(on: config.preferences)
        config.websiteDataStore = .default()
        config.userContentController = userContent
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        config.defaultWebpagePreferences.allowsContentJavaScript = true

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.isInspectable = true
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.backgroundColor = .black
        webView.isOpaque = true
        webView.scrollView.backgroundColor = .black
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.showsVerticalScrollIndicator = false
        webView.scrollView.showsHorizontalScrollIndicator = false
        // Touch input must reach the page at once. The scroll view must not
        // delay, cancel, or steal touches that the game pointer needs.
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.delaysContentTouches = false
        webView.scrollView.canCancelContentTouches = false
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        self.webView = webView
        view.addSubview(webView)

        let overlay = TouchControlsView(frame: .zero)
        overlay.onKeyDown = { [weak self] code in self?.keyDown(code) }
        overlay.onKeyUp = { [weak self] code in self?.keyUp(code) }
        overlay.onTap = { [weak self] code in self?.tapKey(code) }
        overlay.onPickSetup = { [weak self] in self?.pickSetupFile() }
        overlay.onToggleKeys = { [weak self] in self?.toggleKeys() }
        overlay.onPickFps = { [weak self] in self?.pickFpsLimit() }
        overlay.onRequestAddKey = { [weak self] in self?.promptForNewKey() }
        overlay.onEditModeChanged = { [weak self] editing in
            guard let self = self else { return }
            if editing {
                self.manualShow = true
                self.keysVisible = true
                self.pointerRelease()
            }
            self.updateControlsVisibility()
        }
        overlay.onPointerSetPos = { [weak self] point in
            guard let self = self else { return }
            let js = String(format: "window.__tmnfPointer && window.__tmnfPointer.setPos(%.1f, %.1f);", point.x, point.y)
            self.evaluateTouch(js)
        }
        overlay.onPointerMove = { [weak self] delta in
            guard let self = self else { return }
            let js = String(format: "window.__tmnfPointer && window.__tmnfPointer.move(%.2f, %.2f);", delta.x, delta.y)
            self.evaluateTouch(js)
        }
        overlay.onPointerDown = { [weak self] in
            self?.evaluateTouch("window.__tmnfPointer && window.__tmnfPointer.down();")
        }
        overlay.onPointerUp = { [weak self] in
            self?.evaluateTouch("window.__tmnfPointer && window.__tmnfPointer.up();")
        }
        overlay.onPointerClick = { [weak self] point in
            guard let self = self else { return }
            let js = String(format: "window.__tmnfCursorClick && window.__tmnfCursorClick(%.1f, %.1f);", point.x, point.y)
            self.evaluateTouch(js)
        }
        overlay.onPointerScroll = { [weak self] delta, point in
            guard let self = self else { return }
            let js = String(format: "window.__tmnfScroll && window.__tmnfScroll(%.1f, %.1f, %.1f, %.1f);", delta.x, delta.y, point.x, point.y)
            self.evaluateTouch(js)
        }
        overlay.onToggleSteam = { [weak self] in self?.toggleSteamPanel() }
        overlay.onToggleType = { [weak self] in self?.toggleTypePanel() }
        overlay.onToggleFiles = { [weak self] in self?.toggleFilesPanel() }
        overlay.onToggleLog = { [weak self] in self?.toggleLogPanel() }
        overlay.onTogglePageMenu = { [weak self] in self?.togglePageMenu() }
        self.overlay = overlay
        overlay.setFpsTitle(fpsTitle())
        view.addSubview(overlay)

        let panel = SteamPanelView(controller: steam)
        panel.onClose = { [weak self] in
            self?.steamPanel.isHidden = true
            self?.view.endEditing(true)
        }
        panel.isHidden = true
        steamPanel = panel
        view.addSubview(panel)

        let typer = TypePanelView(frame: .zero)
        typer.isHidden = true
        typer.onClose = { [weak self] in self?.closeTypePanel() }
        typer.onTypeText = { [weak self] text in
            guard let self = self, let literal = Self.jsStringLiteral(text) else { return }
            self.evaluateTouch("window.__tmnfType && window.__tmnfType.text(\(literal));")
        }
        typer.onSpecialKey = { [weak self] key in
            guard ["Enter", "Tab", "Backspace", "ArrowLeft", "ArrowRight"].contains(key) else { return }
            self?.evaluateTouch("window.__tmnfType && window.__tmnfType.key('\(key)');")
        }
        typePanel = typer
        view.addSubview(typer)

        let files = FilesPanelView(frame: .zero)
        files.isHidden = true
        files.onClose = { [weak self] in self?.closeFilesPanel() }
        files.onImport = { [weak self] kind, overridePath in
            self?.pickAddonFile(kind: kind, overridePath: overridePath)
        }
        files.onRemove = { [weak self] id in
            self?.removeAddon(id: id)
        }
        filesPanel = files
        view.addSubview(files)

        let logger = LogPanelView(frame: .zero)
        logger.setVersion(appVersion)
        logger.isHidden = true
        logger.onToggle = { [weak self] on in
            guard let self = self else { return }
            self.logEnabled = on
            let ver = self.appVersion.replacingOccurrences(of: "'", with: "")
            self.evaluateTouch("window.__tmnfLogSet && window.__tmnfLogSet(\(on ? "true" : "false"), '\(ver)');")
            self.refreshLog()
        }
        logger.onClear = { [weak self] in
            guard let self = self else { return }
            self.evaluateTouch("window.__tmnfLogClear && window.__tmnfLogClear();")
            self.logPanel.setText("")
        }
        logger.onShare = { [weak self] text in
            self?.shareLog(text)
        }
        logger.onClose = { [weak self] in
            self?.logPanel.isHidden = true
        }
        logPanel = logger
        view.addSubview(logger)

        // A tap outside the Type panel closes the iPhone keyboard.
        let tap = UITapGestureRecognizer(target: self, action: #selector(handleOutsideTap(_:)))
        tap.cancelsTouchesInView = false
        tap.delaysTouchesBegan = false
        tap.delegate = self
        view.addGestureRecognizer(tap)

        // Start the in-app relay before loading the page, so its URL can be
        // passed in the `relay` parameter and online play works at once.
        relay.start()
        loadGamePage()
        updateControlsVisibility()

        // Timers in the app (round 28 audit): this 0.5 s state poll, the 1 s
        // rate display link mark, the 0.25 s wake heartbeat, the 1 s Steam
        // presence timer (only while signed in), 1.2 s cursor hide and
        // 0.45 s press-hold in the touch overlay, the Type panel's 60 s idle
        // close and 0.09 s tap keys - none fires at ~20 s. WKWebView.isPaused
        // and the process pool are not used; the idle timer is disabled
        // (viewDidAppear) and the scroll view does not scroll.
        let timer = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
            self?.pollGameState()
        }
        RunLoop.main.add(timer, forMode: .common)
        pollTimer = timer

        // Keep the system display link at 60 Hz or higher: a no-op display
        // link asks for 60-120 Hz, and its callback logs the native display
        // link rate in the session log (the WebView rAF dropped from 60 to
        // 30 Hz ~20 s in).
        let proxy = DisplayLinkProxy()
        proxy.onTick = { [weak self] in self?.rateLinkFired() }
        let link = CADisplayLink(target: proxy, selector: #selector(DisplayLinkProxy.tick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        rateLink = link
        rateLinkProxy = proxy

        // Round 28: the WebView rAF halves to 30 Hz after ~20 s while the
        // native display link stays at 120 Hz, and touching the app UI brings
        // rAF back; keep the web view "active" from native.
        setWakeMode(wakeMode)
        // Round 29: the wake heartbeat did not stop the drop; nudge the web
        // view like the Log panel -> Share -> close did (overlay, relayout,
        // alpha, setNeedsDisplay every 1 s; _updateVisibleContentRects on
        // every display link tick).
        setNudgeMode(nudgeMode)
        // Round 31: the nudges did not stop the drop; cover the web view
        // (full size black or snapshot view, or hide it) briefly every 15 s
        // and when fps drops, like the Log panel -> Share -> close did.
        setCoverMode(coverMode)

        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(appWillResignActive), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(appDidBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(lowMemoryWarning), name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
        audioObserver = center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            self?.handleAudioInterruption(note)
        }
    }

    deinit {
        pollTimer?.invalidate()
        rateLink?.invalidate()
        rateLink = nil
        rateLinkProxy = nil
        wakeTimer?.invalidate()
        wakeTimer = nil
        wakeAnimating = false
        wakeView?.layer.removeAllAnimations()
        wakeView?.removeFromSuperview()
        wakeView = nil
        nudgeTimer?.invalidate()
        nudgeTimer = nil
        nudgeOverlay?.removeFromSuperview()
        nudgeOverlay = nil
        coverTimer?.invalidate()
        coverTimer = nil
        coverView?.removeFromSuperview()
        coverView = nil
        if let audioObserver = audioObserver { NotificationCenter.default.removeObserver(audioObserver) }
        relay.stop()
        NotificationCenter.default.removeObserver(self)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        webView?.frame = view.bounds
        overlay?.frame = view.bounds
        layoutSteamPanel()
        typePanel?.place(in: view.bounds, safeInsets: view.safeAreaInsets)
        filesPanel?.place(in: view.bounds, safeInsets: view.safeAreaInsets)
        logPanel?.place(in: view.bounds, safeInsets: view.safeAreaInsets)
    }

    private func layoutSteamPanel() {
        guard let panel = steamPanel else { return }
        let ins = view.safeAreaInsets
        let width = min(max(320, view.bounds.width - 24), 620)
        panel.frame = CGRect(
            x: (view.bounds.width - width) / 2,
            y: ins.top + 6,
            width: width,
            height: SteamPanelView.preferredHeight
        )
    }

    private func toggleSteamPanel() {
        guard let panel = steamPanel else { return }
        if panel.isHidden {
            closeTypePanel()
            closeFilesPanel()
            closePageMenu()
            layoutSteamPanel()
            panel.prepareToShow()
            panel.isHidden = false
        } else {
            panel.isHidden = true
            view.endEditing(true)
        }
    }

    /// Opens or closes the Type panel. Opening it shows the iPhone keyboard.
    private func toggleTypePanel() {
        guard let panel = typePanel else { return }
        if panel.isHidden {
            // Only one floating panel at a time keeps the game clear.
            steamPanel?.isHidden = true
            filesPanel?.isHidden = true
            closePageMenu()
            view.endEditing(true)
            panel.place(in: view.bounds, safeInsets: view.safeAreaInsets)
            panel.open()
            panel.isHidden = false
            panel.focusField()
        } else {
            closeTypePanel()
        }
    }

    private func closeTypePanel() {
        guard let panel = typePanel else { return }
        panel.close()
        panel.isHidden = true
        view.endEditing(true)
    }

    /// JSON string literal for JavaScript (handles quotes, backslashes, unicode).
    private static func jsStringLiteral(_ text: String) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: text, options: [.fragmentsAllowed]) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    @objc private func handleOutsideTap(_ gesture: UITapGestureRecognizer) {
        let point = gesture.location(in: view)
        if let panel = typePanel, !panel.isHidden, panel.isKeyboardVisible, !panel.frame.contains(point) {
            panel.dismissKeyboard()
        }
        if let panel = filesPanel, !panel.isHidden, !panel.frame.contains(point) {
            view.endEditing(true)
        }
    }

    // MARK: - Files & Mods panel

    private func toggleFilesPanel() {
        guard let panel = filesPanel else { return }
        if panel.isHidden {
            // Only one floating panel at a time keeps the game clear.
            closeTypePanel()
            steamPanel?.isHidden = true
            closePageMenu()
            view.endEditing(true)
            panel.place(in: view.bounds, safeInsets: view.safeAreaInsets)
            panel.setBusy(false)
            panel.setMessage(nil, error: false)
            panel.isHidden = false
            refreshFilesList()
        } else {
            closeFilesPanel()
        }
    }

    private func closeFilesPanel() {
        guard let panel = filesPanel else { return }
        panel.setBusy(false)
        panel.setMessage(nil, error: false)
        panel.isHidden = true
        view.endEditing(true)
    }

    // MARK: - Session log panel

    /// Opens the log panel and starts recording (logging is off by default).
    /// Tapping the Log pill again stops recording and hides the panel.
    private func toggleLogPanel() {
        guard let panel = logPanel else { return }
        if panel.isHidden {
            closeTypePanel()
            closeFilesPanel()
            steamPanel?.isHidden = true
            closePageMenu()
            view.endEditing(true)
            panel.place(in: view.bounds, safeInsets: view.safeAreaInsets)
            panel.isHidden = false
            if !logEnabled {
                logEnabled = true
                panel.setLogging(true)
                evaluateTouch("window.__tmnfLogSet && window.__tmnfLogSet(true);")
                logWebViewConfig()
            }
            refreshLog()
        } else {
            panel.isHidden = true
            if logEnabled {
                logEnabled = false
                panel.setLogging(false)
                evaluateTouch("window.__tmnfLogSet && window.__tmnfLogSet(false);")
            }
        }
    }

    private func refreshLog() {
        guard webView != nil, let panel = logPanel, !panel.isHidden else { return }
        let t0 = CFAbsoluteTimeGetCurrent()
        webView.evaluateJavaScript("(function(){try{return window.__tmnfLogGet ? window.__tmnfLogGet() : '';}catch(e){return '';}})()") { [weak self, weak panel] value, _ in
            guard let panel = panel, let text = value as? String else { return }
            let ms = (CFAbsoluteTimeGetCurrent() - t0) * 1000
            panel.setText(text)
            if ms > 150 { self?.logMark(String(format: "slow refreshLog %.0f ms (%d chars)", ms, text.count)) }
        }
    }

    private func shareLog(_ text: String) {
        logMark("shareLog")
        let body = text.isEmpty ? "No log lines recorded yet." : text
        let sheet = UIActivityViewController(activityItems: [body], applicationActivities: nil)
        if let pop = sheet.popoverPresentationController {
            pop.sourceView = logPanel
            pop.sourceRect = logPanel.bounds
        }
        // Round 28: a mark when the share sheet closes (shows if presenting /
        // dismissing it resumes WebKit's frame updates).
        sheet.completionWithItemsHandler = { [weak self] activity, completed, _, _ in
            self?.logMark("shareSheet closed completed=\(completed) activity=\(activity?.rawValue ?? "-")")
        }
        present(sheet, animated: true)
    }

    private func logEvent(_ name: String) {
        guard logEnabled else { return }
        evaluateTouch("window.__tmnfLogEvent && window.__tmnfLogEvent('app', '\(name)');")
    }

    /// One-shot native marks for the session log: the last [mark] line before
    /// an fps drop names the job that ran at that moment.
    private func logMark(_ name: String) {
        guard logEnabled else { return }
        let clean = name.replacingOccurrences(of: "'", with: "")
        evaluateTouch("window.__tmnfLogEvent && window.__tmnfLogEvent('mark', 'native \(clean)');")
    }

    /// Native display link callback: logs its rate once a second while
    /// logging is on (shows whether the system display link is 60 or 30 Hz).
    private func rateLinkFired() {
        rateLinkTicks += 1
        // Round 29: bit 8 calls the private WKWebView
        // _updateVisibleContentRects on every display link tick (the
        // capacitor-high-refresh-rate high refresh wake; guarded so it is
        // a no-op if the selector is missing on a future iOS).
        if nudgeMode & 8 != 0, let wv = webView, wv.responds(to: Self.nudgeRectsSelector) {
            nudgeRectsCount += 1
            _ = wv.perform(Self.nudgeRectsSelector)
        }
        let now = CACurrentMediaTime()
        if rateLinkLastLog == 0 {
            rateLinkLastLog = now
            rateLinkLastTicks = rateLinkTicks
            return
        }
        let dt = now - rateLinkLastLog
        if dt >= 1.0 {
            let hz = Double(rateLinkTicks - rateLinkLastTicks) / dt
            rateLinkLastLog = now
            rateLinkLastTicks = rateLinkTicks
            let evals = wakeEvalCount - wakeEvalCountLast
            wakeEvalCountLast = wakeEvalCount
            // Round 30: nudges is the running total of 1 s nudges (in round
            // 29 the per-second delta showed 1 every second, which read as
            // "the nudge ran once"); rects stays the calls in the last second.
            let nudges = nudgeCount
            let rects = nudgeRectsCount - nudgeRectsCountLast
            nudgeRectsCountLast = nudgeRectsCount
            if logEnabled {
                evaluateTouch(String(format: "window.__tmnfLogEvent && window.__tmnfLogEvent('mark', 'native displaylink %.1f Hz wake=%d evals=%d nudge=%d nudges=%d rects=%d');", hz, wakeMode, evals, nudgeMode, nudges, rects))
                // Round 28: the app's idle timer, key window, scroll view and
                // gesture state once a second, next to the wake mode and the
                // JS heartbeat count of the last second.
                let idle = UIApplication.shared.isIdleTimerDisabled ? 1 : 0
                let key = (view.window?.isKeyWindow ?? false) ? 1 : 0
                let sv = webView?.scrollView
                let scrollEn = (sv?.isScrollEnabled ?? false) ? 1 : 0
                let decel = (sv?.isDecelerating ?? false) ? 1 : 0
                let pan = Int(sv?.panGestureRecognizer.state.rawValue ?? 0)
                evaluateTouch("window.__tmnfLogEvent && window.__tmnfLogEvent('mark', 'native ui idleTimer=\(idle) key=\(key) scrollEn=\(scrollEn) decel=\(decel) pan=\(pan) wake=\(wakeMode) evals=\(evals) nudge=\(nudgeMode) cover=\(coverMode)');")
            }
        }
    }

    /// Round 28: applies the native wake mode (page Test switches or
    /// ?wake=0..3): bit 1 = evaluateJavaScript("0") every 0.25 s, bit 2 = a
    /// hidden 1x1 view animating in the window. Keeping the web view
    /// "active" from native tests whether WebKit's rAF stays at 60 Hz after
    /// 20 s (it halved to 30 Hz while the native display link stayed 120 Hz).
    private func setWakeMode(_ mode: Int) {
        wakeMode = mode & 3
        if wakeMode & 1 != 0 {
            if wakeTimer == nil {
                let timer = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in
                    guard let self = self else { return }
                    self.wakeEvalCount += 1
                    self.webView?.evaluateJavaScript("0", completionHandler: nil)
                }
                RunLoop.main.add(timer, forMode: .common)
                wakeTimer = timer
            }
        } else {
            wakeTimer?.invalidate()
            wakeTimer = nil
        }
        if wakeMode & 2 != 0 {
            if wakeView == nil {
                let v = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
                v.isUserInteractionEnabled = false
                v.backgroundColor = .clear
                v.alpha = 0.01
                view.addSubview(v)
                wakeView = v
            }
            if !wakeAnimating {
                wakeAnimating = true
                animateWakeView()
            }
        } else {
            wakeAnimating = false
            wakeView?.layer.removeAllAnimations()
            wakeView?.removeFromSuperview()
            wakeView = nil
        }
        logMark("wakeMode=\(wakeMode)")
    }

    private func animateWakeView() {
        guard wakeAnimating, let v = wakeView else { return }
        v.alpha = 0.01
        UIView.animate(withDuration: 0.5, delay: 0, options: [.autoreverse, .repeat, .allowUserInteraction, .beginFromCurrentState], animations: {
            v.alpha = 0.02
        }, completion: nil)
    }

    /// Round 29: applies the native nudge mode (page Test switches or
    /// ?nudge=0..31). Every 1 s: bit 1 = add and remove a 1x1 clear view
    /// over the web view, bit 2 = relayout the web view, bit 4 = toggle its
    /// alpha 0.999 and back, bit 16 = setNeedsDisplay. Every display link
    /// tick: bit 8 = call the private WKWebView _updateVisibleContentRects
    /// (the capacitor-high-refresh-rate high refresh wake) if it responds.
    /// Mimics the Log panel -> Share -> close that brought rAF back to 60
    /// after the round 28 JS heartbeat failed.
    private func setNudgeMode(_ mode: Int) {
        nudgeMode = (mode | 0) & 31
        if (nudgeMode & (1 | 2 | 4 | 16)) != 0 {
            if nudgeTimer == nil {
                let timer = Timer(timeInterval: 1.0, repeats: true) { [weak self] _ in
                    self?.nudgeTick()
                }
                RunLoop.main.add(timer, forMode: .common)
                nudgeTimer = timer
            }
        } else {
            nudgeTimer?.invalidate()
            nudgeTimer = nil
        }
        if nudgeMode & 1 == 0 {
            nudgeOverlay?.removeFromSuperview()
            nudgeOverlay = nil
        }
        if nudgeMode & 4 == 0 {
            nudgeAlphaLow = false
            webView?.alpha = 1
        }
        let rects = (webView?.responds(to: Self.nudgeRectsSelector) ?? false) ? 1 : 0
        logMark("nudgeMode=\(nudgeMode) rects=\(rects)")
    }

    /// One native nudge tick (every 1 s): overlay add/remove, relayout,
    /// alpha toggle and setNeedsDisplay, as selected by nudgeMode.
    private func nudgeTick() {
        guard let wv = webView else { return }
        nudgeCount += 1
        if nudgeMode & 1 != 0 {
            nudgeOverlay?.removeFromSuperview()
            let v = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
            v.isUserInteractionEnabled = false
            v.backgroundColor = .clear
            v.alpha = 0.01
            view.insertSubview(v, aboveSubview: wv)
            nudgeOverlay = v
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self, weak v] in
                guard let self = self, let v = v, self.nudgeOverlay === v else { return }
                v.removeFromSuperview()
                self.nudgeOverlay = nil
            }
        }
        if nudgeMode & 2 != 0 {
            wv.setNeedsLayout()
            wv.layoutIfNeeded()
        }
        if nudgeMode & 4 != 0 {
            nudgeAlphaLow.toggle()
            wv.alpha = nudgeAlphaLow ? 0.999 : 1
        }
        if nudgeMode & 16 != 0 {
            wv.setNeedsDisplay()
        }
        // Round 30: one [mark] per nudge fire with the running totals so the
        // log proves the 1 s nudge keeps running (k grows 1, 2, 3, ...).
        logMark("nudge k=\(nudgeCount) mode=\(nudgeMode) rects=\(nudgeRectsCount)")
    }

    /// Round 31: applies the cover mode (page Test switches or
    /// ?cover=0..63): bit 16 runs the cover every 15 s, bit 32 runs it when
    /// fps drops below 50 (once per drop).
    private func setCoverMode(_ mode: Int) {
        coverMode = (mode | 0) & 63
        if coverMode & 16 != 0 {
            if coverTimer == nil {
                let timer = Timer(timeInterval: 15.0, repeats: true) { [weak self] _ in
                    guard let self = self, self.gameStarted else { return }
                    self.runCover("every")
                }
                RunLoop.main.add(timer, forMode: .common)
                coverTimer = timer
            }
        } else {
            coverTimer?.invalidate()
            coverTimer = nil
        }
        logMark("coverMode=\(coverMode)")
    }

    /// Round 31: once per drop (after fps was 58 or more), runs the cover.
    private func pollCover() {
        guard coverMode & 32 != 0 else { return }
        if measuredFps >= 58 {
            coverSeenGood = true
            coverDropLatch = false
            return
        }
        if coverSeenGood && !coverDropLatch && measuredFps > 0 && measuredFps < 50 {
            coverDropLatch = true
            runCover("drop")
        }
    }

    /// Round 31: covers or hides the web view briefly, like the Log panel
    /// -> Share -> close did. Logs a `native cover k=… fps=… mode=… why=…`
    /// mark every time it runs.
    private func runCover(_ why: String) {
        guard let wv = webView, !coverActive else { return }
        let now = CACurrentMediaTime()
        if coverLastAt > 0 && now - coverLastAt < 3.0 { return }
        coverLastAt = now
        coverActive = true
        coverCount += 1
        let mode = coverMode
        let fps = Int(measuredFps.rounded())
        logMark("cover k=\(coverCount) fps=\(fps) mode=\(mode) why=\(why)")
        let hide = mode & 4 != 0
        let alpha = mode & 8 != 0
        let wantSnapshot = mode & 2 != 0
        let wantCover = wantSnapshot || mode & 1 != 0
        if wantSnapshot {
            wv.takeSnapshot(with: nil) { [weak self, weak wv] image, _ in
                guard let self = self, let wv = wv else { return }
                self.showCover(image, over: wv, hide: hide, alpha: alpha)
            }
        } else if wantCover {
            showCover(nil, over: wv, hide: hide, alpha: alpha)
        } else if hide || alpha {
            if hide { wv.isHidden = true }
            if alpha { wv.alpha = 0 }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self, weak wv] in
                wv?.isHidden = false
                wv?.alpha = 1
                self?.coverActive = false
            }
        } else {
            coverActive = false
        }
    }

    /// Round 31: shows the full size cover view (the snapshot, or black)
    /// for 100 ms over everything; hides the web view / drops its alpha for
    /// the first 50 ms if asked.
    private func showCover(_ image: UIImage?, over wv: WKWebView, hide: Bool, alpha: Bool) {
        let cover: UIView
        if let image = image {
            let iv = UIImageView(image: image)
            iv.contentMode = .scaleToFill
            iv.backgroundColor = .black
            cover = iv
        } else {
            cover = UIView()
            cover.backgroundColor = .black
        }
        cover.frame = view.bounds
        cover.isUserInteractionEnabled = false
        coverView?.removeFromSuperview()
        view.addSubview(cover)
        coverView = cover
        if hide { wv.isHidden = true }
        if alpha { wv.alpha = 0 }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak wv] in
            wv?.isHidden = false
            wv?.alpha = 1
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self, weak cover] in
            cover?.removeFromSuperview()
            if let self = self, let cover = cover, self.coverView === cover {
                self.coverView = nil
                self.coverActive = false
            }
        }
    }

    /// Logs the web view configuration once when logging starts (inline
    /// media, playback media types, incremental rendering, scroll view
    /// scrolling / paging / bounces / delayed touches, idle timer, wake mode,
    /// nudge mode, cover mode).
    private func logWebViewConfig() {
        guard let wv = webView else { return }
        let cfg = wv.configuration
        let sv = wv.scrollView
        let idle = UIApplication.shared.isIdleTimerDisabled ? 1 : 0
        logMark("webView inline=\(cfg.allowsInlineMediaPlayback ? 1 : 0) mediaTypes=\(cfg.mediaTypesRequiringUserActionForPlayback.rawValue) incremental=\(cfg.suppressesIncrementalRendering ? 1 : 0) scrollEn=\(sv.isScrollEnabled ? 1 : 0) paging=\(sv.isPagingEnabled ? 1 : 0) bounces=\(sv.bounces ? 1 : 0) delays=\(sv.delaysContentTouches ? 1 : 0) idleTimer=\(idle) wake=\(wakeMode) nudge=\(nudgeMode) cover=\(coverMode)")
    }

    /// Closes the page's own settings drawer (graphics, sound, stats, pause).
    private func closePageMenu() {
        evaluateTouch("window.__tmnfSetPageMenu && window.__tmnfSetPageMenu(false);")
    }

    /// Opens or closes the page's settings drawer from our "More" pill.
    private func togglePageMenu() {
        closeTypePanel()
        closeFilesPanel()
        steamPanel?.isHidden = true
        view.endEditing(true)
        evaluateTouch("window.__tmnfSetPageMenu && window.__tmnfSetPageMenu();")
    }

    private func refreshFilesList() {
        guard webView != nil else { return }
        let js = """
        if (!window.__tmnfFiles) return JSON.stringify({ok:false, installed:false, addons:[]});
        return await window.__tmnfFiles.list();
        """
        webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self = self, case .success(let value) = result, let text = value as? String,
                  let obj = Self.parseJSONObject(text), let raw = obj["addons"] as? [[String: Any]] else { return }
            let items: [FilesPanelView.Item] = raw.compactMap { dict in
                guard let id = dict["id"] as? String, let name = dict["name"] as? String else { return nil }
                let rel = (dict["relPath"] as? String) ?? ""
                let replaced = (dict["replaced"] as? Bool) ?? ((dict["replaced"] as? NSNumber)?.boolValue ?? false)
                let kind = (dict["kind"] as? String) ?? "skin"
                let tag: String
                switch kind {
                case "mod": tag = "Mod"
                case "override": tag = "GameData override"
                default: tag = "Car skin"
                }
                let detail = replaced ? "\(tag) · \(rel) · original backed up" : "\(tag) · \(rel)"
                return FilesPanelView.Item(id: id, name: name, detail: detail)
            }
            self.filesPanel.setItems(items)
        }
    }

    private func pickAddonFile(kind: String, overridePath: String) {
        guard !filesPanel.isHidden else { return }
        releaseAllKeys()
        addonPickerActive = true
        pendingAddonKind = kind
        pendingAddonOverride = overridePath
        view.endEditing(true)
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.zip], asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        picker.shouldShowFileExtensions = true
        present(picker, animated: true)
    }

    private func handleAddonPicked(_ url: URL?) {
        guard let url = url else { return }
        view.endEditing(true)
        let originalName = url.lastPathComponent
        guard originalName.lowercased().hasSuffix(".zip") else {
            filesPanel.setMessage("Only .zip files can be imported. Code plugins (.asi, .dll) do not work.", error: true)
            return
        }
        // Guess the target: a zip with "mod" in the name goes to the Mod folder
        // (unless the user picked another folder). Everything else stays as picked.
        var kind = pendingAddonKind
        let overridePath = pendingAddonOverride
        if kind == "skin", originalName.lowercased().contains("mod") {
            kind = "mod"
        }
        filesPanel.setKind(kind)
        let fm = FileManager.default
        guard let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        let staging = docs.appendingPathComponent("AddonStaging", isDirectory: true)
        do {
            try fm.createDirectory(at: staging, withIntermediateDirectories: true)
            let safeName = originalName
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: ":", with: "_")
            let dest = staging.appendingPathComponent(safeName.isEmpty ? "addon.zip" : safeName)
            try? fm.removeItem(at: dest)
            try fm.copyItem(at: url, to: dest)
            server.setNativeAddon(dest)
            filesPanel.setBusy(true)
            filesPanel.setMessage(nil, error: false)
            let addonURL = "http://127.0.0.1:\(serverPort)/__addon__"
            let js = """
            if (!window.__tmnfFiles) return JSON.stringify({ok:false,message:'Open the game page first.'});
            return await window.__tmnfFiles.install(url, name, kind, overridePath);
            """
            let args: [String: Any] = [
                "url": addonURL,
                "name": originalName,
                "kind": kind,
                "overridePath": overridePath
            ]
            webView.callAsyncJavaScript(js, arguments: args, in: nil, in: .page) { [weak self] result in
                guard let self = self else { return }
                self.server.setNativeAddon(nil)
                try? fm.removeItem(at: dest)
                self.filesPanel.setBusy(false)
                switch result {
                case .success(let value):
                    let obj = Self.parseJSONObject((value as? String) ?? "")
                    let ok = (obj?["ok"] as? Bool) ?? ((obj?["ok"] as? NSNumber)?.boolValue ?? false)
                    let message = (obj?["message"] as? String) ?? "The import failed."
                    self.filesPanel.setMessage(message, error: !ok)
                case .failure(let error):
                    self.filesPanel.setMessage(Self.describeError(error), error: true)
                }
                self.refreshFilesList()
            }
        } catch {
            filesPanel.setMessage("Could not read the picked file.", error: true)
        }
    }

    private func removeAddon(id: String) {
        guard webView != nil, !id.isEmpty else { return }
        filesPanel.setBusy(true)
        filesPanel.setMessage(nil, error: false)
        let js = """
        if (!window.__tmnfFiles) return JSON.stringify({ok:false,message:'Open the game page first.'});
        return await window.__tmnfFiles.remove(id);
        """
        webView.callAsyncJavaScript(js, arguments: ["id": id], in: nil, in: .page) { [weak self] result in
            guard let self = self else { return }
            self.filesPanel.setBusy(false)
            switch result {
            case .success(let value):
                let obj = Self.parseJSONObject((value as? String) ?? "")
                let ok = (obj?["ok"] as? Bool) ?? ((obj?["ok"] as? NSNumber)?.boolValue ?? false)
                let message = (obj?["message"] as? String) ?? "The remove failed."
                self.filesPanel.setMessage(message, error: !ok)
            case .failure(let error):
                self.filesPanel.setMessage(Self.describeError(error), error: true)
            }
            self.refreshFilesList()
        }
    }

    private static func parseJSONObject(_ text: String) -> [String: Any]? {
        guard let data = text.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return obj
    }

    private static func describeError(_ error: Error) -> String {
        let ns = error as NSError
        if let message = ns.userInfo["WKJavaScriptExceptionMessage"] as? String, !message.isEmpty {
            return message
        }
        return error.localizedDescription
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        UIApplication.shared.isIdleTimerDisabled = true
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        UIApplication.shared.isIdleTimerDisabled = false
    }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .landscape }

    // MARK: - Web page

    private func loadGamePage() {
        logMark("loadGamePage")
        logWebViewConfig()
        var comps = URLComponents()
        comps.scheme = "http"
        comps.host = "127.0.0.1"
        comps.port = serverPort
        comps.path = "/"
        // "off" hides the page's own touch overlay; the native overlay replaces it.
        let fpsValue = fpsLimit > 0 ? String(fpsLimit) : "uncapped"
        var queryItems = [
            URLQueryItem(name: "touch", value: "off"),
            URLQueryItem(name: "fps", value: fpsValue)
        ]
        // The page reads `relay` on startup and uses it for online play, so
        // the user does not need to set up a relay by hand.
        if let relayURL = relay.url {
            queryItems.append(URLQueryItem(name: "relay", value: relayURL))
        }
        comps.queryItems = queryItems
        guard let url = comps.url else { return }
        webView.load(URLRequest(url: url))
    }

    private func isInternal(_ url: URL) -> Bool {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "about" || scheme == "data" || scheme == "blob" { return true }
        return scheme == "http" && url.host == "127.0.0.1" && url.port == serverPort
    }

    private func openExternally(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), ["http", "https", "mailto"].contains(scheme) else { return }
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    private func pollGameState() {
        // One JS evaluation per poll: the page returns the frame profile,
        // the texture diagnostics and whether the game screen is showing.
        pollPerf()
    }

    private func updateGameStarted(_ started: Bool) {
        guard started != self.gameStarted else { return }
        self.gameStarted = started
        if started { self.manualShow = false }
        self.logMark("gameStarted=\(started)")
        self.updateControlsVisibility()
        // Show TMNF as "playing" on Steam while the game runs (if signed in).
        self.steam.setGameRunning(started)
        // The game left its screen: close the Type panel and the keyboard.
        if !started { self.closeTypePanel() }
    }

    // MARK: - Touch keys

    private func keyDown(_ code: String) {
        pressedKeys.insert(code)
        evaluateTouch("window.__tmnfTouch && window.__tmnfTouch.down('\(code)');")
    }

    private func keyUp(_ code: String) {
        pressedKeys.remove(code)
        evaluateTouch("window.__tmnfTouch && window.__tmnfTouch.up('\(code)');")
    }

    private func tapKey(_ code: String) {
        guard !pressedKeys.contains(code) else { return }
        keyDown(code)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.09) { [weak self] in
            self?.keyUp(code)
        }
    }

    private func releaseAllKeys() {
        guard !pressedKeys.isEmpty else { return }
        for code in Array(pressedKeys) {
            keyUp(code)
        }
    }

    private func evaluateTouch(_ js: String) {
        guard webView != nil else { return }
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func toggleKeys() {
        if overlay.isEditing { return }
        if gameStarted {
            keysVisible.toggle()
            UserDefaults.standard.set(keysVisible, forKey: "keysVisible")
        } else {
            manualShow.toggle()
            keysVisible = true
        }
        updateControlsVisibility()
    }

    private func updateControlsVisibility() {
        let show = keysVisible && (gameStarted || manualShow)
        logMark("controls show=\(show)")
        overlay.setControlsVisible(show)
        overlay.setKeysTitle(show ? "Hide keys" : "Show keys")
        if !show {
            releaseAllKeys()
        }
    }

    // MARK: - App state

    @objc private func appWillResignActive() {
        logEvent("background")
        logMark("resignActive")
        releaseAllKeys()
        pointerRelease()
        steam.setAppActive(false)
        typePanel?.dismissKeyboard()
        evaluateTouch("window.__tmnfTouch && window.__tmnfTouch.releaseAll();")
    }

    private func pointerRelease() {
        overlay?.cancelPointerPress()
        evaluateTouch("window.__tmnfPointer && window.__tmnfPointer.release();")
    }

    // MARK: - Frame rate limit

    private func fpsTitle() -> String {
        let base = fpsLimit > 0 ? "FPS: \(fpsLimit)" : "FPS: Max"
        if measuredFps > 0 {
            return "\(base) · \(Int(measuredFps.rounded()))"
        }
        return base
    }

    private func pollPerf() {
        let js = "(function(){try{return JSON.stringify({perf:window.__tmnfPerf||null,diag:window.__tmnfDiag||null,wake:window.__tmnfWakeMode||0,nudge:(window.__tmnfNudgeMode===undefined?-1:window.__tmnfNudgeMode),cover:(window.__tmnfCoverMode===undefined?-1:window.__tmnfCoverMode),started:!!(function(){var o=document.getElementById('overlay');return o&&o.classList.contains('hidden');})()});}catch(e){return '';}})()"
        let t0 = CFAbsoluteTimeGetCurrent()
        webView.evaluateJavaScript(js) { [weak self] value, _ in
            guard let self = self else { return }
            let pollMs = (CFAbsoluteTimeGetCurrent() - t0) * 1000
            if pollMs > 150 { self.logMark(String(format: "slow pollPerf %.0f ms", pollMs)) }
            guard let text = value as? String, !text.isEmpty,
                  let data = text.data(using: .utf8),
                  let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            let obj = (root["perf"] as? [String: Any]) ?? [:]
            self.measuredFps = (obj["fps"] as? NSNumber)?.doubleValue ?? 0
            self.measuredRafHz = (obj["rafFps"] as? NSNumber)?.doubleValue ?? 0
            self.measuredStepMs = (obj["stepMs"] as? NSNumber)?.doubleValue ?? 0
            self.measuredPresentMs = (obj["presentMs"] as? NSNumber)?.doubleValue ?? 0
            self.measuredDraws = (obj["drawsPerFrame"] as? NSNumber)?.doubleValue ?? 0
            self.measuredUploads = (obj["texUploads"] as? NSNumber)?.intValue ?? 0
            self.measuredReadbacks = (obj["readbacks"] as? NSNumber)?.intValue ?? 0
            self.measuredReadbackSyncs = (obj["readbackSyncs"] as? NSNumber)?.intValue ?? 0
            self.measuredRbSlices = (obj["rbSlices"] as? NSNumber)?.intValue ?? 0
            self.measuredRbFull = (obj["rbFull"] as? NSNumber)?.intValue ?? 0
            self.measuredRbPerFrame = (obj["readbacksPerFrame"] as? NSNumber)?.doubleValue ?? 0
            self.measuredRbSyncPerFrame = (obj["rbSyncPerFrame"] as? NSNumber)?.doubleValue ?? 0
            self.measuredRbFullPerFrame = (obj["rbFullPerFrame"] as? NSNumber)?.doubleValue ?? 0
            self.measuredRbSlicePerFrame = (obj["rbSlicePerFrame"] as? NSNumber)?.doubleValue ?? 0
            self.measuredD3d9Ms = (obj["d3d9Ms"] as? NSNumber)?.doubleValue ?? 0
            self.measuredGlDrawMs = (obj["glDrawMs"] as? NSNumber)?.doubleValue ?? 0
            self.measuredFlushMs = (obj["flushMs"] as? NSNumber)?.doubleValue ?? 0
            self.measuredShaderMs = (obj["shaderMs"] as? NSNumber)?.doubleValue ?? 0
            self.measuredTexMs = (obj["texMs"] as? NSNumber)?.doubleValue ?? 0
            self.measuredCanvasCopies = (obj["canvasCopies"] as? NSNumber)?.intValue ?? 0
            self.measuredCanvasW = (obj["canvasW"] as? NSNumber)?.intValue ?? 0
            self.measuredCanvasH = (obj["canvasH"] as? NSNumber)?.intValue ?? 0
            self.measuredGlTex = (obj["glTex"] as? NSNumber)?.intValue ?? 0
            self.measuredGlTexMB = (obj["glTexMB"] as? NSNumber)?.doubleValue ?? 0
            self.measuredGlBuf = (obj["glBuf"] as? NSNumber)?.intValue ?? 0
            self.measuredGlVB = (obj["glVB"] as? NSNumber)?.intValue ?? 0
            self.measuredGlIB = (obj["glIB"] as? NSNumber)?.intValue ?? 0
            self.measuredVaoEvict = (obj["vaoEvict"] as? NSNumber)?.intValue ?? 0
            self.measuredGlVao = (obj["glVao"] as? NSNumber)?.intValue ?? 0
            self.measuredGlProg = (obj["glProg"] as? NSNumber)?.intValue ?? 0
            self.measuredGlProgs = (obj["glProgs"] as? NSNumber)?.intValue ?? 0
            self.measuredGlFbo = (obj["glFbo"] as? NSNumber)?.intValue ?? 0
            self.measuredGlQuery = (obj["glQuery"] as? NSNumber)?.intValue ?? 0
            self.measuredFrameMs = (obj["frameMs"] as? NSNumber)?.doubleValue ?? 0
            self.measuredCallbackMs = (obj["callbackMs"] as? NSNumber)?.doubleValue ?? 0
            self.measuredOutsideMs = (obj["outsideMs"] as? NSNumber)?.doubleValue ?? 0
            self.measuredReadPixelMs = (obj["readPixelMs"] as? NSNumber)?.doubleValue ?? 0
            if let diag = root["diag"] as? [String: Any] {
                if let missing = diag["missing"] as? [String] { self.missingTextures = missing }
                if let formats = diag["formats"] as? [String] { self.unknownFormats = formats }
            }
            let wake = (root["wake"] as? NSNumber)?.intValue ?? self.wakeMode
            if wake != self.wakeMode { self.setWakeMode(wake) }
            let nudge = (root["nudge"] as? NSNumber)?.intValue ?? -1
            if nudge >= 0 && nudge != self.nudgeMode { self.setNudgeMode(nudge) }
            let cover = (root["cover"] as? NSNumber)?.intValue ?? -1
            if cover >= 0 && cover != self.coverMode { self.setCoverMode(cover) }
            self.pollCover()
            let started = (root["started"] as? Bool) ?? ((root["started"] as? NSNumber)?.boolValue ?? self.gameStarted)
            self.updateGameStarted(started)
            self.overlay?.setFpsTitle(self.fpsTitle())
            if let panel = self.logPanel, !panel.isHidden {
                self.logPollCounter += 1
                if self.logPollCounter % 2 == 0 { self.refreshLog() }
            }
        }
    }

    private var appVersion: String {
        let short = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
        return "v\(short) (\(build))"
    }

    private func measuredSummary() -> String {
        if measuredFps <= 0 {
            return "Version \(appVersion). Measured now: no data yet. 60 is the default."
        }
        var text = "Version \(appVersion). " + String(format: "Measured now: %.1f fps.", measuredFps)
        text += fpsLimit > 0 ? " Limit: \(fpsLimit) fps." : " Limit: Max."
        if measuredRafHz > 0 {
            text += String(format: " Screen update rate in the web view: %.0f Hz.", measuredRafHz)
        }
        if measuredFrameMs > 0 {
            text += String(format: " Frame: %.1f ms (callback %.1f, outside %.1f).", measuredFrameMs, measuredCallbackMs, measuredOutsideMs)
        }
        text += String(format: " Game step: %.1f ms. Present: %.1f ms. ReadPixels: %.1f ms.", measuredStepMs, measuredPresentMs, measuredReadPixelMs)
        if measuredD3d9Ms > 0 || measuredGlDrawMs > 0 || measuredFlushMs > 0 || measuredShaderMs > 0 || measuredTexMs > 0 {
            text += String(format: " Cost: d3d9 %.1f ms, glDraw %.1f ms, flush %.1f ms, shader %.1f ms, tex %.1f ms.", measuredD3d9Ms, measuredGlDrawMs, measuredFlushMs, measuredShaderMs, measuredTexMs)
        }
        if measuredDraws > 0 {
            text += String(format: " Draws/frame: %.0f.", measuredDraws)
        }
        text += String(format: " Texture uploads: %d, readbacks/frame: %.2f (%.2f GPU sync, %.2f sliced, %.2f full reads; %d in 0.5 s).", measuredUploads, measuredRbPerFrame, measuredRbSyncPerFrame, measuredRbSlicePerFrame, measuredRbFullPerFrame, measuredReadbacks)
        if measuredCanvasW > 0 {
            text += " Canvas: \(measuredCanvasW)x\(measuredCanvasH)."
        }
        if measuredCanvasCopies > 0 {
            text += " Canvas copies: \(measuredCanvasCopies)."
        }
        if measuredGlTex > 0 || measuredGlProgs > 0 {
            text += " Live GL: tex \(measuredGlTex) (\(measuredGlTexMB) MB), vb \(measuredGlVB), ib \(measuredGlIB), vao \(measuredGlVao) (evicted \(measuredVaoEvict)), prog \(measuredGlProg)/\(measuredGlProgs), fbo \(measuredGlFbo), q \(measuredGlQuery)."
        }
        if !missingTextures.isEmpty {
            text += " Missing textures: " + missingTextures.prefix(3).joined(separator: ", ")
        } else {
            text += " Missing textures: unknown (no file-open miss; decode/format/packed resource)."
        }
        if !unknownFormats.isEmpty {
            text += " Unknown formats: " + unknownFormats.prefix(3).joined(separator: ", ")
        }
        text += " 60 is the default."
        return text
    }

    private func pickFpsLimit() {
        pollPerf()
        let alert = UIAlertController(title: "Frame rate limit", message: measuredSummary(), preferredStyle: .alert)
        let options: [(String, Int)] = [("30", 30), ("60", 60), ("90", 90), ("120", 120), ("Uncapped", 0)]
        for (label, value) in options {
            let mark = value == fpsLimit ? "  ✓" : ""
            alert.addAction(UIAlertAction(title: label + mark, style: .default) { [weak self] _ in
                self?.setFpsLimit(value)
            })
        }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        present(alert, animated: true)
    }

    private func setFpsLimit(_ value: Int) {
        fpsLimit = value
        UserDefaults.standard.set(value, forKey: "fpsLimit")
        overlay.setFpsTitle(fpsTitle())
        let raw = value > 0 ? String(value) : "uncapped"
        evaluateTouch("window.__tmnfSetFpsLimit && window.__tmnfSetFpsLimit('\(raw)');")
    }

    // MARK: - Add key button

    private func promptForNewKey() {
        let alert = UIAlertController(
            title: "Add a key",
            message: "Type a key name: F2, G, 5, Enter, Esc, Space, Up, Tab, PgUp, Shift...",
            preferredStyle: .alert
        )
        alert.addTextField { field in
            field.placeholder = "Key name (for example F2)"
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
            field.returnKeyType = .done
        }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Add", style: .default) { [weak self, weak alert] _ in
            guard let self = self else { return }
            let text = alert?.textFields?.first?.text ?? ""
            guard let key = KeyCatalog.parse(text) else {
                self.showAlert(title: "Unknown key", message: "Use a key name like F2, G, 5, Enter, Esc, Space, Up, Down, Left, Right, Tab, Backspace, Delete, Shift, Ctrl, Alt.")
                return
            }
            self.overlay.addKey(label: key.label, code: key.code)
        })
        present(alert, animated: true)
    }

    @objc private func appDidBecomeActive() {
        logEvent("foreground")
        logMark("becomeActive")
        server.ensureRunning()
        relay.start()
        steam.setAppActive(true)
        resumeAudio()
        evaluateTouch("window.__tmnfTouch && window.__tmnfTouch.releaseAll();")
    }

    /// Reactivates the audio session and resumes the game's Web Audio context
    /// after the app comes back from the background or an interruption.
    private func resumeAudio() {
        logMark("resumeAudio")
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try? session.setActive(true)
        evaluateTouch("window.__tmnfResumeAudio && window.__tmnfResumeAudio();")
    }

    private func handleAudioInterruption(_ note: Notification) {
        let type = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue ?? 0
        if type == AVAudioSession.InterruptionType.ended.rawValue {
            logEvent("audio interruption ended")
            resumeAudio()
        } else {
            logEvent("audio interruption began")
        }
    }

    @objc private func lowMemoryWarning() {
        logEvent("low memory warning")
        logMark("lowMemoryWarning")
    }

    // MARK: - Native setup exe picker

    private func pickSetupFile() {
        releaseAllKeys()
        addonPickerActive = false
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item, .data], asCopy: false)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        picker.shouldShowFileExtensions = true
        present(picker, animated: true)
    }

    private func endExeAccess() {
        if exeScopeActive, let url = exeURL {
            url.stopAccessingSecurityScopedResource()
        }
        exeScopeActive = false
    }

    private func showAlert(title: String, message: String) {
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }

    private func showFatal(_ message: String) {
        let label = UILabel()
        label.text = message
        label.textColor = .white
        label.numberOfLines = 0
        label.textAlignment = .center
        label.frame = view.bounds
        label.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(label)
    }
}

// MARK: - WKNavigationDelegate

extension GameViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        if isInternal(url) {
            decisionHandler(.allow)
            return
        }
        // External links (for example the installer download) open in Safari.
        openExternally(url)
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        didReportLoadError = false
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        reportLoadError(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        reportLoadError(error)
    }

    private func reportLoadError(_ error: Error) {
        guard !didReportLoadError else { return }
        didReportLoadError = true
        if (error as NSError).code == NSURLErrorCancelled { return }
        showAlert(title: "Page did not load", message: error.localizedDescription)
    }

    /// Called when iOS kills the WebContent process (for example on memory pressure).
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        releaseAllKeys()
        gameStarted = false
        steam.setGameRunning(false)
        closeTypePanel()
        closeFilesPanel()
        updateControlsVisibility()
        webView.reload()
    }
}

// MARK: - UIGestureRecognizerDelegate

extension GameViewController: UIGestureRecognizerDelegate {
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        // The outside-tap recognizer only watches; it never blocks buttons or the game.
        true
    }
}

// MARK: - WKUIDelegate

extension GameViewController: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, forNavigationAction navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            openExternally(url)
        }
        return nil
    }
}

// MARK: - UIDocumentPickerDelegate

extension GameViewController: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        if addonPickerActive {
            addonPickerActive = false
            handleAddonPicked(urls.first)
            return
        }
        guard let url = urls.first else { return }

        endExeAccess()
        exeURL = url
        exeScopeActive = url.startAccessingSecurityScopedResource()
        server.setNativeExe(url)

        webView.callAsyncJavaScript("return await window.__tmnfNativeImport();", arguments: [:], in: nil, in: .page) { [weak self] result in
            guard let self = self else { return }
            switch result {
            case .success:
                break
            case .failure(let error):
                self.showAlert(title: "Setup file not imported", message: Self.describeError(error))
            }
            // The import worker has finished reading the file.
            self.server.setNativeExe(nil)
            self.endExeAccess()
            self.exeURL = nil
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        if addonPickerActive {
            addonPickerActive = false
            return
        }
        server.setNativeExe(nil)
        endExeAccess()
        exeURL = nil
    }
}

/// Target for the no-op rate display link (keeps a weak owner via closure).
final class DisplayLinkProxy: NSObject {
    var onTick: (() -> Void)?
    @objc func tick() { onTick?() }
}
