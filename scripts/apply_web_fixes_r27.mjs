#!/usr/bin/env node
// Round 27 fixes, applied to the staged Web/ site after round 26.
//
// From the round 26 iPhone report (issue #1 comment, 15:40):
//  - the drop also happens in the MENU (no map) and the pattern is WebKit
//    delivering requestAnimationFrame at ~30 Hz instead of 60 Hz after
//    ~20 s (raf 16-17 ms -> 30-34 ms, rafPerf 0, finish 0 ms, no state or
//    DOM change): the WebKit display-link / compositor side halves the
//    rate, independent of the game.
//  - add a timer-driven test mode: a live switch "Timer tick (no rAF)"
//    (and ?timertick=1) drives the tick with setTimeout(8) instead of
//    requestAnimationFrame, so one run shows whether rAF delivery is what
//    drops to 30 Hz.
//  - the [fps] line adds mode= (raf/timer), ticks= (callbacks per second),
//    rafId= and hidden=; a one-shot [mark] names the moment the rAF
//    cadence drops (avg over 24 ms).

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r27.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round27] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round27] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round27] ${label}`);
}

replaceOnce(
  'main.js',
  'main: timer tick flag and setter',
  `  return window.__tmnfFlags;
};
window.__tmnfCtxInfo = function () {`,
  `  return window.__tmnfFlags;
};
window.__tmnfTimerTick = params.get('timertick') === '1';
window.__tmnfSetTimerTick = function (on) {
  window.__tmnfTimerTick = !!on;
  window.__tmnfRafDropMarked = false;
  window.__tmnfRafAvgMs = 16.7;
  if (typeof window.__tmnfLogEvent === 'function') {
    window.__tmnfLogEvent('mark', 'timerTick=' + window.__tmnfTimerTick);
  }
  return window.__tmnfTimerTick;
};
window.__tmnfCtxInfo = function () {`,
);

replaceOnce(
  'main.js',
  'main: timer tick checkbox in the test switches',
  `      mk('vaoCache', 'VAO cache');
      drawer.appendChild(box);`,
  `      mk('vaoCache', 'VAO cache');
      const mkCB = (label, get, set) => {
        const lab = document.createElement('label');
        lab.style.cssText = 'display:flex;align-items:center;gap:8px;';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = get();
        cb.addEventListener('change', () => set(cb.checked));
        lab.appendChild(cb);
        lab.appendChild(document.createTextNode(label));
        box.appendChild(lab);
      };
      mkCB('Timer tick (no rAF)', () => window.__tmnfTimerTick === true, (v) => window.__tmnfSetTimerTick(v));
      drawer.appendChild(box);`,
);

replaceOnce(
  'main.js',
  'main: timer-driven tick mode and rAF cadence drop mark',
  `    function tick(now) {
      requestAnimationFrame(tick);
      rafTicks++;
      const rafDelta = now - lastRafNow;
      lastRafNow = now;
      window.__tmnfLastRafDelta = rafDelta;
      window.__tmnfLastRafPerfDelta = Math.round((performance.now() - now) * 100) / 100;`,
  `    function tick(now) {
      window.__tmnfTickCount = (window.__tmnfTickCount || 0) + 1;
      if (window.__tmnfTimerTick) {
        // Timer-driven test mode: the next tick comes from setTimeout
        // instead of requestAnimationFrame (tests whether WebKit's rAF
        // delivery is what halves to 30 Hz).
        window.__tmnfTimerTickId = setTimeout(() => tick(performance.now()), 8);
      } else {
        window.__tmnfRafId = requestAnimationFrame(tick);
      }
      rafTicks++;
      const rafDelta = now - lastRafNow;
      lastRafNow = now;
      window.__tmnfLastRafDelta = rafDelta;
      window.__tmnfLastRafPerfDelta = Math.round((performance.now() - now) * 100) / 100;
      if (!window.__tmnfTimerTick) {
        const curRafAvg = (window.__tmnfRafAvgMs || 16.7) * 0.9 + rafDelta * 0.1;
        window.__tmnfRafAvgMs = curRafAvg;
        if (curRafAvg < 20) window.__tmnfRafDropMarked = false;
        if (!window.__tmnfRafDropMarked && curRafAvg > 24) {
          window.__tmnfRafDropMarked = true;
          if (typeof window.__tmnfLogEvent === 'function') {
            window.__tmnfLogEvent('mark', 'rAF cadence drop avg=' + Math.round(curRafAvg * 10) / 10 +
              'ms last=' + Math.round(rafDelta * 10) / 10 + 'ms ticks=' + rafTicks);
          }
        }
      }`,
);

replaceOnce(
  'main.js',
  'main: start the loop with the timer in timer tick mode',
  `    requestAnimationFrame(tick);
  } catch (err) {`,
  `    if (window.__tmnfTimerTick) {
      window.__tmnfTimerTickId = setTimeout(() => tick(performance.now()), 8);
    } else {
      window.__tmnfRafId = requestAnimationFrame(tick);
    }
  } catch (err) {`,
);

replaceOnce(
  'main.js',
  'main: count ticks per second in the timeline',
  `            if (window.__tmnfCtxInfo) window.__tmnfPrevCtx = window.__tmnfCtxInfo();
            let __finishMs = -1;`,
  `            if (window.__tmnfCtxInfo) window.__tmnfPrevCtx = window.__tmnfCtxInfo();
            const tickNow = window.__tmnfTickCount || 0;
            const ticksPerSec = tickNow - (window.__tmnfLastTickCount || 0);
            window.__tmnfLastTickCount = tickNow;
            let __finishMs = -1;`,
);

replaceOnce(
  'main.js',
  'main: tick mode, ticks per second, rAF id and hidden in the [fps] line',
  `              ' gpu=' + (window.__tmnfPerf && window.__tmnfPerf.gpuMs !== undefined ? window.__tmnfPerf.gpuMs : '?') + 'ms' +
              ' drift=' + (window.__tmnfDriftMs || 0) + 'ms');`,
  `              ' gpu=' + (window.__tmnfPerf && window.__tmnfPerf.gpuMs !== undefined ? window.__tmnfPerf.gpuMs : '?') + 'ms' +
              ' drift=' + (window.__tmnfDriftMs || 0) + 'ms' +
              ' mode=' + (window.__tmnfTimerTick ? 'timer' : 'raf') +
              ' ticks=' + ticksPerSec +
              ' rafId=' + (window.__tmnfRafId || 0) +
              ' hidden=' + document.hidden);`,
);

console.log(`[round27] web fixes applied to ${root}`);
