#!/usr/bin/env node
// Round 16 fixes, applied to the staged Web/ site after round 15.
//
// From the round 14 iPhone test (issue #1 comment, 12:45):
//  - `[gl] error 0x502 at present` on every frame: WebGL calls are wrapped
//    while logging is on so the exact call that sets the error (and its
//    arguments) is logged once; the direct MSAA blit drains old errors
//    first and logs its own failure instead of being disabled by an
//    earlier error; mipmap generation is skipped for float render targets
//    when float render targets are not supported.
//  - readbacks 15..16 with 15 full reads are per 500 ms (about one per
//    frame, not per frame 16): the FPS alert now shows readbacks per frame.
//  - (the double click on click-then-quick-move fix is in the Swift app)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r16.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round16] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round16] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round16] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: readbacks per frame in the perf object
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: per-frame readback counts',
  `        const texMs = perFrameMs(texMsD);
        const rr = runtime.renderer || null;`,
  `        const texMs = perFrameMs(texMsD);
        const rbPerFrame = (v) => (framesDelta > 0 ? Math.round((v / framesDelta) * 100) / 100 : 0);
        const rbReadsFrame = rbPerFrame(readbacks);
        const rbSyncFrame = rbPerFrame(readbackSyncs);
        const rbFullFrame = rbPerFrame(rbFull);
        const rbSliceFrame = rbPerFrame(rbSlices);
        const rr = runtime.renderer || null;`,
);

replaceOnce(
  'main.js',
  'main: expose per-frame readback counts in the perf object',
  `          readbacks: readbacks,
          readbackSyncs: readbackSyncs,
          rbSlices: rbSlices,
          rbFull: rbFull,`,
  `          readbacks: readbacks,
          readbackSyncs: readbackSyncs,
          rbSlices: rbSlices,
          rbFull: rbFull,
          readbacksPerFrame: rbReadsFrame,
          rbSyncPerFrame: rbSyncFrame,
          rbFullPerFrame: rbFullFrame,
          rbSlicePerFrame: rbSliceFrame,`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: GL error probe, safe mip gen, direct blit
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: install the GL error probe when logging is turned on',
  `    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
    if (globalThis.__tmnfGlInfo) sessionAdd('gl', globalThis.__tmnfGlInfo);
  }
  return sessionLogState.on;`,
  `    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
    if (globalThis.__tmnfGlInfo) sessionAdd('gl', globalThis.__tmnfGlInfo);
    if (runtime && runtime.renderer && runtime.renderer._installGlErrorProbe) {
      runtime.renderer._installGlErrorProbe();
    }
  }
  return sessionLogState.on;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log the first GL call that sets an error while logging is on',
  `  _noteTexAlloc(glTex, bytes) {`,
  `  _installGlErrorProbe() {
    const gl = this.gl;
    if (!gl || this._glProbeInstalled) return;
    this._glProbeInstalled = true;
    // Wrap the WebGL2 methods on the context: while the session log is on,
    // check gl.getError() right after each call and log the first call that
    // sets an error (with its arguments), so an INVALID_OPERATION is pinned
    // to the exact WebGL call instead of a generic "at present".
    const names = new Set();
    let proto = Object.getPrototypeOf(gl);
    while (proto && proto !== Object.prototype) {
      for (const k of Object.getOwnPropertyNames(proto)) {
        if (k === 'constructor' || k === 'getError' || names.has(k)) continue;
        try {
          if (typeof gl[k] === 'function') names.add(k);
        } catch {}
      }
      proto = Object.getPrototypeOf(proto);
    }
    for (const k of names) {
      if (k === 'isContextLost') continue;
      const orig = gl[k];
      if (typeof orig !== 'function') continue;
      gl[k] = (...args) => {
        const r = orig.apply(gl, args);
        if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && globalThis.__tmnfLogEvent) {
          const e = gl.getError();
          if (e !== 0) {
            const key = k + ':' + e;
            if (!this._glErrSeen) this._glErrSeen = new Set();
            if (!this._glErrSeen.has(key) && this._glErrSeen.size < 80) {
              this._glErrSeen.add(key);
              let a = '';
              for (let i = 0; i < args.length && i < 10; i++) {
                const v = args[i];
                if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') {
                  a += (i ? ',' : '') + String(v);
                } else if (v === null || v === undefined) {
                  a += (i ? ',' : '') + String(v);
                } else if (v.buffer) {
                  a += (i ? ',' : '') + (v.constructor ? v.constructor.name : 'buf') +
                    '[' + (v.length !== undefined ? v.length : '?') + ']';
                } else {
                  a += (i ? ',' : '') + (v.constructor ? v.constructor.name : 'obj');
                }
              }
              globalThis.__tmnfLogEvent('gl', 'error 0x' + e.toString(16) + ' after ' + k + '(' + a + ')');
            }
          }
        }
        return r;
      };
    }
  }

  _noteTexAlloc(glTex, bytes) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: no float RT mipmap generation without float render targets',
  `    tex._canGenMip = !useS3tc && !isSignedBump && !isG16R16 && filterable && (!isRT || fmt === 21 || fmt === 22 || fmt === 31 || fmt === 111 || fmt === 112 || fmt === 113);`,
  `    const floatRT = (fmt === 111 || fmt === 112 || fmt === 113);
    tex._canGenMip = !useS3tc && !isSignedBump && !isG16R16 && filterable &&
      (!isRT || fmt === 21 || fmt === 22 || fmt === 31 || (floatRT && this.supportsFloatRT));`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: isolate the direct MSAA blit error check',
  `      let direct = false;
      if (this.backFbo.isMultisample && this._directMsaaBlit !== false) {
        // Resolve the MSAA backbuffer straight into the canvas: one
        // full-screen blit instead of resolve-to-texture then blit to canvas.
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.backFbo.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        gl.blitFramebuffer(0, 0, bw, bh, 0, 0, cw, ch, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        if (gl.getError() === 0) direct = true;
        else this._directMsaaBlit = false;
      }`,
  `      let direct = false;
      if (this.backFbo.isMultisample && this._directMsaaBlit !== false &&
          bw === cw && bh === ch) {
        // Resolve the MSAA backbuffer straight into the canvas: one
        // full-screen blit instead of resolve-to-texture then blit to canvas.
        // Probe the blit once (and on every frame while logging is on);
        // drain GL errors first so an earlier error does not disable this.
        const probeDirect = this._directMsaaBlit === undefined ||
          (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn());
        if (probeDirect) {
          for (let i = 0; i < 8 && gl.getError() !== 0; i++) {}
        }
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.backFbo.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        gl.blitFramebuffer(0, 0, bw, bh, 0, 0, cw, ch, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        if (probeDirect) {
          const eDirect = gl.getError();
          if (eDirect === 0) {
            direct = true;
            this._directMsaaBlit = true;
          } else {
            this._directMsaaBlit = false;
            if (globalThis.__tmnfLogEvent) {
              globalThis.__tmnfLogEvent('gl', 'direct MSAA blit failed 0x' + eDirect.toString(16) +
                ' ' + bw + 'x' + bh + ' -> ' + cw + 'x' + ch);
            }
          }
        } else {
          direct = true;
        }
      }`,
);

console.log(`[round16] web fixes applied to ${root}`);
