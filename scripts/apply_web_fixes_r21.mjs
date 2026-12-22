#!/usr/bin/env node
// Round 21 fixes, applied to the staged Web/ site after round 20.
//
// From the round 19/20 iPhone report (issue #1 comment, 13:52):
//  - the game stopped at the start screen with empty boxes and a sampled
//    GL_INVALID_OPERATION right after the buffer pooling / free-log round:
//    revert the WebGL buffer pooling (create/delete every buffer directly
//    again, as in the last known-good build) and keep the diagnostic
//    changes only.
//  - log page JS errors, unhandled rejections and WebGL context lost /
//    restored into the session log so the next failure is named.
//  - fix the console burst cap: the sliding window kept dropping lines
//    forever while lines arrived every < 10 ms; use a fixed burst window
//    of 10 ms (first 20 lines kept, the rest counted).
//  - wrap the [fps] timeline in try/catch so logging cannot break the
//    500 ms profile block.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r21.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round21] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round21] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round21] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: fixed 10 ms burst window for console lines',
  `  // The game's [Debug] console bursts (cell map dumps at run start): keep
  // the first 20 lines of a burst, then drop the rest with one summary.
  const now = performance.now();
  const b = window.__tmnfLogBurst || (window.__tmnfLogBurst = { n: 0, dropped: 0, last: 0 });
  if (now - b.last < 10) {
    b.n++;
    if (b.n > 20) {
      b.dropped++;
      b.last = now;
      return;
    }
  } else {
    if (b.dropped > 0) sessionAdd('log', '(burst: ' + b.dropped + ' more lines dropped)');
    b.n = 1;
    b.dropped = 0;
  }
  b.last = now;
  sessionAdd('log', msg);
}`,
  `  // The game's [Debug] console bursts (cell map dumps at run start): in a
  // fixed 10 ms burst window keep the first 20 lines and count the rest;
  // the count is logged when the next burst starts.
  const now = performance.now();
  const b = window.__tmnfLogBurst || (window.__tmnfLogBurst = { n: 0, dropped: 0, t: 0 });
  if (now - b.t < 10) {
    b.n++;
    if (b.n > 20) {
      b.dropped++;
      return;
    }
  } else {
    if (b.dropped > 0) sessionAdd('log', '(burst: ' + b.dropped + ' more lines dropped)');
    b.t = now;
    b.n = 1;
    b.dropped = 0;
  }
  sessionAdd('log', msg);
}`,
);

replaceOnce(
  'main.js',
  'main: log page JS errors, rejections and WebGL context lost',
  `    wrap(CanvasRenderingContext2D.prototype, 'drawImage', function (c, a) { return a[0] === cvs; });
  } catch {}
})();`,
  `    wrap(CanvasRenderingContext2D.prototype, 'drawImage', function (c, a) { return a[0] === cvs; });
  } catch {}
})();
window.addEventListener('error', (e) => {
  try {
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('js', 'error ' + (e.message || (e.error && e.error.message) || '?') +
        ' ' + (e.filename || '') + ':' + (e.lineno || 0));
    }
  } catch {}
});
window.addEventListener('unhandledrejection', (e) => {
  try {
    const r = e.reason;
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('js', 'reject ' + ((r && r.message) ? r.message : String(r)));
    }
  } catch {}
});
canvas.addEventListener('webglcontextlost', (e) => {
  try {
    if (e && e.preventDefault) e.preventDefault();
    if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('gl', 'context lost');
  } catch {}
});
canvas.addEventListener('webglcontextrestored', () => {
  try { if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('gl', 'context restored'); } catch {}
});`,
);

replaceOnce(
  'main.js',
  'main: protect the [fps] timeline from throwing',
  `        if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && window.__tmnfPerf &&
            (!window.__tmnfLastFpsLog || now - window.__tmnfLastFpsLog >= 1000)) {
          window.__tmnfLastFpsLog = now;
          if (!window.__tmnfTimelineStart) window.__tmnfTimelineStart = now;
          sessionAdd('fps',
            't=' + ((now - window.__tmnfTimelineStart) / 1000).toFixed(1) +
            ' fps=' + window.__tmnfPerf.fps +
            ' frame=' + window.__tmnfPerf.frameMs + 'ms' +
            ' callback=' + window.__tmnfPerf.callbackMs + 'ms' +
            ' outside=' + window.__tmnfPerf.outsideMs + 'ms' +
            ' draws=' + window.__tmnfPerf.drawsPerFrame +
            ' live vb=' + window.__tmnfPerf.glVB + ' ib=' + window.__tmnfPerf.glIB +
            ' vao=' + window.__tmnfPerf.glVao +
            ' tex=' + window.__tmnfPerf.glTex + ' (' + window.__tmnfPerf.glTexMB + 'MB)' +
            ' fbo=' + window.__tmnfPerf.glFbo +
            ' prog=' + window.__tmnfPerf.glProg + '/' + window.__tmnfPerf.glProgs +
            ' q=' + window.__tmnfPerf.glQuery +
            ' rb=' + window.__tmnfPerf.rbSyncPerFrame + 'sync/' + window.__tmnfPerf.rbSlicePerFrame + 'slice' +
            ' evict=' + window.__tmnfPerf.vaoEvict);
        }`,
  `        try {
          if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && window.__tmnfPerf &&
              (!window.__tmnfLastFpsLog || now - window.__tmnfLastFpsLog >= 1000)) {
            window.__tmnfLastFpsLog = now;
            if (!window.__tmnfTimelineStart) window.__tmnfTimelineStart = now;
            sessionAdd('fps',
              't=' + ((now - window.__tmnfTimelineStart) / 1000).toFixed(1) +
              ' fps=' + window.__tmnfPerf.fps +
              ' frame=' + window.__tmnfPerf.frameMs + 'ms' +
              ' callback=' + window.__tmnfPerf.callbackMs + 'ms' +
              ' outside=' + window.__tmnfPerf.outsideMs + 'ms' +
              ' draws=' + window.__tmnfPerf.drawsPerFrame +
              ' live vb=' + window.__tmnfPerf.glVB + ' ib=' + window.__tmnfPerf.glIB +
              ' vao=' + window.__tmnfPerf.glVao +
              ' tex=' + window.__tmnfPerf.glTex + ' (' + window.__tmnfPerf.glTexMB + 'MB)' +
              ' fbo=' + window.__tmnfPerf.glFbo +
              ' prog=' + window.__tmnfPerf.glProg + '/' + window.__tmnfPerf.glProgs +
              ' q=' + window.__tmnfPerf.glQuery +
              ' rb=' + window.__tmnfPerf.rbSyncPerFrame + 'sync/' + window.__tmnfPerf.rbSlicePerFrame + 'slice' +
              ' evict=' + window.__tmnfPerf.vaoEvict);
          }
        } catch {}`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: revert WebGL buffer pooling
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: revert vertex buffer pooling (direct create/delete again)',
  `    if (isNew) {
      vb.glBuf = this._acquireBuffer();
      this._glLive.vb++;
    }`,
  `    if (isNew) {
      vb.glBuf = gl.createBuffer();
      this._glLive.buf++;
      this._glLive.vb++;
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: revert index buffer pooling (direct create/delete again)',
  `    if (isNew) {
      ib.glBuf = this._acquireBuffer();
      this._glLive.ib++;
    }`,
  `    if (isNew) {
      ib.glBuf = gl.createBuffer();
      this._glLive.buf++;
      this._glLive.ib++;
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: delete buffers directly again',
  `    this._st.vlValid = false;
    this._releaseBuffer(glBuf);
    const iface = bufObj && bufObj._iface;`,
  `    this._st.vlValid = false;
    gl.deleteBuffer(glBuf);
    this._glLive.buf = Math.max(0, this._glLive.buf - 1);
    const iface = bufObj && bufObj._iface;`,
);

console.log(`[round21] web fixes applied to ${root}`);
