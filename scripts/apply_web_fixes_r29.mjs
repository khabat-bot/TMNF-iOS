#!/usr/bin/env node
// Round 29 fixes, applied to the staged Web/ site after round 28.
//
// From the round 28 iPhone report (issue #1 comment 16:17) and the
// WebKit research comment (16:20):
//  - the wake heartbeat did NOT stop the drop: wake=3 all run, evals=4
//    every second, native displaylink 120 Hz, 1x1 animation running, and
//    rAF still falls to ~38-42 fps (raf ~25 ms) after ~20 s; it recovered
//    to 60 for 2 s once.
//  - what does reset it is opening the Log panel, pressing Share and
//    closing it (a native view presented over and dismissed from the web
//    view), and touching the app UI: so test cheap native nudges that
//    disturb the web view's visibility/layout every 1 s instead of poking
//    JS, plus the known WKWebView high refresh wake
//    (_updateVisibleContentRects on every display link tick, as
//    capacitor-high-refresh-rate does) and setNeedsDisplay.
//  - the wake heartbeat stays available but is off by default now
//    (default 0); the nudge mode is on by default (31: overlay, relayout,
//    alpha, _updateVisibleContentRects, setNeedsDisplay) with five live
//    Test switches and ?nudge=0..31 (bit 1 overlay, bit 2 relayout,
//    bit 4 alpha, bit 8 _updateVisibleContentRects, bit 16
//    setNeedsDisplay).

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r29.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round29] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round29] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round29] ${label}`);
}

replaceOnce(
  'main.js',
  'main: wake heartbeat off by default',
  `// in the window; default 3 (both on). Live-switchable in Test switches or
// with ?wake=0..3.
window.__tmnfWakeMode = 3;`,
  `// in the window; default 0 (round 28 showed it did not stop the drop;
// the round 29 nudge replaces it). Live-switchable or with ?wake=0..3.
window.__tmnfWakeMode = 0;`,
);

replaceOnce(
  'main.js',
  'main: native nudge mode flag and setter',
  `window.__tmnfCtxInfo = function () {`,
  `// Native nudge (round 29): round 28 showed the JS heartbeat and a hidden
// animated view do not stop the WebView rAF drop (it settles at ~25 ms);
// what did bring it back was opening the Log panel, pressing Share and
// closing it (a native view presented over and dismissed from the web
// view). Bits: 1 = add and remove a 1x1 clear overlay view in front of the
// web view every 1 s, 2 = relayout the web view (setNeedsLayout +
// layoutIfNeeded), 4 = toggle the web view alpha 0.999 and back, 8 = call
// WKWebView _updateVisibleContentRects on every native display link tick
// (the capacitor-high-refresh-rate wake), 16 = setNeedsDisplay on the web
// view. Default 31 (all on); ?nudge=0..31.
window.__tmnfNudgeMode = 31;
(function () {
  const n = params.get('nudge');
  if (n !== null) {
    const v = parseInt(n, 10);
    if (!isNaN(v)) window.__tmnfNudgeMode = v & 31;
  }
})();
window.__tmnfSetNudgeMode = function (mode) {
  if (mode === undefined || mode === null) return window.__tmnfNudgeMode;
  window.__tmnfNudgeMode = (mode | 0) & 31;
  if (typeof window.__tmnfLogEvent === 'function') {
    window.__tmnfLogEvent('mark', 'nudgeMode=' + window.__tmnfNudgeMode);
  }
  return window.__tmnfNudgeMode;
};
window.__tmnfCtxInfo = function () {`,
);

replaceOnce(
  'main.js',
  'main: native nudge checkboxes in the test switches',
  `(v) => window.__tmnfSetWakeMode((window.__tmnfWakeMode & 1) | (v ? 2 : 0)));`,
  `(v) => window.__tmnfSetWakeMode((window.__tmnfWakeMode & 1) | (v ? 2 : 0)));
      mkCB('Native nudge: _updateVisibleContentRects (each tick)', () => (window.__tmnfNudgeMode & 8) !== 0,
        (v) => window.__tmnfSetNudgeMode((window.__tmnfNudgeMode & 23) | (v ? 8 : 0)));
      mkCB('Native nudge: relayout web view', () => (window.__tmnfNudgeMode & 2) !== 0,
        (v) => window.__tmnfSetNudgeMode((window.__tmnfNudgeMode & 29) | (v ? 2 : 0)));
      mkCB('Native nudge: 1x1 overlay (add/remove)', () => (window.__tmnfNudgeMode & 1) !== 0,
        (v) => window.__tmnfSetNudgeMode((window.__tmnfNudgeMode & 30) | (v ? 1 : 0)));
      mkCB('Native nudge: alpha 0.999 toggle', () => (window.__tmnfNudgeMode & 4) !== 0,
        (v) => window.__tmnfSetNudgeMode((window.__tmnfNudgeMode & 27) | (v ? 4 : 0)));
      mkCB('Native nudge: setNeedsDisplay', () => (window.__tmnfNudgeMode & 16) !== 0,
        (v) => window.__tmnfSetNudgeMode((window.__tmnfNudgeMode & 15) | (v ? 16 : 0)));`,
);

replaceOnce(
  'main.js',
  'main: nudge mode in the [fps] line',
  `' wake=' + (window.__tmnfWakeMode || 0) +`,
  `' wake=' + (window.__tmnfWakeMode || 0) +
              ' nudge=' + (window.__tmnfNudgeMode || 0) +`,
);

replaceOnce(
  'main.js',
  'main: nudge mode in the rAF cadence drop mark',
  `' wake=' + (window.__tmnfWakeMode || 0));`,
  `' wake=' + (window.__tmnfWakeMode || 0) +
                ' nudge=' + (window.__tmnfNudgeMode || 0));`,
);

console.log(`[round29] web fixes applied to ${root}`);
