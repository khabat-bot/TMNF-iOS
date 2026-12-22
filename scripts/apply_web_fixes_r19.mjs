#!/usr/bin/env node
// Round 19 fixes, applied to the staged Web/ site after round 18.
//
// From the round 18 iPhone test with Log on (issue #1 comment, 13:28):
//  - fps is 60 with Log on and drops 17-25 s into a fresh run: add a
//    once-per-second [fps] timeline with the callback/outside split, draws,
//    live vb/ib/vao/tex/texMB/fbo/prog/q, readback syncs and VAO evictions
//    so the exact second of the drop shows what changed.
//  - every run start re-allocates ~50 VB + ~50 IB and nothing logged a
//    free: split the live buffer count into vb and ib, log every buffer
//    free with the live counts, count VAO evictions (evict=) and log a
//    readback cache clear.
//  - the game's own [Debug] console output floods the log at run start:
//    keep the first 20 lines of a burst and drop the rest with a summary.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r19.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round19] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round19] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round19] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: [fps] timeline, vb/ib + eviction counts, Debug burst cap
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: restart the [fps] timeline when logging is turned on',
  `  if (sessionLogState.on) {
    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
    if (globalThis.__tmnfGlInfo) sessionAdd('gl', globalThis.__tmnfGlInfo);
  }
  return sessionLogState.on;`,
  `  if (sessionLogState.on) {
    window.__tmnfTimelineStart = 0;
    window.__tmnfLastFpsLog = 0;
    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
    if (globalThis.__tmnfGlInfo) sessionAdd('gl', globalThis.__tmnfGlInfo);
  }
  return sessionLogState.on;`,
);

replaceOnce(
  'main.js',
  'main: cap game console bursts in the session log',
  `function appendLog(msg) {
  console.log(msg);
  try {
    if (!window.__tmnfLog) window.__tmnfLog = [];
    window.__tmnfLog.push(String(msg));
    if (window.__tmnfLog.length > 200) window.__tmnfLog.splice(0, window.__tmnfLog.length - 200);
  } catch {}
  sessionAdd('log', msg);
}`,
  `function appendLog(msg) {
  console.log(msg);
  try {
    if (!window.__tmnfLog) window.__tmnfLog = [];
    window.__tmnfLog.push(String(msg));
    if (window.__tmnfLog.length > 200) window.__tmnfLog.splice(0, window.__tmnfLog.length - 200);
  } catch {}
  // The game's [Debug] console bursts (cell map dumps at run start): keep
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
);

replaceOnce(
  'main.js',
  'main: accumulator for VAO evictions',
  `    let lastCanvasDims = '';
    let lastFmtSummary = '';
    let perfCbMs = 0;`,
  `    let lastCanvasDims = '';
    let lastFmtSummary = '';
    let lastVaoEvict = 0;
    let perfCbMs = 0;`,
);

replaceOnce(
  'main.js',
  'main: VAO eviction delta and vb/ib live counts',
  `        const rbSliceFrame = rbPerFrame(rbSlices);
        const rr = runtime.renderer || null;`,
  `        const rbSliceFrame = rbPerFrame(rbSlices);
        const rr = runtime.renderer || null;
        const vaoEvict = rs ? (rs.vaoEvictions || 0) - lastVaoEvict : 0;
        lastVaoEvict = rs ? (rs.vaoEvictions || 0) : 0;`,
);

replaceOnce(
  'main.js',
  'main: live VB and IB counts',
  `        const liveBuf = glLive ? glLive.buf : 0;`,
  `        const liveBuf = glLive ? glLive.buf : 0;
        const liveVB = glLive ? (glLive.vb || 0) : 0;
        const liveIB = glLive ? (glLive.ib || 0) : 0;`,
);

replaceOnce(
  'main.js',
  'main: expose vb/ib and eviction counts in the perf object',
  `          glBuf: liveBuf,
          glVao: liveVao,
          glProg: liveProg,
          glProgs: liveProgs,
          glFbo: liveFbo,
          glQuery: liveQuery,`,
  `          glBuf: liveBuf,
          glVB: liveVB,
          glIB: liveIB,
          glVao: liveVao,
          glProg: liveProg,
          glProgs: liveProgs,
          glFbo: liveFbo,
          glQuery: liveQuery,
          vaoEvict: vaoEvict,`,
);

replaceOnce(
  'main.js',
  'main: once-per-second [fps] timeline with live counts',
  `        const dimsNow = canvas.width + 'x' + canvas.height;`,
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
        }
        const dimsNow = canvas.width + 'x' + canvas.height;`,
);

replaceOnce(
  'main.js',
  'main: vb/ib and evictions in the perf log',
  `          ' live tex=' + window.__tmnfPerf.glTex + ' (' + window.__tmnfPerf.glTexMB + 'MB)' +
          ' buf=' + window.__tmnfPerf.glBuf + ' vao=' + window.__tmnfPerf.glVao +`,
  `          ' live tex=' + window.__tmnfPerf.glTex + ' (' + window.__tmnfPerf.glTexMB + 'MB)' +
          ' buf=' + window.__tmnfPerf.glBuf + ' (vb=' + window.__tmnfPerf.glVB + ' ib=' + window.__tmnfPerf.glIB + ')' +
          ' vao=' + window.__tmnfPerf.glVao + ' evict=' + window.__tmnfPerf.vaoEvict +`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: vb/ib live counters, free logs, evictions
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: separate live VB and IB counters',
  `    this._glLive = { tex: 2, texBytes: 28, buf: 2, prog: 0, query: 0 };`,
  `    this._glLive = { tex: 2, texBytes: 28, buf: 2, vb: 1, ib: 1, prog: 0, query: 0 };`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count live vertex buffers',
  `    if (isNew) {
      vb.glBuf = gl.createBuffer();
      this._glLive.buf++;
    }`,
  `    if (isNew) {
      vb.glBuf = gl.createBuffer();
      this._glLive.buf++;
      this._glLive.vb++;
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count live index buffers',
  `    if (isNew) {
      ib.glBuf = gl.createBuffer();
      this._glLive.buf++;
    }`,
  `    if (isNew) {
      ib.glBuf = gl.createBuffer();
      this._glLive.buf++;
      this._glLive.ib++;
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log buffer frees with the live vb/ib counts',
  `    this._st.vlValid = false;
    gl.deleteBuffer(glBuf);
    this._glLive.buf = Math.max(0, this._glLive.buf - 1);
  }`,
  `    this._st.vlValid = false;
    gl.deleteBuffer(glBuf);
    this._glLive.buf = Math.max(0, this._glLive.buf - 1);
    const iface = bufObj && bufObj._iface;
    if (iface === 'IDirect3DIndexBuffer9') {
      this._glLive.ib = Math.max(0, (this._glLive.ib || 0) - 1);
    } else if (iface === 'IDirect3DVertexBuffer9') {
      this._glLive.vb = Math.max(0, (this._glLive.vb || 0) - 1);
    }
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', (iface === 'IDirect3DIndexBuffer9' ? 'ib free ' : 'vb free ') +
        (bufObj && bufObj.length !== undefined ? bufObj.length : '?') +
        ' live vb=' + this._glLive.vb + ' ib=' + this._glLive.ib);
    }
  }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count VAO evictions',
  `  _destroyVaoEntry(entry) {
    const gl = this.gl;
    if (this._st.curVao === entry.vao) {`,
  `  _destroyVaoEntry(entry) {
    const gl = this.gl;
    this.stats.vaoEvictions = (this.stats.vaoEvictions || 0) + 1;
    if (this._st.curVao === entry.vao) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log a readback cache clear',
  `    if (this._readbackCache.size > 48) this._readbackCache.clear();`,
  `    if (this._readbackCache.size > 48) {
      this._readbackCache.clear();
      if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('gl', 'readback cache clear');
    }`,
);

console.log(`[round19] web fixes applied to ${root}`);
