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
    "Hide keys" / "Show keys", "FPS" and "Edit" buttons. Every button can be
    moved, resized, made more transparent, added and deleted in edit mode.
    The layout is saved in `UserDefaults` (`tmnfControlButtonsV1`).
  - `KeyBridge.swift` - JS injected at document start. It sends real
    `KeyboardEvent`s into the page so the port's own input bridge
    (`src/runtime/input_bridge.js`) handles them. Any key code can be sent
    (for example `F2`, `KeyG`, `Digit5`).
- `patches/web-ios-hooks.patch` - the only change to the upstream port:
  - `main.js` exposes `window.__tmnfNativeImport()`.
  - `main.js` adds the frame rate limit (`30`, `60`, `90`, `120`, uncapped)
    and `window.__tmnfSetFpsLimit()`.
  - `import_worker.js` can read the setup file from a URL with byte ranges
    (used by the native picker). The normal file input path is unchanged.
  - `input_bridge.js` maps canvas touches to the in-game mouse pointer from
    the canvas content box, and always ends the press on touch end, touch
    cancel, page hide and focus loss.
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
   scroll or delay touches. Touches that miss the buttons reach the page's
   own canvas touch handler, which maps the touch point to the canvas pixel
   and sends a left-button press at that point. Touch end, touch cancel,
   blur and page hide always send the button release.
5. Edit mode ("Edit" pill): drag a button to move it, pinch it or use the
   sliders to change size and opacity, switch "Tap" on or off, delete the
   selected button, or press "+ Add key" and type a key name (for example
   `F2`, `G`, `5`, `Enter`, `Space`). The layout is saved on the device.
6. Frame rate ("FPS" pill): choose 30, 60 (default), 90, 120 or Uncapped.
   The choice is saved. 90 / 120 need a ProMotion screen to show more frames.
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
