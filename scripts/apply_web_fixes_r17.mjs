#!/usr/bin/env node
// Round 17 fixes, applied to the staged Web/ site after round 16.
//
// From the round 15 iPhone test (issue #1 comment, 12:53):
//  - the 4x4 render targets are read once per frame with a fresh ver=:
//    keep the full CPU copy for a surface while its draw version is
//    unchanged (not just for the current frame) and skip the GPU read when
//    the version did not change; do not include ver in the dedupe key.
//  - 3073 live VAOs = the 3072 VAO cache cap + scratch: evicting the oldest
//    VAO while it was still reachable from the DrawPrimitiveUP VAO cache
//    (_upVaos / st.vlUpEntry) binds a deleted VAO (INVALID_OPERATION).
//    Remove evicted VAOs from both caches and lower the cap.
//  - VS-only draws use the FFP pixel pipeline: include the FFP texture
//    stage config in their draw summary too (A07 vs a bright map).

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r17.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round17] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round17] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round17] ${label}`);
}

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: readback cached per surface version
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: keep the readback copy while the target version is unchanged',
  `    const rec = this._recForSurface(surfPtr);
    const frame = this._frameId || 0;
    let full = this._readbackCache.get(surfPtr);
    if (full && (full.rec !== rec || full.frame !== frame || full.kind !== 'full')) full = null;`,
  `    const rec = this._recForSurface(surfPtr);
    const frame = this._frameId || 0;
    // A render target keeps its CPU copy while its draw version is
    // unchanged (skips the GPU read if it was not drawn); a standalone
    // surface (no FBO record) is re-read once per frame.
    const ver = rec ? (rec.ver || 0) : ('f' + frame);
    let full = this._readbackCache.get(surfPtr);
    if (full && (full.rec !== rec || full.kind !== 'full' || full.ver !== ver)) full = null;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: tag the readback copy with the target version',
  `      const shot = {
        kind: 'full', rec: rec, frame: frame,
        width: res.width, height: res.height,
        isDepth: res.isDepth, data: res.data, rect: null,
      };`,
  `      const shot = {
        kind: 'full', rec: rec, ver: ver,
        width: res.width, height: res.height,
        isDepth: res.isDepth, data: res.data, rect: null,
      };`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: dedupe readback log lines by call/surface/rect, not version',
  `    const key = (slice ? 'slice ' : 'read ') + (via || '?') +
      ' surf=0x' + (surfPtr >>> 0).toString(16) + ' ' + w + 'x' + h +
      ' fmt=0x' + (surf ? (surf.format >>> 0).toString(16) : '0') + r +
      ' ver=' + (rec ? (rec.ver || 0) : 0);
    if (!this._rbLogCounts) this._rbLogCounts = new Map();
    if (this._rbLogCounts.size > 64) this._rbLogCounts.clear();
    const now = performance.now();
    const ent = this._rbLogCounts.get(key) || { n: 0, t: 0 };
    ent.n++;
    if (now - ent.t >= 500) {
      globalThis.__tmnfLogEvent('rb', key + ' x' + ent.n);
      ent.t = now;
      ent.n = 0;
    }
    this._rbLogCounts.set(key, ent);`,
  `    const key = (slice ? 'slice ' : 'read ') + (via || '?') +
      ' surf=0x' + (surfPtr >>> 0).toString(16) + ' ' + w + 'x' + h +
      ' fmt=0x' + (surf ? (surf.format >>> 0).toString(16) : '0') + r;
    if (!this._rbLogCounts) this._rbLogCounts = new Map();
    if (this._rbLogCounts.size > 64) this._rbLogCounts.clear();
    const now = performance.now();
    const ent = this._rbLogCounts.get(key) || { n: 0, t: 0, ver: 0 };
    ent.n++;
    ent.ver = rec ? (rec.ver || 0) : 0;
    if (now - ent.t >= 500) {
      globalThis.__tmnfLogEvent('rb', key + ' ver=' + ent.ver + ' x' + ent.n);
      ent.t = now;
      ent.n = 0;
    }
    this._rbLogCounts.set(key, ent);`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: VAO eviction must clear the UP caches
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: lower the VAO cache cap',
  `    this._vaoCap = 3072;`,
  `    this._vaoCap = 1024;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: remember the UP cache entry of a VAO',
  `          entry = { vao, isRhw, bgraMask };
          this._upVaos.set(declKey, entry);
          this._allVaos.add(entry);`,
  `          entry = { vao, isRhw, bgraMask, upMap: this._upVaos, upKey: declKey };
          this._upVaos.set(declKey, entry);
          this._allVaos.add(entry);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: drop evicted VAOs from the UP caches (no deleted VAO binds)',
  `  _destroyVaoEntry(entry) {
    const gl = this.gl;
    if (this._st.curVao === entry.vao) {
      gl.bindVertexArray(this.vao);
      this._st.curVao = this.vao;
    }
    gl.deleteVertexArray(entry.vao);
    this._allVaos.delete(entry);
    if (entry.subMap) entry.subMap.delete(entry.offKey);
    if (entry.ibObj && entry.ibObj._ibVaos) entry.ibObj._ibVaos.delete(entry);
  }`,
  `  _destroyVaoEntry(entry) {
    const gl = this.gl;
    if (this._st.curVao === entry.vao) {
      gl.bindVertexArray(this.vao);
      this._st.curVao = this.vao;
    }
    // A deleted VAO name cannot be bound again (INVALID_OPERATION): drop
    // it from the DrawPrimitiveUP cache and the last-used UP entry too.
    if (entry.upMap && entry.upMap.get(entry.upKey) === entry) {
      entry.upMap.delete(entry.upKey);
    }
    if (this._st.vlUpEntry === entry) {
      this._st.vlUpEntry = null;
      this._st.vlUpDeclKey = 0;
    }
    gl.deleteVertexArray(entry.vao);
    this._allVaos.delete(entry);
    if (entry.subMap) entry.subMap.delete(entry.offKey);
    if (entry.ibObj && entry.ibObj._ibVaos) entry.ibObj._ibVaos.delete(entry);
  }`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: FFP pixel stage config for VS-only draws
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: draw summary includes FFP pixel stages for VS-only draws',
  `    let extra = '';
    if (!dev.vsPtr && !dev.psPtr) {
      const cfg = this._getFfpTssConfig(dev);
      extra = ' stages=' + cfg.key;
    } else {
      const psObj = dev.psPtr ? com.get(dev.psPtr) : null;
      const vsObj = dev.vsPtr ? com.get(dev.vsPtr) : null;
      extra = ' vs=' + (vsObj ? vsObj.id : 0) + ' ps=' + (psObj ? psObj.id : 0);
    }`,
  `    let extra = '';
    if (!dev.psPtr) {
      // FFP pixel pipeline (plain FFP or VS-only): the texture stage ops
      // decide how the pixel colour is built, so log them for both.
      const cfg = this._getFfpTssConfig(dev);
      extra = ' stages=' + cfg.key;
    }
    if (dev.vsPtr || dev.psPtr) {
      const psObj = dev.psPtr ? com.get(dev.psPtr) : null;
      const vsObj = dev.vsPtr ? com.get(dev.vsPtr) : null;
      extra += ' vs=' + (vsObj ? vsObj.id : 0) + ' ps=' + (psObj ? psObj.id : 0);
    }`,
);

console.log(`[round17] web fixes applied to ${root}`);
