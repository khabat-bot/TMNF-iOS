# TMNF for iOS

A small Swift/UIKit app that wraps the browser WASM port of TrackMania Nations
Forever ([rstreefland/tmnf-wasm](https://github.com/rstreefland/tmnf-wasm)) in a
`WKWebView` and adds native touch controls.

Offline play only: solo campaign, time attack, track editor and replays. Online
multiplayer needs the desktop relay binary and is not supported here.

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
    GAS, BRAKE, menu keys (arrows, Enter, Esc), plus "Setup file",
    "Hide keys" / "Show keys", "FPS", "Pointer: Pad / Touch" and "Edit"
    buttons. The "Setup file", "Hide keys" / "Show keys", "FPS",
    "Pointer: Pad / Touch" and "Edit" buttons live in one floating menu bar.
    Drag the bar anywhere on the screen, or tap "▾" to collapse it to a small
    "☰" handle; tap the handle to open it again. The bar position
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
  - `KeyBridge.swift` - JS injected at document start. It sends real
    `KeyboardEvent`s into the page so the port's own input bridge
    (`src/runtime/input_bridge.js`) handles them. Any key code can be sent
    (for example `F2`, `KeyG`, `Digit5`).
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
  (`npm run build:pages`) and applies the patch. `Web/` is generated output and
  is not committed. The script runs before local Xcode builds and in CI.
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
   - "Pointer: Pad" (default): the game area works like a laptop trackpad.
     Drag a finger to move a visible arrow cursor by a relative delta (the
     same pixel speed as a desktop mouse). Tap the game area to send a left
     click at the cursor. For a mouse drag, press and hold on the game area
     for 0.45 s (a short tap on a second press also works), then slide the
     finger to move the cursor with the mouse button held down; lift the
     finger to release the button. The cursor hides 1.2 s after the last
     touch.
   - "Pointer: Touch": touches that miss the buttons reach the page's own
     canvas touch handler, which maps the touch point to the canvas pixel
     and sends a left-button press at that point.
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

## Build and run

Needs macOS with Xcode 15+, XcodeGen (`brew install xcodegen`), git and node.

```bash
bash scripts/sync_web.sh   # builds Web/ from upstream and applies the patch
xcodegen generate
open TMNF.xcodeproj
# choose the TMNF scheme and an iOS Simulator or a device, then Run
```

Command line:

```bash
bash scripts/sync_web.sh
xcodegen generate
xcodebuild -project TMNF.xcodeproj -scheme TMNF -configuration Debug \
  -destination 'platform=iOS Simulator,name=iPhone 16' build
```

GitHub Actions builds an unsigned IPA on push to `main` or by hand
(Actions -> "Build unsigned IPA" -> Artifacts -> `TMNF-unsigned-ipa`).
Sideload it with Sideloadly, AltStore, etc. The workflow downloads upstream
`rstreefland/tmnf-wasm` and builds `Web/` during the run; no game files are
stored in this repo.

## Notes and limits

- iOS 16.4+ is required (OPFS in `WKWebView`). Landscape only.
- In the Simulator, game speed and WebGL2 support depend on the host Mac.
- A real device needs testing for memory (the emulator, JIT and WebGL buffers
  all live in the WebContent process) and frame rate. If iOS kills the
  WebContent process, the app reloads the page; OPFS data stays.
