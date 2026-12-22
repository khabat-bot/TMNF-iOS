#!/usr/bin/env node
// Round 12 fixes, applied to the staged Web/ site after round 11.
//
// From the round 10 session log (issue #1 comment, 11:57):
//  - readbacks 24..31 per frame with the same number of GPU syncs: the epoch
//    was bumped by every draw, so the cache never hit. Track a draw version
//    on each render target and only invalidate its own copy.
//  - the checker texture is not a file-open miss and no unknown format was
//    logged: it comes from a pack (textures are not individual file opens).
//    Log LZO/zlib decode failures, texture decodes (format/size/level,
//    deduplicated), empty texture uploads and S3TC GL errors.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r12.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round12] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round12] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round12] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: expose whether the session log is on (for cheap renderer checks)
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: log-on getter for renderer checks',
  `window.__tmnfLogGet = function () { return sessionLogState.lines.join('\\n'); };`,
  `window.__tmnfLogGet = function () { return sessionLogState.lines.join('\\n'); };
window.__tmnfLogOn = function () { return sessionLogState.on; };`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: per-render-target readback versions
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: readback lookup by render target and version',
  `  readRenderTargetPixels(surfPtr, rect) {
    this.stats.readbacks++;
    if (this._rtEpoch === undefined) this._rtEpoch = 0;
    if (!this._readbackCache) this._readbackCache = new Map();
    const com = this.runtime.com;
    const surf = surfPtr ? com.get(surfPtr) : null;
    // The game reads the same render target several times per frame (flare
    // occlusion checks): read the full surface once per epoch and serve the
    // later locks from the CPU copy, so there is one GPU sync, not 16.
    if (this._readbackCacheEpoch !== this._rtEpoch) {
      this._readbackCache.clear();
      this._readbackCacheEpoch = this._rtEpoch;
    }
    const rk = rect
      ? (surfPtr + '@' + (rect.l | 0) + ',' + (rect.t | 0) + ',' + (rect.r | 0) + ',' + (rect.b | 0))
      : surfPtr;
    const hit = this._readbackCache.get(rk);
    if (hit) return hit;`,
  `  _recForSurface(surfPtr) {
    const dev = this.runtime.d3d9.device;
    for (const r of this.fbos.values()) {
      if (r.surfPtr === surfPtr || r.dsPtr === surfPtr) return r;
    }
    if (dev && dev.backBufferPtr === surfPtr && this.backFbo) return this.backFbo;
    return null;
  }

  readRenderTargetPixels(surfPtr, rect) {
    this.stats.readbacks++;
    if (!this._readbackCache) this._readbackCache = new Map();
    const com = this.runtime.com;
    const surf = surfPtr ? com.get(surfPtr) : null;
    // The game reads the flare occlusion target many times per frame. Keep a
    // CPU copy tagged with the render target it came from and that target's
    // draw version: draws to the scene / backbuffer no longer throw it away.
    const rec = this._recForSurface(surfPtr);
    const ver = rec ? (rec.ver || 0) : 0;
    const rk = rect
      ? (surfPtr + '@' + (rect.l | 0) + ',' + (rect.t | 0) + ',' + (rect.r | 0) + ',' + (rect.b | 0))
      : surfPtr;
    const hit = this._readbackCache.get(rk);
    if (hit && hit.rec === rec && hit.ver === ver) return hit;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: tag readback cache entries with target and version',
  `    if (!res) return null;
    if (full && !rect) {
      this._readbackCache.set(surfPtr, {
        width: res.width, height: res.height, isDepth: res.isDepth, data: res.data,
      });
      return res;
    }
    if (full) {
      const fullShot = { width: res.width, height: res.height, isDepth: res.isDepth, data: res.data };
      this._readbackCache.set(surfPtr, fullShot);
      const sliced = this._sliceReadback(fullShot, rect);
      if (sliced) {
        this._readbackCache.set(rk, {
          width: sliced.width, height: sliced.height, isDepth: sliced.isDepth,
          data: sliced.data, rect: sliced.rect,
        });
      }
      return sliced;
    }
    this._readbackCache.set(rk, {
      width: res.width, height: res.height, isDepth: res.isDepth, data: res.data, rect: res.rect,
    });
    return res;`,
  `    if (!res) return null;
    if (this._readbackCache.size > 96) this._readbackCache.clear();
    if (full && !rect) {
      this._readbackCache.set(surfPtr, {
        rec: rec, ver: ver, width: res.width, height: res.height,
        isDepth: res.isDepth, data: res.data,
      });
      return res;
    }
    if (full) {
      const fullShot = { width: res.width, height: res.height, isDepth: res.isDepth, data: res.data };
      this._readbackCache.set(surfPtr, {
        rec: rec, ver: ver, width: res.width, height: res.height,
        isDepth: res.isDepth, data: res.data,
      });
      const sliced = this._sliceReadback(fullShot, rect);
      if (sliced) {
        this._readbackCache.set(rk, {
          rec: rec, ver: ver, width: sliced.width, height: sliced.height,
          isDepth: sliced.isDepth, data: sliced.data, rect: sliced.rect,
        });
      }
      return sliced;
    }
    this._readbackCache.set(rk, {
      rec: rec, ver: ver, width: res.width, height: res.height,
      isDepth: res.isDepth, data: res.data, rect: res.rect,
    });
    return res;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: bump only the drawn target version',
  `    const rs = dev.renderStates;
    if ((dirty & 1) !== 0 || rtChanged) {`,
  `    // Only the render target that receives this draw changes its version;
    // draw calls to other targets keep the readback cache valid.
    if (rt) rt.ver = (rt.ver || 0) + 1;
    const rs = dev.renderStates;
    if ((dirty & 1) !== 0 || rtChanged) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: DrawPrimitive no longer bumps a global epoch',
  `  drawPrimitive(dev, primType, startVertex, primCount) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    if (primCount <= 0) return;`,
  `  drawPrimitive(dev, primType, startVertex, primCount) {
    if (primCount <= 0) return;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: DrawIndexedPrimitive no longer bumps a global epoch',
  `  drawIndexedPrimitive(dev, primType, baseVertex, minIdx, numVerts, startIdx, primCount) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    const ibPtr = dev.ibPtr;`,
  `  drawIndexedPrimitive(dev, primType, baseVertex, minIdx, numVerts, startIdx, primCount) {
    const ibPtr = dev.ibPtr;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: DrawPrimitiveUP no longer bumps a global epoch',
  `  drawPrimitiveUP(dev, primType, primCount, dataPtr, stride) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    if (primCount <= 0 || !dataPtr) return;`,
  `  drawPrimitiveUP(dev, primType, primCount, dataPtr, stride) {
    if (primCount <= 0 || !dataPtr) return;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: DrawIndexedPrimitiveUP no longer bumps a global epoch',
  `  drawIndexedPrimitiveUP(dev, primType, minIdx, numVerts, primCount, idxPtr, idxFmt, vtxPtr, stride) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    if (primCount <= 0 || !idxPtr || !vtxPtr) return;`,
  `  drawIndexedPrimitiveUP(dev, primType, minIdx, numVerts, primCount, idxPtr, idxFmt, vtxPtr, stride) {
    if (primCount <= 0 || !idxPtr || !vtxPtr) return;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: Clear bumps its render target version',
  `  clear(dev, flags, color, z, stencil) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    const gl = this.gl;
    const st = this._st;
    this._bindRenderTarget(dev);`,
  `  clear(dev, flags, color, z, stencil) {
    const gl = this.gl;
    const st = this._st;
    const crt = this._bindRenderTarget(dev);
    if (crt) crt.ver = (crt.ver || 0) + 1;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: ColorFill bumps its surface version',
  `  colorFill(dev, surfPtr, rect, color) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    const gl = this.gl;
    const st = this._st;
    const rec = this._getOrCreateFbo(dev, surfPtr, 0);`,
  `  colorFill(dev, surfPtr, rect, color) {
    const gl = this.gl;
    const st = this._st;
    const rec = this._getOrCreateFbo(dev, surfPtr, 0);
    rec.ver = (rec.ver || 0) + 1;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: StretchRect bumps the destination version',
  `  stretchRect(dev, srcPtr, dstPtr, srcRect = null, dstRect = null) {
    this._rtEpoch = (this._rtEpoch || 0) + 1;
    const gl = this.gl;
    const st = this._st;
    let src = this._getOrCreateFbo(dev, srcPtr, 0);
    const dst = this._getOrCreateFbo(dev, dstPtr, 0);`,
  `  stretchRect(dev, srcPtr, dstPtr, srcRect = null, dstRect = null) {
    const gl = this.gl;
    const st = this._st;
    let src = this._getOrCreateFbo(dev, srcPtr, 0);
    const dst = this._getOrCreateFbo(dev, dstPtr, 0);
    dst.ver = (dst.ver || 0) + 1;`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: texture decode / empty / S3TC error logging
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log decoded textures once per format/size/level',
  `          } else {
            const rgba = decodeSurfaceToRGBA(mem.u8, surf.bufPtr, surf.width, surf.height, surf.pitch, surf.format);
            gl.texImage2D(gl.TEXTURE_2D, i, gl.RGBA, surf.width, surf.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
          }`,
  `          } else {
            if (globalThis.__tmnfLogEvent) {
              const tk = (fmt >>> 0) + ':' + surf.width + 'x' + surf.height + ':' + i;
              if (!this._texLogSeen) this._texLogSeen = new Set();
              if (!this._texLogSeen.has(tk) && this._texLogSeen.size < 60) {
                this._texLogSeen.add(tk);
                globalThis.__tmnfLogEvent('tex', 'decode ' + surf.width + 'x' + surf.height +
                  ' fmt=0x' + (fmt >>> 0).toString(16) + ' lvl=' + i + ' pitch=' + surf.pitch +
                  ' buf=0x' + (surf.bufPtr >>> 0).toString(16));
              }
            }
            const rgba = decodeSurfaceToRGBA(mem.u8, surf.bufPtr, surf.width, surf.height, surf.pitch, surf.format);
            gl.texImage2D(gl.TEXTURE_2D, i, gl.RGBA, surf.width, surf.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
          }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log empty texture uploads',
  `        } else if (i === 0) {
          gl.texImage2D(gl.TEXTURE_2D, i, gl.RGBA, surf.width, surf.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          surf.dirty = false;
          maxUploaded = i;
          break;`,
  `        } else if (i === 0) {
          if (globalThis.__tmnfLogEvent) {
            const ek = 'empty:' + (fmt >>> 0) + ':' + surf.width + 'x' + surf.height;
            if (!this._texLogSeen) this._texLogSeen = new Set();
            if (!this._texLogSeen.has(ek) && this._texLogSeen.size < 80) {
              this._texLogSeen.add(ek);
              globalThis.__tmnfLogEvent('tex', 'EMPTY upload ' + surf.width + 'x' + surf.height +
                ' fmt=0x' + (fmt >>> 0).toString(16) + ' lvls=' + levelCount);
            }
          }
          gl.texImage2D(gl.TEXTURE_2D, i, gl.RGBA, surf.width, surf.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          surf.dirty = false;
          maxUploaded = i;
          break;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log S3TC upload GL errors',
  `        gl.compressedTexImage2D(gl.TEXTURE_2D, i, useS3tc.glFmt, surf.width, surf.height, 0, mem.u8.subarray(surf.bufPtr, surf.bufPtr + byteLen));
        surf.dirty = false;
        maxUploaded = i;
      }
    } else if (isRT) {`,
  `        gl.compressedTexImage2D(gl.TEXTURE_2D, i, useS3tc.glFmt, surf.width, surf.height, 0, mem.u8.subarray(surf.bufPtr, surf.bufPtr + byteLen));
        surf.dirty = false;
        maxUploaded = i;
      }
      if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && globalThis.__tmnfLogEvent) {
        const e = gl.getError();
        if (e !== 0) {
          globalThis.__tmnfLogEvent('tex', 'S3TC gl error 0x' + e.toString(16) +
            ' fmt=0x' + (fmt >>> 0).toString(16) + ' lvls=' + levelCount);
        }
      }
    } else if (isRT) {`,
);

// ---------------------------------------------------------------------------
// src/runtime/hle_fast.js: log LZO / zlib failures (packed resources)
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/hle_fast.js',
  'hle: log miniLZO decompression failures',
  `      const res = fastLzo1xDecompressSafe(mem.u8, src, srcLen, dst, maxDst);
      mem.w32(dstLenPtr, res.outLen >>> 0);`,
  `      const res = fastLzo1xDecompressSafe(mem.u8, src, srcLen, dst, maxDst);
      if (res.code !== 0 && globalThis.__tmnfLogEvent) {
        globalThis.__tmnfLogEvent('pack', 'LZO fail code=' + res.code + ' in=' + srcLen +
          ' out=' + res.outLen + ' max=' + maxDst);
      }
      mem.w32(dstLenPtr, res.outLen >>> 0);`,
);

replaceOnce(
  'src/runtime/hle_fast.js',
  'hle: log zlib inflate failures',
  `      const res = st.inflate(mem.u8, nextIn, availIn, nextOut, availOut);
      mem.w32(strm + 0x00, (nextIn + res.consumed) >>> 0);`,
  `      const res = st.inflate(mem.u8, nextIn, availIn, nextOut, availOut);
      if (res.ret !== 0 && res.ret !== 1 && globalThis.__tmnfLogEvent) {
        globalThis.__tmnfLogEvent('pack', 'inflate fail ret=' + res.ret + ' in=' + availIn +
          ' out=' + availOut + ' consumed=' + res.consumed + ' produced=' + res.produced);
      }
      mem.w32(strm + 0x00, (nextIn + res.consumed) >>> 0);`,
);

console.log(`[round12] web fixes applied to ${root}`);
