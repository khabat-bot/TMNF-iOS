#!/usr/bin/env node
// Round 20 fixes, applied to the staged Web/ site after round 19.
//
// From the round 19 iPhone timeline (issue #1 comment, 13:42):
//  - outside time doubles at t≈36 s while draws/callback are flat; the VAO
//    cache is thrashing at its 1024 cap (evict 400-1230/s) once it fills
//    with one-off (VB, base offset, IB) keys: make eviction LRU (keep the
//    static VAOs used every frame hot), raise the cap to 4096 for the
//    test, log the first cap hit and every 2000 evictions.
//  - small VBs (96, 1344, 1536 B) are freed and re-created every frame:
//    pool the WebGL buffer objects and reuse them on the next create.
//  - log the first use of new programs and the first upload of textures
//    (plus the existing rt/FBO/shadow/VFS logs) so what first runs at
//    t≈36 s shows in the log.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r20.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round20] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round20] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round20] ${label}`);
}

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: raise the VAO cache cap for the test run',
  `    this._vaoCap = 1024;`,
  `    this._vaoCap = 4096;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: LRU touch on VAO cache hits',
  `            let entry = subMap.get(offKey);
            if (entry) {
              this._bindVao(entry.vao);
              st.vlIsRhw = entry.isRhw;
              st.vlBgraMask = entry.bgraMask;
              return !!(ibObj && ibObj.glBuf); // IB already bound inside cached VAO!
            }
            // Evict oldest cached VAO if over cap
            if (this._allVaos.size >= this._vaoCap) {
              const oldest = this._allVaos.values().next().value;
              if (oldest) this._destroyVaoEntry(oldest);
            }`,
  `            let entry = subMap.get(offKey);
            if (entry) {
              this._bindVao(entry.vao);
              st.vlIsRhw = entry.isRhw;
              st.vlBgraMask = entry.bgraMask;
              // LRU: keep the VAOs used every frame (static geometry) hot
              // so one-off offsets do not push them out of the cache.
              if (this._allVaos.size > 64) {
                this._allVaos.delete(entry);
                this._allVaos.add(entry);
              }
              return !!(ibObj && ibObj.glBuf); // IB already bound inside cached VAO!
            }
            // Evict the least recently used VAO if over cap
            if (this._allVaos.size >= this._vaoCap) {
              if (!this._vaoCapLogged) {
                this._vaoCapLogged = true;
                if (globalThis.__tmnfLogEvent) {
                  globalThis.__tmnfLogEvent('gl', 'vao cache full ' + this._allVaos.size +
                    ' (cap ' + this._vaoCap + ')');
                }
              }
              const oldest = this._allVaos.values().next().value;
              if (oldest) this._destroyVaoEntry(oldest);
            }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log VAO eviction thresholds',
  `  _destroyVaoEntry(entry) {
    const gl = this.gl;
    this.stats.vaoEvictions = (this.stats.vaoEvictions || 0) + 1;
    if (this._st.curVao === entry.vao) {`,
  `  _destroyVaoEntry(entry) {
    const gl = this.gl;
    this.stats.vaoEvictions = (this.stats.vaoEvictions || 0) + 1;
    const ev = this.stats.vaoEvictions;
    if ((ev === 1 || ev % 2000 === 0) && globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'vao evictions=' + ev + ' live=' + this._allVaos.size +
        ' cap=' + this._vaoCap);
    }
    if (this._st.curVao === entry.vao) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: buffer pool for freed WebGL buffers',
  `    this._glLive = { tex: 2, texBytes: 28, buf: 2, vb: 1, ib: 1, prog: 0, query: 0 };`,
  `    this._glLive = { tex: 2, texBytes: 28, buf: 2, vb: 1, ib: 1, prog: 0, query: 0 };
    this._bufPool = [];`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: acquire/release pooled buffer helpers',
  `  _noteTexAlloc(glTex, bytes) {`,
  `  _acquireBuffer() {
    const gl = this.gl;
    if (!this._bufPool) this._bufPool = [];
    if (this._bufPool.length > 0) return this._bufPool.pop();
    this._glLive.buf++;
    return gl.createBuffer();
  }

  _releaseBuffer(glBuf) {
    const gl = this.gl;
    if (!glBuf) return;
    if (!this._bufPool) this._bufPool = [];
    if (this._bufPool.length < 64) {
      // Keep the WebGL buffer object for the next CreateVertex/IndexBuffer
      // (the small dynamic buffers are freed and re-created every frame).
      this._bufPool.push(glBuf);
      return;
    }
    this._glLive.buf = Math.max(0, this._glLive.buf - 1);
    gl.deleteBuffer(glBuf);
  }

  _noteTexAlloc(glTex, bytes) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: reuse pooled buffers for vertex buffers',
  `    if (isNew) {
      vb.glBuf = gl.createBuffer();
      this._glLive.buf++;
      this._glLive.vb++;
    }`,
  `    if (isNew) {
      vb.glBuf = this._acquireBuffer();
      this._glLive.vb++;
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: reuse pooled buffers for index buffers',
  `    if (isNew) {
      ib.glBuf = gl.createBuffer();
      this._glLive.buf++;
      this._glLive.ib++;
    }`,
  `    if (isNew) {
      ib.glBuf = this._acquireBuffer();
      this._glLive.ib++;
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: release buffers into the pool instead of deleting them',
  `    this._st.vlValid = false;
    gl.deleteBuffer(glBuf);
    this._glLive.buf = Math.max(0, this._glLive.buf - 1);
    const iface = bufObj && bufObj._iface;`,
  `    this._st.vlValid = false;
    this._releaseBuffer(glBuf);
    const iface = bufObj && bufObj._iface;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log the first use of each new program',
  `    this.stats.compiledPrograms++;
    return rec;
  }`,
  `    this.stats.compiledPrograms++;
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('shader', 'new program #' + this.stats.compiledPrograms +
        ' vs=' + (vsObj ? vsObj.id : 0) + ' ps=' + (psObj ? psObj.id : 0) +
        ' alpha=' + alphaMode + ' bgra=' + bgraMask + ' shadow=' + shadowMask + ' key=' + key);
    }
    return rec;
  }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log the first upload of each texture',
  `    if (isNew) {
      tex.glTex = gl.createTexture();
      this._noteTexAlloc(tex.glTex, Math.max(1, tex.width) * Math.max(1, tex.height) * 4);
    }`,
  `    if (isNew) {
      tex.glTex = gl.createTexture();
      this._noteTexAlloc(tex.glTex, Math.max(1, tex.width) * Math.max(1, tex.height) * 4);
      if (globalThis.__tmnfLogEvent) {
        globalThis.__tmnfLogEvent('tex', 'first upload ' + Math.max(1, tex.width) + 'x' + Math.max(1, tex.height) +
          ' fmt=0x' + (tex.format >>> 0).toString(16) + ' usage=0x' + (tex.usage >>> 0).toString(16) +
          ' after=' + (globalThis.__tmnfLastVfs || '?'));
      }
    }`,
);

console.log(`[round20] web fixes applied to ${root}`);
