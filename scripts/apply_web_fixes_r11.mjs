#!/usr/bin/env node
// Round 11 fixes, applied to the staged Web/ site after round 10.
//
// From the iPhone test of 9ec2481 (issue #1 comments, 11:49 / 11:50):
//  - frame rate ~27 fps, step 10 ms, 617 draws, 14 readbacks; the alert must
//    also show the rest of the frame (callback vs rAF interval, readPixels ms,
//    present ms) and readbacks must coalesce even when many locks hit one
//    large target
//  - Stadium A07 still dark: shader int/bool constant registers (i#/b#) were
//    not translated (fell through to an uninitialised temp r#), so shaders
//    that read light-loop counts / flags saw zero; log the lighting path
//  - (version number and the click-then-quick-move fix are in the Swift app)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r11.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round11] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round11] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round11] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: full frame breakdown (callback vs rAF interval, readPixels ms)
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: accumulators for callback and readPixels time',
  `    let lastReadbackSyncs = 0;`,
  `    let lastReadbackSyncs = 0;
    let lastReadPixelMs = 0;
    let perfCbMs = 0;`,
);

replaceOnce(
  'main.js',
  'main: measure the whole work block per tick',
  `          } else if (!bgWarmStarted && runtime.d3d9.frames >= 8) {
            bgWarmStarted = true;
            const bgLimit = isMobileDevice() ? 64 * 1024 * 1024 : 240 * 1024 * 1024;
            disk.preloadFiles(bgWarmFiles, null, { background: true, maxBytes: bgLimit }).catch(() => {});
          }
        } catch (err) {`,
  `          } else if (!bgWarmStarted && runtime.d3d9.frames >= 8) {
            bgWarmStarted = true;
            const bgLimit = isMobileDevice() ? 64 * 1024 * 1024 : 240 * 1024 * 1024;
            disk.preloadFiles(bgWarmFiles, null, { background: true, maxBytes: bgLimit }).catch(() => {});
          }
          perfCbMs += performance.now() - tickStart;
        } catch (err) {`,
);

replaceOnce(
  'main.js',
  'main: average rAF interval in ms',
  `        const fpsStr = ((frames - lastFrames) / dt).toFixed(1);
        const rafFps = rafTicks / dt;
        rafTicks = 0;`,
  `        const fpsStr = ((frames - lastFrames) / dt).toFixed(1);
        const frameMs = rafTicks > 0 ? Math.round((dt * 1000 / rafTicks) * 10) / 10 : 0;
        const rafFps = rafTicks / dt;
        rafTicks = 0;`,
);

replaceOnce(
  'main.js',
  'main: readPixels time delta',
  `        const readbackSyncs = rs ? (rs.readbackSyncs || 0) - lastReadbackSyncs : 0;
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;`,
  `        const readbackSyncs = rs ? (rs.readbackSyncs || 0) - lastReadbackSyncs : 0;
        const readPixelMs = rs ? Math.round(((rs.readPixelsMs || 0) - lastReadPixelMs) * 10) / 10 : 0;
        lastReadPixelMs = rs ? (rs.readPixelsMs || 0) : 0;
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;`,
);

replaceOnce(
  'main.js',
  'main: callback, outside and readPixels in the perf object',
  `        window.__tmnfPerf = {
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
          readbackSyncs: readbackSyncs,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };`,
  `        const callbackMs = perfTicks > 0 ? Math.round((perfCbMs / perfTicks) * 10) / 10 : 0;
        const outsideMs = Math.max(0, Math.round((frameMs - callbackMs) * 10) / 10);
        window.__tmnfPerf = {
          fps: parseFloat(fpsStr),
          rafFps: Math.round(rafFps * 10) / 10,
          rafMs: Math.round(vsyncMs * 100) / 100,
          limit: frameLimitMs > 0 ? Math.round(1000 / frameLimitMs) : 0,
          frames: frames,
          frameMs: frameMs,
          callbackMs: callbackMs,
          outsideMs: outsideMs,
          stepMs: perfTicks > 0 ? Math.round((perfStepMs / perfTicks) * 10) / 10 : 0,
          presentMs: rs ? Math.round((rs.presentMs || 0) * 10) / 10 : 0,
          readPixelMs: readPixelMs,
          draws: drawsDelta,
          drawsPerFrame: framesDelta > 0 ? Math.round((drawsDelta / framesDelta) * 10) / 10 : 0,
          texUploads: texUploads,
          readbacks: readbacks,
          readbackSyncs: readbackSyncs,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };`,
);

replaceOnce(
  'main.js',
  'main: frame breakdown in the session log + reset',
  `          ' readbacks=' + window.__tmnfPerf.readbacks + '/' + window.__tmnfPerf.readbackSyncs + ' sync' +
          ' vaos=' + window.__tmnfPerf.vaosNew +
          ' progs=' + window.__tmnfPerf.progSwitches);
        perfTicks = 0;
        perfStepMs = 0;`,
  `          ' readbacks=' + window.__tmnfPerf.readbacks + '/' + window.__tmnfPerf.readbackSyncs + ' sync' +
          ' readPixels=' + window.__tmnfPerf.readPixelMs + 'ms' +
          ' frame=' + window.__tmnfPerf.frameMs + 'ms callback=' + window.__tmnfPerf.callbackMs +
          'ms outside=' + window.__tmnfPerf.outsideMs + 'ms' +
          ' vaos=' + window.__tmnfPerf.vaosNew +
          ' progs=' + window.__tmnfPerf.progSwitches);
        perfTicks = 0;
        perfStepMs = 0;
        perfCbMs = 0;`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: readback caching for large targets + timing
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: readPixels time counter',
  `      texUploads: 0, readbacks: 0, readbackSyncs: 0, vaosCreated: 0, progSwitches: 0, presentMs: 0,`,
  `      texUploads: 0, readbacks: 0, readbackSyncs: 0, readPixelsMs: 0, vaosCreated: 0, progSwitches: 0, presentMs: 0,`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: cache readbacks safely for small and large targets',
  `    const hit = this._readbackCache.get(surfPtr);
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
    }, rect, res);`,
  `    if (this._readbackCacheEpoch !== this._rtEpoch) {
      this._readbackCache.clear();
      this._readbackCacheEpoch = this._rtEpoch;
    }
    const rk = rect
      ? (surfPtr + '@' + (rect.l | 0) + ',' + (rect.t | 0) + ',' + (rect.r | 0) + ',' + (rect.b | 0))
      : surfPtr;
    const hit = this._readbackCache.get(rk);
    if (hit) return hit;
    const sw = surf ? Math.max(1, surf.width | 0) : 0;
    const sh = surf ? Math.max(1, surf.height | 0) : 0;
    let full = false;
    if (!rect) {
      full = sw * sh > 0;
    } else {
      const area = Math.max(0, ((rect.r | 0) - (rect.l | 0)) * ((rect.b | 0) - (rect.t | 0)));
      // Read the whole target only when it is small or the locked rect is at
      // least half of it; a 1-pixel lock of a big target reads 1 pixel.
      full = area >= sw * sh * 0.5 || (sw * sh) <= 262144;
    }
    const res = this._readRenderTargetPixelsGL(surfPtr, full ? null : rect, surf);
    if (!res) return null;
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
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time gl.readPixels (start)',
  `      this.stats.readbackSyncs++;
      if (!isDepth) {
        data = new Uint8Array(w * h * 4);
        gl.readPixels(readX, readY, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);`,
  `      this.stats.readbackSyncs++;
      const tRead = performance.now();
      if (!isDepth) {
        data = new Uint8Array(w * h * 4);
        gl.readPixels(readX, readY, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time gl.readPixels (end)',
  `        for (let i = 0; i < w * h; i++) {
          const d = d32[i] >>> 0;
          data[i * 4] = d & 0xFF;
          data[i * 4 + 1] = (d >>> 8) & 0xFF;
          data[i * 4 + 2] = (d >>> 16) & 0xFF;
          data[i * 4 + 3] = 255;
        }
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);`,
  `        for (let i = 0; i < w * h; i++) {
          const d = d32[i] >>> 0;
          data[i * 4] = d & 0xFF;
          data[i * 4 + 1] = (d >>> 8) & 0xFF;
          data[i * 4 + 2] = (d >>> 16) & 0xFF;
          data[i * 4 + 3] = 255;
        }
      }
      this.stats.readPixelsMs = (this.stats.readPixelsMs || 0) + (performance.now() - tRead);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log FFP lighting state changes',
  `      const litOn = (rsL[137] !== 0 && (anyLight || (amb & 0xFFFFFF) !== 0)) ? 1 : 0;
      if (litOn === 0 && rec.lastLitOn === 0) {`,
  `      const litOn = (rsL[137] !== 0 && (anyLight || (amb & 0xFFFFFF) !== 0)) ? 1 : 0;
      if (rec.lastLitOn !== litOn && globalThis.__tmnfLogEvent) {
        globalThis.__tmnfLogEvent('light', 'ffp lighting ' + (litOn ? 'on' : 'off') +
          ' lights=' + anyLight + ' ambient=0x' + amb.toString(16) + ' state137=' + rsL[137]);
      }
      if (litOn === 0 && rec.lastLitOn === 0) {`,
);

// ---------------------------------------------------------------------------
// src/runtime/d3d9.js: log light changes
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log SetLight',
  `      s.lightingVer = (s.lightingVer || 0) + 1;
      s.sharedU32[13] |= 1;
    }
    return 0;
  });
  M(52, 'GetLight', 2, (s) => {`,
  `      s.lightingVer = (s.lightingVer || 0) + 1;
      s.sharedU32[13] |= 1;
      if (globalThis.__tmnfLogEvent) {
        const L = s.lights[idx];
        globalThis.__tmnfLogEvent('light', 'SetLight ' + idx + ' type=' + L.type +
          ' range=' + L.range + ' rgb=' + L.diffuse.r + ',' + L.diffuse.g + ',' + L.diffuse.b);
      }
    }
    return 0;
  });
  M(52, 'GetLight', 2, (s) => {`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log LightEnable',
  `    s.lightEnabled[idx] = (mem.arg(2) !== 0);`,
  `    s.lightEnabled[idx] = (mem.arg(2) !== 0);
    if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('light', 'LightEnable ' + idx + '=' + s.lightEnabled[idx]);`,
);

// ---------------------------------------------------------------------------
// src/runtime/dx9_shader.js: integer/boolean constant registers (i#/b#)
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/dx9_shader.js',
  'dx9_shader: translate integer and boolean constant registers',
  `    } else if (rt === 17) {
      if (rn === 0) {
        usesVpos = true;
        base = 'vec4(floor(gl_FragCoord.x), floor(u_rtParams.z > 0.5 ? gl_FragCoord.y : (u_rtParams.y - gl_FragCoord.y)), gl_FragCoord.z, 1.0 / gl_FragCoord.w)';
      } else {
        base = 'vec4(gl_FrontFacing ? 1.0 : -1.0)';
      }
    }`,
  `    } else if (rt === 17) {
      if (rn === 0) {
        usesVpos = true;
        base = 'vec4(floor(gl_FragCoord.x), floor(u_rtParams.z > 0.5 ? gl_FragCoord.y : (u_rtParams.y - gl_FragCoord.y)), gl_FragCoord.z, 1.0 / gl_FragCoord.w)';
      } else {
        base = 'vec4(gl_FrontFacing ? 1.0 : -1.0)';
      }
    } else if (rt === 7) {
      // Integer constant register i# (D3DSPR_CONSTINT): light loop counts
      // and per-light flags. It used to fall through to an undefined temp r#.
      const intPrefix = isVS ? 'u_vic' : 'u_pic';
      base = \`vec4(\${intPrefix}[\${Math.min(15, rn)}])\`;
    } else if (rt === 14) {
      // Boolean constant register b# (D3DSPR_CONSTBOOL).
      const boolPrefix = isVS ? 'u_vbc' : 'u_pbc';
      base = \`vec4(float(\${boolPrefix}[\${Math.min(15, rn)}]))\`;
    }`,
);

console.log(`[round11] web fixes applied to ${root}`);
