#!/usr/bin/env node
// Round 32 fixes, applied to the staged Web/ site after round 31.
//
// From the new v0.30 user report (issue #1 comment 16:59):
//  - the Log -> Share -> close trick does not work any more (it worked on
//    v0.27), so the cover view is probably not what did it;
//  - loading a map (or retrying it after finishing it) brings fps back to
//    60 for a while, then it drops again. A map load stops the page
//    producing frames for a while (loading, file reads, texture uploads),
//    so the throttle may reset when the page stops drawing.
//  - round 32 stalls on the fps drop: kind 1 = pause the rAF loop for
//    1.5 s (no step, no Present; the last frame stays on screen), kind 2
//    = busy main thread block, kind 3 = canvas visibility hidden; live
//    switches for kind, duration (1.5 s / 1 s / 300 ms / 100 ms), on fps
//    drop and every 15 s; a `[mark] stall k=... ms=... fpsBefore=...`
//    line at the start and `stall done` at the end.
//  - the round 31 cover is off by default now (the stall test is first).

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r32.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round32] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round32] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round32] ${label}`);
}

replaceOnce(
  'main.js',
  'main: cover off by default (stall test is first)',
  `// Default 49 (black cover, every 15 s, on drop); ?cover=0..63.
window.__tmnfCoverMode = 49;`,
  `// Default 0 from round 32 (the stall test is the default; tick the cover
// switches to try the cover); ?cover=0..63.
window.__tmnfCoverMode = 0;`,
);

replaceOnce(
  'main.js',
  'main: stall flag, setters and stall()',
  `window.__tmnfCtxInfo = function () {`,
  `// Stall test (round 32): loading a map (or retrying it) brings fps back
// to 60 for a while, and the Log -> Share -> close trick stopped working
// on v0.30. A map load stops the page producing frames for a while, so
// test whether stopping the frame output resets WebKit's throttle.
// Kind: 1 = pause the rAF loop (no step, no Present; the last frame
// stays on screen), 2 = busy main thread block, 3 = canvas visibility
// hidden. Triggers: on fps drop (once per drop, fps was 55+ and is now
// below 45) and/or every 15 s. Default: kind 1, on drop, 1.5 s.
window.__tmnfStallKind = 1;
window.__tmnfStallDur = 1500;
window.__tmnfStallOnDrop = true;
window.__tmnfStallEvery = false;
window.__tmnfStallK = 0;
window.__tmnfStallLastMs = 0;
window.__tmnfStallUntil = 0;
window.__tmnfStallPause = false;
window.__tmnfStallWaiting = false;
window.__tmnfStallTimer = 0;
window.__tmnfStallLatch = false;
window.__tmnfStallEveryAt = 0;
window.__tmnfSetStallKind = function (kind) {
  window.__tmnfStallKind = (kind | 0) === 2 ? 2 : ((kind | 0) === 3 ? 3 : 1);
  if (typeof window.__tmnfLogEvent === 'function') {
    window.__tmnfLogEvent('mark', 'stallKind=' + window.__tmnfStallKind);
  }
  return window.__tmnfStallKind;
};
window.__tmnfSetStallMs = function (ms) {
  window.__tmnfStallDur = Math.max(50, ms | 0);
  if (typeof window.__tmnfLogEvent === 'function') {
    window.__tmnfLogEvent('mark', 'stallDur=' + window.__tmnfStallDur);
  }
  return window.__tmnfStallDur;
};
window.__tmnfSetStallOnDrop = function (on) {
  window.__tmnfStallOnDrop = !!on;
  window.__tmnfStallLatch = false;
  if (typeof window.__tmnfLogEvent === 'function') {
    window.__tmnfLogEvent('mark', 'stallOnDrop=' + window.__tmnfStallOnDrop);
  }
  return window.__tmnfStallOnDrop;
};
window.__tmnfSetStallEvery = function (on) {
  window.__tmnfStallEvery = !!on;
  window.__tmnfStallEveryAt = performance.now();
  if (typeof window.__tmnfLogEvent === 'function') {
    window.__tmnfLogEvent('mark', 'stallEvery=' + window.__tmnfStallEvery);
  }
  return window.__tmnfStallEvery;
};
window.__tmnfStall = function (ms, why) {
  if (window.__tmnfStallUntil) return false;
  const dur = ms > 0 ? ms : window.__tmnfStallDur;
  window.__tmnfStallK = (window.__tmnfStallK || 0) + 1;
  window.__tmnfStallLastMs = dur;
  const fpsNow = (window.__tmnfPerf && window.__tmnfPerf.fps) || 0;
  if (typeof window.__tmnfLogEvent === 'function') {
    window.__tmnfLogEvent('mark', 'stall k=' + window.__tmnfStallK + ' ms=' + dur +
      ' fpsBefore=' + fpsNow + ' kind=' + window.__tmnfStallKind + ' why=' + (why || '-'));
  }
  const kind = window.__tmnfStallKind;
  if (kind === 2) {
    // Busy main thread block: no rAF callback and no Present while blocked.
    const t0 = performance.now();
    while (performance.now() - t0 < dur) {}
    if (typeof window.__tmnfLogEvent === 'function') {
      window.__tmnfLogEvent('mark', 'stall done k=' + window.__tmnfStallK + ' ms=' + dur);
    }
    return true;
  }
  if (kind === 3) {
    // Hide the canvas (no visibilitychange event); the page keeps running.
    const c = document.querySelector('canvas');
    window.__tmnfStallUntil = performance.now() + dur;
    if (c) {
      c.style.visibility = 'hidden';
      window.__tmnfStallTimer = setTimeout(() => {
        c.style.visibility = '';
        window.__tmnfStallUntil = 0;
        if (typeof window.__tmnfLogEvent === 'function') {
          window.__tmnfLogEvent('mark', 'stall done k=' + window.__tmnfStallK + ' ms=' + window.__tmnfStallLastMs);
        }
      }, dur);
    }
    return true;
  }
  // Kind 1: pause the rAF loop. The tick at the top returns without
  // drawing or presenting until the stall ends, then resumes with rAF.
  window.__tmnfStallPause = true;
  window.__tmnfStallUntil = performance.now() + dur;
  return true;
};
window.__tmnfCtxInfo = function () {`,
);

replaceOnce(
  'main.js',
  'main: pause the tick while a stall is active',
  `    function tick(now) {
      window.__tmnfTickCount = (window.__tmnfTickCount || 0) + 1;`,
  `    function tick(now) {
      // Round 32: stall. While a pause stall is active, don't step or
      // present: the last frame stays on screen. The first rAF callback
      // after the stall starts waits out the rest on a timer (no rAF is
      // scheduled meanwhile), then resumes normally with rAF.
      if (window.__tmnfStallPause) {
        if (performance.now() < window.__tmnfStallUntil) {
          if (!window.__tmnfStallWaiting) {
            window.__tmnfStallWaiting = true;
            window.__tmnfStallTimer = setTimeout(() => {
              window.__tmnfStallWaiting = false;
              window.__tmnfStallPause = false;
              window.__tmnfStallUntil = 0;
              lastRafNow = performance.now();
              lastTs = lastRafNow;
              if (runtime) lastFrames = runtime.d3d9.frames;
              rafTicks = 0;
              if (typeof window.__tmnfLogEvent === 'function') {
                window.__tmnfLogEvent('mark', 'stall done k=' + (window.__tmnfStallK || 0) +
                  ' ms=' + (window.__tmnfStallLastMs || 0));
              }
              if (window.__tmnfTimerTick) {
                window.__tmnfTimerTickId = setTimeout(() => tick(performance.now()), 8);
              } else {
                window.__tmnfRafId = requestAnimationFrame(tick);
              }
            }, Math.ceil(window.__tmnfStallUntil - performance.now()));
          }
          return;
        }
        window.__tmnfStallPause = false;
        window.__tmnfStallUntil = 0;
      }
      window.__tmnfTickCount = (window.__tmnfTickCount || 0) + 1;`,
);

replaceOnce(
  'main.js',
  'main: stall triggers on the fps drop and every 15 s',
  `            sessionAdd('gl', 'state ctx DIFF ' + (cDiff.length ? cDiff.join(' | ') : '(none)'));
          }
        } catch {}`,
  `            sessionAdd('gl', 'state ctx DIFF ' + (cDiff.length ? cDiff.join(' | ') : '(none)'));
          }
          // Round 32: stall triggers. On the fps drop (fps was 55+ and is
          // now below 45; latched until fps is 55+ again) and/or every
          // 15 s when the switch is on.
          if (typeof window.__tmnfStall === 'function') {
            if (f >= 55) window.__tmnfStallLatch = false;
            if (window.__tmnfStallOnDrop && ds.high && !window.__tmnfStallLatch &&
                f > 0 && f < 45) {
              window.__tmnfStallLatch = true;
              window.__tmnfStall(0, 'drop');
            } else if (window.__tmnfStallEvery &&
                nowD - (window.__tmnfStallEveryAt || 0) >= 15000) {
              window.__tmnfStallEveryAt = nowD;
              window.__tmnfStall(0, 'every');
            }
          }
        } catch {}`,
);

replaceOnce(
  'main.js',
  'main: stall checkboxes in the test switches',
  `      mkCB('Cover: on fps drop', () => (window.__tmnfCoverMode & 32) !== 0,
        (v) => window.__tmnfSetCoverMode((window.__tmnfCoverMode & 31) | (v ? 32 : 0)));`,
  `      mkCB('Cover: on fps drop', () => (window.__tmnfCoverMode & 32) !== 0,
        (v) => window.__tmnfSetCoverMode((window.__tmnfCoverMode & 31) | (v ? 32 : 0)));
      const stallRadios = {};
      const mkStallRadio = (group, label, isOn, setOn) => {
        const lab = document.createElement('label');
        lab.style.cssText = 'display:flex;align-items:center;gap:8px;';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = isOn();
        cb.addEventListener('change', () => {
          if (!cb.checked) { cb.checked = isOn(); return; }
          setOn();
          for (const o of stallRadios[group] || []) o.cb.checked = o.isOn();
        });
        lab.appendChild(cb);
        lab.appendChild(document.createTextNode(label));
        box.appendChild(lab);
        (stallRadios[group] = stallRadios[group] || []).push({ cb: cb, isOn: isOn });
      };
      mkStallRadio('kind', 'Stall: pause rAF loop (frozen frame)', () => window.__tmnfStallKind === 1, () => window.__tmnfSetStallKind(1));
      mkStallRadio('kind', 'Stall: busy main thread (while loop)', () => window.__tmnfStallKind === 2, () => window.__tmnfSetStallKind(2));
      mkStallRadio('kind', 'Stall: hide canvas (visibility hidden)', () => window.__tmnfStallKind === 3, () => window.__tmnfSetStallKind(3));
      mkStallRadio('dur', 'Stall: 1.5 s', () => window.__tmnfStallDur >= 1500, () => window.__tmnfSetStallMs(1500));
      mkStallRadio('dur', 'Stall: 1 s', () => window.__tmnfStallDur >= 1000 && window.__tmnfStallDur < 1500, () => window.__tmnfSetStallMs(1000));
      mkStallRadio('dur', 'Stall: 300 ms', () => window.__tmnfStallDur >= 300 && window.__tmnfStallDur < 1000, () => window.__tmnfSetStallMs(300));
      mkStallRadio('dur', 'Stall: 100 ms', () => window.__tmnfStallDur > 0 && window.__tmnfStallDur < 300, () => window.__tmnfSetStallMs(100));
      mkCB('Stall: on fps drop', () => window.__tmnfStallOnDrop === true, (v) => window.__tmnfSetStallOnDrop(v));
      mkCB('Stall: every 15 s', () => window.__tmnfStallEvery === true, (v) => window.__tmnfSetStallEvery(v));`,
);

console.log(`[round32] web fixes applied to ${root}`);
