#!/usr/bin/env node
// Round 25 fixes, applied to the staged Web/ site after round 24.
//
// From the round 24 iPhone test and correction (issue #1 comments, 15:03 / 15:06):
//  - the three live switches changed nothing (queries, readback, VAO cache
//    are not the cause); heat is ruled out too: restarting the map brings
//    60 fps back at once, then it drops again ~20 s after map start, even
//    idle, with identical frames (same draws, vb/ib/vao/tex/prog/q, no new
//    resource, no GL error; only outside 7 -> 22 ms and callback 5.8 -> 9 ms).
//  - the shared log only had the tail (mid-race, no [mark] lines): keep the
//    first ~24 KB (launch + map start) while trimming, and append the
//    recent [mark] lines to the shared text so Share always has them.
//  - detect the drop (fps falls below 45 after being above 55) and dump the
//    full GL / fixed-function state in use (viewport, scissor, depth range,
//    polygon offset, blend/depth/cull/stencil, FBO, draw buffers, colour
//    mask, program/VAO, D3D9 states) together with the state sampled 1 s
//    earlier and the DIFF between them, so anything that flipped names the
//    cause.
//  - the [fps] timeline now logs the rAF delta, visibilityState and the
//    game clock; a [mark] phase line every second shows the game timer.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r25.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round25] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round25] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round25] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: keep the head + recent marks in Share, drop detection, timeline
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: keep the log head and the recent marks for Share',
  `    sessionLogState.lines.push(line);
    sessionLogState.chars += line.length + 1;
    window.__tmnfLogDirty = true;
    // Over the cap: drop the noisy [light]/[perf]/[vfs] lines first so the
    // useful [gl]/[tex]/[rb]/[shader]/[app] diagnostics stay in the log.
    const noisy = /^[0-9:.]+ \\[(light|perf|vfs)\\] /;
    while (sessionLogState.lines.length > sessionLogState.maxLines ||
           (sessionLogState.chars > sessionLogState.maxChars && sessionLogState.lines.length > 1)) {
      let idx = -1;
      for (let i = 0; i < sessionLogState.lines.length; i++) {
        if (noisy.test(sessionLogState.lines[i])) { idx = i; break; }
      }
      if (idx < 0) idx = 0;
      const removed = sessionLogState.lines.splice(idx, 1)[0];
      sessionLogState.chars -= removed.length + 1;
      window.__tmnfLogDirty = true;
    }`,
  `    sessionLogState.lines.push(line);
    sessionLogState.chars += line.length + 1;
    window.__tmnfLogDirty = true;
    if (cat === 'mark' && String(msg).indexOf('phase ') !== 0) {
      // Keep the recent one-shot marks separately so Share always has them,
      // even after the 160 KB cap has trimmed them out of the main text.
      window.__tmnfRecentMarks = window.__tmnfRecentMarks || [];
      window.__tmnfRecentMarks.push(line);
      if (window.__tmnfRecentMarks.length > 80) window.__tmnfRecentMarks.shift();
    }
    // Over the cap: keep the head (first ~24 KB: launch + map start), then
    // drop the noisy [light]/[perf]/[vfs] lines first and the oldest line
    // after the head, so Share has both the start of the run and the end.
    const noisy = /^[0-9:.]+ \\[(light|perf|vfs)\\] /;
    while (sessionLogState.lines.length > sessionLogState.maxLines ||
           (sessionLogState.chars > sessionLogState.maxChars && sessionLogState.lines.length > 1)) {
      let headEnd = 0, headAcc = 0;
      while (headEnd < sessionLogState.lines.length - 1 && headAcc < 24576) {
        headAcc += sessionLogState.lines[headEnd].length + 1;
        headEnd++;
      }
      let idx = -1;
      for (let i = headEnd; i < sessionLogState.lines.length; i++) {
        if (noisy.test(sessionLogState.lines[i])) { idx = i; break; }
      }
      if (idx < 0) idx = headEnd;
      if (idx >= sessionLogState.lines.length) idx = 0;
      const removed = sessionLogState.lines.splice(idx, 1)[0];
      sessionLogState.chars -= removed.length + 1;
      window.__tmnfLogDirty = true;
    }`,
);

replaceOnce(
  'main.js',
  'main: append the recent marks to the shared log text',
  `window.__tmnfLogGet = function () {
  // The Log panel polls this once a second: join the lines only when the
  // log changed, so reading the log is cheap while the game runs.
  if (window.__tmnfLogDirty !== false) {
    window.__tmnfLogText = sessionLogState.lines.join('\\n');
    window.__tmnfLogDirty = false;
  }
  return window.__tmnfLogText || '';
};`,
  `window.__tmnfLogGet = function () {
  // The Log panel polls this once a second: join the lines only when the
  // log changed, so reading the log is cheap while the game runs.
  if (window.__tmnfLogDirty !== false) {
    window.__tmnfLogText = sessionLogState.lines.join('\\n');
    window.__tmnfLogDirty = false;
  }
  let out = window.__tmnfLogText || '';
  const marks = window.__tmnfRecentMarks;
  if (marks && marks.length > 0) {
    out += '\\n--- recent marks (kept regardless of the cap) ---\\n' + marks.join('\\n');
  }
  return out;
};`,
);

replaceOnce(
  'main.js',
  'main: remember the last rAF delta',
  `      const rafDelta = now - lastRafNow;
      lastRafNow = now;`,
  `      const rafDelta = now - lastRafNow;
      lastRafNow = now;
      window.__tmnfLastRafDelta = rafDelta;`,
);

replaceOnce(
  'main.js',
  'main: one-shot GL state dump when the drop is detected',
  `          vaoEvict: vaoEvict,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };`,
  `          vaoEvict: vaoEvict,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };
        try {
          const ds = window.__tmnfDropState || (window.__tmnfDropState = { high: false, lastAt: 0 });
          const f = window.__tmnfPerf.fps;
          if (f >= 55) ds.high = true;
          const nowD = performance.now();
          if (ds.high && f > 0 && f < 45 && nowD - ds.lastAt > 10000 &&
              runtime.renderer && runtime.renderer._snapshotGlState) {
            ds.lastAt = nowD;
            const nowSnap = runtime.renderer._snapshotGlState();
            const prevSnap = window.__tmnfGlPrevState || '(none)';
            sessionAdd('gl', 'DROP detected fps=' + f + ' frame=' + window.__tmnfPerf.frameMs +
              'ms callback=' + window.__tmnfPerf.callbackMs + 'ms outside=' + window.__tmnfPerf.outsideMs + 'ms');
            sessionAdd('gl', 'state PREV ' + prevSnap);
            sessionAdd('gl', 'state NOW ' + nowSnap);
            const A = String(prevSnap).split(' '), B = String(nowSnap).split(' ');
            const diff = [];
            const nD = Math.max(A.length, B.length);
            for (let i = 0; i < nD; i++) {
              if (A[i] !== B[i]) diff.push((A[i] || '-') + ' -> ' + (B[i] || '-'));
            }
            sessionAdd('gl', 'state DIFF ' + (diff.length ? diff.join(' | ') : '(none)'));
            sessionAdd('gl', 'state ctx canvas=' + canvas.width + 'x' + canvas.height +
              ' dpr=' + (window.devicePixelRatio || 1) + ' vis=' + document.visibilityState +
              ' raf=' + (window.__tmnfLastRafDelta || 0) + 'ms');
          }
        } catch {}`,
);

replaceOnce(
  'main.js',
  'main: sample the GL state every second and mark the game clock phase',
  `            if (!window.__tmnfLogNextMark || sessionLogState.chars >= window.__tmnfLogNextMark) {
              window.__tmnfLogNextMark = sessionLogState.chars + 32768;
              sessionAdd('mark', 'log size=' + Math.round(sessionLogState.chars / 1024) +
                'KB lines=' + sessionLogState.lines.length);
            }
            sessionAdd('fps',`,
  `            if (!window.__tmnfLogNextMark || sessionLogState.chars >= window.__tmnfLogNextMark) {
              window.__tmnfLogNextMark = sessionLogState.chars + 32768;
              sessionAdd('mark', 'log size=' + Math.round(sessionLogState.chars / 1024) +
                'KB lines=' + sessionLogState.lines.length);
            }
            if (runtime.renderer && runtime.renderer._snapshotGlState) {
              window.__tmnfGlPrevState = runtime.renderer._snapshotGlState();
            }
            sessionAdd('mark', 'phase t=' + ((now - window.__tmnfTimelineStart) / 1000).toFixed(1) +
              ' gameMs=' + (runtime && runtime.nowMs ? Math.round(runtime.nowMs()) : 0) +
              ' fps=' + window.__tmnfPerf.fps);
            sessionAdd('fps',`,
);

replaceOnce(
  'main.js',
  'main: raf delta, visibility and game clock in the [fps] line',
  `              ' rb=' + window.__tmnfPerf.rbSyncPerFrame + 'sync/' + window.__tmnfPerf.rbSlicePerFrame + 'slice' +
              ' evict=' + window.__tmnfPerf.vaoEvict);`,
  `              ' rb=' + window.__tmnfPerf.rbSyncPerFrame + 'sync/' + window.__tmnfPerf.rbSlicePerFrame + 'slice' +
              ' evict=' + window.__tmnfPerf.vaoEvict +
              ' vis=' + document.visibilityState +
              ' raf=' + (window.__tmnfLastRafDelta || 0) + 'ms' +
              ' game=' + (runtime && runtime.nowMs ? Math.round(runtime.nowMs()) : 0));`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: full GL / fixed-function state snapshot
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: GL state snapshot for the drop detection',
  `  _noteDrawConfig(dev) {
    // Sample draw configurations on one frame in 15 so logging stays cheap`,
  `  _snapshotGlState() {
    const gl = this.gl;
    const st = this._st;
    const p = (k) => {
      try {
        const v = gl.getParameter(k);
        if (Array.isArray(v) || (v && typeof v.length === 'number' && typeof v !== 'string')) return Array.from(v).join(',');
        return v;
      } catch (e) { return '?'; }
    };
    const en = (k) => { try { return gl.isEnabled(k) ? 1 : 0; } catch (e) { return '?'; } };
    const has = (k) => { try { return gl.getParameter(k) ? 1 : 0; } catch (e) { return '?'; } };
    const parts = [];
    parts.push('vp=' + p(gl.VIEWPORT));
    parts.push('db=' + gl.drawingBufferWidth + 'x' + gl.drawingBufferHeight);
    parts.push('sc=' + p(gl.SCISSOR_BOX) + '/' + en(gl.SCISSOR_TEST));
    parts.push('dr=' + p(gl.DEPTH_RANGE));
    parts.push('dt=' + en(gl.DEPTH_TEST) + ' dw=' + p(gl.DEPTH_WRITEMASK) + ' df=' + p(gl.DEPTH_FUNC));
    parts.push('po=' + en(gl.POLYGON_OFFSET_FILL) + ':' + p(gl.POLYGON_OFFSET_FACTOR) + ':' + p(gl.POLYGON_OFFSET_UNITS));
    parts.push('bl=' + en(gl.BLEND) + ' ce=' + p(gl.BLEND_EQUATION_RGB) + '/' + p(gl.BLEND_EQUATION_ALPHA) +
      ' s=' + p(gl.BLEND_SRC_RGB) + ':' + p(gl.BLEND_SRC_ALPHA) +
      ' d=' + p(gl.BLEND_DST_RGB) + ':' + p(gl.BLEND_DST_ALPHA));
    parts.push('cu=' + en(gl.CULL_FACE) + ':' + p(gl.CULL_FACE_MODE) + '/' + p(gl.FRONT_FACE));
    parts.push('st=' + en(gl.STENCIL_TEST) + ' f=' + p(gl.STENCIL_FUNC) + ' r=' + p(gl.STENCIL_REF) +
      ' m=' + p(gl.STENCIL_VALUE_MASK) + '/' + p(gl.STENCIL_WRITEMASK));
    parts.push('cm=' + p(gl.COLOR_WRITEMASK));
    parts.push('fbo=' + has(gl.FRAMEBUFFER_BINDING) + ' rfb=' + has(gl.READ_FRAMEBUFFER_BINDING));
    parts.push('prog=' + has(gl.CURRENT_PROGRAM) + ' vao=' + has(gl.VERTEX_ARRAY_BINDING));
    parts.push('at=' + p(gl.ACTIVE_TEXTURE));
    try {
      const dbufs = gl.getParameter(gl.DRAW_BUFFERS);
      parts.push('dbufs=' + (dbufs ? dbufs.length : 0));
    } catch (e) {}
    const dev = this.runtime && this.runtime.d3d9 ? this.runtime.d3d9.device : null;
    const rs = dev ? dev.renderStates : null;
    if (rs) {
      parts.push('d3d:light=' + (rs[137] ? 1 : 0) + ',cv=' + (rs[141] ? 1 : 0) + ',zen=' + (rs[7] ? 1 : 0) +
        ',zw=' + (rs[14] ? 1 : 0) + ',cull=' + (rs[22] || 3) + ',bl=' + (rs[27] ? 1 : 0) +
        ',src=' + (rs[19] || 2) + '/' + (rs[20] || 1) + ',sc=' + (rs[174] ? 1 : 0) + ',st=' + (rs[52] ? 1 : 0) +
        ',sr=' + (rs[175] >>> 0) + ',db=' + (rs[195] >>> 0));
    }
    parts.push('cache:fbo=' + (st.fbo ? 1 : 0) + ',back=' + (st.fboIsBack ? 1 : 0) +
      ',rtBack=' + (st.curRt && st.curRt.isBackbuffer ? 1 : 0) +
      ',rhw=' + (st.curRhw ? 1 : 0) + ',bgra=' + st.curBgraMask +
      ',shader=' + (st.curRec ? 1 : 0) + ',vao=' + has(gl.VERTEX_ARRAY_BINDING));
    return parts.join(' ');
  }

  _noteDrawConfig(dev) {
    // Sample draw configurations on one frame in 15 so logging stays cheap`,
);

console.log(`[round25] web fixes applied to ${root}`);
