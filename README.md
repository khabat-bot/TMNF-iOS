# TMNF for iOS

A small Swift/UIKit app that wraps the browser WASM port of TrackMania Nations
Forever ([rstreefland/tmnf-wasm](https://github.com/rstreefland/tmnf-wasm)) in a
`WKWebView` and adds native touch controls.

Offline play: solo campaign, time attack, track editor and replays. Online
multiplayer also works, fully on the phone: the app runs the upstream online
relay inside the app on 127.0.0.1 and passes its URL to the page. No computer
helper is needed. The relay needs internet access to the Nadeo/TMNF master
servers and game servers.

## What is in this repo

- `project.yml` - XcodeGen project (iOS 16.4+, landscape only, bundle `com.khabat.tmnf`).
- `App/`
  - `AppDelegate.swift` - window and landscape lock.
  - `GameViewController.swift` - `WKWebView`, touch key dispatch, native setup
    file picker, lifecycle handling.
  - `LocalServer.swift` - small loopback HTTP server (`127.0.0.1:8787`) that
    serves the bundled `Web/` folder and, when picked natively, the setup exe
    with HTTP byte ranges.
  - `TouchControlsView.swift` - transparent touch overlay: steer left/right,
    GAS, BRAKE, menu keys (arrows, Enter, Esc), plus "Setup",
    "Hide keys" / "Show keys", "FPS", "Cursor" / "Touch", "More" and "Edit"
    buttons. The "Setup", "Hide keys" / "Show keys", "FPS",
    "Cursor" / "Touch", "More", "Edit", "Steam", "Type" and "Files" buttons
    live in one floating menu bar. It is the only menu bar: the page's own
    header bar is hidden (the header element stays, with zero height, so the
    drawer inside it still works), and the "More" pill opens the page's
    settings drawer (resolution, quality, antialiasing, Sound, Advanced Stats,
    Pause). The drawer opens and closes through the page's own menu code.
    In Cursor mode, slide two fingers to scroll the page (settings drawer or
    start screen) up/down and left/right, like a Mac trackpad. A single
    finger still moves the cursor, taps to click, and press-hold drags.
    Drag the bar anywhere on the screen, or tap the chevron to collapse it to
    a small handle with a menu icon; tap the handle to open it again. The
    icons are SF Symbols, centered on both axes. The bar position
    (`menuBarCx`, `menuBarCy`) and the collapsed state (`menuBarCollapsed`) are
    saved in `UserDefaults`. Every game button can be moved, resized, made
    more transparent, added
    and deleted in edit mode. The layout is saved in `UserDefaults`
    (`tmnfControlButtonsV1`). A button holds its key from touch down to touch
    up for the same finger (`UITouch`), even when the finger slides off it.
    Pointer mode is saved in `UserDefaults` (`pointerMode`).
  - `PromotionSupport.swift` - turns off WebKit's "Prefer Page Rendering
    Updates near 60fps" preference (private API, checked at runtime) so the
    page loop can run above 60 Hz on ProMotion iPhones.
  - `RelayServer.swift` - starts and stops the in-app online relay. It binds
    127.0.0.1 port 8090, or a free loopback port if 8090 is busy, and reports
    the real port. The page URL gets it as the `relay` parameter
    (`http://127.0.0.1:<port>`), so the page sets up online play itself.
  - `TMNF-Bridging-Header.h` - imports the relay C header into Swift.
  - `SteamPresence.swift` - Steam "playing TMNF" presence. It signs in with the
    SwiftSteam code, sends `CMsgClientGamesPlayed` (EMsg 742) for app 11020
    (`TrackMania Nations Forever`) to Steam while the game runs and the
    "Show me playing TMNF" switch is on, and sends an empty
    `CMsgClientGamesPlayed` (plus a clean logoff) when the game stops, the
    switch is turned off, the user signs out or the app goes to the
    background. The switch is saved in `UserDefaults` (`steamPresenceEnabled`).
    Errors are shown only in the Steam panel; the game keeps running.
  - `SteamPanelView.swift` - small floating UIKit panel opened from the
    "Steam" pill: account and password fields (or a QR code), the Steam Guard
    code field, the "Show me playing TMNF" switch, sign out, and the current
    status (signed in as X, playing / not playing). Fits in phone landscape.
  - `SteamCredentialStore.swift` - keeps the optional saved password in the
    iOS Keychain only (`kSecAttrAccessibleWhenUnlockedThisDeviceOnly`). The
    password is never written to files, `UserDefaults` or logs.
  - `TypePanelView.swift` - native text input for the game's own text boxes
    (Nadeo account name, password, chat), opened from the "Type" pill. It
    has a text field with the iPhone keyboard, and Paste, Tab, Enter, ⌫,
    Done and × buttons. The text is sent to the page with
    `window.__tmnfType` as real key events, so the game gets
    `WM_KEYDOWN` / `WM_CHAR` / `WM_KEYUP` and DirectInput keys like from a
    desktop keyboard. Selecting text and moving the caret works through keys
    (arrows and Backspace). The panel sits at the top by default and can be
    dragged; its position is saved (`typePanelCx`, `typePanelCy`). The
    keyboard closes on Done, ×, a tap outside the field, after 60 s with no
    typing, or when the game leaves its screen; the panel also closes when
    the game stops and when the Steam panel opens.
  - `FilesPanelView.swift` - floating "Files & Mods" panel opened from the
    "Files" pill. It lists imported car skins, mods and GameData files, each
    with a Remove button, and has an Import .zip button that opens the iPhone
    Files picker. The target folder is shown in the panel: Car skin
    (`GameData/Skins/Vehicles/StadiumCar/<name>.zip`, default), Mod
    (`GameData/Skins/Stadium/Mod/<name>.zip`), or GameData (a path the user
    types under `GameData/`, for example
    `Stadium/Media/Texture/Image/LoadScreen.dds`). The panel sits at the top
    by default and can be dragged; its position is saved (`filesPanelCx`,
    `filesPanelCy`, `filesTargetKind`).
  - `AddonBridge.swift` - loads `AddonScripts/addon_worker.js` and
    `AddonScripts/addon_bridge.js` and injects them as `window.__tmnfFiles`.
    The worker writes the picked zip into the game's OPFS storage
    (`tmnf_game/`), updates `tmnf_meta/manifest.json` (so the game sees the
    file on the next launch), adds or removes the zip in
    `tmnf_meta/checksum.txt`, and keeps a backup of a replaced game file in
    `tmnf_meta/addon_backups/`.
  - `SwiftSteam/` - Steam sign-in and CM connection code from Madeira (see
    "License and third-party code" below): `Auth/`, `Core/`, `Helpers/`,
    `Proto/`, `SteamSignIn.swift`.
- `Relay/`
  - `tmnf_relay_ios.c` / `.h` - small wrapper that compiles the unmodified
    upstream `src/relay/tmnf_relay.c` (its `main` renamed) and gives the app
    `tmnf_relay_start()` / `tmnf_relay_stop()`. The listener is loopback only,
    runs its accept loop on a background thread, tries the preferred port and
    falls back to a free loopback port, and stops cleanly.
  - `relay_host_test.c` - host-only smoke test binary used by CI (not part of
    the app).
- `scripts/build_relay.sh` - fetches upstream `tmnf-wasm` and mbedTLS 2.28.9
  (with legacy TLS 1.0 for the 2008 Nadeo master servers), compiles both for
  iOS, and writes `RelayBuild/iphoneos/libtmnfrelay.a` (arm64) and
  `RelayBuild/iphonesimulator/libtmnfrelay.a` (arm64 + x86_64). `RelayBuild/`
  is generated output and is not committed. `--host-test` builds a host
  binary for a local health check.
  - `KeyBridge.swift` - JS injected at document start. It sends real
    `KeyboardEvent`s into the page so the port's own input bridge
    (`src/runtime/input_bridge.js`) handles them. Any key code can be sent
    (for example `F2`, `KeyG`, `Digit5`). It also adds `window.__tmnfType`
    (`text(s)` types each character as keydown + keyup with the right
    `code`, `key`, `keyCode` and `shiftKey`; `key(name)` sends Enter, Tab,
    Backspace, ArrowLeft or ArrowRight), used by the Type panel. It also
    adds `window.__tmnfCursorClick(x, y)` for cursor mode: if a page element
    (button, link, select, input) is under the cursor point, it clicks that
    element in the page (a select moves to its next option and sends
    `change`); otherwise it sends a normal game mouse click. It also adds
    `window.__tmnfSetPageMenu(open)` (opens, closes or toggles the page
    settings drawer through the page's own menu button) and
    `window.__tmnfScroll(dx, dy, x, y)` (scrolls the scrollable element at the
    finger point, used by two-finger scroll in cursor mode).
- `patches/web-ios-hooks.patch` - the only change to the upstream port:
  - `main.js` exposes `window.__tmnfNativeImport()`.
  - `main.js` adds the frame rate limit (`30`, `60`, `90`, `120`, uncapped),
    `window.__tmnfSetFpsLimit()` and `window.__tmnfPerf` (measured game FPS
    and requestAnimationFrame rate, shown on the FPS pill and in its alert).
    The limit only skips `requestAnimationFrame` ticks, so the display and
    WebView update rate is always the ceiling.
  - `import_worker.js` can read the setup file from a URL with byte ranges
    (used by the native picker). The normal file input path is unchanged.
  - `input_bridge.js` maps canvas touches to the in-game mouse pointer from
    the canvas content box, and always ends the press on touch end, touch
    cancel, page hide and focus loss. It also adds
    `window.__tmnfPointer` (`setPos`, `move`, `down`, `up`, `click`,
    `release`) for the native trackpad pointer.
- `scripts/sync_web.sh` - builds `Web/` from upstream `rstreefland/tmnf-wasm`
  (`npm run build:pages`), applies the patch and runs
  `scripts/apply_web_fixes.mjs`. `Web/` is generated output and
  is not committed. The script runs before local Xcode builds and in CI.
- `scripts/apply_web_fixes.mjs` - round 7 fixes applied to the staged site
  after the patch, each checked against the exact upstream text: frame-limiter
  pacing without dropped 60 Hz frames, render-target/depth readback and
  occlusion-query handling for the flare test, and texture format decoding
  (DXT2/DXT4, source rects, render-target initial pixels).
- `scripts/apply_web_fixes_r8.mjs` - round 8 follow-up: frame time profile
  (step, present, draws, uploads, readbacks) shown in the app's FPS alert,
  deferred and rect-limited render-target readback, missing-texture and
  unsupported-format logging with a white DDS fallback, and fixed-function
  lighting (SetLight / LightEnable / SetMaterial -> FFP vertex shader).
- `scripts/apply_web_fixes_r9.mjs` - round 9 follow-up: no light uniform
  uploads while lighting is off, hidden stats DOM updates skipped, one click
  per cursor tap (debounced), Web Audio context resume after app switches
  (paired with the Swift audio session/interruption handling).
- `scripts/apply_web_fixes_r10.mjs` - round 10 follow-up: render-target
  readbacks are cached per frame/epoch so repeated flare checks do one GPU
  sync (one full read, then CPU slices), the GPU sync count is in the FPS
  alert, and the page records an optional session log (off by default; Log
  pill + `App/LogPanelView.swift` with Share) of startup, VFS opens/misses,
  texture creation, shader errors, audio state and the frame profile.
- `scripts/apply_web_fixes_r11.mjs` - round 11 follow-up: full frame
  breakdown in the FPS alert (rAF interval, callback, outside, step,
  readPixels, present), readback caching tuned for large targets, shader
  integer/boolean constant registers (`i#`/`b#`) translated (light loops
  read zero before), lighting state logged. The app version now follows the
  round (`0.11 (11)` in `project.yml`, shown in the FPS alert and Log
  panel).
- `scripts/apply_web_fixes_r11.mjs` - round 11 follow-up: full frame
  breakdown in the FPS alert (rAF interval, callback, outside, step,
  readPixels, present), readback caching tuned for large targets, shader
  integer/boolean constant registers (`i#`/`b#`) translated (light loops
  read zero before), lighting state logged. The app version now follows the
  round (`0.11 (11)` from round 11 on, shown in the FPS alert and Log
  panel).
- `scripts/apply_web_fixes_r12.mjs` - round 12 follow-up: readback cache is
  invalidated per render target (a draw version on each target) instead of
  by every draw, so 24-31 locks of the occlusion map per frame share one
  GPU sync; LZO/zlib pack decode failures, texture decodes, empty uploads
  and S3TC GL errors are logged; the app version is `0.12 (12)` and the
  saved FPS limit is reset once to 60.
- `scripts/apply_web_fixes_r13.mjs` - round 13 follow-up: the MSAA
  backbuffer is resolved straight into the canvas (one full-screen blit
  instead of two), shader/FFP draws and mipmap generations are counted in
  the log, the shader IFC/BREAKC comparisons use the right codes
  (`D3DSPC_LE=5` is `<=`, `D3DSPC_NE=6` is `!=`), and the full
  SetLight struct, SetMaterial, render-state lighting and compiled shader
  versions/constant counts are logged; the app version is `0.13 (13)`.
- `scripts/apply_web_fixes_r14.mjs` - round 14 follow-up: each render
  target is read back at most once per frame (one GPU sync, then CPU
  slices) and every readback is tagged with the D3D9 call, surface, size
  and rect (repeats counted every 500 ms); the log and FPS alert show the
  per-frame cost breakdown (d3d9 JS calls, gl.draw*, flush, shader
  compile/link, texture decode/upload), canvas size/DPR, GL renderer and
  vendor, page-level canvas copies, new/incomplete FBOs and buffer
  allocations, texture format counts and checker-like / all-black uploads;
  SetLight/LightEnable are sampled every 3 s with raw D3DLIGHT9 bytes; the
  160 KB cap drops noisy [light]/[perf]/[vfs] lines first; app events now
  include low memory warnings and audio interruptions, and each log
  session starts with the app version; the app version is `0.14 (14)`.
- `scripts/apply_web_fixes_r15.mjs` - round 15 follow-up: the perf line
  every 500 ms includes the live GL counts (textures + MB, buffers, VAOs,
  programs, framebuffers, queries) to spot per-map accumulation; FFP and
  shader draws are counted on the actual draw calls (`ffpDraws`,
  `shaderDraws`, `progSwitches`); RS lighting, SetMaterial and the draw
  configuration (texture stage ops, bound texture mask, blend and depth
  state, alpha test, cull) are counted per 500 ms instead of logged on
  every change; the GL info and raw bytes are logged once logging is on;
  the app version is `0.15 (15)`.
- `scripts/apply_web_fixes_r16.mjs` - round 16 follow-up: while logging is
  on every WebGL2 method is wrapped so the first call that sets a GL
  error is logged with its arguments (`[gl] error 0x… after <call>(…)`);
  the direct MSAA → canvas blit drains old errors first, requires equal
  sizes and logs its own failure; float render-target mipmap generation
  is skipped when float render targets are unsupported; the FPS alert
  shows readbacks per frame; the app version is `0.16 (16)` (cursor mode:
  a quick press after a tap only moves the cursor, so click-then-quick-move
  is one click; press-and-hold then slide still drags).
- `scripts/apply_web_fixes_r17.mjs` - round 17 follow-up: the readback CPU
  copy is kept while the render target's draw version is unchanged (no
  GPU read when the target was not drawn), `[rb]` lines dedupe by
  call/surface/rect with the last version and count; evicted VAOs are
  removed from the DrawPrimitiveUP VAO cache / last-used entry (binding
  a deleted VAO is INVALID_OPERATION) and the VAO cache cap is 1024;
  VS-only draws include the FFP pixel stage config in the `[draw]`
  summary; the app version is `0.17 (17)`.
- `scripts/apply_web_fixes_r18.mjs` - round 18 follow-up: logging is
  cheap (no per-call WebGL wrapper; draw configs sampled one frame in 15,
  `gl.getError()` sampled once every 60 frames at Present; the joined log
  text is cached until the log changes), and `generateMipmap` is skipped
  for render-target textures and single-level textures (fixes
  `INVALID_OPERATION` on the 4x4 readback textures); the app version is
  `0.18 (18)`.
- `scripts/apply_web_fixes_r19.mjs` - round 19 follow-up: a once-per-second
  `[fps]` timeline (t, fps, frame, callback, outside, draws, live
  vb/ib/vao/tex/texMB/fbo/prog/q, readback syncs/slices, VAO evictions);
  the live buffer count is split into vb and ib and every buffer free is
  logged with the live counts; VAO evictions are counted and a readback
  cache clear is logged; bursts of the game's own console output keep the
  first 20 lines and summarise the rest; the app version is `0.19 (19)`.
- `scripts/apply_web_fixes_r20.mjs` - round 20 follow-up: the VAO cache
  evicts least-recently-used entries (hot static VAOs stay), cap raised to
  4096 for the test, first cap hit and every 2000 evictions logged; freed
  WebGL buffers go to a 64-entry pool and are reused by the next
  CreateVertexBuffer/CreateIndexBuffer (the small 96/1344/1536-byte
  buffers recreated every frame); the first use of a new program and the
  first upload of a texture are logged; the app version is `0.20 (20)`.
- `scripts/apply_web_fixes_r21.mjs` - round 21 follow-up: reverts the
  WebGL buffer pooling to direct `gl.createBuffer`/`gl.deleteBuffer`
  (keeps the LRU VAO cache, cap 4096 and all diagnostics); logs page JS
  errors, unhandled rejections and WebGL context lost/restored into the
  session log; fixes the console burst cap to a fixed 10 ms window; wraps
  the `[fps]` timeline in try/catch; the app version is `0.21 (21)`.
- `scripts/apply_web_fixes_r22.mjs` - round 22 follow-up: test mode after
  180 frames forces occlusion queries and render-target readbacks off
  (GetData answers visible, readback returns zeros) and logs it; VB/IB
  alloc and query-new logs name the last VFS path and the last game
  console line; the `[fps]` timeline adds d3d9 / glDraw / tex / shader ms;
  the app version is `0.22 (22)`.
- `scripts/apply_web_fixes_r23.mjs` - round 23 follow-up: 'auto' AA uses
  no MSAA for canvases from 1080p up (4x MSAA at 1080p was the iPhone
  fill-rate limit; the AA setting can still force 2x / 4x), and the flare
  occlusion test is restored (the round 22 query/readback-off test mode
  now only turns on with `?noocc=1` / `__tmnfTestNoOcc`); the app version
  is `0.23 (23)`.
- `scripts/apply_web_fixes_r24.mjs` - round 24 follow-up: `[mark]` lines at
  the start of every candidate one-shot job (page launch steps, boot
  preload, background warm preload, VFS writes / OPFS saves, long timers,
  slow VFS reads, native page load / foreground / audio / slow polls, D3D9
  CreateDevice / Reset / Present resume gap, Win32 CreateThread /
  SetTimer / WriteFile / MapViewOfFile / long Sleep); live test switches
  for occlusion queries, render-target readback and the VAO cache (page
  menu drawer checkboxes, `noq`/`norb`/`novc` URL params and
  `window.__tmnfSetFlags`) so they can be toggled mid-race; the MSAA
  (anti-aliasing) switch is back to the user's setting for every
  resolution with its default unchanged, and the flare occlusion test is
  on by default; the app version is `0.24 (24)`.
- `scripts/apply_web_fixes_r25.mjs` - round 25 follow-up: Share keeps the
  start of the session (the first ~24 KB is never trimmed) and appends the
  recent one-shot `[mark]` lines regardless of the 160 KB cap; when fps
  falls below 45 after being above 55 (`DROP detected`), the page logs the
  full GL / fixed-function state now, the state sampled 1 s earlier and
  their DIFF (viewport, scissor, depth range, polygon offset,
  blend/depth/cull/stencil, FBO, draw buffers, colour mask, program/VAO,
  D3D9 states); the `[fps]` line adds rAF delta, visibilityState and the
  game clock, and a `[mark] phase` line every second shows the game timer;
  the app version is `0.25 (25)`.
- `scripts/apply_web_fixes_r26.mjs` - round 26 follow-up: fix the
  `INVALID_ENUM` (0x500) — `gl.DRAW_BUFFERS` is not a WebGL2 getParameter
  enum, so the snapshot now reads `MAX_DRAW_BUFFERS` and `DRAW_BUFFER0 + i`
  and skips undefined enums; a once-a-second `gl.finish()` probe and a GPU
  timer query (`EXT_disjoint_timer_query_webgl2`) are added, and the rAF
  timestamp vs `performance.now()` delta plus perf/wall clock drift go in
  the `[fps]` line; the drop dump logs the canvas CSS size,
  transformed/filtered/will-change ancestors and DOM elements above it
  (PREV/NOW/DIFF); the app version is `0.26 (26)`.
- `scripts/apply_web_fixes_r27.mjs` - round 27 follow-up: a timer-driven
  test mode (live switch "Timer tick (no rAF)" / `?timertick=1`) drives
  the tick with `setTimeout(8)` instead of `requestAnimationFrame`; the
  `[fps]` line adds `mode=`, `ticks=` per second, `rafId=` and `hidden=`;
  a one-shot `[mark]` names the rAF cadence drop. The app adds a no-op
  `CADisplayLink` with a 60–120 Hz preferred range (keeps the system
  display link at ≥ 60 Hz and logs `native displaylink N Hz` once a
  second) and native marks for game start / controls visibility; the app
  version is `0.27 (27)`.
- `scripts/apply_web_fixes_r28.mjs` - round 28 follow-up: a native wake
  heartbeat keeps the web view active from native (the app evaluates
  `0` every 0.25 s and animates a hidden 1x1 view in the window), live
  switches "Native wake: JS heartbeat (every 0.25 s)" and "Native wake:
  1x1 animation" in the Test switches (`?wake=0..3`, mode bits; default
  both on); the `[fps]` line and the rAF cadence drop mark add `wake=`,
  the app logs the wake mode and eval count, the scroll view, idle timer
  and gesture state once a second in the `native ui` mark, the web view
  configuration when logging starts and a `shareSheet closed` mark; the
  app version is `0.28 (28)`.
- `scripts/apply_web_fixes_r29.mjs` - round 29 follow-up: the wake
  heartbeat is off by default (round 28 showed it does not stop the drop;
  rAF settles at ~25 ms) and a native nudge replaces it. Every 1 s the
  app adds and removes a 1x1 clear overlay view in front of the web view,
  relayouts the web view, toggles its alpha 0.999 and back and calls
  `setNeedsDisplay`; on every native display link tick it calls the
  private `WKWebView._updateVisibleContentRects` (the
  capacitor-high-refresh-rate high refresh wake) when the selector
  responds. Live switches "Native nudge: _updateVisibleContentRects
  (each tick)", "Native nudge: relayout web view", "Native nudge: 1x1
  overlay (add/remove)", "Native nudge: alpha 0.999 toggle" and "Native
  nudge: setNeedsDisplay" in the Test switches (`?nudge=0..31`, bits 1
  overlay, 2 relayout, 4 alpha, 8 `_updateVisibleContentRects`, 16
  `setNeedsDisplay`; default all on); the `[fps]` line and the rAF
  cadence drop mark add `nudge=`, the native `displaylink`/`ui` marks log
  the nudge mode, nudge count and rects call count, and the app logs the
  nudge mode and whether the selector responds; the app version is
  `0.29 (29)`.
- Round 30 (native only, no web patch) - round 30 follow-up: the `native
  displaylink` mark's `nudges=` is now the running total of 1 s nudges
  (it grows by 1 every second) instead of the per-second delta, and a
  `native nudge k=… mode=… rects=…` mark (running totals) is written each
  time the nudge fires so the log proves it keeps running; the "Timer
  tick (no rAF)" switch is unchanged and off on every page load, so the
  next test runs in rAF mode; the app version is `0.30 (30)`.
- `scripts/apply_web_fixes_r31.mjs` - round 31 follow-up: the round 30 log
  showed the 1 s nudge ran every second and the drop still happened, so
  the app now covers the web view like the Log panel does: every 15 s and
  when fps drops below 50 (once per drop, after fps was 58 or more) it
  puts a full size cover view over everything (black, or a snapshot of the
  last frame) for 100 ms, and/or hides the web view or sets its alpha to
  0 for 50 ms, and logs `[mark] native cover k=… fps=… mode=… why=…`
  (mode bits 1 black, 2 snapshot, 4 hide, 8 alpha 0, 16 every 15 s,
  32 on drop; default 49); live switches "Cover: black view (100 ms)",
  "Cover: snapshot view (100 ms)", "Cover: hide webView (50 ms)",
  "Cover: alpha 0 (50 ms)", "Cover: every 15 s" and "Cover: on fps drop"
  in the Test switches (`?cover=0..63`); the `[fps]` line and the rAF
  cadence drop mark add `cover=`, the `native ui` mark and the web view
  config mark add the cover mode; the app version is `0.31 (31)`.
- `scripts/apply_web_fixes_r32.mjs` - round 32 follow-up: the new v0.30
  report says the Log → Share → close trick no longer works, and loading
  or retrying a map brings fps back to 60 for a while, so the stall test
  replaces the cover as the default (the cover is off by default now).
  On the fps drop (fps was 55+ and is now below 45, latched until 55+
  again) and/or every 15 s the page stalls: default kind "pause rAF loop"
  stops stepping and presenting for 1.5 s (the last frame stays on
  screen; no rAF is scheduled during the stall, then it resumes), kind
  "busy main thread" blocks the thread in a `while` loop, kind "hide
  canvas" sets `canvas.style.visibility = 'hidden'` for the time and
  restores it. Each stall logs `[mark] stall k=… ms=… fpsBefore=… kind=…
  why=…` and `[mark] stall done k=… ms=…`; live switches "Stall: pause
  rAF loop (frozen frame)", "Stall: busy main thread (while loop)",
  "Stall: hide canvas (visibility hidden)", "Stall: 1.5 s", "Stall: 1 s",
  "Stall: 300 ms", "Stall: 100 ms", "Stall: on fps drop" and "Stall:
  every 15 s" in the Test switches; the app version is `0.32 (32)`.
- `.github/workflows/build.yml` - runs `scripts/sync_web.sh`, then builds an
  unsigned IPA artifact with XcodeGen + `xcodebuild` (same style as
  `khabat-bot/iDown`).

## How it works

1. The app starts `LocalServer` on `http://127.0.0.1:8787/` (ports 8788-8790
   and any free port are fallbacks) and loads `/?touch=off` in the `WKWebView`.
2. A loopback HTTP origin is a secure context, so `navigator.storage.getDirectory()`
   (OPFS) works and keeps the extracted game files and saves between launches.
   The port is fixed so the origin stays the same. `?touch=off` hides the
   page's own touch overlay; the native overlay replaces it.
3. Touch buttons call `window.__tmnfTouch.down(code)` / `up(code)`, which
   dispatch `keydown` / `keyup` with `code` = `ArrowLeft`, `ArrowRight`,
   `ArrowUp`, `ArrowDown`, `Enter`, `Escape`, or any key added in edit mode.
   The Menu arrow keys are taps (90 ms down-up); steer, GAS and BRAKE are
   held while the finger is down.
4. Pointer (mouse in the game menus): the WKWebView scroll view does not
   scroll or delay touches.
   - "Cursor" (default, Pointer: Pad): the game area works like a laptop
     trackpad. Drag a finger to move a visible arrow cursor by a relative
     delta (the same pixel speed as a desktop mouse). A short tap sends a
     left click at the cursor: over the page's own buttons, links and selects
     it clicks the page element (so the web UI works in cursor mode too);
     over the game it sends the game mouse click as before. For a mouse
     drag, press and hold on the game area
     for 0.45 s (a short tap on a second press also works), then slide the
     finger to move the cursor with the mouse button held down; lift the
     finger to release the button. The cursor hides 1.2 s after the last
     touch.
   - "Touch" (Pointer: Touch): touches that miss the buttons reach the page
     itself (real DOM touches, so page buttons open directly), and on the
     canvas the page's own touch handler maps the touch point to the canvas
     pixel and sends a left-button press at that point.
   Touch end, touch cancel, blur and page hide always send the button release.
5. Edit mode ("Edit" pill): drag a button to move it, pinch it or use the
   sliders to change size and opacity, switch "Tap" on or off, delete the
   selected button, or press "+ Add key" and type a key name (for example
   `F2`, `G`, `5`, `Enter`, `Space`). The layout is saved on the device.
6. Frame rate ("FPS" pill): choose 30, 60 (default), 90, 120 or Uncapped.
   The choice is saved. The pill shows the limit and the measured game FPS
   (for example `FPS: 120 · 118`), and the alert shows the measured FPS and
   the WebView screen update rate.
   - The limiter skips `requestAnimationFrame` ticks, so it can never go
     above the WebView rAF rate. 90 / 120 / uncapped show 60 on a 60 Hz
     screen, and also on a ProMotion phone if the WebView rAF stays at
     60 Hz (Low Power Mode, or WebKit ignoring the preference).
   - `PromotionSupport.swift` turns off WebKit's near-60fps preference. It
     uses private WebKit selectors that are checked at runtime; this is not
     App Store safe, but fine for sideloading.
7. Setup exe:
   - The page's own "Choose Setup File" button (Files app) is still there.
     iOS may grey out `.exe` files there, because of `accept=".exe"`.
   - The native "Setup file" button always works. It opens the Files picker
     for any file and serves the picked file to the page over loopback HTTP.
     The import worker reads it with byte ranges, so the 530 MB file is not
     copied into JS memory. The file needs to be on the device (or in iCloud
     Drive, which downloads on read).
   - External links (for example the installer download link on the setup
     screen) open in Safari.
8. Online multiplayer (in-app relay):
   - On start the app runs the upstream relay (`tmnf_relay.c` + mbedTLS 2.28)
     in a background thread, on 127.0.0.1 port 8090 (or a free loopback port
     if 8090 is busy).
   - The app loads the page with `?relay=http://127.0.0.1:<port>`. The page
     reads `relay` on startup and fills the relay field in "Set up online
     gameplay" with it. The status shows "Online (Saved)".
   - On "Play TrackMania" the page starts the game in online mode. Its
     network bridge (`src/runtime/net_bridge.js`) uses the relay for
     `/api/net-ws`, `/api/dns`, `/api/local-ip` and `/api/http-proxy`.
   - The relay connects to the Nadeo master servers (legacy TLS 1.0), the
     account services and the game servers directly from the phone over the
     internet. If the user types a different relay URL in the setup panel,
     that saved URL is used for the next launch without the param, see below.
   - The relay starts with the screen and stops in `deinit` and on app
     return, `relay.start()` restarts it if needed. The UI is never blocked.
9. Steam "playing" presence ("Steam" pill in the menu bar):
   - The panel signs in to Steam with a separate (alt) Steam account that has
     TrackMania Nations Forever (app 11020, free) in its library. It uses the
     Steam Web API over HTTPS: account name + password (RSA-encrypted, sent
     only to Steam) plus a Steam Guard code, or a QR code scanned with the
     Steam app. The refresh token lives in the Keychain; the password is kept
     only in the Keychain when "Save password" is on.
   - While the game runs and "Show me playing TMNF" is on, the app opens a
     Steam CM WebSocket and sends `CMsgClientGamesPlayed` with app id 11020.
     Steam friends then see TrackMania Nations Forever as playing.
   - When the user leaves the game, turns the switch off, signs out or sends
     the app to the background, the app sends an empty
     `CMsgClientGamesPlayed` and logs off the CM session.
   - The connection is a small 1 s main-thread check plus background Tasks;
     it never blocks the game. If Steam is unreachable or sign-in fails, the
     panel shows a short message and the game keeps running. Not signed in is
     a normal state: the game works the same.
10. Files and mods ("Files" pill in the menu bar):
   - Car skins, environment mods and GameData files are plain files in the
     game folders, and the port reads every game file from OPFS
     (`tmnf_game/`). The Files panel imports a `.zip` from the iPhone Files
     app into that storage. The file list is read at launch, so restart the
     game after an import.
   - Car skins go to `GameData/Skins/Vehicles/StadiumCar/`; a zip with the
     name of a nation car (for example `FRA.zip`) replaces it. User car skins
     can also go there under any name. Mods go to
     `GameData/Skins/Stadium/Mod/` and are picked in the editor. GameData
     overrides replace one existing file under `GameData/Stadium/`; only
     `GameData/Skins/` and `GameData/Stadium/` are allowed, so the game
     executable, packs, menu and config can never be touched.
   - `Config\checksum.txt` is the game's skin scan cache, seeded at launch
     from `tmnf_meta/checksum.txt`. The game only lists skins and mods that
     are in that cache, so the importer updates the cache too: it adds or
     replaces the entry (reversed MD5, size, name, date) for every zip under
     `GameData/Skins/`, and removes it again when the add-on is removed. A
     replaced game file is backed up first and restored on Remove.
   - A file is rejected with a short message if it is not a `.zip` (checked
     by its PK header), is larger than 64 MB, is named like ASI Loader, or
     points outside the allowed folders. If a write fails, the file and the
     lists are put back and the game still boots.
   - Code plugins (`.asi`, `.dll`, for example Ultimate-ASI-Loader) do not
     work: they need Windows DLL loading, which the web port does not
     have.
11. Text input ("Type" pill in the menu bar):
   - The page gets no iPhone keyboard by itself, and the game draws its own
     login and chat boxes. Tap "Type" to open a small native panel with a
     text field; the iPhone keyboard opens and each character goes into the
     game as real keyboard input.
   - The buttons are Paste (from the clipboard, for long passwords), Tab,
     Enter and ⌫ (Backspace). The keyboard Return key also sends Enter.
     Text before the caret in the field is sent as arrow keys and Backspace
     first, so the user can pick text or move the caret and the game text
     stays in line with the field.
   - Done closes the keyboard but keeps the panel. × closes the panel and
     the keyboard. A tap outside the field, on the game, closes the
     keyboard. The keyboard also closes after 60 s with no typing, when the
     game stops or reloads, and when the app goes to the background.
   - The panel is at the top of the screen by default, so it stays clear of
     the login box. Drag it by its grip or background to move it; the
     position is saved. Opening Steam closes the Type panel and the other
     way round, so only one floating panel is on the screen.

## License and third-party code

The app's `App/SwiftSteam/` folder includes code from
[Madeira](https://github.com/willfaust/Madeira) (SwiftSteam: `Auth/`, `Core/`,
`Helpers/`, `Proto/`, `SteamSignIn.swift`, copyright 2026 Jfishin and 125hz).
That code is licensed under **GPL-3.0-or-later**; the license text is in
`App/SwiftSteam/LICENSE-GPL-3.0.txt`, and Madeira's additional permission is in
`App/SwiftSteam/LICENSE-EXCEPTION.md`. The file headers keep the original
GPL-3.0-or-later notice. With this change the app source includes GPL-3.0
code from Madeira.

Changes made to the copied Madeira files for TMNF-iOS:

- `Core/SteamSession.swift`: removed the `@Observable` macro (iOS 17 only) and
  the SteamLANPeer relayed-packet hook (not used here).
- `Helpers/SteamLog.swift`: uses `NSLog` and `TMNF_STEAM_TRACE=1` instead of
  Madeira's `LogStore` and `madeira.cfg`.
- `SteamSignIn.swift`: trimmed to the stored sign-in helpers; the SwiftUI
  sign-in sheet is replaced by `App/SteamPanelView.swift`.
- `Auth/SteamTokenStore.swift`: the Keychain service name is
  `com.khabat.tmnf.steam.tokens`.
- `Core/SteamProtocol.swift`: added the `clientGamesPlayed` EMsg (742).

The relay code (`Relay/`) wraps the upstream
[rstreefland/tmnf-wasm](https://github.com/rstreefland/tmnf-wasm) relay and
mbedTLS 2.28.9, which are fetched at build time and keep their own licenses.

## Build and run

Needs macOS with Xcode 15+, XcodeGen (`brew install xcodegen`), git and node.

```bash
bash scripts/sync_web.sh    # builds Web/ from upstream and applies the patch
bash scripts/build_relay.sh # builds RelayBuild/*/libtmnfrelay.a (needs macOS + Xcode)
xcodegen generate
open TMNF.xcodeproj
# choose the TMNF scheme and an iOS Simulator or a device, then Run
```

Command line:

```bash
bash scripts/sync_web.sh
bash scripts/build_relay.sh
xcodegen generate
xcodebuild -project TMNF.xcodeproj -scheme TMNF -configuration Debug \
  -destination 'platform=iOS Simulator,name=iPhone 16' build
```

GitHub Actions builds an unsigned IPA on push to `main` or by hand
(Actions -> "Build unsigned IPA" -> Artifacts -> `TMNF-unsigned-ipa`). The
workflow also builds the relay libraries, runs a relay smoke test on the
runner host (health check and CORS/PNA headers), and passes the relay URL to
the app through the page.
Sideload it with Sideloadly, AltStore, etc. The workflow downloads upstream
`rstreefland/tmnf-wasm` and builds `Web/` during the run; no game files are
stored in this repo.

## Notes and limits

- iOS 16.4+ is required (OPFS in `WKWebView`). Landscape only.
- In-game texture quality: the game asks DirectDraw
  (`IDirectDraw7::GetAvailableVidMem`) for video memory before it picks its
  texture quality. The port reports a video memory budget per Quality setting
  (Low 128 MB, Medium 256 MB, High 512 MB, Ultra 1024 MB) through a small
  `ddraw.dll` shim in `src/runtime/d3d9.js`, so the game picks
  `TextureQuality=High` even at the default Quality. Without it the game saw
  about 4 MB and loaded the low-resolution (blurry) textures.
- `Nadeo.ini`: the bundled 2.11.26 installer already ships `Distro=MILIN`. The
  import step and the launch path (`ensureNadeoIniDistro` in `main.js`) also
  rewrite the `Distro=` line to `MILIN`, so old OPFS installs that the game
  reads as a different distribution are repaired without a re-import.
- In the Simulator, game speed and WebGL2 support depend on the host Mac.
- A real device needs testing for memory (the emulator, JIT and WebGL buffers
  all live in the WebContent process) and frame rate. If iOS kills the
  WebContent process, the app reloads the page; OPFS data stays.
- Car skins, mods and GameData overrides work; Windows code plugins (`.asi`,
  `.dll`) do not. A new or changed file is visible after a game restart, and
  a mod must be picked in the editor for a map. Re-importing the game setup
  file removes imported add-ons (the OPFS game folder is rebuilt).
