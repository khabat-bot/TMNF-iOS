#!/usr/bin/env node
// Round 18 fixes, applied to the staged Web/ site after round 17.
//
// From the round 17 iPhone test with Log on (issue #1 comment, 13:15):
//  - with Log on the frame rate dropped from the start: the per-call GL
//    wrapper (gl.getError() after every WebGL call) and the per-draw
//    config summary were too heavy. Make logging cheap: no per-call
//    wrapper, sample draw configs on one frame in 15, sample gl.getError()
//    once every 60 frames at Present.
//  - the only GL error was `[gl] error 0x502 after generateMipmap(3553)`
//    on a 4x4 render-target texture (fmt 0x15): skip generateMipmap for
//    render-target textures and for textures without a mip chain.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r18.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round18] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round18] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round18] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: do not install the per-call GL wrapper; cache the joined log text
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: no per-call GL wrapper when logging turns on',
  `    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
    if (globalThis.__tmnfGlInfo) sessionAdd('gl', globalThis.__tmnfGlInfo);
    if (runtime && runtime.renderer && runtime.renderer._installGlErrorProbe) {
      runtime.renderer._installGlErrorProbe();
    }
  }
  return sessionLogState.on;`,
  `    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
    if (globalThis.__tmnfGlInfo) sessionAdd('gl', globalThis.__tmnfGlInfo);
  }
  return sessionLogState.on;`,
);

replaceOnce(
  'main.js',
  'main: mark the log text dirty on new lines',
  `    sessionLogState.lines.push(line);
    sessionLogState.chars += line.length + 1;`,
  `    sessionLogState.lines.push(line);
    sessionLogState.chars += line.length + 1;
    window.__tmnfLogDirty = true;`,
);

replaceOnce(
  'main.js',
  'main: mark the log text dirty on trimmed lines',
  `      const removed = sessionLogState.lines.splice(idx, 1)[0];
      sessionLogState.chars -= removed.length + 1;`,
  `      const removed = sessionLogState.lines.splice(idx, 1)[0];
      sessionLogState.chars -= removed.length + 1;
      window.__tmnfLogDirty = true;`,
);

replaceOnce(
  'main.js',
  'main: cache the joined log text for the native panel',
  `window.__tmnfLogGet = function () { return sessionLogState.lines.join('\\n'); };`,
  `window.__tmnfLogGet = function () {
  // The Log panel polls this once a second: join the lines only when the
  // log changed, so reading the log is cheap while the game runs.
  if (window.__tmnfLogDirty !== false) {
    window.__tmnfLogText = sessionLogState.lines.join('\\n');
    window.__tmnfLogDirty = false;
  }
  return window.__tmnfLogText || '';
};`,
);

replaceOnce(
  'main.js',
  'main: clear the cached log text',
  `window.__tmnfLogClear = function () { sessionLogState.lines = []; sessionLogState.chars = 0; return true; };`,
  `window.__tmnfLogClear = function () {
  sessionLogState.lines = [];
  sessionLogState.chars = 0;
  window.__tmnfLogDirty = true;
  window.__tmnfLogText = '';
  return true;
};`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: cheap logging + no RT generateMipmap
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: sample gl.getError at Present instead of every call',
  `      if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && globalThis.__tmnfLogEvent) {
        const e = gl.getError();
        if (e !== 0) globalThis.__tmnfLogEvent('gl', 'error 0x' + e.toString(16) + ' at present');
      }`,
  `      if (this._frameId % 60 === 0 &&
          globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && globalThis.__tmnfLogEvent) {
        const e = gl.getError();
        if (e !== 0) globalThis.__tmnfLogEvent('gl', 'error 0x' + e.toString(16) + ' at present (sampled)');
      }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: no generateMipmap for render-target textures or single-level textures',
  `  generateMipmaps(tex) {
    if (!tex || !tex.glTex || !tex._canGenMip) {
      if (tex) tex._needsAutogenMip = false;
      return;
    }`,
  `  generateMipmaps(tex) {
    // Render targets (e.g. the 4x4 GetRenderTargetData textures) and
    // single-level textures are not mipmapped: generateMipmap on them is
    // INVALID_OPERATION (0x502). Only generate for real mip chains.
    if (!tex || !tex.glTex || !tex._canGenMip || (tex.usage & 1) !== 0 ||
        !tex.levels || tex.levels.length < 2) {
      if (tex) tex._needsAutogenMip = false;
      return;
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: sample the draw config summary (one frame in 15)',
  `  _noteDrawConfig(dev) {
    if (!globalThis.__tmnfLogEvent || !globalThis.__tmnfLogOn || !globalThis.__tmnfLogOn()) return;`,
  `  _noteDrawConfig(dev) {
    // Sample draw configurations on one frame in 15 so logging stays cheap
    // and the log does not change the frame rate it measures.
    if (this._frameId % 15 !== 3) return;
    if (!globalThis.__tmnfLogEvent || !globalThis.__tmnfLogOn || !globalThis.__tmnfLogOn()) return;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: sample the RS lighting summary on the same frame',
  `    const rs = dev.renderStates;
    if (globalThis.__tmnfLogEvent && globalThis.__tmnfLogOn && globalThis.__tmnfLogOn()) {
      const lk = 'lighting=' + (rs[137] !== 0) + ' amb=0x' + ((rs[139] >>> 0).toString(16)) +`,
  `    const rs = dev.renderStates;
    if (this._frameId % 15 === 3 && globalThis.__tmnfLogEvent && globalThis.__tmnfLogOn && globalThis.__tmnfLogOn()) {
      const lk = 'lighting=' + (rs[137] !== 0) + ' amb=0x' + ((rs[139] >>> 0).toString(16)) +`,
);

// ---------------------------------------------------------------------------
// src/runtime/d3d9.js: cheaper d3d9 timing wrapper
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: cheaper device method timing',
  `  const M = (idx, name, nArgs, fn) => {
    devMethods[idx] = { name, nArgs, fn: (s, p) => {
      const t = performance.now();
      const r = fn(s, p);
      const c = globalThis.__tmnfCost || (globalThis.__tmnfCost = { d3d9Ms: 0, d3d9Calls: 0, lightCalls: 0 });
      c.d3d9Ms += performance.now() - t;
      c.d3d9Calls++;
      return r;
    } };
  };`,
  `  const M = (idx, name, nArgs, fn) => {
    devMethods[idx] = { name, nArgs, fn: (s, p) => {
      const t = performance.now();
      const r = fn(s, p);
      const c = globalThis.__tmnfCost;
      if (c) {
        c.d3d9Ms += performance.now() - t;
        c.d3d9Calls++;
      }
      return r;
    } };
  };`,
);

console.log(`[round18] web fixes applied to ${root}`);
