#!/usr/bin/env node
// Round 10 fixes, applied to the staged Web/ site after round 9.
//
// From the iPhone test of 02f88c0 (issue #1 comment, 11:36):
//  - fps 31.1, rAF 31 Hz, game step 10 ms, 587 draws/frame, readbacks 16
//  - the 16 readbacks per frame are GPU syncs; coalesce them per frame/rect
//  - missing-texture info must show even when the name is unknown, and the
//    session log toggle (off by default) records startup, texture, VFS, audio,
//    shader, app events and the frame profile for the log panel.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r10.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round10] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round10] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round10] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: session log (off by default) + readback sync counter
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: session log store and console-free ring',
  `function appendLog(msg) {
  console.log(msg);
  try {
    if (!window.__tmnfLog) window.__tmnfLog = [];
    window.__tmnfLog.push(String(msg));
    if (window.__tmnfLog.length > 200) window.__tmnfLog.splice(0, window.__tmnfLog.length - 200);
  } catch {}
}`,
  `const sessionLogState = { on: false, lines: [], chars: 0, maxChars: 160000, maxLines: 4000 };
function sessionAdd(cat, msg) {
  if (!sessionLogState.on) return;
  try {
    const line = new Date().toISOString().slice(11, 23) + ' [' + cat + '] ' + String(msg);
    sessionLogState.lines.push(line);
    sessionLogState.chars += line.length + 1;
    while (sessionLogState.lines.length > sessionLogState.maxLines ||
           (sessionLogState.chars > sessionLogState.maxChars && sessionLogState.lines.length > 1)) {
      const removed = sessionLogState.lines.shift();
      sessionLogState.chars -= removed.length + 1;
    }
  } catch {}
}
// Session log toggle (off by default) used by the native Log panel.
window.__tmnfLogSet = function (on) {
  sessionLogState.on = !!on;
  sessionAdd('log', sessionLogState.on ? 'session log on' : 'session log off');
  return sessionLogState.on;
};
window.__tmnfLogGet = function () { return sessionLogState.lines.join('\\n'); };
window.__tmnfLogClear = function () { sessionLogState.lines = []; sessionLogState.chars = 0; return true; };
window.__tmnfLogEvent = function (cat, msg) { sessionAdd(cat, msg); };

function appendLog(msg) {
  console.log(msg);
  try {
    if (!window.__tmnfLog) window.__tmnfLog = [];
    window.__tmnfLog.push(String(msg));
    if (window.__tmnfLog.length > 200) window.__tmnfLog.splice(0, window.__tmnfLog.length - 200);
  } catch {}
  sessionAdd('log', msg);
}`,
);

replaceOnce(
  'main.js',
  'main: log every VFS texture open when the session log is on',
  `    vfs.onFileOpen = (p, found) => {
      if (found || !/\\.(dds|tga|bmp|jpg|jpeg|png)$/i.test(p)) return;
      const d = window.__tmnfDiag;`,
  `    vfs.onFileOpen = (p, found) => {
      if (found) { sessionAdd('vfs', 'open ' + p); return; }
      sessionAdd('vfs', 'missing ' + p);
      if (!/\\.(dds|tga|bmp|jpg|jpeg|png)$/i.test(p)) return;
      const d = window.__tmnfDiag;`,
);

replaceOnce(
  'main.js',
  'main: track readback GPU syncs per interval',
  `    let lastVaos = 0;
    let lastProgSwitches = 0;`,
  `    let lastVaos = 0;
    let lastProgSwitches = 0;
    let lastReadbackSyncs = 0;`,
);

replaceOnce(
  'main.js',
  'main: compute readback GPU sync delta',
  `        const readbacks = rs ? rs.readbacks - lastReadbacks : 0;
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;`,
  `        const readbacks = rs ? rs.readbacks - lastReadbacks : 0;
        const readbackSyncs = rs ? (rs.readbackSyncs || 0) - lastReadbackSyncs : 0;
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;`,
);

replaceOnce(
  'main.js',
  'main: remember the readback sync count',
  `        lastReadbacks = rs ? rs.readbacks : 0;
        lastVaos = rs ? rs.vaosCreated : 0;`,
  `        lastReadbacks = rs ? rs.readbacks : 0;
        lastReadbackSyncs = rs ? (rs.readbackSyncs || 0) : 0;
        lastVaos = rs ? rs.vaosCreated : 0;`,
);

replaceOnce(
  'main.js',
  'main: expose readbackSyncs in the perf object',
  `          texUploads: texUploads,
          readbacks: readbacks,
          vaosNew: vaosNew,`,
  `          texUploads: texUploads,
          readbacks: readbacks,
          readbackSyncs: readbackSyncs,
          vaosNew: vaosNew,`,
);

replaceOnce(
  'main.js',
  'main: record the frame profile in the session log',
  `        perfTicks = 0;
        perfStepMs = 0;`,
  `        sessionAdd('perf',
          'fps=' + window.__tmnfPerf.fps +
          ' raf=' + window.__tmnfPerf.rafFps + 'Hz' +
          ' step=' + window.__tmnfPerf.stepMs + 'ms' +
          ' present=' + window.__tmnfPerf.presentMs + 'ms' +
          ' draws=' + window.__tmnfPerf.drawsPerFrame +
          ' uploads=' + window.__tmnfPerf.texUploads +
          ' readbacks=' + window.__tmnfPerf.readbacks + '/' + window.__tmnfPerf.readbackSyncs + ' sync' +
          ' vaos=' + window.__tmnfPerf.vaosNew +
          ' progs=' + window.__tmnfPerf.progSwitches);
        perfTicks = 0;
        perfStepMs = 0;`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: coalesce readbacks per frame/epoch
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count GPU readback syncs',
  `      texUploads: 0, readbacks: 0, vaosCreated: 0, progSwitches: 0, presentMs: 0,`,
  `      texUploads: 0, readbacks: 0, readbackSyncs: 0, vaosCreated: 0, progSwitches: 0, presentMs: 0,`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: cache readbacks for the same render target and epoch',
  `  readRenderTargetPixels(surfPtr, rect) {
    const gl = this.gl;
    this.stats.readbacks++;
    const com = this.runtime.com;
    const surf = surfPtr ? com.get(surfPtr) : null;`,
  `  readRenderTargetPixels(surfPtr, rect) {
    this.stats.readbacks++;
    if (this._rtEpoch === undefined) this._rtEpoch = 0;
    if (!this._readbackCache) this._readbackCache = new Map();
    const com = this.runtime.com;
    const surf = surfPtr ? com.get(surfPtr) : null;
    // The game reads the same render target several times per frame (flare
    // occlusion checks): read the full surface once per epoch and serve the
    // later locks from the CPU copy, so there is one GPU sync, not 16.
    const hit = this._readbackCache.get(surfPtr);
    if (hit && hit.epoch === this._rtEpoch) return this._sliceReadback(hit, rect);
    const full = !!(surf && surf.width && surf.height &&
      (surf.width | 0) * (surf.height | 0) <= 1048576);
    const res = this._readRenderTargetPixelsGL(surfPtr, full ? null : rect, surf);
    if (!res) return null;
    if (full && res.rect === null) {
      this._readbackCache.set(surfPtr, {
        epoch: this._rtEpoch, width: res.width, height: res.height,
        isDepth: res.isDepth, data: res.data,
      });
    }
    return this._sliceReadback({
      epoch: this._rtEpoch, width: res.width, height: res.height,
      isDepth: res.isDepth, data: res.data,
    }, rect, res);
  }

  _sliceReadback(shot, rect, direct = null) {
    const w = shot.width, h = shot.height;
    if (!rect) {
      if (direct && direct.rect === null && direct.width === w && direct.height === h) return direct;
      return { width: w, height: h, isDepth: shot.isDepth, data: shot.data, rect: null };
    }
    const rl = Math.max(0, Math.min(w, rect.l | 0));
    const rt = Math.max(0, Math.min(h, rect.t | 0));
    const rr = Math.max(rl, Math.min(w, rect.r | 0));
    const rb = Math.max(rt, Math.min(h, rect.b | 0));
    if (rr <= rl || rb <= rt) {
      if (direct) return direct;
      return { width: 0, height: 0, isDepth: shot.isDepth, data: new Uint8Array(0), rect: null };
    }
    if (direct && direct.rect && direct.rect.l === rl && direct.rect.t === rt &&
        direct.width === rr - rl && direct.height === rb - rt) return direct;
    const rw = rr - rl, rh = rb - rt;
    const out = new Uint8Array(rw * rh * 4);
    for (let y = 0; y < rh; y++) {
      const src = ((rt + y) * w + rl) * 4;
      out.set(shot.data.subarray(src, src + rw * 4), y * rw * 4);
    }
    return { width: rw, height: rh, isDepth: shot.isDepth, data: out, rect: { l: rl, t: rt, r: rr, b: rb } };
  }

  _readRenderTargetPixelsGL(surfPtr, rect, surfOverride = undefined) {
    const gl = this.gl;
    const com = this.runtime.com;
    const surf = surfOverride !== undefined ? surfOverride : (surfPtr ? com.get(surfPtr) : null);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count the actual gl.readPixels sync',
  `    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      if (!isDepth) {
        data = new Uint8Array(w * h * 4);
        gl.readPixels(readX, readY, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);`,
  `    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      this.stats.readbackSyncs++;
      if (!isDepth) {
        data = new Uint8Array(w * h * 4);
        gl.readPixels(readX, readY, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: invalidate readback cache on draw (primitive)',
  `  drawPrimitive(dev, primType, startVertex, primCount) {
    if (primCount <= 0) return;`,
  `  drawPrimitive(dev, primType, startVertex, primCount) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    if (primCount <= 0) return;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: invalidate readback cache on draw (indexed)',
  `  drawIndexedPrimitive(dev, primType, baseVertex, minIdx, numVerts, startIdx, primCount) {
    const ibPtr = dev.ibPtr;
    if (primCount <= 0 || !ibPtr) return;`,
  `  drawIndexedPrimitive(dev, primType, baseVertex, minIdx, numVerts, startIdx, primCount) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    const ibPtr = dev.ibPtr;
    if (primCount <= 0 || !ibPtr) return;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: invalidate readback cache on draw (UP)',
  `  drawPrimitiveUP(dev, primType, primCount, dataPtr, stride) {
    if (primCount <= 0 || !dataPtr) return;`,
  `  drawPrimitiveUP(dev, primType, primCount, dataPtr, stride) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    if (primCount <= 0 || !dataPtr) return;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: invalidate readback cache on draw (indexed UP)',
  `  drawIndexedPrimitiveUP(dev, primType, minIdx, numVerts, primCount, idxPtr, idxFmt, vtxPtr, stride) {
    if (primCount <= 0 || !idxPtr || !vtxPtr) return;`,
  `  drawIndexedPrimitiveUP(dev, primType, minIdx, numVerts, primCount, idxPtr, idxFmt, vtxPtr, stride) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    if (primCount <= 0 || !idxPtr || !vtxPtr) return;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: invalidate readback cache on clear',
  `  clear(dev, flags, color, z, stencil) {
    const gl = this.gl;
    const st = this._st;
    this._bindRenderTarget(dev);`,
  `  clear(dev, flags, color, z, stencil) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    const gl = this.gl;
    const st = this._st;
    this._bindRenderTarget(dev);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: invalidate readback cache on color fill',
  `  colorFill(dev, surfPtr, rect, color) {
    const gl = this.gl;
    const st = this._st;
    const rec = this._getOrCreateFbo(dev, surfPtr, 0);`,
  `  colorFill(dev, surfPtr, rect, color) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    const gl = this.gl;
    const st = this._st;
    const rec = this._getOrCreateFbo(dev, surfPtr, 0);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: invalidate readback cache on stretch rect',
  `  stretchRect(dev, srcPtr, dstPtr, srcRect = null, dstRect = null) {
    const gl = this.gl;
    const st = this._st;
    let src = this._getOrCreateFbo(dev, srcPtr, 0);`,
  `  stretchRect(dev, srcPtr, dstPtr, srcRect = null, dstRect = null) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    const gl = this.gl;
    const st = this._st;
    let src = this._getOrCreateFbo(dev, srcPtr, 0);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log shader compile errors in the session log',
  `      if (this.stats.shaderErrors <= 10) {
        console.warn('[WebGL2] Shader compile error:', gl.getShaderInfoLog(sh), '\\n', src.slice(0, 800));
      }`,
  `      if (this.stats.shaderErrors <= 10) {
        console.warn('[WebGL2] Shader compile error:', gl.getShaderInfoLog(sh), '\\n', src.slice(0, 800));
        if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('shader', 'compile error: ' + gl.getShaderInfoLog(sh));
      }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log shader link / fallback errors in the session log',
  `      if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
        this.stats.shaderErrors++;
        if (this.stats.shaderErrors <= 10) console.warn('[WebGL2] VS compile error:', gl.getShaderInfoLog(vs));`,
  `      if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
        this.stats.shaderErrors++;
        if (this.stats.shaderErrors <= 10) console.warn('[WebGL2] VS compile error:', gl.getShaderInfoLog(vs));
        if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('shader', 'VS compile error (fallback): ' + gl.getShaderInfoLog(vs));`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log pixel shader fallback errors in the session log',
  `      if (!gl.getShaderParameter(ps, gl.COMPILE_STATUS)) {
        this.stats.shaderErrors++;
        if (this.stats.shaderErrors <= 10) console.warn('[WebGL2] PS compile error:', gl.getShaderInfoLog(ps));`,
  `      if (!gl.getShaderParameter(ps, gl.COMPILE_STATUS)) {
        this.stats.shaderErrors++;
        if (this.stats.shaderErrors <= 10) console.warn('[WebGL2] PS compile error:', gl.getShaderInfoLog(ps));
        if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('shader', 'PS compile error (fallback): ' + gl.getShaderInfoLog(ps));`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log program link errors in the session log',
  `      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.warn('[WebGL2] Link error:', gl.getProgramInfoLog(prog));`,
  `      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.warn('[WebGL2] Link error:', gl.getProgramInfoLog(prog));
        if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('shader', 'link error: ' + gl.getProgramInfoLog(prog));`,
);

// ---------------------------------------------------------------------------
// src/runtime/d3d9.js: log texture creation when the session log is on
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log CreateTexture size/format/usage/pool',
  `    const texState = { devPtr, width: w, height: h, format: fmt, usage, pool, levels: [], dirty: true, resType: 3, glTex: null };`,
  `    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('tex',
        'CreateTexture ' + w + 'x' + h + ' levels=' + lvls +
        ' fmt=0x' + (fmt >>> 0).toString(16) +
        ' usage=0x' + (usage >>> 0).toString(16) + ' pool=' + pool);
    }
    const texState = { devPtr, width: w, height: h, format: fmt, usage, pool, levels: [], dirty: true, resType: 3, glTex: null };`,
);

// ---------------------------------------------------------------------------
// src/runtime/openal.js: log audio context state changes
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/openal.js',
  'openal: log context state changes, unlock and resume',
  `      if (al.audioCtx.state === 'suspended') {
        al.audioCtx.resume().catch(() => {});
      }
    },
    resume() {
      // iOS suspends the Web Audio context while the app is in the
      // background or after an interruption; resume it so playing sources
      // and newly queued buffers make sound again.
      if (al.audioCtx && al.audioCtx.state !== 'running') {
        al.audioCtx.resume().catch(() => {});
      }
    },
    setMuted(m) {`,
  `      if (al.audioCtx.onstatechange === null || al.audioCtx.onstatechange === undefined) {
        al.audioCtx.onstatechange = () => {
          if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('audio', 'context ' + al.audioCtx.state);
        };
      }
      if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('audio', 'unlock state=' + al.audioCtx.state);
      if (al.audioCtx.state === 'suspended') {
        al.audioCtx.resume().catch(() => {});
      }
    },
    resume() {
      // iOS suspends the Web Audio context while the app is in the
      // background or after an interruption; resume it so playing sources
      // and newly queued buffers make sound again.
      if (al.audioCtx && al.audioCtx.state !== 'running') {
        if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('audio', 'resume from ' + al.audioCtx.state);
        al.audioCtx.resume().catch(() => {});
      }
    },
    setMuted(m) {`,
);

console.log(`[round10] web fixes applied to ${root}`);
