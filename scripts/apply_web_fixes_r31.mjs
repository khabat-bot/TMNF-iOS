#!/usr/bin/env node
// Round 31 fixes, applied to the staged Web/ site after round 30.
//
// From the round 30 iPhone log (issue #1 comment 16:55):
//  - the 1 s nudge ran every second ([mark] native nudge k=2..43+, overlay,
//    relayout, alpha, setNeedsDisplay and _updateVisibleContentRects every
//    tick) and the drop still happened: the work per frame stays 7-10 ms,
//    the wait outside grows. It is WebKit holding back the next rAF.
//  - what the Log panel does that the nudge does not: it is a full size
//    view added over the web view and hidden again on close (the web view
//    is fully covered and uncovered); Share presents a sheet.
//  - so round 31 tests covering the web view (a full size black view, or a
//    snapshot of the last frame) for ~100 ms, or hiding it / alpha 0 for
//    50 ms, every 15 s and when fps drops below 50, with a `[mark] cover
//    k=... fps=...` line each time.
//  - mode bits: 1 black cover, 2 snapshot cover, 4 hide webView, 8 alpha 0,
//    16 every 15 s, 32 on fps drop; default 49 (black, every 15 s, on
//    drop); live switches in the Test switches, ?cover=0..63.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r31.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round31] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round31] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round31] ${label}`);
}

replaceOnce(
  'main.js',
  'main: cover mode flag and setter',
  `window.__tmnfCtxInfo = function () {`,
  `// Native cover (round 31): round 30 showed the 1 s nudge does not stop
// the drop; what did restore rAF to 60 was the Log panel (a full size
// native view over the web view) -> Share -> close, so test covering the
// web view or hiding it briefly. Bits: 1 = full size black view over the
// web view for 100 ms, 2 = full size view with a snapshot of the last
// frame for 100 ms (black if the snapshot fails; priority over 1),
// 4 = hide the web view for 50 ms, 8 = web view alpha 0 for 50 ms,
// 16 = run every 15 s, 32 = run when fps drops below 50 (once per drop).
// Default 49 (black cover, every 15 s, on drop); ?cover=0..63.
window.__tmnfCoverMode = 49;
(function () {
  const c = params.get('cover');
  if (c !== null) {
    const v = parseInt(c, 10);
    if (!isNaN(v)) window.__tmnfCoverMode = v & 63;
  }
})();
window.__tmnfSetCoverMode = function (mode) {
  if (mode === undefined || mode === null) return window.__tmnfCoverMode;
  window.__tmnfCoverMode = (mode | 0) & 63;
  if (typeof window.__tmnfLogEvent === 'function') {
    window.__tmnfLogEvent('mark', 'coverMode=' + window.__tmnfCoverMode);
  }
  return window.__tmnfCoverMode;
};
window.__tmnfCtxInfo = function () {`,
);

replaceOnce(
  'main.js',
  'main: cover checkboxes in the test switches',
  `      mkCB('Native nudge: setNeedsDisplay', () => (window.__tmnfNudgeMode & 16) !== 0,
        (v) => window.__tmnfSetNudgeMode((window.__tmnfNudgeMode & 15) | (v ? 16 : 0)));`,
  `      mkCB('Native nudge: setNeedsDisplay', () => (window.__tmnfNudgeMode & 16) !== 0,
        (v) => window.__tmnfSetNudgeMode((window.__tmnfNudgeMode & 15) | (v ? 16 : 0)));
      mkCB('Cover: black view (100 ms)', () => (window.__tmnfCoverMode & 1) !== 0,
        (v) => window.__tmnfSetCoverMode((window.__tmnfCoverMode & 62) | (v ? 1 : 0)));
      mkCB('Cover: snapshot view (100 ms)', () => (window.__tmnfCoverMode & 2) !== 0,
        (v) => window.__tmnfSetCoverMode((window.__tmnfCoverMode & 61) | (v ? 2 : 0)));
      mkCB('Cover: hide webView (50 ms)', () => (window.__tmnfCoverMode & 4) !== 0,
        (v) => window.__tmnfSetCoverMode((window.__tmnfCoverMode & 59) | (v ? 4 : 0)));
      mkCB('Cover: alpha 0 (50 ms)', () => (window.__tmnfCoverMode & 8) !== 0,
        (v) => window.__tmnfSetCoverMode((window.__tmnfCoverMode & 55) | (v ? 8 : 0)));
      mkCB('Cover: every 15 s', () => (window.__tmnfCoverMode & 16) !== 0,
        (v) => window.__tmnfSetCoverMode((window.__tmnfCoverMode & 47) | (v ? 16 : 0)));
      mkCB('Cover: on fps drop', () => (window.__tmnfCoverMode & 32) !== 0,
        (v) => window.__tmnfSetCoverMode((window.__tmnfCoverMode & 31) | (v ? 32 : 0)));`,
);

replaceOnce(
  'main.js',
  'main: cover mode in the [fps] line',
  `' nudge=' + (window.__tmnfNudgeMode || 0) +`,
  `' nudge=' + (window.__tmnfNudgeMode || 0) +
              ' cover=' + (window.__tmnfCoverMode || 0) +`,
);

replaceOnce(
  'main.js',
  'main: cover mode in the rAF cadence drop mark',
  `' nudge=' + (window.__tmnfNudgeMode || 0));`,
  `' nudge=' + (window.__tmnfNudgeMode || 0) +
                ' cover=' + (window.__tmnfCoverMode || 0));`,
);

console.log(`[round31] web fixes applied to ${root}`);
