#!/usr/bin/env node
// Round 15 fixes, applied to the staged Web/ site after round 14.
//
// From the round 13 iPhone test (issue #1 comment, 12:26):
//  - fps is 60 at the start of a map and drops after a while until the map
//    is restarted: something accumulates during a map run. Log the live GL
//    counts every 500 ms (textures, texture bytes, buffers, VAOs, programs,
//    framebuffers, queries).
//  - ffp/shader were counted in _applyStateAndProgram, not per draw call
//    and not program switches; count issued FFP/shader draws, label
//    progSwitches separately.
//  - A07 draws with RS lighting off, vertex colours on and white material:
//    summarize the texture stage states (colour/alpha ops, texture coord
//    index), bound texture stages, blend and depth state of the draws per
//    500 ms so A07 can be compared with a bright map.
//  - the light log was still flooded by RS lighting / SetMaterial changes:
//    count them per 500 ms instead of a line per change, and log the GL
//    info + SetMaterial raw bytes once logging is actually turned on.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r15.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round15] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round15] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round15] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: GL info on log start, live GL counts + draw/light summaries
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: log the GL info again when logging is turned on',
  `  if (sessionLogState.on) {
    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
  }
  return sessionLogState.on;`,
  `  if (sessionLogState.on) {
    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
    if (globalThis.__tmnfGlInfo) sessionAdd('gl', globalThis.__tmnfGlInfo);
  }
  return sessionLogState.on;`,
);

replaceOnce(
  'main.js',
  'main: remember the GL info string for later log sessions',
  `      sessionAdd('gl', 'canvas ' + canvas.width + 'x' + canvas.height +
        ' css=' + (canvas.clientWidth || 0) + 'x' + (canvas.clientHeight || 0) +
        ' dpr=' + (window.devicePixelRatio || 1) +
        ' msaa=' + renderer.msaaSamples +
        ' renderer=' + glRenderer + ' vendor=' + glVendor);
    } catch {}`,
  `      globalThis.__tmnfGlInfo = 'canvas ' + canvas.width + 'x' + canvas.height +
        ' css=' + (canvas.clientWidth || 0) + 'x' + (canvas.clientHeight || 0) +
        ' dpr=' + (window.devicePixelRatio || 1) +
        ' msaa=' + renderer.msaaSamples +
        ' renderer=' + glRenderer + ' vendor=' + glVendor;
      sessionAdd('gl', globalThis.__tmnfGlInfo);
    } catch {}`,
);

replaceOnce(
  'main.js',
  'main: live GL resource counts',
  `        const texMs = perFrameMs(texMsD);
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;`,
  `        const texMs = perFrameMs(texMsD);
        const rr = runtime.renderer || null;
        const glLive = rr ? rr._glLive : null;
        const liveTex = glLive ? glLive.tex : 0;
        const liveTexMB = glLive ? Math.round(((glLive.texBytes || 0) / 1048576) * 100) / 100 : 0;
        const liveBuf = glLive ? glLive.buf : 0;
        const liveProg = glLive ? glLive.prog : 0;
        const liveQuery = glLive ? glLive.query : 0;
        const liveVao = rr && rr._allVaos ? rr._allVaos.size + 1 : 0;
        const liveFbo = rr
          ? ((rr.fbos ? rr.fbos.size : 0) + (rr.backFbo ? 1 : 0) + (rr.resolveFbo ? 1 : 0) + (rr._readbackFbo ? 1 : 0))
          : 0;
        const liveProgs = rr && rr.programs ? rr.programs.size : 0;
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;`,
);

replaceOnce(
  'main.js',
  'main: expose live GL resource counts in the perf object',
  `          lightCalls: lightCalls,
          canvasCopies: canvasCopies,
          canvasW: canvas.width,
          canvasH: canvas.height,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };`,
  `          lightCalls: lightCalls,
          canvasCopies: canvasCopies,
          canvasW: canvas.width,
          canvasH: canvas.height,
          glTex: liveTex,
          glTexMB: liveTexMB,
          glBuf: liveBuf,
          glVao: liveVao,
          glProg: liveProg,
          glProgs: liveProgs,
          glFbo: liveFbo,
          glQuery: liveQuery,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };`,
);

replaceOnce(
  'main.js',
  'main: flush draw / light summaries and live GL counts in the log',
  `        const dimsNow = canvas.width + 'x' + canvas.height;`,
  `        if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn()) {
          const summarize = (obj, max) => {
            if (!obj) return '';
            const parts = [];
            for (const k in obj) parts.push(k + ' x' + obj[k]);
            parts.sort();
            return parts.slice(0, max).join(' ; ');
          };
          const rsSum = summarize(globalThis.__tmnfRsStats, 6);
          if (rsSum) sessionAdd('light', 'RS ' + rsSum);
          const matSum = summarize(globalThis.__tmnfMatStats, 4);
          if (matSum) sessionAdd('light', 'SetMaterial ' + matSum);
          const drawSum = summarize(globalThis.__tmnfDrawStats, 6);
          if (drawSum) sessionAdd('draw', drawSum);
        }
        globalThis.__tmnfRsStats = null;
        globalThis.__tmnfMatStats = null;
        globalThis.__tmnfDrawStats = null;
        const dimsNow = canvas.width + 'x' + canvas.height;`,
);

replaceOnce(
  'main.js',
  'main: label FFP/shader draw counts and add live GL counts to the perf log',
  `          ' ffp=' + window.__tmnfPerf.ffpDraws + ' shader=' + window.__tmnfPerf.shaderDraws +
          ' mips=' + window.__tmnfPerf.mipGens +
          ' vaos=' + window.__tmnfPerf.vaosNew +
          ' progs=' + window.__tmnfPerf.progSwitches);`,
  `          ' ffpDraws=' + window.__tmnfPerf.ffpDraws + ' shaderDraws=' + window.__tmnfPerf.shaderDraws +
          ' mips=' + window.__tmnfPerf.mipGens +
          ' vaos=' + window.__tmnfPerf.vaosNew +
          ' progSwitches=' + window.__tmnfPerf.progSwitches +
          ' live tex=' + window.__tmnfPerf.glTex + ' (' + window.__tmnfPerf.glTexMB + 'MB)' +
          ' buf=' + window.__tmnfPerf.glBuf + ' vao=' + window.__tmnfPerf.glVao +
          ' prog=' + window.__tmnfPerf.glProg + '/' + window.__tmnfPerf.glProgs +
          ' fbo=' + window.__tmnfPerf.glFbo + ' q=' + window.__tmnfPerf.glQuery);`,
);

// ---------------------------------------------------------------------------
// src/runtime/d3d9.js: SetMaterial counted per interval, raw only when logging
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: count SetMaterial per interval, raw bytes only while logging',
  `      if (globalThis.__tmnfLogEvent) {
        if (!s._matRawLogged && p) {
          s._matRawLogged = true;
          const b = [];
          for (let i = 0; i < 68; i += 4) b.push(mem.r32(p + i) >>> 0);
          globalThis.__tmnfLogEvent('light', 'SetMaterial raw=[' + b.join(',') + ']');
        }
        const m = s.material;
        const desc = 'SetMaterial diffuse=' + m.diffuse.join(',') +
          ' ambient=' + m.ambient.join(',') + ' specular=' + m.specular.join(',') +
          ' emissive=' + m.emissive.join(',') + ' power=' + m.power;
        if (s._matLogDesc !== desc) {
          s._matLogDesc = desc;
          globalThis.__tmnfLogEvent('light', desc);
        }
      }`,
  `      if (globalThis.__tmnfLogEvent) {
        if ((!globalThis.__tmnfLogOn || globalThis.__tmnfLogOn()) && !s._matRawLogged && p) {
          s._matRawLogged = true;
          const b = [];
          for (let i = 0; i < 68; i += 4) b.push(mem.r32(p + i) >>> 0);
          globalThis.__tmnfLogEvent('light', 'SetMaterial raw=[' + b.join(',') + ']');
        }
        const m = s.material;
        const desc = 'diffuse=' + m.diffuse.join(',') +
          ' ambient=' + m.ambient.join(',') + ' specular=' + m.specular.join(',') +
          ' emissive=' + m.emissive.join(',') + ' power=' + m.power;
        const ms = globalThis.__tmnfMatStats || (globalThis.__tmnfMatStats = {});
        if (Object.keys(ms).length < 32 || ms[desc] !== undefined) {
          ms[desc] = (ms[desc] || 0) + 1;
        }
      }`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: live GL resource counters
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: live GL resource counters at construction',
  `    this.stats = {
      compiledPrograms: 0, shaderErrors: 0, drawsThisFrame: 0,
      texUploads: 0, readbacks: 0, readbackSyncs: 0, readPixelsMs: 0, vaosCreated: 0, progSwitches: 0, presentMs: 0,
    };`,
  `    this.stats = {
      compiledPrograms: 0, shaderErrors: 0, drawsThisFrame: 0,
      texUploads: 0, readbacks: 0, readbackSyncs: 0, readPixelsMs: 0, vaosCreated: 0, progSwitches: 0, presentMs: 0,
    };
    // Live GL object counts (2 textures = 1x1 white + 1x1 white cube, 2 buffers = dynVb + dynIb).
    this._glLive = { tex: 2, texBytes: 28, buf: 2, prog: 0, query: 0 };
    this._texBytesMap = new WeakMap();`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: live texture alloc/free helpers',
  `  _checkTexturePixels(rgba, w, h, fmt, lvl) {`,
  `  _noteTexAlloc(glTex, bytes) {
    if (!glTex || !this._texBytesMap || this._texBytesMap.has(glTex)) return;
    this._texBytesMap.set(glTex, bytes || 0);
    this._glLive.tex++;
    this._glLive.texBytes += bytes || 0;
  }

  _noteTexFree(glTex) {
    if (!glTex || !this._texBytesMap) return;
    const b = this._texBytesMap.get(glTex);
    if (b === undefined) return;
    this._texBytesMap.delete(glTex);
    this._glLive.tex = Math.max(0, this._glLive.tex - 1);
    this._glLive.texBytes = Math.max(0, this._glLive.texBytes - b);
  }

  _checkTexturePixels(rgba, w, h, fmt, lvl) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count texture allocations in uploadTexture',
  `    this.stats.texUploads++;
    const isNew = !tex.glTex;
    if (isNew) tex.glTex = gl.createTexture();`,
  `    this.stats.texUploads++;
    const isNew = !tex.glTex;
    if (isNew) {
      tex.glTex = gl.createTexture();
      this._noteTexAlloc(tex.glTex, Math.max(1, tex.width) * Math.max(1, tex.height) * 4);
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count texture allocations in uploadCubeTexture',
  `    this.stats.texUploads++;
    const isNew = !cube.glTex;
    if (isNew) cube.glTex = gl.createTexture();`,
  `    this.stats.texUploads++;
    const isNew = !cube.glTex;
    if (isNew) {
      cube.glTex = gl.createTexture();
      this._noteTexAlloc(cube.glTex, Math.max(1, cube.edge) * Math.max(1, cube.edge) * 4 * 6);
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count backbuffer texture alloc/free',
  `    if (this.backFbo) {
      gl.deleteFramebuffer(this.backFbo.fbo);
      if (this.backFbo.tex) gl.deleteTexture(this.backFbo.tex);
      if (this.backFbo.colorRb) gl.deleteRenderbuffer(this.backFbo.colorRb);
      gl.deleteRenderbuffer(this.backFbo.rb);
    }`,
  `    if (this.backFbo) {
      gl.deleteFramebuffer(this.backFbo.fbo);
      if (this.backFbo.tex) {
        this._noteTexFree(this.backFbo.tex);
        gl.deleteTexture(this.backFbo.tex);
      }
      if (this.backFbo.colorRb) gl.deleteRenderbuffer(this.backFbo.colorRb);
      gl.deleteRenderbuffer(this.backFbo.rb);
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count backbuffer texture allocation',
  `    } else {
      tex = gl.createTexture();
      this._bindTex2D(15, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);`,
  `    } else {
      tex = gl.createTexture();
      this._noteTexAlloc(tex, w * h * 4);
      this._bindTex2D(15, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count resolve texture alloc/free',
  `    if (this.resolveFbo) {
      gl.deleteFramebuffer(this.resolveFbo.fbo);
      gl.deleteTexture(this.resolveFbo.tex);
    }`,
  `    if (this.resolveFbo) {
      gl.deleteFramebuffer(this.resolveFbo.fbo);
      this._noteTexFree(this.resolveFbo.tex);
      gl.deleteTexture(this.resolveFbo.tex);
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count resolve texture allocation',
  `    const fbo = gl.createFramebuffer();
    this._bindFbo(fbo);
    const tex = gl.createTexture();
    this._bindTex2D(15, tex);`,
  `    const fbo = gl.createFramebuffer();
    this._bindFbo(fbo);
    const tex = gl.createTexture();
    this._noteTexAlloc(tex, w * h * 4);
    this._bindTex2D(15, tex);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count render-target texture allocation',
  `        const fmtInfo = this._glRtFormat(surf.format);
        const tex = gl.createTexture();
        ownedTex = tex;`,
  `        const fmtInfo = this._glRtFormat(surf.format);
        const tex = gl.createTexture();
        this._noteTexAlloc(tex, w * h * 4);
        ownedTex = tex;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count deleted textures',
  `  deleteTexture(glTex) {
    if (!glTex) return;
    const gl = this.gl;`,
  `  deleteTexture(glTex) {
    if (!glTex) return;
    this._noteTexFree(glTex);
    const gl = this.gl;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count vertex buffer allocations',
  `  uploadVertexBuffer(vb) {
    const gl = this.gl;
    const isNew = !vb.glBuf;
    if (isNew) vb.glBuf = gl.createBuffer();`,
  `  uploadVertexBuffer(vb) {
    const gl = this.gl;
    const isNew = !vb.glBuf;
    if (isNew) {
      vb.glBuf = gl.createBuffer();
      this._glLive.buf++;
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count index buffer allocations',
  `  uploadIndexBuffer(ib) {
    const gl = this.gl;
    const isNew = !ib.glBuf;
    if (isNew) ib.glBuf = gl.createBuffer();`,
  `  uploadIndexBuffer(ib) {
    const gl = this.gl;
    const isNew = !ib.glBuf;
    if (isNew) {
      ib.glBuf = gl.createBuffer();
      this._glLive.buf++;
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count deleted buffers',
  `    this._st.vlValid = false;
    gl.deleteBuffer(glBuf);
  }`,
  `    this._st.vlValid = false;
    gl.deleteBuffer(glBuf);
    this._glLive.buf = Math.max(0, this._glLive.buf - 1);
  }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count created programs',
  `    let prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, ps);
    gl.linkProgram(prog);`,
  `    let prog = gl.createProgram();
    this._glLive.prog++;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, ps);
    gl.linkProgram(prog);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count replaced programs in the link fallback',
  `      gl.deleteProgram(prog);
      prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, ps);
      gl.linkProgram(prog);`,
  `      gl.deleteProgram(prog);
      this._glLive.prog = Math.max(0, this._glLive.prog - 1);
      prog = gl.createProgram();
      this._glLive.prog++;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, ps);
      gl.linkProgram(prog);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count occlusion query allocations',
  `      if (!qObj.glQuery) qObj.glQuery = gl.createQuery();`,
  `      if (!qObj.glQuery) {
        qObj.glQuery = gl.createQuery();
        this._glLive.query++;
      }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count deleted occlusion queries',
  `    if (qObj.glQuery) {
      gl.deleteQuery(qObj.glQuery);
      qObj.glQuery = null;
    }`,
  `    if (qObj.glQuery) {
      gl.deleteQuery(qObj.glQuery);
      this._glLive.query = Math.max(0, this._glLive.query - 1);
      qObj.glQuery = null;
    }`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: draw config summary, draw counts, quiet RS
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: summarize RS lighting combinations per interval',
  `    const rs = dev.renderStates;
    if (globalThis.__tmnfLogEvent && globalThis.__tmnfLogOn && globalThis.__tmnfLogOn()) {
      const lr = rs[137] !== 0, am = rs[139] >>> 0, cv = rs[141] !== 0;
      if (st._logLr !== lr || st._logAmb !== am || st._logCv !== cv) {
        st._logLr = lr; st._logAmb = am; st._logCv = cv;
        globalThis.__tmnfLogEvent('light', 'RS lighting=' + lr + ' ambient=0x' + am.toString(16) +
          ' colorvertex=' + cv + ' normalizenormals=' + (rs[143] !== 0) +
          ' localviewer=' + (rs[140] !== 0) + ' specular=' + (rs[29] !== 0));
      }
    }`,
  `    const rs = dev.renderStates;
    if (globalThis.__tmnfLogEvent && globalThis.__tmnfLogOn && globalThis.__tmnfLogOn()) {
      const lk = 'lighting=' + (rs[137] !== 0) + ' amb=0x' + ((rs[139] >>> 0).toString(16)) +
        ' colorvertex=' + (rs[141] !== 0) + ' normalizenormals=' + (rs[143] !== 0) +
        ' localviewer=' + (rs[140] !== 0) + ' specular=' + (rs[29] !== 0);
      const ls = globalThis.__tmnfRsStats || (globalThis.__tmnfRsStats = {});
      if (Object.keys(ls).length < 32 || ls[lk] !== undefined) ls[lk] = (ls[lk] || 0) + 1;
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: summarize draw configurations (stages, textures, blend)',
  `  _emitAttribPtr(gl, el, loc, stride, baseOff) {`,
  `  _noteDrawConfig(dev) {
    if (!globalThis.__tmnfLogEvent || !globalThis.__tmnfLogOn || !globalThis.__tmnfLogOn()) return;
    const rs = dev.renderStates;
    const com = this.runtime.com;
    let texMask = 0;
    for (let i = 0; i < 8; i++) if (dev.textures[i]) texMask |= (1 << i);
    const kind = dev.vsPtr ? (dev.psPtr ? 'vs+ps' : 'vs') : (dev.psPtr ? 'ps' : 'ffp');
    let extra = '';
    if (!dev.vsPtr && !dev.psPtr) {
      const cfg = this._getFfpTssConfig(dev);
      extra = ' stages=' + cfg.key;
    } else {
      const psObj = dev.psPtr ? com.get(dev.psPtr) : null;
      const vsObj = dev.vsPtr ? com.get(dev.vsPtr) : null;
      extra = ' vs=' + (vsObj ? vsObj.id : 0) + ' ps=' + (psObj ? psObj.id : 0);
    }
    const key = kind + ' tex=' + texMask +
      ' blend=' + (rs[27] ? 1 : 0) + ' src=' + (rs[19] || 2) + '/' + (rs[20] || 1) +
      ' z=' + (rs[7] ? 1 : 0) + '/' + (rs[14] ? 1 : 0) +
      ' cull=' + (rs[22] || 3) + ' alpha=' + (rs[15] ? (rs[25] || 8) : 0) + extra;
    const ds = globalThis.__tmnfDrawStats || (globalThis.__tmnfDrawStats = {});
    if (Object.keys(ds).length < 48 || ds[key] !== undefined) ds[key] = (ds[key] || 0) + 1;
  }

  _emitAttribPtr(gl, el, loc, stride, baseOff) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: note the draw config instead of counting applies',
  `    if (dev.vsPtr) this.stats.shaderDraws = (this.stats.shaderDraws || 0) + 1;
    else this.stats.ffpDraws = (this.stats.ffpDraws || 0) + 1;
    return rec;
  }`,
  `    this._noteDrawConfig(dev);
    return rec;
  }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count issued FFP/shader draws (DrawPrimitive)',
  `    const tDraw = performance.now();
    this.gl.drawArrays(this._primMode, startVertex, this._primCount);
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    this.stats.drawsThisFrame++;`,
  `    const tDraw = performance.now();
    this.gl.drawArrays(this._primMode, startVertex, this._primCount);
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    if (dev.vsPtr) this.stats.shaderDraws = (this.stats.shaderDraws || 0) + 1;
    else this.stats.ffpDraws = (this.stats.ffpDraws || 0) + 1;
    this.stats.drawsThisFrame++;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count issued FFP/shader draws (DrawIndexedPrimitive)',
  `    const tDraw = performance.now();
    gl.drawElements(this._primMode, this._primCount, is32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, startIdx * (is32 ? 4 : 2));
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    this.stats.drawsThisFrame++;`,
  `    const tDraw = performance.now();
    gl.drawElements(this._primMode, this._primCount, is32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, startIdx * (is32 ? 4 : 2));
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    if (dev.vsPtr) this.stats.shaderDraws = (this.stats.shaderDraws || 0) + 1;
    else this.stats.ffpDraws = (this.stats.ffpDraws || 0) + 1;
    this.stats.drawsThisFrame++;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count issued FFP/shader draws (DrawPrimitiveUP)',
  `    const tDraw = performance.now();
    gl.drawArrays(this._primMode, 0, this._primCount);
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    this.stats.drawsThisFrame++;`,
  `    const tDraw = performance.now();
    gl.drawArrays(this._primMode, 0, this._primCount);
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    if (dev.vsPtr) this.stats.shaderDraws = (this.stats.shaderDraws || 0) + 1;
    else this.stats.ffpDraws = (this.stats.ffpDraws || 0) + 1;
    this.stats.drawsThisFrame++;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count issued FFP/shader draws (DrawIndexedPrimitiveUP)',
  `    const tDraw = performance.now();
    gl.drawElements(this._primMode, this._primCount, is32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    this.stats.drawsThisFrame++;`,
  `    const tDraw = performance.now();
    gl.drawElements(this._primMode, this._primCount, is32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    if (dev.vsPtr) this.stats.shaderDraws = (this.stats.shaderDraws || 0) + 1;
    else this.stats.ffpDraws = (this.stats.ffpDraws || 0) + 1;
    this.stats.drawsThisFrame++;`,
);

console.log(`[round15] web fixes applied to ${root}`);
