#!/usr/bin/env node
// Round 26 fixes, applied to the staged Web/ site after round 25.
//
// From the round 25 iPhone test (issue #1 comment, 15:21):
//  - the drop was caught with all GL/D3D9 state DIFFs `(none)`: state is not
//    the cause, and the cost is in WebKit's GPU process doing the same work.
//  - `[gl] error 0x500 at present (sampled)` once a second and
//    `[tex] S3TC gl error 0x500`: round 25's snapshot called
//    gl.getParameter(gl.DRAW_BUFFERS) — WebGL2 has no DRAW_BUFFERS
//    getParameter enum (only MAX_DRAW_BUFFERS and DRAW_BUFFER0..15), so the
//    undefined enum raised INVALID_ENUM every second. Query
//    MAX_DRAW_BUFFERS and DRAW_BUFFER0 + i instead and guard unknown enums.
//  - log a gl.finish() probe once a second (plus a GPU timer query when
//    EXT_disjoint_timer_query_webgl2 exists) to tell if the GPU really
//    takes 17 ms or WebKit is delaying; log the rAF timestamp vs
//    performance.now(), and the perf/wall clock drift.
//  - log the canvas CSS size, its transformed/filtered/will-change
//    ancestors and the DOM elements above it (a compositing layer change
//    after ~20 s), PREV and NOW, in the drop dump.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r26.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round26] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round26] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round26] ${label}`);
}

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: fix the 0x500 enums, add GPU timing
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: guard unknown getParameter enums and use MAX_DRAW_BUFFERS',
  `    const p = (k) => {
      try {
        const v = gl.getParameter(k);
        if (Array.isArray(v) || (v && typeof v.length === 'number' && typeof v !== 'string')) return Array.from(v).join(',');
        return v;
      } catch (e) { return '?'; }
    };
    const en = (k) => { try { return gl.isEnabled(k) ? 1 : 0; } catch (e) { return '?'; } };
    const has = (k) => { try { return gl.getParameter(k) ? 1 : 0; } catch (e) { return '?'; } };`,
  `    const p = (k) => {
      // Never call getParameter with an undefined enum: it raises
      // INVALID_ENUM (0x500).
      if (k === undefined || k === null) return '?';
      try {
        const v = gl.getParameter(k);
        if (Array.isArray(v) || (v && typeof v.length === 'number' && typeof v !== 'string')) return Array.from(v).join(',');
        return v;
      } catch (e) { return '?'; }
    };
    const en = (k) => {
      if (k === undefined || k === null) return '?';
      try { return gl.isEnabled(k) ? 1 : 0; } catch (e) { return '?'; }
    };
    const has = (k) => {
      if (k === undefined || k === null) return '?';
      try { return gl.getParameter(k) ? 1 : 0; } catch (e) { return '?'; }
    };`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: read draw buffers with DRAW_BUFFER0 + i (no DRAW_BUFFERS enum)',
  `    parts.push('fbo=' + has(gl.FRAMEBUFFER_BINDING) + ' rfb=' + has(gl.READ_FRAMEBUFFER_BINDING));
    parts.push('prog=' + has(gl.CURRENT_PROGRAM) + ' vao=' + has(gl.VERTEX_ARRAY_BINDING));
    parts.push('at=' + p(gl.ACTIVE_TEXTURE));
    try {
      const dbufs = gl.getParameter(gl.DRAW_BUFFERS);
      parts.push('dbufs=' + (dbufs ? dbufs.length : 0));
    } catch (e) {}`,
  `    parts.push('fbo=' + has(gl.DRAW_FRAMEBUFFER_BINDING) + ' rfb=' + has(gl.READ_FRAMEBUFFER_BINDING));
    parts.push('prog=' + has(gl.CURRENT_PROGRAM) + ' vao=' + has(gl.VERTEX_ARRAY_BINDING));
    parts.push('at=' + p(gl.ACTIVE_TEXTURE));
    // WebGL2 has no DRAW_BUFFERS getParameter enum (gl.DRAW_BUFFERS is
    // undefined and raises INVALID_ENUM): use MAX_DRAW_BUFFERS and
    // DRAW_BUFFER0 + i.
    try {
      const maxDb = gl.getParameter(gl.MAX_DRAW_BUFFERS) || 1;
      const curDb = [];
      for (let i = 0; i < 4 && i < maxDb; i++) curDb.push(p(gl.DRAW_BUFFER0 + i));
      parts.push('dbufs=' + curDb.join(',') + '/' + maxDb);
    } catch (e) {}`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: GPU timer query extension (EXT_disjoint_timer_query_webgl2)',
  `    this._glLive = { tex: 2, texBytes: 28, buf: 2, vb: 1, ib: 1, prog: 0, query: 0 };
    this._bufPool = [];`,
  `    this._glLive = { tex: 2, texBytes: 28, buf: 2, vb: 1, ib: 1, prog: 0, query: 0 };
    this._bufPool = [];
    try { this._gpuTimerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2'); } catch (e) { this._gpuTimerExt = null; }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: end the GPU timer query at the start of Present',
  `    const gl = this.gl;
    const tPresent = performance.now();
    const st = this._st;
    if (this.backFbo) {`,
  `    const gl = this.gl;
    if (this._gpuTimerExt && this._gpuQCur) {
      try {
        gl.endQuery(this._gpuTimerExt.TIME_ELAPSED_EXT);
        this._gpuQDone = this._gpuQCur;
      } catch (e) { this._gpuTimerExt = null; }
      this._gpuQCur = null;
    }
    const tPresent = performance.now();
    const st = this._st;
    if (this.backFbo) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: read the GPU timer result and start the next query at Present',
  `      // Kick Metal/ANGLE command buffer submission immediately (non-blocking) for lower GPU present latency
      const tFlush = performance.now();
      gl.flush();`,
  `      if (this._gpuTimerExt) {
        try {
          const ext = this._gpuTimerExt;
          if (this._gpuQDone) {
            const q = this._gpuQDone;
            this._gpuQDone = null;
            try {
              if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
                const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
                if (!disjoint) {
                  const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
                  this.stats.gpuMs = Math.round((ns / 1e6) * 100) / 100;
                }
              }
            } catch (e2) {}
            gl.deleteQuery(q);
          }
          const q2 = gl.createQuery();
          gl.beginQuery(ext.TIME_ELAPSED_EXT, q2);
          this._gpuQCur = q2;
        } catch (e) { this._gpuTimerExt = null; }
      }
      // Kick Metal/ANGLE command buffer submission immediately (non-blocking) for lower GPU present latency
      const tFlush = performance.now();
      gl.flush();`,
);

// ---------------------------------------------------------------------------
// main.js: canvas / compositing context info, finish + GPU probe, clock checks
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: canvas CSS size, compositing ancestors and elements above it',
  `  return window.__tmnfFlags;
};
(function () {`,
  `  return window.__tmnfFlags;
};
window.__tmnfCtxInfo = function () {
  try {
    const c = canvas;
    const r = c.getBoundingClientRect();
    const cs = getComputedStyle(c);
    const parts = [];
    parts.push('canvas=' + c.width + 'x' + c.height);
    parts.push('css=' + Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    parts.push('dpr=' + (window.devicePixelRatio || 1));
    parts.push('op=' + cs.opacity + ' vis=' + cs.visibility + ' tr=' + cs.transform + ' flt=' + cs.filter +
      ' wc=' + cs.willChange + ' blend=' + (cs.mixBlendMode || 'normal') + ' z=' + cs.zIndex + ' pos=' + cs.position +
      ' bf=' + (cs.backdropFilter || cs.webkitBackdropFilter || 'none') + ' iso=' + cs.isolation);
    const anc = [];
    let p = c.parentElement, depth = 0;
    while (p && depth < 8) {
      try {
        const ps = getComputedStyle(p);
        const odd = [];
        if (ps.transform && ps.transform !== 'none') odd.push('tr=' + ps.transform);
        if (ps.filter && ps.filter !== 'none') odd.push('flt=' + ps.filter);
        if (ps.opacity !== '1') odd.push('op=' + ps.opacity);
        if (ps.willChange && ps.willChange !== 'auto') odd.push('wc=' + ps.willChange);
        if (ps.perspective && ps.perspective !== 'none') odd.push('persp=' + ps.perspective);
        if (ps.overflow && ps.overflow !== 'visible') odd.push('ov=' + ps.overflow);
        if (ps.isolation && ps.isolation !== 'auto') odd.push('iso=' + ps.isolation);
        if (ps.mixBlendMode && ps.mixBlendMode !== 'normal') odd.push('mix=' + ps.mixBlendMode);
        if (odd.length) anc.push((p.id ? '#' + p.id : p.tagName.toLowerCase()) + '{' + odd.join(',') + '}');
      } catch (e1) {}
      p = p.parentElement; depth++;
    }
    parts.push('anc=' + (anc.length ? anc.join('>') : 'none'));
    try {
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const els = document.elementsFromPoint(cx, cy) || [];
      const above = [];
      for (const el of els) {
        if (el === c) break;
        above.push((el.id ? '#' + el.id : el.tagName.toLowerCase()) +
          (el.className && typeof el.className === 'string' && el.className ? '.' + el.className.split(/\\s+/)[0] : ''));
      }
      parts.push('above=' + above.length + (above.length ? ':' + above.slice(0, 4).join(',') : ''));
    } catch (e2) {}
    parts.push('dom=' + document.getElementsByTagName('*').length);
    return parts.join(' ');
  } catch (e) { return 'ctx ?'; }
};
(function () {`,
);

replaceOnce(
  'main.js',
  'main: log the canvas / compositing context when logging turns on',
  `    window.__tmnfTimelineStart = 0;
    window.__tmnfLastFpsLog = 0;
    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
    if (globalThis.__tmnfGlInfo) sessionAdd('gl', globalThis.__tmnfGlInfo);
  }
  return sessionLogState.on;`,
  `    window.__tmnfTimelineStart = 0;
    window.__tmnfLastFpsLog = 0;
    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
    if (globalThis.__tmnfGlInfo) sessionAdd('gl', globalThis.__tmnfGlInfo);
    if (window.__tmnfCtxInfo) sessionAdd('gl', 'ctx ' + window.__tmnfCtxInfo());
  }
  return sessionLogState.on;`,
);

replaceOnce(
  'main.js',
  'main: expose the GPU timer result in the perf object',
  `          shaderMs: shaderMs,
          texMs: texMs,
          lightCalls: lightCalls,`,
  `          shaderMs: shaderMs,
          texMs: texMs,
          gpuMs: (rs && rs.gpuMs) || 0,
          lightCalls: lightCalls,`,
);

replaceOnce(
  'main.js',
  'main: rAF timestamp vs performance.now delta',
  `      const rafDelta = now - lastRafNow;
      lastRafNow = now;
      window.__tmnfLastRafDelta = rafDelta;`,
  `      const rafDelta = now - lastRafNow;
      lastRafNow = now;
      window.__tmnfLastRafDelta = rafDelta;
      window.__tmnfLastRafPerfDelta = Math.round((performance.now() - now) * 100) / 100;`,
);

replaceOnce(
  'main.js',
  'main: ctx PREV/NOW and GPU finish probe in the drop dump',
  `            sessionAdd('gl', 'state ctx canvas=' + canvas.width + 'x' + canvas.height +
              ' dpr=' + (window.devicePixelRatio || 1) + ' vis=' + document.visibilityState +
              ' raf=' + (window.__tmnfLastRafDelta || 0) + 'ms');`,
  `            const ctxNow = window.__tmnfCtxInfo ? window.__tmnfCtxInfo() : '?';
            sessionAdd('gl', 'state ctx PREV ' + (window.__tmnfPrevCtx || '(none)'));
            sessionAdd('gl', 'state ctx NOW ' + ctxNow +
              ' vis=' + document.visibilityState +
              ' raf=' + (window.__tmnfLastRafDelta || 0) + 'ms' +
              ' rafPerf=' + (window.__tmnfLastRafPerfDelta || 0) + 'ms' +
              ' finish=' + (window.__tmnfFinishMs !== undefined ? window.__tmnfFinishMs : '?') + 'ms' +
              ' gpu=' + (rs && rs.gpuMs !== undefined ? rs.gpuMs : '?') + 'ms' +
              ' drift=' + (window.__tmnfDriftMs || 0) + 'ms');
            const ctxKeys = ['canvas', 'css', 'op', 'tr', 'flt', 'wc', 'blend', 'z', 'pos', 'bf', 'iso', 'anc', 'above', 'dom', 'vis'];
            const cA = String(window.__tmnfPrevCtx || '').split(' '), cB = String(ctxNow + ' vis=' + document.visibilityState).split(' ');
            const cDiff = [];
            for (let i = 0; i < Math.max(cA.length, cB.length); i++) {
              const ta = cA[i] || '-', tb = cB[i] || '-';
              if (ta !== tb) {
                for (const ck of ctxKeys) {
                  if (ta.indexOf(ck + '=') === 0 || tb.indexOf(ck + '=') === 0) { cDiff.push(ta + ' -> ' + tb); break; }
                }
              }
            }
            sessionAdd('gl', 'state ctx DIFF ' + (cDiff.length ? cDiff.join(' | ') : '(none)'));`,
);

replaceOnce(
  'main.js',
  'main: ctx sample, gl.finish probe and clock drift each second',
  `            if (runtime.renderer && runtime.renderer._snapshotGlState) {
              window.__tmnfGlPrevState = runtime.renderer._snapshotGlState();
            }
            sessionAdd('mark', 'phase t=' + ((now - window.__tmnfTimelineStart) / 1000).toFixed(1) +
              ' gameMs=' + (runtime && runtime.nowMs ? Math.round(runtime.nowMs()) : 0) +
              ' fps=' + window.__tmnfPerf.fps);
            sessionAdd('fps',`,
  `            if (runtime.renderer && runtime.renderer._snapshotGlState) {
              window.__tmnfGlPrevState = runtime.renderer._snapshotGlState();
            }
            if (window.__tmnfCtxInfo) window.__tmnfPrevCtx = window.__tmnfCtxInfo();
            let __finishMs = -1;
            try {
              if (runtime && runtime.renderer && runtime.renderer.gl) {
                const glF = runtime.renderer.gl;
                const tf = performance.now();
                glF.finish();
                __finishMs = Math.round((performance.now() - tf) * 10) / 10;
              }
            } catch (eF) {}
            window.__tmnfFinishMs = __finishMs;
            const perfNowMs = performance.now();
            const wallNowMs = Date.now();
            if (!window.__tmnfClockBase) window.__tmnfClockBase = { perf: perfNowMs, wall: wallNowMs };
            window.__tmnfDriftMs = Math.round((wallNowMs - window.__tmnfClockBase.wall) - (perfNowMs - window.__tmnfClockBase.perf));
            sessionAdd('mark', 'phase t=' + ((now - window.__tmnfTimelineStart) / 1000).toFixed(1) +
              ' gameMs=' + (runtime && runtime.nowMs ? Math.round(runtime.nowMs()) : 0) +
              ' fps=' + window.__tmnfPerf.fps);
            sessionAdd('fps',`,
);

replaceOnce(
  'main.js',
  'main: finish, GPU, rafPerf and drift in the [fps] line',
  `              ' vis=' + document.visibilityState +
              ' raf=' + (window.__tmnfLastRafDelta || 0) + 'ms' +
              ' game=' + (runtime && runtime.nowMs ? Math.round(runtime.nowMs()) : 0));`,
  `              ' vis=' + document.visibilityState +
              ' raf=' + (window.__tmnfLastRafDelta || 0) + 'ms' +
              ' rafPerf=' + (window.__tmnfLastRafPerfDelta || 0) + 'ms' +
              ' game=' + (runtime && runtime.nowMs ? Math.round(runtime.nowMs()) : 0) +
              ' finish=' + (window.__tmnfFinishMs !== undefined ? window.__tmnfFinishMs : '?') + 'ms' +
              ' gpu=' + (window.__tmnfPerf && window.__tmnfPerf.gpuMs !== undefined ? window.__tmnfPerf.gpuMs : '?') + 'ms' +
              ' drift=' + (window.__tmnfDriftMs || 0) + 'ms');`,
);

console.log(`[round26] web fixes applied to ${root}`);
