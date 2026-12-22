#!/usr/bin/env node
// Round 7 fixes, applied to the staged Web/ site after patches/web-ios-hooks.patch.
//
// Each edit matches the exact upstream text (or the patched text for main.js)
// and aborts the build if it is missing or ambiguous, so a future upstream
// change cannot silently drop a fix.
//
// 1. Frame rate below 60 fps:
//    - frame limiter scheduled absolute deadlines with a 1 ms tolerance, so a
//      60 Hz display dropped a whole vsync whenever a timestamp arrived early;
//      it now credits rAF deltas with a 15% tolerance (60 Hz runs every tick).
//    - a presented frame with <= 22 draws kept emulating until the 60 ms cap,
//      starving the next display frame; every presented frame now yields.
//    - the WVP matrix allocated two Float32Arrays per transform/constant
//      change; it is multiplied into reusable scratch arrays.
//
// 2. Red stadium glow drawn over the track:
//    - GetRenderTargetData and GetFrontBufferData were no-ops and LockRect on
//      render targets returned a zero buffer, so the game's flare occlusion
//      map read back empty; render targets (colour and depth) now read back.
//    - occlusion queries reused one WebGL2 query object while its result was
//      pending, returned 4096 for any pass, and GetData always returned S_OK
//      with a default "visible" value; queries now poll, flush on request,
//      report the real pass/fail and return S_FALSE until the result is ready.
//
// 3. Red/black checker texture (missing-texture placeholder):
//    - DXT2/DXT4 textures were not recognised, the D3DXLoadSurfaceFromMemory
//      fast path ignored a NULL or offset source rect and the colour key, and
//      render-target textures discarded pixels the game loaded before first
//      use; all three now decode/upload correctly.
//
// Usage: node scripts/apply_web_fixes.mjs <Web dir>

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes.mjs <Web dir>');
  process.exit(2);
}

let count = 0;

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  let idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round7] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round7] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  count++;
  console.log(`[round7] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'frame limiter: rAF delta credit (no dropped 60 Hz frames)',
  `    let nextFrameAt = 0;
    let rafTicks = 0;

    function tick(now) {
      requestAnimationFrame(tick);
      rafTicks++;
      const rafDelta = now - lastRafNow;
      lastRafNow = now;
      if (rafDelta >= 4 && rafDelta <= 40) {
        vsyncMs = vsyncMs * 0.92 + rafDelta * 0.08;
      }
      // Frame limit: skip this rAF tick if the next frame is not due yet.
      // 1 ms tolerance absorbs vsync timestamp jitter (a 0.3 ms margin made
      // 60 on a 60 Hz screen drop every other frame, and 90 on 120 Hz drop to 60).
      // The tick only runs from requestAnimationFrame, so the display / WebView
      // update rate is always the upper limit.
      if (frameLimitMs > 0) {
        if (nextFrameAt === 0 || nextFrameAt < now - frameLimitMs * 2) nextFrameAt = now;
        if (now + 1 < nextFrameAt) return;
        nextFrameAt += frameLimitMs;
        if (nextFrameAt <= now) nextFrameAt = now + frameLimitMs;
      }`,
  `    let frameCreditMs = 0;
    let rafTicks = 0;

    function tick(now) {
      requestAnimationFrame(tick);
      rafTicks++;
      const rafDelta = now - lastRafNow;
      lastRafNow = now;
      if (rafDelta >= 4 && rafDelta <= 40) {
        vsyncMs = vsyncMs * 0.92 + rafDelta * 0.08;
      }
      // Frame limit: credit the rAF delta and run the game when a full frame
      // period is available. Starting from the measured delta with a 15%
      // tolerance keeps a 60 Hz display on every tick (the absolute deadline
      // dropped a whole frame whenever a timestamp arrived 1 ms early), while
      // 30 / 90 / 120 keep their average rate on 60 / 120 Hz displays.
      // The tick only runs from requestAnimationFrame, so the display /
      // WebView update rate is always the upper limit.
      if (frameLimitMs > 0) {
        if (frameCreditMs <= 0 || rafDelta > frameLimitMs * 3) frameCreditMs = rafDelta;
        else frameCreditMs += rafDelta;
        if (frameCreditMs < frameLimitMs * 0.85) return;
        frameCreditMs = Math.min(frameCreditMs - frameLimitMs, frameLimitMs);
        if (frameCreditMs < 1) frameCreditMs = 0;
      }`,
);

replaceOnce(
  'main.js',
  'frame pacing: yield after every presented interactive frame',
  `            // Interactive menu/3D race frame: yield after presenting for smooth 60 FPS + low input latency
            if (frameDraws > 22) break;`,
  `            // Interactive menu/3D race frame: yield after every presented
            // frame for smooth 60 FPS + low input latency. A frame with <= 22
            // draws used to keep emulating until the 60 ms cap and could
            // starve the next display refresh.
            break;`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: in-place matrix multiply scratch',
  `function mulMat4(a, b) {
  const o = new Float32Array(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      o[r * 4 + c] =
        a[r * 4 + 0] * b[0 * 4 + c] +
        a[r * 4 + 1] * b[1 * 4 + c] +
        a[r * 4 + 2] * b[2 * 4 + c] +
        a[r * 4 + 3] * b[3 * 4 + c];
    }
  }
  return o;
}`,
  `function mulMat4(a, b) {
  const o = new Float32Array(16);
  return mulMat4Into(o, a, b);
}

function mulMat4Into(o, a, b) {
  for (let r = 0; r < 4; r++) {
    const a0 = a[r * 4 + 0], a1 = a[r * 4 + 1], a2 = a[r * 4 + 2], a3 = a[r * 4 + 3];
    o[r * 4 + 0] = a0 * b[0] + a1 * b[4] + a2 * b[8] + a3 * b[12];
    o[r * 4 + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9] + a3 * b[13];
    o[r * 4 + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10] + a3 * b[14];
    o[r * 4 + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11] + a3 * b[15];
  }
  return o;
}

const _wvpTmp = new Float32Array(16);
const _wvpOut = new Float32Array(16);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: WVP upload without per-draw allocations',
  `        gl.uniformMatrix4fv(rec.uWvp, false, mulMat4(mulMat4(w, v), p));`,
  `        mulMat4Into(_wvpTmp, w, v);
        mulMat4Into(_wvpOut, _wvpTmp, p);
        gl.uniformMatrix4fv(rec.uWvp, false, _wvpOut);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: occlusion query result polling + render-target readback',
  `  issueOcclusionQuery(qObj, flags) {
    const gl = this.gl;
    // D3DISSUE_BEGIN = 2, D3DISSUE_END = 1
    if (flags & 2) {
      if (this._activeOccQuery) return; // WebGL2 allows only 1 active ANY_SAMPLES_PASSED query at a time
      if (!qObj.glQuery) qObj.glQuery = gl.createQuery();
      gl.beginQuery(gl.ANY_SAMPLES_PASSED, qObj.glQuery);
      qObj.active = true;
      this._activeOccQuery = qObj;
    } else if (flags & 1) {
      if (qObj.active && this._activeOccQuery === qObj) {
        gl.endQuery(gl.ANY_SAMPLES_PASSED);
        qObj.active = false;
        qObj.pending = true;
        this._activeOccQuery = null;
      }
    }
  }

  getOcclusionQueryData(qObj) {
    const gl = this.gl;
    if (qObj.glQuery && qObj.pending && !qObj.active) {
      if (gl.getQueryParameter(qObj.glQuery, gl.QUERY_RESULT_AVAILABLE)) {
        const passed = gl.getQueryParameter(qObj.glQuery, gl.QUERY_RESULT);
        qObj.lastVal = passed ? 4096 : 0;
        qObj.pending = false;
      }
    }
    return qObj.lastVal || 0;
  }`,
  `  _pollOcclusionQuery(qObj) {
    const gl = this.gl;
    if (!qObj.glQuery || !qObj.pending || qObj.active) return false;
    if (gl.getQueryParameter(qObj.glQuery, gl.QUERY_RESULT_AVAILABLE)) {
      const passed = gl.getQueryParameter(qObj.glQuery, gl.QUERY_RESULT);
      qObj.lastVal = passed ? 1 : 0;
      qObj.pending = false;
      qObj.hasResult = true;
      return true;
    }
    return false;
  }

  issueOcclusionQuery(qObj, flags) {
    const gl = this.gl;
    // D3DISSUE_BEGIN = 2, D3DISSUE_END = 1
    if (flags & 2) {
      if (this._activeOccQuery) return; // WebGL2 allows only 1 active ANY_SAMPLES_PASSED query at a time
      // The engine reuses one IDirect3DQuery9 for its flare occlusion test.
      // WebGL2 cannot begin a query object while its previous result is still
      // pending: read the old result if ready, else start a fresh query object.
      if (qObj.glQuery && qObj.pending) {
        this._pollOcclusionQuery(qObj);
        if (qObj.pending) {
          gl.deleteQuery(qObj.glQuery);
          qObj.glQuery = null;
          qObj.pending = false;
        }
      }
      if (!qObj.glQuery) qObj.glQuery = gl.createQuery();
      gl.beginQuery(gl.ANY_SAMPLES_PASSED, qObj.glQuery);
      qObj.active = true;
      qObj.hasResult = false;
      this._activeOccQuery = qObj;
    } else if (flags & 1) {
      if (qObj.active && this._activeOccQuery === qObj) {
        gl.endQuery(gl.ANY_SAMPLES_PASSED);
        qObj.active = false;
        qObj.pending = true;
        this._activeOccQuery = null;
      }
    }
  }

  getOcclusionQueryData(qObj, flush) {
    const gl = this.gl;
    if (flush) gl.flush();
    if (!qObj.active && !qObj.pending && !qObj.glQuery) {
      // Never issued: D3D9 answers immediately with 0.
      qObj.lastVal = 0;
      qObj.hasResult = true;
      return qObj;
    }
    this._pollOcclusionQuery(qObj);
    return qObj;
  }

  // ---- Render-target readback (D3D9 GetRenderTargetData / LockRect) ----
  _scratchReadbackFbo() {
    if (!this._readbackFbo) this._readbackFbo = this.gl.createFramebuffer();
    return this._readbackFbo;
  }

  _attachReadbackSurface(surf, isDepth) {
    const gl = this.gl;
    const fbo = this._scratchReadbackFbo();
    this._bindFbo(fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, null, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, null);
    if (isDepth) {
      const att = (surf.format === 75 || surf.format === 77) ? gl.DEPTH_STENCIL_ATTACHMENT : gl.DEPTH_ATTACHMENT;
      if (surf.ownerTex && surf.ownerTex.glTex) {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, att, gl.TEXTURE_2D, surf.ownerTex.glTex, surf.level || 0);
      } else if (surf._glRb) {
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, surf._glRb);
      } else {
        return false;
      }
      gl.drawBuffers([gl.NONE]);
    } else if (surf.ownerTex && surf.ownerTex.glTex) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, surf.ownerTex.glTex, surf.level || 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    } else {
      return false;
    }
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  }

  readRenderTargetPixels(surfPtr) {
    const gl = this.gl;
    const com = this.runtime.com;
    const surf = surfPtr ? com.get(surfPtr) : null;
    if (!surf || !surf.width || !surf.height) return null;
    const isDepth = isDepthFormat(surf.format);
    const dev = this.runtime.d3d9.device;
    let rec = null;
    for (const r of this.fbos.values()) {
      if (r.surfPtr === surfPtr || r.dsPtr === surfPtr) { rec = r; break; }
    }
    if (!rec && dev && dev.backBufferPtr === surfPtr && this.backFbo) rec = this.backFbo;
    let standalone = false;
    if (!rec) {
      standalone = true;
      if (!this._attachReadbackSurface(surf, isDepth)) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const s0 = this._st;
        s0.fbo = null; s0.fboIsBack = false; s0.curRt = null;
        return null;
      }
      rec = {
        fbo: this._scratchReadbackFbo(),
        width: surf.width, height: surf.height,
        isFlipped: true, isBackbuffer: false,
      };
    }
    const w = Math.min(Math.max(1, surf.width | 0), rec.width || surf.width);
    const h = Math.min(Math.max(1, surf.height | 0), rec.height || surf.height);
    let readFbo = rec.fbo;
    if (rec.isMultisample) {
      const res = this._ensureResolveFbo(rec.width, rec.height);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rec.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, res.fbo);
      gl.blitFramebuffer(0, 0, rec.width, rec.height, 0, 0, res.width, res.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      readFbo = res.fbo;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, readFbo);
    let data = null;
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      if (!isDepth) {
        data = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
      } else {
        const d32 = new Uint32Array(w * h);
        gl.readPixels(0, 0, w, h, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, d32);
        data = new Uint8Array(w * h * 4);
        for (let i = 0; i < w * h; i++) {
          const d = d32[i] >>> 0;
          data[i * 4] = d & 0xFF;
          data[i * 4 + 1] = (d >>> 8) & 0xFF;
          data[i * 4 + 2] = (d >>> 16) & 0xFF;
          data[i * 4 + 3] = 255;
        }
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const st = this._st;
    st.fbo = null; st.fboIsBack = false; st.curRt = null;
    if (data && !rec.isFlipped) {
      // GL rows are bottom-up. Offscreen render targets are drawn with the
      // projection flipped (already top-down for D3D); the backbuffer is not.
      const row = new Uint8Array(w * 4);
      for (let y = 0; y < (h >> 1); y++) {
        const a = y * w * 4, b = (h - 1 - y) * w * 4;
        row.set(data.subarray(a, a + w * 4));
        data.copyWithin(a, b, b + w * 4);
        data.set(row, b);
      }
    }
    if (standalone) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this._scratchReadbackFbo());
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, null, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    if (!data) return null;
    return { width: w, height: h, isDepth, data };
  }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: render-target textures keep pixels loaded before first use',
  `      for (let i = 0; i < allocLevels; i++) {
        const surf = com.get(tex.levels[i]);
        if (!surf) break;
        gl.texImage2D(gl.TEXTURE_2D, i, rtFmt.intFmt, surf.width, surf.height, 0, rtFmt.fmt, rtFmt.type, null);
        surf.dirty = false;
        maxUploaded = i;
      }`,
  `      const isRgbaFmt = (fmt === 21 || fmt === 22 || fmt === 32 || fmt === 33);
      for (let i = 0; i < allocLevels; i++) {
        const surf = com.get(tex.levels[i]);
        if (!surf) break;
        // A render-target texture may start with pixels the game loaded
        // (D3DXLoadSurfaceFromMemory / LockRect) before its first render.
        if (isRgbaFmt && surf.rgba) {
          gl.texImage2D(gl.TEXTURE_2D, i, rtFmt.intFmt, surf.width, surf.height, 0, rtFmt.fmt, rtFmt.type, surf.rgba);
          surf.rgba = null;
        } else if (isRgbaFmt && surf.bufPtr) {
          const rgba = decodeSurfaceToRGBA(mem.u8, surf.bufPtr, surf.width, surf.height, surf.pitch, surf.format);
          gl.texImage2D(gl.TEXTURE_2D, i, rtFmt.intFmt, surf.width, surf.height, 0, rtFmt.fmt, rtFmt.type, rgba);
        } else {
          gl.texImage2D(gl.TEXTURE_2D, i, rtFmt.intFmt, surf.width, surf.height, 0, rtFmt.fmt, rtFmt.type, null);
        }
        surf.dirty = false;
        maxUploaded = i;
      }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: DXT2/DXT4 hardware upload',
  `  _s3tcFormat(d3dFmt) {
    if (!this.s3tc) return null;
    if (d3dFmt === 0x31545844) return { glFmt: this.s3tc.COMPRESSED_RGBA_S3TC_DXT1_EXT, blockBytes: 8 };
    if (d3dFmt === 0x33545844) return { glFmt: this.s3tc.COMPRESSED_RGBA_S3TC_DXT3_EXT, blockBytes: 16 };
    if (d3dFmt === 0x35545844) return { glFmt: this.s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT, blockBytes: 16 };
    return null;
  }`,
  `  _s3tcFormat(d3dFmt) {
    if (!this.s3tc) return null;
    if (d3dFmt === 0x31545844) return { glFmt: this.s3tc.COMPRESSED_RGBA_S3TC_DXT1_EXT, blockBytes: 8 };
    if (d3dFmt === 0x33545844 || d3dFmt === 0x32545844) return { glFmt: this.s3tc.COMPRESSED_RGBA_S3TC_DXT3_EXT, blockBytes: 16 };
    if (d3dFmt === 0x35545844 || d3dFmt === 0x34545844) return { glFmt: this.s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT, blockBytes: 16 };
    return null;
  }`,
);

// ---------------------------------------------------------------------------
// src/runtime/d3d9.js
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: format byte sizes for 16-bit RGBA formats',
  `    case 21: case 22: case 31: case 32: case 33: case 34: case 35: case 36:
    case 62: case 63: case 64: case 75: case 77: case 80: return 4; // A8R8G8B8, X8R8G8B8, A2B10G10R10, G16R16, X8L8V8U8, Q8W8V8U8, V16U16, D24S8`,
  `    case 21: case 22: case 31: case 32: case 33: case 34:
    case 62: case 63: case 64: case 75: case 77: case 80: return 4; // A8R8G8B8, X8R8G8B8, A2B10G10R10, G16R16, X8L8V8U8, Q8W8V8U8, V16U16, D24S8
    case 35: case 36: return 8; // Q16W16V16U16, A16B16G16R16`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: DXT2/DXT4 surface size',
  `  if (fmt === 0x33545844 || fmt === 0x35545844 || fmt === 0x32495441) {
    return Math.max(1, (w + 3) >> 2) * Math.max(1, (h + 3) >> 2) * 16;
  }`,
  `  if (fmt === 0x33545844 || fmt === 0x32545844 || fmt === 0x35545844 || fmt === 0x34545844 || fmt === 0x32495441) {
    return Math.max(1, (w + 3) >> 2) * Math.max(1, (h + 3) >> 2) * 16;
  }`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: DXT2/DXT4 row pitch',
  `  if (fmt === 0x33545844 || fmt === 0x35545844 || fmt === 0x32495441) return Math.max(1, (w + 3) >> 2) * 16;`,
  `  if (fmt === 0x33545844 || fmt === 0x32545844 || fmt === 0x35545844 || fmt === 0x34545844 || fmt === 0x32495441) return Math.max(1, (w + 3) >> 2) * 16;`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: LockRect syncs render-target / depth pixels from the GPU',
  `    { name: 'LockRect', nArgs: 3, fn: (s) => {
      const lockedPtr = mem.arg(1);
      if (!s.bufPtr) {
        s.pitch = surfaceRowPitch(s.width, s.format);
        s.byteSize = Math.max(16, surfaceByteSize(s.width, s.height, s.format));
        s.bufPtr = mem.heapAlloc(s.byteSize, true);
      }
      mem.w32(lockedPtr + 0, s.pitch);
      mem.w32(lockedPtr + 4, s.bufPtr);
      return 0;
    }},`,
  `    { name: 'LockRect', nArgs: 3, fn: (s, ptr) => {
      const lockedPtr = mem.arg(1);
      if (!s.bufPtr) {
        s.pitch = surfaceRowPitch(s.width, s.format);
        s.byteSize = Math.max(16, surfaceByteSize(s.width, s.height, s.format));
        s.bufPtr = mem.heapAlloc(s.byteSize, true);
      }
      // Render targets and depth surfaces live in GPU memory; copy the
      // current image back before the game locks it to read pixels.
      // D3DLOCK_DISCARD (0x2000) means the game overwrites every pixel, so
      // skip the readback (and its GPU sync) in that case.
      const lockFlags = mem.arg(3) >>> 0;
      if ((s.usage & 3) !== 0 && (lockFlags & 0x2000) === 0 && !s.rgba && d3d.backend?.readRenderTargetPixels) {
        const pixels = d3d.backend.readRenderTargetPixels(ptr);
        if (pixels) storeReadbackOnSurface(s, pixels);
      }
      mem.w32(lockedPtr + 0, s.pitch);
      mem.w32(lockedPtr + 4, s.bufPtr);
      return 0;
    }},`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: occlusion GetData polls and reports S_FALSE while pending',
  `    { name: 'GetData', nArgs: 3, fn: (s) => {
      const p = mem.arg(1), sz = mem.arg(2);
      let val = 1;
      if (s.qType === 9 && d3d.backend?.getOcclusionQueryData) {
        val = d3d.backend.getOcclusionQueryData(s);
      }
      if (p && sz >= 4) mem.w32(p, val >>> 0);
      return 0; // S_OK (non-stalling)
    }},`,
  `    { name: 'GetData', nArgs: 3, fn: (s) => {
      const p = mem.arg(1), sz = mem.arg(2), flags = mem.arg(3);
      if (s.qType === 9 && d3d.backend?.getOcclusionQueryData) {
        const q = d3d.backend.getOcclusionQueryData(s, (flags & 1) !== 0);
        if (p && sz >= 4) mem.w32(p, ((q && q.lastVal) ? q.lastVal : 0) >>> 0);
        return (q && q.hasResult) ? 0 : 1; // S_FALSE while the GPU query is pending
      }
      if (p && sz >= 4) mem.w32(p, 0);
      return 0;
    }},`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: occlusion query starts with no result',
  `      const ptr = com.createObject('IDirect3DQuery9', { devPtr, qType, glQuery: null, lastVal: 1, active: false, pending: false }, 16);`,
  `      const ptr = com.createObject('IDirect3DQuery9', { devPtr, qType, glQuery: null, lastVal: 0, hasResult: false, active: false, pending: false }, 16);`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: GetRenderTargetData / GetFrontBufferData read the render target back',
  `  M(32, 'GetRenderTargetData', 2, () => 0);
  M(33, 'GetFrontBufferData', 2, () => 0);`,
  `  M(32, 'GetRenderTargetData', 2, (s) => {
    const srcPtr = mem.arg(1) >>> 0, dstPtr = mem.arg(2) >>> 0;
    const src = srcPtr ? com.get(srcPtr) : null;
    const dst = dstPtr ? com.get(dstPtr) : null;
    if (src && dst && d3d.backend?.readRenderTargetPixels) {
      const pixels = d3d.backend.readRenderTargetPixels(srcPtr);
      if (pixels) storeReadbackOnSurface(dst, pixels);
    }
    return 0;
  });
  M(33, 'GetFrontBufferData', 2, (s) => {
    const dstPtr = mem.arg(2) >>> 0;
    const dst = dstPtr ? com.get(dstPtr) : null;
    const dev = d3d.device;
    if (dst && dev && d3d.backend?.readRenderTargetPixels) {
      const pixels = d3d.backend.readRenderTargetPixels(dev.backBufferPtr);
      if (pixels) storeReadbackOnSurface(dst, pixels);
    }
    return 0;
  });`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: CPU readback storage helper',
  `  function storeRgbaOnSurface(surf, rgba) {`,
  `  function ensureReadbackBuffer(surf) {
    if (!surf.bufPtr) {
      surf.pitch = surfaceRowPitch(surf.width, surf.format);
      surf.byteSize = Math.max(16, surfaceByteSize(surf.width, surf.height, surf.format));
      surf.bufPtr = mem.heapAlloc(surf.byteSize, true);
    }
    return surf.bufPtr;
  }

  function writeRgbaToSurface(surf, rgba, sw, sh) {
    const w = surf.width, h = surf.height;
    const pixels = (sw === w && sh === h) ? rgba : resampleRGBA(rgba, sw, sh, w, h);
    ensureReadbackBuffer(surf);
    const fmt = surf.format;
    const bpp = bytesPerPixelForD3DFormat(fmt);
    const pitch = surf.pitch;
    for (let y = 0; y < h; y++) {
      const row = surf.bufPtr + y * pitch;
      for (let x = 0; x < w; x++) {
        const si = (y * w + x) * 4;
        const r = pixels[si], g = pixels[si + 1], b = pixels[si + 2], a = pixels[si + 3];
        const di = row + x * bpp;
        if (fmt === 32 || fmt === 33) {
          mem.u8[di] = r; mem.u8[di + 1] = g; mem.u8[di + 2] = b; mem.u8[di + 3] = fmt === 32 ? a : 255;
        } else if (fmt === 20) {
          mem.u8[di] = b; mem.u8[di + 1] = g; mem.u8[di + 2] = r;
        } else if (fmt === 23) {
          mem.w16(di, (((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)) & 0xFFFF);
        } else if (fmt === 25) {
          mem.w16(di, (((a >= 128 ? 1 : 0) << 15) | ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)) & 0xFFFF);
        } else if (fmt === 26) {
          mem.w16(di, (((a >> 4) << 12) | ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)) & 0xFFFF);
        } else if (fmt === 28) {
          mem.u8[di] = a;
        } else if (fmt === 50) {
          mem.u8[di] = (r * 77 + g * 150 + b * 29) >> 8;
        } else if (fmt === 51) {
          mem.u8[di] = (r * 77 + g * 150 + b * 29) >> 8; mem.u8[di + 1] = a;
        } else {
          mem.u8[di] = b; mem.u8[di + 1] = g; mem.u8[di + 2] = r; mem.u8[di + 3] = a;
        }
      }
    }
    surf.dirty = true;
    if (surf.ownerTex) {
      surf.ownerTex.dirty = true;
      markDirty(16);
    }
  }

  function storeReadbackOnSurface(surf, pixels) {
    if (!surf || !pixels || !pixels.data) return;
    if (!pixels.isDepth) {
      writeRgbaToSurface(surf, pixels.data, pixels.width, pixels.height);
      return;
    }
    const fmt = surf.format;
    const isDepthDst = (fmt === 70 || fmt === 75 || fmt === 77 || fmt === 80);
    if (!isDepthDst) {
      const sw = pixels.width, sh = pixels.height;
      const rgba = new Uint8Array(sw * sh * 4);
      for (let i = 0; i < sw * sh; i++) {
        const d = pixels.data[i * 4] | (pixels.data[i * 4 + 1] << 8) | (pixels.data[i * 4 + 2] << 16);
        const g = Math.max(0, Math.min(255, Math.round((d / 16777215) * 255)));
        rgba[i * 4] = g; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = g; rgba[i * 4 + 3] = 255;
      }
      writeRgbaToSurface(surf, rgba, sw, sh);
      return;
    }
    ensureReadbackBuffer(surf);
    const w = Math.min(surf.width, pixels.width);
    const h = Math.min(surf.height, pixels.height);
    for (let y = 0; y < h; y++) {
      const row = surf.bufPtr + y * surf.pitch;
      for (let x = 0; x < w; x++) {
        const si = (y * pixels.width + x) * 4;
        const d = pixels.data[si] | (pixels.data[si + 1] << 8) | (pixels.data[si + 2] << 16);
        if (fmt === 70 || fmt === 80) {
          mem.w16(row + x * 2, Math.max(0, Math.min(0xFFFF, d >>> 8)));
        } else {
          mem.w32(row + x * 4, (d & 0xFFFFFF) >>> 0);
        }
      }
    }
    surf.dirty = true;
  }

  function storeRgbaOnSurface(surf, rgba) {`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: D3DXLoadSurfaceFromMemory honours NULL/offset source rect and colour key',
  `  thunks.register('d3dx9_30.dll', 'D3DXLoadSurfaceFromMemory', () => {
    // (pDestSurface, pDestPalette, pDestRect, pSrcMemory, SrcFormat, SrcPitch, pSrcPalette, pSrcRect, Filter, ColorKey)
    const dstSurf = com.get(mem.arg(0));
    const srcPtr = mem.arg(3), srcFmt = mem.arg(4), srcPitch = mem.arg(5), srcRectPtr = mem.arg(7);
    if (dstSurf && srcPtr && srcRectPtr) {
      const l = mem.ri32(srcRectPtr), t = mem.ri32(srcRectPtr + 4);
      const r = mem.ri32(srcRectPtr + 8), b = mem.ri32(srcRectPtr + 12);
      const sw = Math.max(1, r - l), sh = Math.max(1, b - t);
      const rgba = decodeSurfaceToRGBA(mem.u8, srcPtr, sw, sh, srcPitch, srcFmt);
      const resized = resampleRGBA(rgba, sw, sh, dstSurf.width, dstSurf.height);
      storeRgbaOnSurface(dstSurf, resized);
    }
    mem.retStdcall(0, 10);
  }, 10);`,
  `  thunks.register('d3dx9_30.dll', 'D3DXLoadSurfaceFromMemory', () => {
    // (pDestSurface, pDestPalette, pDestRect, pSrcMemory, SrcFormat, SrcPitch, pSrcPalette, pSrcRect, Filter, ColorKey)
    const dstSurf = com.get(mem.arg(0));
    const srcPtr = mem.arg(3), srcFmt = mem.arg(4), srcPitch = mem.arg(5), srcRectPtr = mem.arg(7);
    const colorKey = mem.arg(9) >>> 0;
    if (dstSurf && srcPtr) {
      // A NULL source rect means the whole source image: use the destination
      // size. A non-NULL rect starts at (l, t) inside the source image.
      let srcOff = srcPtr;
      let sw = dstSurf.width, sh = dstSurf.height;
      if (srcRectPtr) {
        const l = mem.ri32(srcRectPtr), t = mem.ri32(srcRectPtr + 4);
        const r = mem.ri32(srcRectPtr + 8), b = mem.ri32(srcRectPtr + 12);
        sw = Math.max(1, r - l);
        sh = Math.max(1, b - t);
        const isBlock = (srcFmt === 0x31545844 || srcFmt === 0x33545844 || srcFmt === 0x32545844 ||
          srcFmt === 0x35545844 || srcFmt === 0x34545844 || srcFmt === 0x32495441);
        if (!isBlock) {
          const bpp = bytesPerPixelForD3DFormat(srcFmt);
          srcOff = srcPtr + t * srcPitch + l * bpp;
        }
      }
      const rgba = decodeSurfaceToRGBA(mem.u8, srcOff, sw, sh, srcPitch, srcFmt);
      if (colorKey) {
        const kr = (colorKey >>> 16) & 0xFF, kg = (colorKey >>> 8) & 0xFF, kb = colorKey & 0xFF;
        for (let i = 0; i < rgba.length; i += 4) {
          if (rgba[i] === kr && rgba[i + 1] === kg && rgba[i + 2] === kb) rgba[i + 3] = 0;
        }
      }
      const resized = resampleRGBA(rgba, sw, sh, dstSurf.width, dstSurf.height);
      storeRgbaOnSurface(dstSurf, resized);
    }
    mem.retStdcall(0, 10);
  }, 10);`,
);

// ---------------------------------------------------------------------------
// src/runtime/dxt.js
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/dxt.js',
  'dxt: DXT2/DXT4 decode + fast 32-bit BGRA/RGBA path',
  `export function decodeSurfaceToRGBA(srcU8, srcOff, width, height, pitch, format) {
  if (format === 0x31545844) return decodeDXT1(srcU8, srcOff, width, height);
  if (format === 0x33545844) return decodeDXT3(srcU8, srcOff, width, height);
  if (format === 0x35545844) return decodeDXT5(srcU8, srcOff, width, height);
  if (format === 0x32495441) return decodeATI2(srcU8, srcOff, width, height);

  const out = new Uint8Array(width * height * 4);`,
  `export function decodeSurfaceToRGBA(srcU8, srcOff, width, height, pitch, format) {
  if (format === 0x31545844) return decodeDXT1(srcU8, srcOff, width, height);
  if (format === 0x33545844 || format === 0x32545844) return decodeDXT3(srcU8, srcOff, width, height);
  if (format === 0x35545844 || format === 0x34545844) return decodeDXT5(srcU8, srcOff, width, height);
  if (format === 0x32495441) return decodeATI2(srcU8, srcOff, width, height);

  // Fast 32-bit path for the common BGRA/RGBA surfaces (word-at-a-time, no
  // per-channel JS loops). Only used when the rows are 4-byte aligned.
  if ((format === 21 || format === 22 || format === 32 || format === 33) &&
      ((srcU8.byteOffset + srcOff) & 3) === 0 && (pitch & 3) === 0) {
    const out32 = new Uint32Array(width * height);
    const swap = format === 21 || format === 22;
    const forceA = format === 22 || format === 33;
    for (let y = 0; y < height; y++) {
      const srcRow = new Uint32Array(srcU8.buffer, srcU8.byteOffset + srcOff + y * pitch, width);
      const dstRow = y * width;
      for (let x = 0; x < width; x++) {
        let w32 = srcRow[x];
        if (swap) {
          // LE bytes B,G,R,A -> R,G,B,A (swap the R and B byte lanes)
          w32 = ((w32 & 0xFF00FF00) | ((w32 & 0xFF) << 16) | ((w32 >>> 16) & 0xFF)) >>> 0;
        }
        if (forceA) w32 = (w32 | 0xFF000000) >>> 0;
        out32[dstRow + x] = w32;
      }
    }
    return new Uint8Array(out32.buffer);
  }

  const out = new Uint8Array(width * height * 4);`,
);

console.log(`[round7] ${count} web fixes applied to ${root}`);
