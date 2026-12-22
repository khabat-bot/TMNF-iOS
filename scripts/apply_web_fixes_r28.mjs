#!/usr/bin/env node
// Round 28 fixes, applied to the staged Web/ site after round 27.
//
// From the round 27 iPhone report (issue #1 comment 15:57):
//  - WebKit's requestAnimationFrame halves to ~30 Hz after ~20 s in the
//    web view (in the menu too, mode=raf, ticks 49 -> 31-36, raf=28-35ms)
//    while the native display link stays at 120 Hz and the page is visible
//    (hidden=false, rafPerf=0, finish=0ms): the WebView is throttled when
//    left alone, and touching the native UI (opening the Log panel, Share,
//    closing Log) brings it back to 60 fps.
//  - simple fix to try: keep the web view "active" from native (a harmless
//    evaluateJavaScript("0") every 0.25 s and/or a hidden 1x1 view with a
//    repeating animation in the window), live-switchable so one run shows
//    whether it keeps rAF at 60 Hz after 20 s.
//  - the [fps] line and the rAF cadence drop mark add wake= (wake mode),
//    the pollPerf JSON adds wake: so the app applies the page's mode, and
//    the native displaylink / native ui marks show wake, evals and the
//    scroll view / idle timer state.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r28.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round28] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round28] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round28] ${label}`);
}

replaceOnce(
  'main.js',
  'main: native wake mode flag and setter',
  `window.__tmnfCtxInfo = function () {`,
  `// Native wake heartbeat: round 27 showed the WebView rAF halves to 30 Hz
// after ~20 s (menus and maps) while the native display link stays at
// 120 Hz, and touching the app UI brings rAF back. Mode bits: 1 = the app
// calls evaluateJavaScript("0") every 0.25 s, 2 = a hidden 1x1 view animates
// in the window; default 3 (both on). Live-switchable in Test switches or
// with ?wake=0..3.
window.__tmnfWakeMode = 3;
(function () {
  const w = params.get('wake');
  if (w !== null) {
    const n = parseInt(w, 10);
    if (!isNaN(n)) window.__tmnfWakeMode = n & 3;
  }
})();
window.__tmnfSetWakeMode = function (mode) {
  if (mode === undefined || mode === null) return window.__tmnfWakeMode;
  window.__tmnfWakeMode = (mode | 0) & 3;
  if (typeof window.__tmnfLogEvent === 'function') {
    window.__tmnfLogEvent('mark', 'wakeMode=' + window.__tmnfWakeMode);
  }
  return window.__tmnfWakeMode;
};
window.__tmnfCtxInfo = function () {`,
);

replaceOnce(
  'main.js',
  'main: native wake checkboxes in the test switches',
  `mkCB('Timer tick (no rAF)', () => window.__tmnfTimerTick === true, (v) => window.__tmnfSetTimerTick(v));`,
  `mkCB('Timer tick (no rAF)', () => window.__tmnfTimerTick === true, (v) => window.__tmnfSetTimerTick(v));
      mkCB('Native wake: JS heartbeat (every 0.25 s)', () => (window.__tmnfWakeMode & 1) !== 0,
        (v) => window.__tmnfSetWakeMode((window.__tmnfWakeMode & 2) | (v ? 1 : 0)));
      mkCB('Native wake: 1x1 animation', () => (window.__tmnfWakeMode & 2) !== 0,
        (v) => window.__tmnfSetWakeMode((window.__tmnfWakeMode & 1) | (v ? 2 : 0)));`,
);

replaceOnce(
  'main.js',
  'main: wake mode in the rAF cadence drop mark',
  `'ms last=' + Math.round(rafDelta * 10) / 10 + 'ms ticks=' + rafTicks);`,
  `'ms last=' + Math.round(rafDelta * 10) / 10 + 'ms ticks=' + rafTicks +
                ' wake=' + (window.__tmnfWakeMode || 0));`,
);

replaceOnce(
  'main.js',
  'main: wake mode in the [fps] line',
  `' rafId=' + (window.__tmnfRafId || 0) +`,
  `' rafId=' + (window.__tmnfRafId || 0) +
              ' wake=' + (window.__tmnfWakeMode || 0) +`,
);

console.log(`[round28] web fixes applied to ${root}`);
