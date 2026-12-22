#!/usr/bin/env node
// Round 22 fixes, applied to the staged Web/ site after round 21.
//
// From the round 21 iPhone timeline (issue #1 comment, 14:13):
//  - the fps drop at t≈29.6 s starts the same second new VBs/IBs are
//    created, then at t≈31.6 a batch of new textures (321Go.dds) and 96
//    occlusion query objects; the loss is in outside time (+ callback).
//  - test build: after the first ~180 frames (once the menu has been
//    presented), force the occlusion queries and the render-target
//    readback off (GetData answers "visible", readback returns zeros) and
//    log it, so one race shows whether outside time comes from them.
//  - log what creates the buffers and queries: VB/IB alloc and query-new
//    logs include the last VFS path opened and the last game console line;
//    the [fps] timeline now also shows d3d9 / glDraw / tex / shader ms.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r22.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round22] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round22] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round22] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: remember the last console line, cost fields in the [fps] timeline
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: remember the last console line for buffer/query logs',
  `function appendLog(msg) {
  console.log(msg);
  try {
    if (!window.__tmnfLog) window.__tmnfLog = [];`,
  `function appendLog(msg) {
  console.log(msg);
  try {
    window.__tmnfLastLogLine = String(msg).slice(0, 80);
    if (!window.__tmnfLog) window.__tmnfLog = [];`,
);

replaceOnce(
  'main.js',
  'main: cost breakdown in the [fps] timeline',
  `              ' draws=' + window.__tmnfPerf.drawsPerFrame +
              ' live vb=' + window.__tmnfPerf.glVB + ' ib=' + window.__tmnfPerf.glIB +`,
  `              ' draws=' + window.__tmnfPerf.drawsPerFrame +
              ' cost d3d9=' + window.__tmnfPerf.d3d9Ms + ' glDraw=' + window.__tmnfPerf.glDrawMs +
              ' tex=' + window.__tmnfPerf.texMs + ' shader=' + window.__tmnfPerf.shaderMs +
              ' live vb=' + window.__tmnfPerf.glVB + ' ib=' + window.__tmnfPerf.glIB +`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: test mode off-switch for queries + readback
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: test mode flag',
  `  present(dev) {
    this._frameId = (this._frameId || 0) + 1;`,
  `  present(dev) {
    this._frameId = (this._frameId || 0) + 1;
    if (!this._testMode && this._frameId > 180) {
      // Test mode: once the menu has been presented, force occlusion
      // queries and render-target readbacks off so one race shows whether
      // the outside time comes from them.
      this._testMode = true;
      if (globalThis.__tmnfLogEvent) {
        globalThis.__tmnfLogEvent('gl', 'test mode: occlusion queries + render-target readback off at frame ' + this._frameId);
      }
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: skip occlusion query issue in test mode',
  `  issueOcclusionQuery(qObj, flags) {
    const gl = this.gl;`,
  `  issueOcclusionQuery(qObj, flags) {
    if (this._testMode) {
      qObj.lastVal = 4096;
      qObj.hasResult = true;
      return;
    }
    const gl = this.gl;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: skip occlusion query polling in test mode',
  `  getOcclusionQueryData(qObj, flush) {
    const gl = this.gl;
    if (flush) gl.flush();`,
  `  getOcclusionQueryData(qObj, flush) {
    if (this._testMode) {
      qObj.lastVal = 4096;
      qObj.hasResult = true;
      qObj.pending = false;
      qObj.active = false;
      return qObj;
    }
    const gl = this.gl;
    if (flush) gl.flush();`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: skip render-target readback in test mode',
  `  readRenderTargetPixels(surfPtr, rect, via) {
    this.stats.readbacks++;
    if (!this._readbackCache) this._readbackCache = new Map();
    const com = this.runtime.com;
    const surf = surfPtr ? com.get(surfPtr) : null;`,
  `  readRenderTargetPixels(surfPtr, rect, via) {
    this.stats.readbacks++;
    if (!this._readbackCache) this._readbackCache = new Map();
    const com = this.runtime.com;
    const surf = surfPtr ? com.get(surfPtr) : null;
    if (this._testMode) {
      const tw = surf ? Math.max(1, surf.width | 0) : 1;
      const th = surf ? Math.max(1, surf.height | 0) : 1;
      this.stats.rbSlices = (this.stats.rbSlices || 0) + 1;
      return { width: tw, height: th, isDepth: false, data: new Uint8Array(tw * th * 4), rect: null };
    }`,
);

// ---------------------------------------------------------------------------
// src/runtime/d3d9.js: buffer/query source logs
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: VB alloc log includes the VFS path and last console line',
  `    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'vb alloc ' + len + ' usage=0x' + (usage >>> 0).toString(16) +
        ' fvf=0x' + (fvf >>> 0).toString(16));
    }`,
  `    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'vb alloc ' + len + ' usage=0x' + (usage >>> 0).toString(16) +
        ' fvf=0x' + (fvf >>> 0).toString(16) +
        ' after=' + (globalThis.__tmnfLastVfs || '?') +
        ' last=' + (globalThis.__tmnfLastLogLine || '-'));
    }`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: IB alloc log includes the VFS path and last console line',
  `    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'ib alloc ' + len + ' fmt=' + fmt + ' usage=0x' + (usage >>> 0).toString(16));
    }`,
  `    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'ib alloc ' + len + ' fmt=' + fmt + ' usage=0x' + (usage >>> 0).toString(16) +
        ' after=' + (globalThis.__tmnfLastVfs || '?') +
        ' last=' + (globalThis.__tmnfLastLogLine || '-'));
    }`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log query object creation with the VFS path and last console line',
  `      const ptr = com.createObject('IDirect3DQuery9', { devPtr, qType, glQuery: null, lastVal: 0, hasResult: false, active: false, pending: false }, 16);
      mem.w32(ptr + 4, qType >>> 0); // Stamp qType so WASM HLE routes OCCLUSION (9) to WebGL2!
      mem.w32(out, ptr);`,
  `      const ptr = com.createObject('IDirect3DQuery9', { devPtr, qType, glQuery: null, lastVal: 0, hasResult: false, active: false, pending: false }, 16);
      mem.w32(ptr + 4, qType >>> 0); // Stamp qType so WASM HLE routes OCCLUSION (9) to WebGL2!
      if (globalThis.__tmnfLogEvent) {
        const liveQ = runtime.renderer && runtime.renderer._glLive ? runtime.renderer._glLive.query : 0;
        globalThis.__tmnfLogEvent('gl', 'query new type=' + qType + ' live=' + liveQ +
          ' after=' + (globalThis.__tmnfLastVfs || '?') +
          ' last=' + (globalThis.__tmnfLastLogLine || '-'));
      }
      mem.w32(out, ptr);`,
);

console.log(`[round22] web fixes applied to ${root}`);
