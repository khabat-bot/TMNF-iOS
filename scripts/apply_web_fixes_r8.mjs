#!/usr/bin/env node
// Round 8 fixes, applied to the staged Web/ site after the round 7 fixes.
//
// Follow-up from the iPhone test of bd64e9b (issue #1 comments):
//  - frame rate still ~28-30 fps and the WebView rAF itself is ~28 Hz
//  - the missing texture still shows the red/black checker
//  - the red glow showing for a moment then hiding matches the real game
//  - Stadium A07 is very dark: the map's lights do not light the geometry
//
// Changes:
//  1. Frame profile: the page measures the emulated step time, present time,
//     draw calls, texture uploads, readbacks, VAO/program switches per
//     interval and exposes them in window.__tmnfPerf. The app shows them in
//     the FPS alert. GetRenderTargetData now defers its GPU readback until
//     the destination surface is locked, and only the locked rect is read;
//     the unconditional LockRect readback added in round 7 is gone.
//  2. Texture diagnostics: VFS logs missing texture files (and substitutes a
//     small white DDS so the game never shows its checker placeholder),
//     unsupported surface formats are logged, and the log/miss list is
//     exposed to the app.
//  3. Fixed-function lighting: SetLight / LightEnable / SetMaterial were
//     no-ops (the first two were HLE-patched no-ops). They are now stored
//     and the FFP vertex shader applies D3D9 point / spot / directional
//     lights and material colours in view space.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r8.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round8] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round8] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round8] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: log ring, texture diagnostics, white DDS fallback, frame profile
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: log ring + texture diagnostics',
  `function appendLog(msg) {
  console.log(msg);
}`,
  `function appendLog(msg) {
  console.log(msg);
  try {
    if (!window.__tmnfLog) window.__tmnfLog = [];
    window.__tmnfLog.push(String(msg));
    if (window.__tmnfLog.length > 200) window.__tmnfLog.splice(0, window.__tmnfLog.length - 200);
  } catch {}
}

// Diagnostics for the app: missing texture files, substituted textures and
// surface formats the decoder does not know. Shown in the FPS alert.
window.__tmnfDiag = window.__tmnfDiag || { missing: [], fallbacks: [], formats: [] };
window.__tmnfTexDiag = function (fmt, w, h) {
  try {
    const label = '0x' + (fmt >>> 0).toString(16) + ' ' + w + 'x' + h;
    if (!window.__tmnfDiag.formats.includes(label)) {
      window.__tmnfDiag.formats.push(label);
      appendLog('[TEX] Unsupported surface format ' + label);
    }
  } catch {}
};

// Minimal valid 8x8 white DDS (A8R8G8B8) returned when a .dds file the game
// asks for is not in the installed files, so the missing-texture checker is
// not shown.
function makeWhiteDds() {
  const w = 8, h = 8, size = 128 + w * h * 4;
  const buf = new ArrayBuffer(size);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  dv.setUint32(0, 0x20534444, true); // "DDS "
  dv.setUint32(4, 124, true);
  dv.setUint32(8, 0x00081007, true); // CAPS|HEIGHT|WIDTH|PIXELFORMAT|PITCH
  dv.setUint32(12, h, true);
  dv.setUint32(16, w, true);
  dv.setUint32(20, w * 4, true);
  dv.setUint32(28, 1, true);
  dv.setUint32(76, 32, true);
  dv.setUint32(80, 0x41, true);
  dv.setUint32(88, 32, true);
  dv.setUint32(92, 0x00FF0000, true);
  dv.setUint32(96, 0x0000FF00, true);
  dv.setUint32(100, 0x000000FF, true);
  dv.setUint32(104, 0xFF000000, true);
  dv.setUint32(108, 0x1000, true);
  for (let i = 128; i < size; i += 4) {
    u8[i] = 220; u8[i + 1] = 220; u8[i + 2] = 220; u8[i + 3] = 255;
  }
  return u8;
}`,
);

replaceOnce(
  'main.js',
  'main: wire VFS texture diagnostics + fallback',
  `    const vfs = new VirtualFS(disk);`,
  `    const vfs = new VirtualFS(disk);
    vfs.fallbackDds = makeWhiteDds();
    vfs.onFileOpen = (p, found) => {
      if (found || !/\\.(dds|tga|bmp|jpg|jpeg|png)$/i.test(p)) return;
      const d = window.__tmnfDiag;
      if (!d.missing.includes(p)) {
        d.missing.push(p);
        if (d.missing.length > 20) d.missing.shift();
        appendLog('[VFS] Texture file missing: ' + p);
      }
    };
    vfs.onFallback = (p) => {
      const d = window.__tmnfDiag;
      if (d.fallbacks.length < 20) d.fallbacks.push(p);
      appendLog('[VFS] White texture substituted for missing ' + p);
    };`,
);

replaceOnce(
  'main.js',
  'main: frame profile accumulators',
  `    let lastFrames = 0;
    let booting = true;
    let frameCreditMs = 0;
    let rafTicks = 0;`,
  `    let lastFrames = 0;
    let booting = true;
    let frameCreditMs = 0;
    let rafTicks = 0;
    let perfTicks = 0;
    let perfStepMs = 0;
    let lastDrawCalls = 0;
    let lastTexUploads = 0;
    let lastReadbacks = 0;
    let lastVaos = 0;
    let lastProgSwitches = 0;`,
);

replaceOnce(
  'main.js',
  'main: time the emulated step per rAF',
  `          const tickStart = performance.now();
          let res;
          do {
            const drawsBefore = runtime.d3d9.drawCalls;`,
  `          const tickStart = performance.now();
          let res;
          let stepMsThisTick = 0;
          do {
            const drawsBefore = runtime.d3d9.drawCalls;`,
);

replaceOnce(
  'main.js',
  'main: measure stepFrame time',
  `            const budget = 25000000;
            res = runtime.stepFrame(budget);`,
  `            const budget = 25000000;
            const emuStart = performance.now();
            res = runtime.stepFrame(budget);
            stepMsThisTick += performance.now() - emuStart;`,
);

replaceOnce(
  'main.js',
  'main: count profiled rAF work',
  `          } while (performance.now() - tickStart < 60 && !runtime.win32.exited);`,
  `          } while (performance.now() - tickStart < 60 && !runtime.win32.exited);
          perfTicks++;
          perfStepMs += stepMsThisTick;`,
);

replaceOnce(
  'main.js',
  'main: expose frame profile and texture diagnostics to the app',
  `        // Read by the native app to show the measured frame rate and the
        // WebView screen update rate next to the FPS setting.
        window.__tmnfPerf = {
          fps: parseFloat(fpsStr),
          rafFps: Math.round(rafFps * 10) / 10,
          rafMs: Math.round(vsyncMs * 100) / 100,
          limit: frameLimitMs > 0 ? Math.round(1000 / frameLimitMs) : 0,
          frames: frames
        };`,
  `        // Read by the native app to show the measured frame rate, the
        // WebView screen update rate and the frame time breakdown next to
        // the FPS setting.
        const rs = runtime.renderer ? runtime.renderer.stats : null;
        const drawsDelta = runtime.d3d9.drawCalls - lastDrawCalls;
        const framesDelta = frames - lastFrames;
        const texUploads = rs ? rs.texUploads - lastTexUploads : 0;
        const readbacks = rs ? rs.readbacks - lastReadbacks : 0;
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;
        const progSwitches = rs ? rs.progSwitches - lastProgSwitches : 0;
        lastDrawCalls = runtime.d3d9.drawCalls;
        lastTexUploads = rs ? rs.texUploads : 0;
        lastReadbacks = rs ? rs.readbacks : 0;
        lastVaos = rs ? rs.vaosCreated : 0;
        lastProgSwitches = rs ? rs.progSwitches : 0;
        window.__tmnfPerf = {
          fps: parseFloat(fpsStr),
          rafFps: Math.round(rafFps * 10) / 10,
          rafMs: Math.round(vsyncMs * 100) / 100,
          limit: frameLimitMs > 0 ? Math.round(1000 / frameLimitMs) : 0,
          frames: frames,
          stepMs: perfTicks > 0 ? Math.round((perfStepMs / perfTicks) * 10) / 10 : 0,
          presentMs: rs ? Math.round((rs.presentMs || 0) * 10) / 10 : 0,
          draws: drawsDelta,
          drawsPerFrame: framesDelta > 0 ? Math.round((drawsDelta / framesDelta) * 10) / 10 : 0,
          texUploads: texUploads,
          readbacks: readbacks,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };
        perfTicks = 0;
        perfStepMs = 0;`,
);

// ---------------------------------------------------------------------------
// src/runtime/vfs.js: texture open diagnostics + missing-DDS fallback
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/vfs.js',
  'vfs: report texture opens and misses',
  `      if (st && !st.isDir) {
        if (creationDisp === 2 || creationDisp === 5) {
          data = new Uint8Array(0);
          this.writeMemFile(norm, data);
          memEntry = this.memFiles.get(lower);
        } else if (typeof this.backend.readRangeSync === 'function') {
          // Lazy Range-backed handle: zero network I/O on open/stat/seek, only fetches pages actually read!
          lazyRel = rel;
          lazySize = st.size;
        } else {
          data = this.backend.readFileSync(rel);
        }
      } else {
        // File doesn't exist
        if (creationDisp === 1 || creationDisp === 2 || creationDisp === 4) {
          // CREATE_NEW / CREATE_ALWAYS / OPEN_ALWAYS
          data = new Uint8Array(0);
          this.writeMemFile(norm, data);
          memEntry = this.memFiles.get(lower);
        } else {
          return -1; // INVALID_HANDLE_VALUE
        }
      }`,
  `      if (st && !st.isDir) {
        if (creationDisp === 2 || creationDisp === 5) {
          data = new Uint8Array(0);
          this.writeMemFile(norm, data);
          memEntry = this.memFiles.get(lower);
        } else if (typeof this.backend.readRangeSync === 'function') {
          // Lazy Range-backed handle: zero network I/O on open/stat/seek, only fetches pages actually read!
          lazyRel = rel;
          lazySize = st.size;
        } else {
          data = this.backend.readFileSync(rel);
        }
        if (this.onFileOpen) this.onFileOpen(norm, true);
      } else {
        // File doesn't exist
        if (this.onFileOpen) this.onFileOpen(norm, false);
        if (creationDisp === 1 || creationDisp === 2 || creationDisp === 4) {
          // CREATE_NEW / CREATE_ALWAYS / OPEN_ALWAYS
          data = new Uint8Array(0);
          this.writeMemFile(norm, data);
          memEntry = this.memFiles.get(lower);
        } else if (this.fallbackDds && /\\.dds$/i.test(norm)) {
          // The engine shows its red/black missing-texture checker when a
          // texture file cannot be opened. Give it a neutral white texture
          // instead of failing the open.
          data = new Uint8Array(this.fallbackDds);
          this.writeMemFile(norm, data);
          memEntry = this.memFiles.get(lower);
          if (this.onFallback) this.onFallback(norm);
        } else {
          return -1; // INVALID_HANDLE_VALUE
        }
      }`,
);

// ---------------------------------------------------------------------------
// src/runtime/dxt.js: log formats the decoder does not know
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/dxt.js',
  'dxt: log unsupported surface formats',
  `      } else {
        out[di] = 255; out[di + 1] = 255; out[di + 2] = 255; out[di + 3] = 255;
      }`,
  `      } else {
        if (typeof globalThis.__tmnfTexDiag === 'function') globalThis.__tmnfTexDiag(format, width, height);
        out[di] = 255; out[di + 1] = 255; out[di + 2] = 255; out[di + 3] = 255;
      }`,
);

// ---------------------------------------------------------------------------
// src/runtime/hle_fast.js: stop swallowing SetMaterial / LightEnable
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/hle_fast.js',
  'hle: let SetMaterial and LightEnable reach the JS device handlers',
  `    [49, 60],  // SetMaterial (no-op)
    [53, 61],  // LightEnable (no-op)
`,
  ``,
);

// ---------------------------------------------------------------------------
// src/runtime/d3d9.js: lights, material, defaults, deferred readback
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: D3D9 lighting / material state + defaults',
  `  M(49, 'SetMaterial', 1, () => 0);
  M(50, 'GetMaterial', 1, () => 0);
  M(51, 'SetLight', 2, () => 0);
  M(52, 'GetLight', 2, () => 0);
  M(53, 'LightEnable', 2, () => 0);`,
  `  M(49, 'SetMaterial', 1, (s) => {
    const p = mem.arg(1);
    if (p) {
      const f = (off) => [mem.rf32(p + off), mem.rf32(p + off + 4), mem.rf32(p + off + 8), mem.rf32(p + off + 12)];
      s.material = {
        diffuse: f(0), ambient: f(16), specular: f(32), emissive: f(48),
        power: mem.rf32(p + 64),
      };
      s.lightingVer = (s.lightingVer || 0) + 1;
      s.sharedU32[13] |= 1;
    }
    return 0;
  });
  M(50, 'GetMaterial', 1, (s) => {
    const p = mem.arg(1), m = s.material;
    if (p && m) {
      const w = (off, a) => { for (let i = 0; i < 4; i++) mem.wf32(p + off + i * 4, a[i]); };
      w(0, m.diffuse); w(16, m.ambient); w(32, m.specular); w(48, m.emissive);
      mem.wf32(p + 64, m.power);
    }
    return 0;
  });
  M(51, 'SetLight', 2, (s) => {
    const idx = mem.arg(1) & 7, p = mem.arg(2);
    if (p) {
      const f = (off) => ({ r: mem.rf32(p + off), g: mem.rf32(p + off + 4), b: mem.rf32(p + off + 8), a: mem.rf32(p + off + 12) });
      if (!s.lights) s.lights = new Array(8).fill(null);
      s.lights[idx] = {
        type: mem.ri32(p),
        diffuse: f(4), specular: f(20), ambient: f(36),
        position: { x: mem.rf32(p + 52), y: mem.rf32(p + 56), z: mem.rf32(p + 60) },
        direction: { x: mem.rf32(p + 64), y: mem.rf32(p + 68), z: mem.rf32(p + 72) },
        range: mem.rf32(p + 76), falloff: mem.rf32(p + 80),
        atten0: mem.rf32(p + 84), atten1: mem.rf32(p + 88), atten2: mem.rf32(p + 92),
        theta: mem.rf32(p + 96), phi: mem.rf32(p + 100),
      };
      s.lightingVer = (s.lightingVer || 0) + 1;
      s.sharedU32[13] |= 1;
    }
    return 0;
  });
  M(52, 'GetLight', 2, (s) => {
    const idx = mem.arg(1) & 7, p = mem.arg(2), L = s.lights ? s.lights[idx] : null;
    if (p && L) {
      const wc = (off, c) => { mem.wf32(p + off, c.r); mem.wf32(p + off + 4, c.g); mem.wf32(p + off + 8, c.b); mem.wf32(p + off + 12, c.a); };
      mem.w32(p, L.type); wc(4, L.diffuse); wc(20, L.specular); wc(36, L.ambient);
      mem.wf32(p + 52, L.position.x); mem.wf32(p + 56, L.position.y); mem.wf32(p + 60, L.position.z);
      mem.wf32(p + 64, L.direction.x); mem.wf32(p + 68, L.direction.y); mem.wf32(p + 72, L.direction.z);
      mem.wf32(p + 76, L.range); mem.wf32(p + 80, L.falloff);
      mem.wf32(p + 84, L.atten0); mem.wf32(p + 88, L.atten1); mem.wf32(p + 92, L.atten2);
      mem.wf32(p + 96, L.theta); mem.wf32(p + 100, L.phi);
    }
    return 0;
  });
  M(53, 'LightEnable', 2, (s) => {
    const idx = mem.arg(1) & 7;
    if (!s.lightEnabled) s.lightEnabled = [false, false, false, false, false, false, false, false];
    s.lightEnabled[idx] = (mem.arg(2) !== 0);
    s.lightingVer = (s.lightingVer || 0) + 1;
    s.sharedU32[13] |= 1;
    return 0;
  });`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: D3D9 default render states for lighting',
  `      renderStates[207] = 2;         // SRCBLENDALPHA = ONE
      renderStates[208] = 1;         // DESTBLENDALPHA = ZERO
      renderStates[209] = 1;         // BLENDOPALPHA = ADD`,
  `      renderStates[207] = 2;         // SRCBLENDALPHA = ONE
      renderStates[208] = 1;         // DESTBLENDALPHA = ZERO
      renderStates[209] = 1;         // BLENDOPALPHA = ADD
      renderStates[137] = 1;         // LIGHTING = TRUE (D3D9 default)
      renderStates[140] = 1;         // LOCALVIEWER = TRUE
      renderStates[141] = 1;         // COLORVERTEX = TRUE
      renderStates[145] = 0;         // AMBIENTMATERIALSOURCE = MATERIAL
      renderStates[146] = 1;         // DIFFUSEMATERIALSOURCE = COLOR1
      renderStates[147] = 0;         // SPECULARMATERIALSOURCE = MATERIAL
      renderStates[148] = 0;         // EMISSIVEMATERIALSOURCE = MATERIAL`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: lighting state on the device object',
  `        vsConstF,
        psConstF,`,
  `        lights: new Array(8).fill(null),
        lightEnabled: [false, false, false, false, false, false, false, false],
        material: null,
        lightingVer: 1,
        vsConstF,
        psConstF,`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: autogen mip textures get their full level chain',
  `    let lvls = reqLvls;
    if (lvls === 0) {
      lvls = 1;`,
  `    let lvls = reqLvls;
    if (lvls === 0 || ((usage & 0x400) !== 0 && lvls === 1)) {
      lvls = 1;`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: GetRenderTargetData defers readback to LockRect',
  `  M(32, 'GetRenderTargetData', 2, (s) => {
    const srcPtr = mem.arg(1) >>> 0, dstPtr = mem.arg(2) >>> 0;
    const src = srcPtr ? com.get(srcPtr) : null;
    const dst = dstPtr ? com.get(dstPtr) : null;
    if (src && dst && d3d.backend?.readRenderTargetPixels) {
      const pixels = d3d.backend.readRenderTargetPixels(srcPtr);
      if (pixels) storeReadbackOnSurface(dst, pixels);
    }
    return 0;
  });`,
  `  M(32, 'GetRenderTargetData', 2, (s) => {
    const srcPtr = mem.arg(1) >>> 0, dstPtr = mem.arg(2) >>> 0;
    const src = srcPtr ? com.get(srcPtr) : null;
    const dst = dstPtr ? com.get(dstPtr) : null;
    if (src && dst) {
      // Defer the GPU readback to the destination surface's LockRect: the
      // game locks the system surface to read the pixels, so the sync only
      // happens once, when the pixels are actually asked for.
      dst._pendingReadback = srcPtr;
    }
    return 0;
  });`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: LockRect performs the pending readback (and only the locked rect)',
  `      // Render targets and depth surfaces live in GPU memory; copy the
      // current image back before the game locks it to read pixels.
      // D3DLOCK_DISCARD (0x2000) means the game overwrites every pixel, so
      // skip the readback (and its GPU sync) in that case.
      const lockFlags = mem.arg(3) >>> 0;
      if ((s.usage & 3) !== 0 && (lockFlags & 0x2000) === 0 && !s.rgba && d3d.backend?.readRenderTargetPixels) {
        const pixels = d3d.backend.readRenderTargetPixels(ptr);
        if (pixels) storeReadbackOnSurface(s, pixels);
      }`,
  `      // GetRenderTargetData deferred its GPU readback until the game locks
      // the destination surface. Read only the locked rect (in D3D top-left
      // coordinates) when the source and destination sizes match.
      if (s._pendingReadback && d3d.backend?.readRenderTargetPixels) {
        const srcPtr = s._pendingReadback;
        s._pendingReadback = 0;
        const src = com.get(srcPtr);
        let rect = null;
        const rectPtr = mem.arg(2);
        if (rectPtr && src && src.width === s.width && src.height === s.height) {
          rect = { l: mem.ri32(rectPtr), t: mem.ri32(rectPtr + 4), r: mem.ri32(rectPtr + 8), b: mem.ri32(rectPtr + 12) };
        }
        const pixels = d3d.backend.readRenderTargetPixels(srcPtr, rect);
        if (pixels) storeReadbackOnSurface(s, pixels);
      }`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: fast RGBA write-back + rect-limited store',
  `  function writeRgbaToSurface(surf, rgba, sw, sh) {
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
  }`,
  `  function writeRgbaToSurface(surf, rgba, sw, sh, rect) {
    const w = surf.width, h = surf.height;
    const dst = rect || { l: 0, t: 0, r: w, b: h };
    const pixels = rect ? rgba : ((sw === w && sh === h) ? rgba : resampleRGBA(rgba, sw, sh, w, h));
    const pwid = rect ? sw : w;
    ensureReadbackBuffer(surf);
    const fmt = surf.format;
    const bpp = bytesPerPixelForD3DFormat(fmt);
    const pitch = surf.pitch;
    // Fast word path for the common 32-bit formats (rect or full surface)
    if ((fmt === 21 || fmt === 22 || fmt === 32 || fmt === 33) &&
        ((mem.u8.byteOffset + surf.bufPtr) & 3) === 0 && (pitch & 3) === 0) {
      const dst32 = new Uint32Array(mem.u8.buffer, mem.u8.byteOffset + surf.bufPtr, (h * pitch) >> 2);
      const strideW = pitch >> 2;
      const swap = fmt === 21 || fmt === 22;
      const forceA = fmt === 22 || fmt === 33;
      for (let y = dst.t; y < dst.b; y++) {
        const row = y * strideW;
        const sy = y - dst.t;
        for (let x = dst.l; x < dst.r; x++) {
          const si = (sy * pwid + (x - dst.l)) * 4;
          let w32 = (pixels[si] | (pixels[si + 1] << 8) | (pixels[si + 2] << 16) | (pixels[si + 3] << 24)) >>> 0;
          if (swap) w32 = ((w32 & 0xFF00FF00) | ((w32 & 0xFF) << 16) | ((w32 >>> 16) & 0xFF)) >>> 0;
          if (forceA) w32 = (w32 | 0xFF000000) >>> 0;
          dst32[row + x] = w32;
        }
      }
      surf.dirty = true;
      if (surf.ownerTex) { surf.ownerTex.dirty = true; markDirty(16); }
      return;
    }
    for (let y = dst.t; y < dst.b; y++) {
      const row = surf.bufPtr + y * pitch;
      const sy = y - dst.t;
      for (let x = dst.l; x < dst.r; x++) {
        const si = (sy * pwid + (x - dst.l)) * 4;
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
  }`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: pass readback rect through the store helper',
  `  function storeReadbackOnSurface(surf, pixels) {
    if (!surf || !pixels || !pixels.data) return;
    if (!pixels.isDepth) {
      writeRgbaToSurface(surf, pixels.data, pixels.width, pixels.height);
      return;
    }`,
  `  function storeReadbackOnSurface(surf, pixels) {
    if (!surf || !pixels || !pixels.data) return;
    if (!pixels.isDepth) {
      writeRgbaToSurface(surf, pixels.data, pixels.width, pixels.height, pixels.rect || null);
      return;
    }`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: stats counters for the frame profile',
  `    this.stats = { compiledPrograms: 0, shaderErrors: 0, drawsThisFrame: 0 };`,
  `    this.stats = {
      compiledPrograms: 0, shaderErrors: 0, drawsThisFrame: 0,
      texUploads: 0, readbacks: 0, vaosCreated: 0, progSwitches: 0, presentMs: 0,
    };`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count texture uploads',
  `  uploadTexture(tex) {
    const gl = this.gl;
    const isNew = !tex.glTex;`,
  `  uploadTexture(tex) {
    const gl = this.gl;
    this.stats.texUploads++;
    const isNew = !tex.glTex;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count cube texture uploads',
  `  uploadCubeTexture(cube) {
    const gl = this.gl;
    const isNew = !cube.glTex;`,
  `  uploadCubeTexture(cube) {
    const gl = this.gl;
    this.stats.texUploads++;
    const isNew = !cube.glTex;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count readbacks, support a locked rect',
  `  readRenderTargetPixels(surfPtr) {
    const gl = this.gl;
    const com = this.runtime.com;`,
  `  readRenderTargetPixels(surfPtr, rect) {
    const gl = this.gl;
    this.stats.readbacks++;
    const com = this.runtime.com;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: read only the requested rect from the render target',
  `    const w = Math.min(Math.max(1, surf.width | 0), rec.width || surf.width);
    const h = Math.min(Math.max(1, surf.height | 0), rec.height || surf.height);
    let readFbo = rec.fbo;`,
  `    const fullW = Math.min(Math.max(1, surf.width | 0), rec.width || surf.width);
    const fullH = Math.min(Math.max(1, surf.height | 0), rec.height || surf.height);
    let rx = 0, ry = 0, rw = fullW, rh = fullH;
    if (rect) {
      const rl = Math.max(0, Math.min(fullW, rect.l | 0));
      const rt = Math.max(0, Math.min(fullH, rect.t | 0));
      const rr = Math.max(rl, Math.min(fullW, rect.r | 0));
      const rb = Math.max(rt, Math.min(fullH, rect.b | 0));
      if (rr > rl && rb > rt) { rx = rl; ry = rt; rw = rr - rl; rh = rb - rt; }
    }
    const w = rw, h = rh;
    let readFbo = rec.fbo;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: rect-aware readPixels for colour and depth',
  `    gl.bindFramebuffer(gl.FRAMEBUFFER, readFbo);
    let data = null;
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      if (!isDepth) {
        data = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
      } else {
        const d32 = new Uint32Array(w * h);
        gl.readPixels(0, 0, w, h, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, d32);`,
  `    gl.bindFramebuffer(gl.FRAMEBUFFER, readFbo);
    let data = null;
    const readX = rx;
    const readY = rec.isFlipped ? ry : Math.max(0, fullH - (ry + rh));
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      if (!isDepth) {
        data = new Uint8Array(w * h * 4);
        gl.readPixels(readX, readY, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
      } else {
        const d32 = new Uint32Array(w * h);
        gl.readPixels(readX, readY, w, h, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, d32);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: return the readback rect with the pixels',
  `    if (!data) return null;
    return { width: w, height: h, isDepth, data };
  }`,
  `    if (!data) return null;
    const sub = (rx !== 0 || ry !== 0 || rw !== fullW || rh !== fullH) ? { l: rx, t: ry, r: rx + rw, b: ry + rh } : null;
    return { width: w, height: h, isDepth, data, rect: sub };
  }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count VAOs created in the VB VAO cache',
  `            const vao = gl.createVertexArray();
            this._bindVao(vao);
            this._bindArrayBuf(vb0.glBuf);`,
  `            const vao = gl.createVertexArray();
            this.stats.vaosCreated++;
            this._bindVao(vao);
            this._bindArrayBuf(vb0.glBuf);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: cached VAO for DrawPrimitiveUP draws',
  `    if (!elements) { st.vlIsRhw = false; st.vlBgraMask = 0; return false; }

    const streamsU32 = dev.streamsU32;
    const memU32 = this.runtime.mem.u32;`,
  `    if (!elements) { st.vlIsRhw = false; st.vlBgraMask = 0; return false; }

    // UP draws reuse the same dynamic vertex buffer every call: cache a VAO
    // per declaration/stride so DrawPrimitiveUP does not issue
    // vertexAttribPointer for every attribute on every draw.
    if (upBuf && upBuf === this.dynVb && !ibObj) {
      const stride = upStride || fvfStride;
      const declKey = (vdeclPtr ? vdeclPtr : (fvf + 0x100000000)) * 512 + (stride & 511);
      let entry = st.vlUpEntry;
      if (!entry || st.vlUpDeclKey !== declKey) {
        if (!this._upVaos) this._upVaos = new Map();
        entry = this._upVaos.get(declKey);
        if (!entry) {
          const vao = gl.createVertexArray();
          this.stats.vaosCreated++;
          this._bindVao(vao);
          this._bindArrayBuf(this.dynVb);
          let isRhw = false;
          let bgraMask = 0;
          for (let i = 0; i < elements.length; i++) {
            const el = elements[i];
            const loc = usageToAttrLoc(el.usage, el.usageIndex);
            if (el.isRhw || el.usage === 9) isRhw = true;
            if (el.type === 4) bgraMask |= (1 << loc);
            gl.enableVertexAttribArray(loc);
            this._emitAttribPtr(gl, el, loc, stride, el.offset);
          }
          entry = { vao, isRhw, bgraMask };
          this._upVaos.set(declKey, entry);
          this._allVaos.add(entry);
        }
        st.vlUpEntry = entry;
        st.vlUpDeclKey = declKey;
      }
      this._bindVao(entry.vao);
      st.vlIsRhw = entry.isRhw;
      st.vlBgraMask = entry.bgraMask;
      return false;
    }

    const streamsU32 = dev.streamsU32;
    const memU32 = this.runtime.mem.u32;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count program switches and time Present',
  `      if (prevProg !== rec.prog) {
        progChanged = true;
      }`,
  `      if (prevProg !== rec.prog) {
        progChanged = true;
        this.stats.progSwitches++;
      }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: FFP lighting uniforms in the program record',
  `      uRtParams: gl.getUniformLocation(prog, 'u_rtParams'),
      samplers: boundSamplers,`,
  `      uRtParams: gl.getUniformLocation(prog, 'u_rtParams'),
      uWv: gl.getUniformLocation(prog, 'u_wv'),
      uLighting: gl.getUniformLocation(prog, 'u_lighting'),
      uLightPos: gl.getUniformLocation(prog, 'u_lightPos'),
      uLightDir: gl.getUniformLocation(prog, 'u_lightDir'),
      uLightDiff: gl.getUniformLocation(prog, 'u_lightDiff'),
      uLightSpec: gl.getUniformLocation(prog, 'u_lightSpec'),
      uLightAtten: gl.getUniformLocation(prog, 'u_lightAtten'),
      uLightSpot: gl.getUniformLocation(prog, 'u_lightSpot'),
      uMatDiffuse: gl.getUniformLocation(prog, 'u_matDiffuse'),
      uMatAmbient: gl.getUniformLocation(prog, 'u_matAmbient'),
      uMatSpecular: gl.getUniformLocation(prog, 'u_matSpecular'),
      uMatEmissive: gl.getUniformLocation(prog, 'u_matEmissive'),
      uGlobalAmbient: gl.getUniformLocation(prog, 'u_globalAmbient'),
      uLightSrc: gl.getUniformLocation(prog, 'u_lightSrc'),
      uMatPower: gl.getUniformLocation(prog, 'u_matPower'),
      uSpecular: gl.getUniformLocation(prog, 'u_specular'),
      uLocalViewer: gl.getUniformLocation(prog, 'u_localViewer'),
      samplers: boundSamplers,`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: fixed-function lighting source',
  `    return \`#version 300 es
precision highp float;
layout(location=0) in vec4 a_pos;
layout(location=2) in vec4 a_col;
layout(location=3) in vec4 a_spec;
layout(location=4) in vec4 a_uv0;
layout(location=5) in vec4 a_uv1;
layout(location=6) in vec4 a_uv2;
layout(location=7) in vec4 a_uv3;
uniform mat4 u_wvp;
uniform float u_flipY;
out vec4 v_color0; out vec4 v_color1;
out vec4 v_tex0; out vec4 v_tex1; out vec4 v_tex2; out vec4 v_tex3;
out vec4 v_tex4; out vec4 v_tex5; out vec4 v_tex6; out vec4 v_tex7;
out float v_fog;
void main() {
  vec4 p = u_wvp * vec4(a_pos.xyz, 1.0);
  p.z = p.z * 2.0 - p.w;
  p.y *= u_flipY;
  gl_Position = p;
  v_color0 = \${colExpr}; v_color1 = \${specExpr};
  v_tex0 = a_uv0; v_tex1 = a_uv1; v_tex2 = a_uv2; v_tex3 = a_uv3;
  v_tex4 = vec4(0.0); v_tex5 = vec4(0.0); v_tex6 = vec4(0.0); v_tex7 = vec4(0.0);
  v_fog = 1.0;
}\`;
  }`,
  `    return \`#version 300 es
precision highp float;
layout(location=0) in vec4 a_pos;
layout(location=1) in vec4 a_norm;
layout(location=2) in vec4 a_col;
layout(location=3) in vec4 a_spec;
layout(location=4) in vec4 a_uv0;
layout(location=5) in vec4 a_uv1;
layout(location=6) in vec4 a_uv2;
layout(location=7) in vec4 a_uv3;
uniform mat4 u_wvp;
uniform mat4 u_wv;
uniform float u_flipY;
uniform float u_lighting;
uniform vec4 u_lightPos[8];
uniform vec4 u_lightDir[8];
uniform vec4 u_lightDiff[8];
uniform vec4 u_lightSpec[8];
uniform vec4 u_lightAtten[8];
uniform vec4 u_lightSpot[8];
uniform vec4 u_matDiffuse;
uniform vec4 u_matAmbient;
uniform vec4 u_matSpecular;
uniform vec4 u_matEmissive;
uniform vec4 u_globalAmbient;
uniform vec4 u_lightSrc;
uniform float u_matPower;
uniform float u_specular;
uniform float u_localViewer;
out vec4 v_color0; out vec4 v_color1;
out vec4 v_tex0; out vec4 v_tex1; out vec4 v_tex2; out vec4 v_tex3;
out vec4 v_tex4; out vec4 v_tex5; out vec4 v_tex6; out vec4 v_tex7;
out float v_fog;
void main() {
  vec4 p = u_wvp * vec4(a_pos.xyz, 1.0);
  p.z = p.z * 2.0 - p.w;
  p.y *= u_flipY;
  gl_Position = p;
  vec4 vcol = \${colExpr};
  vec4 scol = \${specExpr};
  if (u_lighting > 0.5) {
    // D3D9 fixed-function lighting in view space: position/normal by
    // World*View, light positions/directions by View (already applied on
    // the CPU when the uniforms were filled).
    vec4 posV = u_wv * vec4(a_pos.xyz, 1.0);
    vec3 nV = mat3(u_wv) * a_norm.xyz;
    float nLen = length(nV);
    nV = nLen > 1e-5 ? nV / nLen : vec3(0.0, 0.0, 1.0);
    vec3 md = u_lightSrc.x < 0.5 ? u_matDiffuse.rgb : (u_lightSrc.x < 1.5 ? vcol.rgb : scol.rgb);
    vec3 ma = u_lightSrc.y < 0.5 ? u_matAmbient.rgb : (u_lightSrc.y < 1.5 ? vcol.rgb : scol.rgb);
    vec3 ms = u_lightSrc.z < 0.5 ? u_matSpecular.rgb : (u_lightSrc.z < 1.5 ? vcol.rgb : scol.rgb);
    vec3 me = u_lightSrc.w < 0.5 ? u_matEmissive.rgb : (u_lightSrc.w < 1.5 ? vcol.rgb : scol.rgb);
    vec3 eyeV = u_localViewer > 0.5 ? normalize(-posV.xyz) : vec3(0.0, 0.0, -1.0);
    vec3 diffSum = vec3(0.0);
    vec3 specSum = vec3(0.0);
    vec3 ambSum = u_globalAmbient.rgb;
    for (int i = 0; i < 8; i++) {
      vec4 spot = u_lightSpot[i];
      if (spot.z < 0.5) continue;
      float ltype = spot.w;
      vec3 L;
      float att = 1.0;
      if (ltype > 2.5) {
        L = -normalize(u_lightDir[i].xyz);
      } else {
        vec3 d = u_lightPos[i].xyz - posV.xyz;
        float dist = length(d);
        if (dist > u_lightPos[i].w) continue;
        L = d / max(dist, 1e-5);
        float den = u_lightAtten[i].x + u_lightAtten[i].y * dist + u_lightAtten[i].z * dist * dist;
        att = den > 1e-6 ? 1.0 / den : 1.0;
        if (ltype > 1.5) {
          float cd = dot(-L, normalize(u_lightDir[i].xyz));
          float ct = spot.x;
          float cp = spot.y;
          att *= clamp((cd - cp) / max(ct - cp, 1e-5), 0.0, 1.0);
          if (att <= 0.0) continue;
        }
      }
      float nl = max(dot(nV, L), 0.0);
      if (nl > 0.0) {
        diffSum += u_lightDiff[i].rgb * (nl * att);
        if (u_specular > 0.5) {
          vec3 H = normalize(L + eyeV);
          float spw = pow(max(dot(nV, H), 0.0), max(u_matPower, 1.0));
          specSum += u_lightSpec[i].rgb * (spw * att);
        }
      }
    }
    vec3 lit = me + ambSum * ma + md * diffSum;
    vcol = vec4(clamp(lit, 0.0, 1.0), vcol.a);
    scol = vec4(clamp(ms * specSum, 0.0, 1.0), scol.a);
  }
  v_color0 = vcol;
  v_color1 = scol;
  v_tex0 = a_uv0; v_tex1 = a_uv1; v_tex2 = a_uv2; v_tex3 = a_uv3;
  v_tex4 = vec4(0.0); v_tex5 = vec4(0.0); v_tex6 = vec4(0.0); v_tex7 = vec4(0.0);
  v_fog = 1.0;
}\`;
  }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: upload fixed-function lights + material',
  `    if (progChanged || (dirty & 1) !== 0) {
      if (rec.uTfactor) {`,
  `    if (rec.uLighting && (progChanged || (dirty & (1 | 256)) !== 0)) {
      const rsL = dev.renderStates;
      const vm = (dev.transformSetMask & 1) ? dev._matView : IDENTITY_MAT4;
      const wm = (dev.transformSetMask & 4) ? dev._matWorld : IDENTITY_MAT4;
      let anyLight = false;
      for (let i = 0; i < 8; i++) {
        const L = dev.lights ? dev.lights[i] : null;
        const en = dev.lightEnabled ? dev.lightEnabled[i] : false;
        if (!L || !en) { _lSpot[i * 4 + 2] = 0; continue; }
        anyLight = true;
        const px = L.position.x, py = L.position.y, pz = L.position.z;
        _lPos[i * 4] = vm[0] * px + vm[4] * py + vm[8] * pz + vm[12];
        _lPos[i * 4 + 1] = vm[1] * px + vm[5] * py + vm[9] * pz + vm[13];
        _lPos[i * 4 + 2] = vm[2] * px + vm[6] * py + vm[10] * pz + vm[14];
        _lPos[i * 4 + 3] = L.range || 0;
        const dx = L.direction.x, dy = L.direction.y, dz = L.direction.z;
        _lDir[i * 4] = vm[0] * dx + vm[4] * dy + vm[8] * dz;
        _lDir[i * 4 + 1] = vm[1] * dx + vm[5] * dy + vm[9] * dz;
        _lDir[i * 4 + 2] = vm[2] * dx + vm[6] * dy + vm[10] * dz;
        _lDir[i * 4 + 3] = 0;
        _lDiff[i * 4] = L.diffuse.r; _lDiff[i * 4 + 1] = L.diffuse.g; _lDiff[i * 4 + 2] = L.diffuse.b; _lDiff[i * 4 + 3] = 1;
        _lSpec[i * 4] = L.specular.r; _lSpec[i * 4 + 1] = L.specular.g; _lSpec[i * 4 + 2] = L.specular.b; _lSpec[i * 4 + 3] = 1;
        _lAtt[i * 4] = L.atten0; _lAtt[i * 4 + 1] = L.atten1; _lAtt[i * 4 + 2] = L.atten2; _lAtt[i * 4 + 3] = 0;
        const th = Math.max(0, Math.min(Math.PI, L.theta || 0));
        const ph = Math.max(0, Math.min(Math.PI * 2, L.phi || 0));
        _lSpot[i * 4] = Math.cos(th * 0.5);
        _lSpot[i * 4 + 1] = Math.cos(ph * 0.5);
        _lSpot[i * 4 + 2] = 1;
        _lSpot[i * 4 + 3] = L.type || 3;
      }
      const amb = rsL[139] >>> 0;
      const ambR = ((amb >>> 16) & 0xFF) / 255;
      const ambG = ((amb >>> 8) & 0xFF) / 255;
      const ambB = (amb & 0xFF) / 255;
      const hasAmb = (amb & 0xFFFFFF) !== 0;
      const litOn = (rsL[137] !== 0 && (anyLight || hasAmb)) ? 1 : 0;
      const mat = dev.material || {
        diffuse: [1, 1, 1, 1], ambient: [1, 1, 1, 1], specular: [0, 0, 0, 0], emissive: [0, 0, 0, 0], power: 0,
      };
      gl.uniform1f(rec.uLighting, litOn);
      if (rec.uWv) {
        mulMat4Into(_wvpTmp, vm, wm);
        gl.uniformMatrix4fv(rec.uWv, false, _wvpTmp);
      }
      if (rec.uLightPos) gl.uniform4fv(rec.uLightPos, _lPos);
      if (rec.uLightDir) gl.uniform4fv(rec.uLightDir, _lDir);
      if (rec.uLightDiff) gl.uniform4fv(rec.uLightDiff, _lDiff);
      if (rec.uLightSpec) gl.uniform4fv(rec.uLightSpec, _lSpec);
      if (rec.uLightAtten) gl.uniform4fv(rec.uLightAtten, _lAtt);
      if (rec.uLightSpot) gl.uniform4fv(rec.uLightSpot, _lSpot);
      if (rec.uMatDiffuse) gl.uniform4fv(rec.uMatDiffuse, mat.diffuse);
      if (rec.uMatAmbient) gl.uniform4fv(rec.uMatAmbient, mat.ambient);
      if (rec.uMatSpecular) gl.uniform4fv(rec.uMatSpecular, mat.specular);
      if (rec.uMatEmissive) gl.uniform4fv(rec.uMatEmissive, mat.emissive);
      if (rec.uGlobalAmbient) gl.uniform4f(rec.uGlobalAmbient, ambR, ambG, ambB, 1);
      if (rec.uLightSrc) {
        const cv = rsL[141] !== 0;
        gl.uniform4f(rec.uLightSrc,
          cv ? (rsL[146] ?? 1) : 0, cv ? (rsL[145] ?? 0) : 0,
          cv ? (rsL[147] ?? 0) : 0, cv ? (rsL[148] ?? 0) : 0);
      }
      if (rec.uMatPower) gl.uniform1f(rec.uMatPower, mat.power || 0);
      if (rec.uSpecular) gl.uniform1f(rec.uSpecular, rsL[29] !== 0 ? 1 : 0);
      if (rec.uLocalViewer) gl.uniform1f(rec.uLocalViewer, rsL[140] !== 0 ? 1 : 0);
    }
    if (progChanged || (dirty & 1) !== 0) {
      if (rec.uTfactor) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: scratch arrays for light uniforms',
  `const _wvpTmp = new Float32Array(16);
const _wvpOut = new Float32Array(16);`,
  `const _wvpTmp = new Float32Array(16);
const _wvpOut = new Float32Array(16);
const _lPos = new Float32Array(32);
const _lDir = new Float32Array(32);
const _lDiff = new Float32Array(32);
const _lSpec = new Float32Array(32);
const _lAtt = new Float32Array(32);
const _lSpot = new Float32Array(32);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time Present for the frame profile',
  `  present(dev) {
    const gl = this.gl;
    const st = this._st;`,
  `  present(dev) {
    const gl = this.gl;
    const tPresent = performance.now();
    const st = this._st;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: record Present duration',
  `    this.stats.drawsThisFrame = 0;
  }
}`,
  `    this.stats.drawsThisFrame = 0;
    this.stats.presentMs = performance.now() - tPresent;
  }
}`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: cache the FFP texture-stage config across texture binds',
  `    let rec = st.curRec;
    let progChanged = false;
    if ((dirty & 2) !== 0 || !rec || st.curRhw !== isRhw || st.curBgraMask !== bgraMask ||
        st.lastShadowMask !== shadowMask || (!dev.psPtr && (dirty & 16) !== 0)) {
      const prevProg = st.prog;
      rec = this._getProgram(dev, isRhw, bgraMask, shadowMask);`,
  `    let rec = st.curRec;
    let progChanged = false;
    let ffpCfgArg = null;
    if (!dev.psPtr && !dev.vsPtr) {
      // The FFP program depends on which texture stages have a texture and
      // on the texture stage states, not on the texture object itself.
      // Binding a different texture (dirty 16) keeps the same program.
      let texMask = 0;
      for (let i = 0; i < 8; i++) if (dev.textures[i]) texMask |= (1 << i);
      if (st.ffpTexMask !== texMask) { st.ffpTexMask = texMask; st.ffpCfg = null; }
      if ((dirty & 2) !== 0) st.ffpCfg = null;
      if (!st.ffpCfg) st.ffpCfg = this._getFfpTssConfig(dev);
      ffpCfgArg = st.ffpCfg;
    }
    if ((dirty & 2) !== 0 || !rec || st.curRhw !== isRhw || st.curBgraMask !== bgraMask ||
        st.lastShadowMask !== shadowMask || (ffpCfgArg && st.curFfpCfg !== ffpCfgArg)) {
      const prevProg = st.prog;
      rec = this._getProgram(dev, isRhw, bgraMask, shadowMask, ffpCfgArg);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: accept a cached FFP config in _getProgram',
  `  _getProgram(dev, isRhw, bgraMask, shadowMask = 0) {`,
  `  _getProgram(dev, isRhw, bgraMask, shadowMask = 0, ffpCfgArg = null) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: use the cached FFP config and remember the current one',
  `    } else {
      const ffpCfg = psObj ? null : this._getFfpTssConfig(dev);
      key = \`\${vsObj ? vsObj.id : (isRhw ? 'ffpR' : 'ffp3')}_\${psObj ? psObj.id : ('ffp_' + ffpCfg.key)}_\${alphaMode}_\${bgraMask}_\${shadowMask}\`;`,
  `    } else {
      const ffpCfg = psObj ? null : (ffpCfgArg || this._getFfpTssConfig(dev));
      key = \`\${vsObj ? vsObj.id : (isRhw ? 'ffpR' : 'ffp3')}_\${psObj ? psObj.id : ('ffp_' + ffpCfg.key)}_\${alphaMode}_\${bgraMask}_\${shadowMask}\`;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: record the FFP config used by the current program',
  `      st.curRec = rec;
      st.curRhw = isRhw;
      st.curBgraMask = bgraMask;
      st.lastShadowMask = shadowMask;`,
  `      st.curRec = rec;
      st.curRhw = isRhw;
      st.curBgraMask = bgraMask;
      st.lastShadowMask = shadowMask;
      if (ffpCfgArg) st.curFfpCfg = ffpCfgArg;`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: depth readback respects the locked rect',
  `    ensureReadbackBuffer(surf);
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
    surf.dirty = true;`,
  `    ensureReadbackBuffer(surf);
    const ox = pixels.rect ? pixels.rect.l : 0;
    const oy = pixels.rect ? pixels.rect.t : 0;
    const w = Math.min(surf.width - ox, pixels.width);
    const h = Math.min(surf.height - oy, pixels.height);
    for (let y = 0; y < h; y++) {
      const row = surf.bufPtr + (oy + y) * surf.pitch;
      for (let x = 0; x < w; x++) {
        const si = (y * pixels.width + x) * 4;
        const d = pixels.data[si] | (pixels.data[si + 1] << 8) | (pixels.data[si + 2] << 16);
        if (fmt === 70 || fmt === 80) {
          mem.w16(row + (ox + x) * 2, Math.max(0, Math.min(0xFFFF, d >>> 8)));
        } else {
          mem.w32(row + (ox + x) * 4, (d & 0xFFFFFF) >>> 0);
        }
      }
    }
    surf.dirty = true;`,
);

console.log(`[round8] web fixes applied to ${root}`);
