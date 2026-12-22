#!/usr/bin/env node
// Round 14 fixes, applied to the staged Web/ site after round 13.
//
// From the round 12 and round 13 iPhone tests (issue #1 comments, 12:14 / 12:15):
//  - readbacks were still 14 per frame with 14 GPU syncs: every lock read its
//    own rect / version. Read each render target at most once per frame (full
//    surface, then CPU slices) and tag each readback with the D3D9 call that
//    asked for it, deduplicating repeated lines with counts.
//  - outside stayed 24..34 ms while step/callback stayed 9..13 ms: log where
//    the callback time goes (d3d9 JS calls, gl.draw*, flush, game step,
//    shader compile/link, texture decode/upload), the canvas backing size +
//    DPR, the GL renderer/vendor strings and any page-level canvas copies.
//  - GL diagnostics: GL errors at present, incomplete FBOs, new FBOs,
//    backbuffer/resolve/shadow allocations, vertex/index/render-target and
//    depth-surface allocations.
//  - textures: creation logs include the last VFS path, per-format counts
//    are logged, decode paths are named (DXT1/DXT3/DXT5/DXT2/DXT4/RGBA/
//    unknown) and checker-like / all-black / empty uploads are flagged.
//  - lights: SetLight/LightEnable are counted per interval and sampled every
//    3 s (raw D3DLIGHT9 bytes once, SetMaterial raw bytes once).
//  - the 160 KB session log drops noisy [light]/[perf]/[vfs] lines first so
//    the useful [gl]/[tex]/[rb]/[shader]/[app] lines stay.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r14.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round14] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round14] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round14] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: session log trim policy + version line, cost globals, canvas copies
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: keep useful log lines, log version + UA at the top of a session',
  `function sessionAdd(cat, msg) {
  if (!sessionLogState.on) return;
  try {
    const line = new Date().toISOString().slice(11, 23) + ' [' + cat + '] ' + String(msg);
    sessionLogState.lines.push(line);
    sessionLogState.chars += line.length + 1;
    while (sessionLogState.lines.length > sessionLogState.maxLines ||
           (sessionLogState.chars > sessionLogState.maxChars && sessionLogState.lines.length > 1)) {
      const removed = sessionLogState.lines.shift();
      sessionLogState.chars -= removed.length + 1;
    }
  } catch {}
}
// Session log toggle (off by default) used by the native Log panel.
window.__tmnfLogSet = function (on) {
  sessionLogState.on = !!on;
  sessionAdd('log', sessionLogState.on ? 'session log on' : 'session log off');
  return sessionLogState.on;
};`,
  `function sessionAdd(cat, msg) {
  if (!sessionLogState.on) return;
  try {
    const line = new Date().toISOString().slice(11, 23) + ' [' + cat + '] ' + String(msg);
    sessionLogState.lines.push(line);
    sessionLogState.chars += line.length + 1;
    // Over the cap: drop the noisy [light]/[perf]/[vfs] lines first so the
    // useful [gl]/[tex]/[rb]/[shader]/[app] diagnostics stay in the log.
    const noisy = /^[0-9:.]+ \\[(light|perf|vfs)\\] /;
    while (sessionLogState.lines.length > sessionLogState.maxLines ||
           (sessionLogState.chars > sessionLogState.maxChars && sessionLogState.lines.length > 1)) {
      let idx = -1;
      for (let i = 0; i < sessionLogState.lines.length; i++) {
        if (noisy.test(sessionLogState.lines[i])) { idx = i; break; }
      }
      if (idx < 0) idx = 0;
      const removed = sessionLogState.lines.splice(idx, 1)[0];
      sessionLogState.chars -= removed.length + 1;
    }
  } catch {}
}
// Session log toggle (off by default) used by the native Log panel.
window.__tmnfLogSet = function (on, ver) {
  sessionLogState.on = !!on;
  sessionAdd('log', sessionLogState.on ? 'session log on' : 'session log off');
  if (sessionLogState.on) {
    sessionAdd('app', 'TMNF iOS ' + (ver || '?') + ' ua=' + (navigator.userAgent || '?'));
  }
  return sessionLogState.on;
};`,
);

replaceOnce(
  'main.js',
  'main: remember the last VFS path for texture logs',
  `    vfs.onFileOpen = (p, found) => {
      if (found) { sessionAdd('vfs', 'open ' + p); return; }
      sessionAdd('vfs', 'missing ' + p);`,
  `    vfs.onFileOpen = (p, found) => {
      globalThis.__tmnfLastVfs = p;
      if (found) { sessionAdd('vfs', 'open ' + p); return; }
      sessionAdd('vfs', 'missing ' + p);`,
);

replaceOnce(
  'main.js',
  'main: count page-level copies of the game canvas',
  `const stage = document.getElementById('stage');
const canvas = document.getElementById('glCanvas');`,
  `const stage = document.getElementById('stage');
const canvas = document.getElementById('glCanvas');
window.__tmnfCanvasCopies = window.__tmnfCanvasCopies || 0;
window.__tmnfTexFmts = window.__tmnfTexFmts || {};
window.__tmnfCost = window.__tmnfCost || { d3d9Ms: 0, d3d9Calls: 0, lightCalls: 0 };
// Count page-level copies of the game canvas (toDataURL / toBlob /
// captureStream / drawImage from the canvas to a 2D canvas), so the log shows
// whether anything in the page copies the WebGL canvas per frame.
(function () {
  try {
    const cvs = canvas;
    const seen = {};
    const bump = (what) => {
      window.__tmnfCanvasCopies = (window.__tmnfCanvasCopies || 0) + 1;
      if (!globalThis.__tmnfLogOn || !globalThis.__tmnfLogOn()) return;
      const now = performance.now();
      const e = seen[what] || (seen[what] = { n: 0, t: 0 });
      e.n++;
      if (now - e.t >= 1000) {
        window.__tmnfLogEvent('gl', 'canvas copy ' + what + ' x' + e.n);
        e.t = now; e.n = 0;
      }
    };
    const wrap = (proto, name, test) => {
      const orig = proto[name];
      if (typeof orig !== 'function') return;
      proto[name] = function (...args) {
        if (test(this, args)) bump(name);
        return orig.apply(this, args);
      };
    };
    wrap(HTMLCanvasElement.prototype, 'toDataURL', function (c) { return c === cvs; });
    wrap(HTMLCanvasElement.prototype, 'toBlob', function (c) { return c === cvs; });
    wrap(HTMLCanvasElement.prototype, 'captureStream', function (c) { return c === cvs; });
    wrap(CanvasRenderingContext2D.prototype, 'drawImage', function (c, a) { return a[0] === cvs; });
  } catch {}
})();`,
);

replaceOnce(
  'main.js',
  'main: log canvas size, DPR and the GL renderer/vendor strings once',
  `    const renderer = new WebGL2D3D9Renderer(canvas, runtime);
    appendLog(\`[WebGL2] Backbuffer \${cfg.width}×\${cfg.height}, \${renderer.msaaSamples}× MSAA, \${renderer.maxAniso}× AF, Quality=\${cfg.quality.toUpperCase()}\`);`,
  `    const renderer = new WebGL2D3D9Renderer(canvas, runtime);
    appendLog(\`[WebGL2] Backbuffer \${cfg.width}×\${cfg.height}, \${renderer.msaaSamples}× MSAA, \${renderer.maxAniso}× AF, Quality=\${cfg.quality.toUpperCase()}\`);
    try {
      const gl = renderer.gl;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const glRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      const glVendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
      sessionAdd('gl', 'canvas ' + canvas.width + 'x' + canvas.height +
        ' css=' + (canvas.clientWidth || 0) + 'x' + (canvas.clientHeight || 0) +
        ' dpr=' + (window.devicePixelRatio || 1) +
        ' msaa=' + renderer.msaaSamples +
        ' renderer=' + glRenderer + ' vendor=' + glVendor);
    } catch {}`,
);

replaceOnce(
  'main.js',
  'main: accumulators for frame cost breakdown',
  `    let lastReadPixelMs = 0;
    let lastFfpDraws = 0;
    let lastShaderDraws = 0;
    let lastMipGens = 0;
    let perfCbMs = 0;`,
  `    let lastReadPixelMs = 0;
    let lastFfpDraws = 0;
    let lastShaderDraws = 0;
    let lastMipGens = 0;
    let lastGlDrawMs = 0;
    let lastFlushMs = 0;
    let lastShaderMs = 0;
    let lastTexMs = 0;
    let lastD3d9Ms = 0;
    let lastRbSlices = 0;
    let lastRbFull = 0;
    let lastLightCalls = 0;
    let lastCanvasCopies = 0;
    let lastCanvasDims = '';
    let lastFmtSummary = '';
    let perfCbMs = 0;`,
);

replaceOnce(
  'main.js',
  'main: per-frame cost deltas for d3d9, glDraw, flush, shader, tex, readbacks',
  `        const mipGens = rs ? (rs.mipGens || 0) - lastMipGens : 0;
        lastFfpDraws = rs ? (rs.ffpDraws || 0) : 0;
        lastShaderDraws = rs ? (rs.shaderDraws || 0) : 0;
        lastMipGens = rs ? (rs.mipGens || 0) : 0;
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;`,
  `        const mipGens = rs ? (rs.mipGens || 0) - lastMipGens : 0;
        lastFfpDraws = rs ? (rs.ffpDraws || 0) : 0;
        lastShaderDraws = rs ? (rs.shaderDraws || 0) : 0;
        lastMipGens = rs ? (rs.mipGens || 0) : 0;
        const glDrawMsD = rs ? (rs.glDrawMs || 0) - lastGlDrawMs : 0;
        lastGlDrawMs = rs ? (rs.glDrawMs || 0) : 0;
        const flushMsD = rs ? (rs.flushMs || 0) - lastFlushMs : 0;
        lastFlushMs = rs ? (rs.flushMs || 0) : 0;
        const shaderMsD = rs ? (rs.shaderMs || 0) - lastShaderMs : 0;
        lastShaderMs = rs ? (rs.shaderMs || 0) : 0;
        const texMsD = rs ? (rs.texMs || 0) - lastTexMs : 0;
        lastTexMs = rs ? (rs.texMs || 0) : 0;
        const rbSlices = rs ? (rs.rbSlices || 0) - lastRbSlices : 0;
        const rbFull = rs ? (rs.rbFull || 0) - lastRbFull : 0;
        lastRbSlices = rs ? (rs.rbSlices || 0) : 0;
        lastRbFull = rs ? (rs.rbFull || 0) : 0;
        const cost = globalThis.__tmnfCost || null;
        const d3d9MsD = cost ? (cost.d3d9Ms || 0) - lastD3d9Ms : 0;
        lastD3d9Ms = cost ? (cost.d3d9Ms || 0) : 0;
        const lightCalls = cost ? (cost.lightCalls || 0) - lastLightCalls : 0;
        lastLightCalls = cost ? (cost.lightCalls || 0) : 0;
        const copiesNow = window.__tmnfCanvasCopies || 0;
        const canvasCopies = copiesNow - lastCanvasCopies;
        lastCanvasCopies = copiesNow;
        const perFrameMs = (v) => (framesDelta > 0 ? Math.round((v / framesDelta) * 10) / 10 : 0);
        const d3d9Ms = perFrameMs(d3d9MsD);
        const glDrawMs = perFrameMs(glDrawMsD);
        const flushMs = perFrameMs(flushMsD);
        const shaderMs = perFrameMs(shaderMsD);
        const texMs = perFrameMs(texMsD);
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;`,
);

replaceOnce(
  'main.js',
  'main: expose cost breakdown and canvas info in the perf object',
  `          texUploads: texUploads,
          readbacks: readbacks,
          readbackSyncs: readbackSyncs,
          ffpDraws: ffpDraws,
          shaderDraws: shaderDraws,
          mipGens: mipGens,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };`,
  `          texUploads: texUploads,
          readbacks: readbacks,
          readbackSyncs: readbackSyncs,
          rbSlices: rbSlices,
          rbFull: rbFull,
          ffpDraws: ffpDraws,
          shaderDraws: shaderDraws,
          mipGens: mipGens,
          d3d9Ms: d3d9Ms,
          glDrawMs: glDrawMs,
          flushMs: flushMs,
          shaderMs: shaderMs,
          texMs: texMs,
          lightCalls: lightCalls,
          canvasCopies: canvasCopies,
          canvasW: canvas.width,
          canvasH: canvas.height,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };`,
);

replaceOnce(
  'main.js',
  'main: cost breakdown, format counts and canvas changes in the session log',
  `        sessionAdd('perf',
          'fps=' + window.__tmnfPerf.fps +
          ' raf=' + window.__tmnfPerf.rafFps + 'Hz' +
          ' step=' + window.__tmnfPerf.stepMs + 'ms' +
          ' present=' + window.__tmnfPerf.presentMs + 'ms' +
          ' draws=' + window.__tmnfPerf.drawsPerFrame +
          ' uploads=' + window.__tmnfPerf.texUploads +
          ' readbacks=' + window.__tmnfPerf.readbacks + '/' + window.__tmnfPerf.readbackSyncs + ' sync' +
          ' readPixels=' + window.__tmnfPerf.readPixelMs + 'ms' +
          ' frame=' + window.__tmnfPerf.frameMs + 'ms callback=' + window.__tmnfPerf.callbackMs +
          'ms outside=' + window.__tmnfPerf.outsideMs + 'ms' +
          ' ffp=' + window.__tmnfPerf.ffpDraws + ' shader=' + window.__tmnfPerf.shaderDraws +
          ' mips=' + window.__tmnfPerf.mipGens +
          ' vaos=' + window.__tmnfPerf.vaosNew +
          ' progs=' + window.__tmnfPerf.progSwitches);`,
  `        const dimsNow = canvas.width + 'x' + canvas.height;
        if (dimsNow !== lastCanvasDims) {
          lastCanvasDims = dimsNow;
          sessionAdd('gl', 'canvas ' + dimsNow + ' dpr=' + (window.devicePixelRatio || 1) +
            ' css=' + (canvas.clientWidth || 0) + 'x' + (canvas.clientHeight || 0));
        }
        if (window.__tmnfTexFmts) {
          let fs = '';
          for (const k in window.__tmnfTexFmts) {
            fs += (fs ? ',' : '') + '0x' + Number(k).toString(16) + ':' + window.__tmnfTexFmts[k];
          }
          if (fs && fs !== lastFmtSummary) {
            lastFmtSummary = fs;
            sessionAdd('tex', 'fmt counts ' + fs);
          }
        }
        sessionAdd('perf',
          'fps=' + window.__tmnfPerf.fps +
          ' raf=' + window.__tmnfPerf.rafFps + 'Hz' +
          ' step=' + window.__tmnfPerf.stepMs + 'ms' +
          ' present=' + window.__tmnfPerf.presentMs + 'ms' +
          ' draws=' + window.__tmnfPerf.drawsPerFrame +
          ' uploads=' + window.__tmnfPerf.texUploads +
          ' readbacks=' + window.__tmnfPerf.readbacks + '/' + window.__tmnfPerf.readbackSyncs + ' sync' +
          ' rb=' + window.__tmnfPerf.rbFull + 'full/' + window.__tmnfPerf.rbSlices + 'slice' +
          ' readPixels=' + window.__tmnfPerf.readPixelMs + 'ms' +
          ' frame=' + window.__tmnfPerf.frameMs + 'ms callback=' + window.__tmnfPerf.callbackMs +
          'ms outside=' + window.__tmnfPerf.outsideMs + 'ms' +
          ' d3d9=' + window.__tmnfPerf.d3d9Ms + 'ms glDraw=' + window.__tmnfPerf.glDrawMs +
          'ms flush=' + window.__tmnfPerf.flushMs + 'ms shader=' + window.__tmnfPerf.shaderMs +
          'ms tex=' + window.__tmnfPerf.texMs + 'ms' +
          ' lights=' + window.__tmnfPerf.lightCalls +
          ' copies=' + window.__tmnfPerf.canvasCopies +
          ' canvas=' + window.__tmnfPerf.canvasW + 'x' + window.__tmnfPerf.canvasH +
          ' ffp=' + window.__tmnfPerf.ffpDraws + ' shader=' + window.__tmnfPerf.shaderDraws +
          ' mips=' + window.__tmnfPerf.mipGens +
          ' vaos=' + window.__tmnfPerf.vaosNew +
          ' progs=' + window.__tmnfPerf.progSwitches);`,
);

// ---------------------------------------------------------------------------
// src/runtime/d3d9.js: time d3d9 JS calls, tag readbacks, quiet lights,
// allocation + texture logs
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: time device methods (d3d9 JS cost)',
  `  const M = (idx, name, nArgs, fn) => { devMethods[idx] = { name, nArgs, fn }; };`,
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
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: tag GetFrontBufferData readbacks',
  `    if (dst && dev && d3d.backend?.readRenderTargetPixels) {
      const pixels = d3d.backend.readRenderTargetPixels(dev.backBufferPtr);
      if (pixels) storeReadbackOnSurface(dst, pixels);
    }
    return 0;
  });`,
  `    if (dst && dev && d3d.backend?.readRenderTargetPixels) {
      const pixels = d3d.backend.readRenderTargetPixels(dev.backBufferPtr, null, 'GetFrontBufferData');
      if (pixels) storeReadbackOnSurface(dst, pixels);
    }
    return 0;
  });`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: tag LockRect readbacks that follow GetRenderTargetData',
  `        const rectPtr = mem.arg(2);
        if (rectPtr && src && src.width === s.width && src.height === s.height) {
          rect = { l: mem.ri32(rectPtr), t: mem.ri32(rectPtr + 4), r: mem.ri32(rectPtr + 8), b: mem.ri32(rectPtr + 12) };
        }
        const pixels = d3d.backend.readRenderTargetPixels(srcPtr, rect);
        if (pixels) storeReadbackOnSurface(s, pixels);
      }`,
  `        const rectPtr = mem.arg(2);
        if (rectPtr && src && src.width === s.width && src.height === s.height) {
          rect = { l: mem.ri32(rectPtr), t: mem.ri32(rectPtr + 4), r: mem.ri32(rectPtr + 8), b: mem.ri32(rectPtr + 12) };
        }
        const pixels = d3d.backend.readRenderTargetPixels(srcPtr, rect, 'GetRenderTargetData');
        if (pixels) storeReadbackOnSurface(s, pixels);
      }`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log raw SetMaterial bytes once',
  `      if (globalThis.__tmnfLogEvent) {
        const m = s.material;
        const desc = 'SetMaterial diffuse=' + m.diffuse.join(',') +`,
  `      if (globalThis.__tmnfLogEvent) {
        if (!s._matRawLogged && p) {
          s._matRawLogged = true;
          const b = [];
          for (let i = 0; i < 68; i += 4) b.push(mem.r32(p + i) >>> 0);
          globalThis.__tmnfLogEvent('light', 'SetMaterial raw=[' + b.join(',') + ']');
        }
        const m = s.material;
        const desc = 'SetMaterial diffuse=' + m.diffuse.join(',') +`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: SetLight counts + one sample every 3 s with raw bytes',
  `      if (globalThis.__tmnfLogEvent) {
        const L = s.lights[idx];
        const desc = 'SetLight ' + idx + ' type=' + L.type +
          ' diffuse=' + L.diffuse.r + ',' + L.diffuse.g + ',' + L.diffuse.b + ',' + L.diffuse.a +
          ' ambient=' + L.ambient.r + ',' + L.ambient.g + ',' + L.ambient.b +
          ' specular=' + L.specular.r + ',' + L.specular.g + ',' + L.specular.b +
          ' pos=' + L.position.x + ',' + L.position.y + ',' + L.position.z +
          ' dir=' + L.direction.x + ',' + L.direction.y + ',' + L.direction.z +
          ' range=' + L.range + ' falloff=' + L.falloff +
          ' atten=' + L.atten0 + ',' + L.atten1 + ',' + L.atten2 +
          ' theta=' + L.theta + ' phi=' + L.phi;
        if (s._lightLogDesc !== desc) {
          s._lightLogDesc = desc;
          globalThis.__tmnfLogEvent('light', desc);
        }
      }`,
  `      if (globalThis.__tmnfLogEvent) {
        const cost = globalThis.__tmnfCost || (globalThis.__tmnfCost = { d3d9Ms: 0, d3d9Calls: 0, lightCalls: 0 });
        cost.lightCalls = (cost.lightCalls || 0) + 1;
        if (!globalThis.__tmnfLogOn || globalThis.__tmnfLogOn()) {
          const now = performance.now();
          s._lightSetCount = (s._lightSetCount || 0) + 1;
          if (!s._lightLogNext || now >= s._lightLogNext) {
            s._lightLogNext = now + 3000;
            const L = s.lights[idx];
            let raw = '';
            if (!s._lightRawLogged && p) {
              s._lightRawLogged = true;
              const b = [];
              for (let i = 0; i < 104; i += 4) b.push(mem.r32(p + i) >>> 0);
              raw = ' raw=[' + b.join(',') + ']';
            }
            globalThis.__tmnfLogEvent('light', 'SetLight sample count=' + s._lightSetCount +
              ' idx=' + idx + ' type=' + L.type +
              ' diffuse=' + L.diffuse.r + ',' + L.diffuse.g + ',' + L.diffuse.b + ',' + L.diffuse.a +
              ' ambient=' + L.ambient.r + ',' + L.ambient.g + ',' + L.ambient.b +
              ' specular=' + L.specular.r + ',' + L.specular.g + ',' + L.specular.b +
              ' pos=' + L.position.x + ',' + L.position.y + ',' + L.position.z +
              ' dir=' + L.direction.x + ',' + L.direction.y + ',' + L.direction.z +
              ' range=' + L.range + ' falloff=' + L.falloff +
              ' atten=' + L.atten0 + ',' + L.atten1 + ',' + L.atten2 +
              ' theta=' + L.theta + ' phi=' + L.phi + raw +
              ' after=' + (globalThis.__tmnfLastVfs || '?'));
          }
        }
      }`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: LightEnable counts + one sample every 3 s',
  `    s.lightEnabled[idx] = (mem.arg(2) !== 0);
    if (globalThis.__tmnfLogEvent && (s._lightEnLogs || 0) < 80) {
      s._lightEnLogs = (s._lightEnLogs || 0) + 1;
      globalThis.__tmnfLogEvent('light', 'LightEnable ' + idx + '=' + s.lightEnabled[idx]);
    }`,
  `    s.lightEnabled[idx] = (mem.arg(2) !== 0);
    if (globalThis.__tmnfLogEvent) {
      const cost = globalThis.__tmnfCost || (globalThis.__tmnfCost = { d3d9Ms: 0, d3d9Calls: 0, lightCalls: 0 });
      cost.lightCalls = (cost.lightCalls || 0) + 1;
      if (!globalThis.__tmnfLogOn || globalThis.__tmnfLogOn()) {
        const now = performance.now();
        s._lightEnCount = (s._lightEnCount || 0) + 1;
        if (!s._lightEnNext || now >= s._lightEnNext) {
          s._lightEnNext = now + 3000;
          globalThis.__tmnfLogEvent('light', 'LightEnable sample count=' + s._lightEnCount +
            ' last=' + idx + '=' + s.lightEnabled[idx] +
            ' state=' + s.lightEnabled.map((v) => (v ? 1 : 0)).join(''));
          s._lightEnCount = 0;
        }
      }
    }`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: CreateTexture logs last VFS path + per-format counts',
  `    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('tex',
        'CreateTexture ' + w + 'x' + h + ' levels=' + lvls +
        ' fmt=0x' + (fmt >>> 0).toString(16) +
        ' usage=0x' + (usage >>> 0).toString(16) + ' pool=' + pool);
    }`,
  `    if (globalThis.__tmnfLogEvent) {
      window.__tmnfTexFmts = window.__tmnfTexFmts || {};
      window.__tmnfTexFmts[fmt >>> 0] = (window.__tmnfTexFmts[fmt >>> 0] || 0) + 1;
      globalThis.__tmnfLogEvent('tex',
        'CreateTexture ' + w + 'x' + h + ' levels=' + lvls +
        ' fmt=0x' + (fmt >>> 0).toString(16) +
        ' usage=0x' + (usage >>> 0).toString(16) + ' pool=' + pool +
        ' after=' + (globalThis.__tmnfLastVfs || '?'));
    }`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log vertex buffer allocations',
  `    mem.w32(ptr + 24, 0);          // dirtyMax
    mem.w32(out, ptr);
    return 0;
  });`,
  `    mem.w32(ptr + 24, 0);          // dirtyMax
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'vb alloc ' + len + ' usage=0x' + (usage >>> 0).toString(16) +
        ' fvf=0x' + (fvf >>> 0).toString(16));
    }
    mem.w32(out, ptr);
    return 0;
  });`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log index buffer allocations',
  `    const ptr = com.createObject('IDirect3DIndexBuffer9', {
      id: d3d.nextBufId++, devPtr, length: len, usage, format: fmt, pool, bufPtr, dirty: true, resType: 7, glBuf: null,
    });
    mem.w32(out, ptr);`,
  `    const ptr = com.createObject('IDirect3DIndexBuffer9', {
      id: d3d.nextBufId++, devPtr, length: len, usage, format: fmt, pool, bufPtr, dirty: true, resType: 7, glBuf: null,
    });
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'ib alloc ' + len + ' fmt=' + fmt + ' usage=0x' + (usage >>> 0).toString(16));
    }
    mem.w32(out, ptr);`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log render target allocations',
  `  M(28, 'CreateRenderTarget', 8, (s, devPtr) => {
    const w = mem.arg(1), h = mem.arg(2), fmt = mem.arg(3), out = mem.arg(7);
    mem.w32(out, makeSurface(devPtr, w, h, fmt, 1, 0));
    return 0;
  });`,
  `  M(28, 'CreateRenderTarget', 8, (s, devPtr) => {
    const w = mem.arg(1), h = mem.arg(2), fmt = mem.arg(3), out = mem.arg(7);
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'rt alloc ' + w + 'x' + h + ' fmt=0x' + (fmt >>> 0).toString(16) +
        ' after=' + (globalThis.__tmnfLastVfs || '?'));
    }
    mem.w32(out, makeSurface(devPtr, w, h, fmt, 1, 0));
    return 0;
  });`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log depth-stencil allocations',
  `  M(29, 'CreateDepthStencilSurface', 8, (s, devPtr) => {
    const w = mem.arg(1), h = mem.arg(2), fmt = mem.arg(3), out = mem.arg(7);
    mem.w32(out, makeSurface(devPtr, w, h, fmt, 2, 0));
    return 0;
  });`,
  `  M(29, 'CreateDepthStencilSurface', 8, (s, devPtr) => {
    const w = mem.arg(1), h = mem.arg(2), fmt = mem.arg(3), out = mem.arg(7);
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'ds alloc ' + w + 'x' + h + ' fmt=0x' + (fmt >>> 0).toString(16) +
        ' after=' + (globalThis.__tmnfLastVfs || '?'));
    }
    mem.w32(out, makeSurface(devPtr, w, h, fmt, 2, 0));
    return 0;
  });`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log offscreen surface allocations',
  `  M(36, 'CreateOffscreenPlainSurface', 6, (s, devPtr) => {
    const w = mem.arg(1), h = mem.arg(2), fmt = mem.arg(3), pool = mem.arg(4), out = mem.arg(5);
    mem.w32(out, makeSurface(devPtr, w, h, fmt, 0, pool));
    return 0;
  });`,
  `  M(36, 'CreateOffscreenPlainSurface', 6, (s, devPtr) => {
    const w = mem.arg(1), h = mem.arg(2), fmt = mem.arg(3), pool = mem.arg(4), out = mem.arg(5);
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'offscreen alloc ' + w + 'x' + h + ' fmt=0x' + (fmt >>> 0).toString(16) +
        ' pool=' + pool + ' after=' + (globalThis.__tmnfLastVfs || '?'));
    }
    mem.w32(out, makeSurface(devPtr, w, h, fmt, 0, pool));
    return 0;
  });`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: decode path names, readback per frame + tags
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: texture decode path names helper',
  `export class WebGL2D3D9Renderer {
  constructor(canvas, runtime) {`,
  `function texPathName(fmt) {
  switch (fmt >>> 0) {
    case 0x31545844: return 'DXT1';
    case 0x32545844: return 'DXT2';
    case 0x33545844: return 'DXT3';
    case 0x34545844: return 'DXT4';
    case 0x35545844: return 'DXT5';
    case 21: case 22: case 31: case 32: case 33: case 20: return 'RGBA';
    case 28: case 50: case 51: case 60: case 63: case 64: case 117: return 'BUMP';
    default: return 'unknown';
  }
}

export class WebGL2D3D9Renderer {
  constructor(canvas, runtime) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: readback once per frame per target, tagged by D3D9 call',
  `  readRenderTargetPixels(surfPtr, rect) {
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
    if (hit && hit.rec === rec && hit.ver === ver) return hit;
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
    return res;
  }`,
  `  readRenderTargetPixels(surfPtr, rect, via) {
    this.stats.readbacks++;
    if (!this._readbackCache) this._readbackCache = new Map();
    const com = this.runtime.com;
    const surf = surfPtr ? com.get(surfPtr) : null;
    // At most one GPU read per render target per frame: the flare occlusion
    // check locks 14 times per frame; the first lock reads the whole target
    // and every later lock in that frame is served from the CPU copy, even
    // if the target was drawn again during the frame.
    const rec = this._recForSurface(surfPtr);
    const frame = this._frameId || 0;
    let full = this._readbackCache.get(surfPtr);
    if (full && (full.rec !== rec || full.frame !== frame || full.kind !== 'full')) full = null;
    if (full) {
      this.stats.rbSlices = (this.stats.rbSlices || 0) + 1;
      this._logReadback(via, surfPtr, surf, rect, true, rec);
      return rect ? this._sliceReadback(full, rect) : full;
    }
    if (this._readbackCache.size > 48) this._readbackCache.clear();
    const sw = surf ? Math.max(1, surf.width | 0) : 0;
    const sh = surf ? Math.max(1, surf.height | 0) : 0;
    const canFull = sw > 0 && sh > 0 && sw * sh <= 2097152;
    const res = this._readRenderTargetPixelsGL(surfPtr, canFull ? null : rect, surf);
    if (!res) return null;
    this.stats.rbFull = (this.stats.rbFull || 0) + 1;
    this._logReadback(via, surfPtr, surf, rect, false, rec);
    if (canFull && res.rect === null) {
      const shot = {
        kind: 'full', rec: rec, frame: frame,
        width: res.width, height: res.height,
        isDepth: res.isDepth, data: res.data, rect: null,
      };
      this._readbackCache.set(surfPtr, shot);
      return rect ? this._sliceReadback(shot, rect) : shot;
    }
    return res;
  }

  _logReadback(via, surfPtr, surf, rect, slice, rec) {
    if (!globalThis.__tmnfLogOn || !globalThis.__tmnfLogOn() || !globalThis.__tmnfLogEvent) return;
    const w = surf ? (surf.width | 0) : 0, h = surf ? (surf.height | 0) : 0;
    const r = rect
      ? (' rect=' + (rect.l | 0) + ',' + (rect.t | 0) + ',' + (rect.r | 0) + ',' + (rect.b | 0))
      : '';
    const key = (slice ? 'slice ' : 'read ') + (via || '?') +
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
    this._rbLogCounts.set(key, ent);
  }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: new frame counter in Present',
  `  present(dev) {
    const gl = this.gl;
    const tPresent = performance.now();
    const st = this._st;
    if (this.backFbo) {`,
  `  present(dev) {
    this._frameId = (this._frameId || 0) + 1;
    const gl = this.gl;
    const tPresent = performance.now();
    const st = this._st;
    if (this.backFbo) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time gl.flush and log GL errors at Present',
  `      // Kick Metal/ANGLE command buffer submission immediately (non-blocking) for lower GPU present latency
      gl.flush();
    }
    this.stats.drawsThisFrame = 0;
    this.stats.presentMs = performance.now() - tPresent;
  }`,
  `      // Kick Metal/ANGLE command buffer submission immediately (non-blocking) for lower GPU present latency
      const tFlush = performance.now();
      gl.flush();
      this.stats.flushMs = (this.stats.flushMs || 0) + (performance.now() - tFlush);
      if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && globalThis.__tmnfLogEvent) {
        const e = gl.getError();
        if (e !== 0) globalThis.__tmnfLogEvent('gl', 'error 0x' + e.toString(16) + ' at present');
      }
    }
    this.stats.drawsThisFrame = 0;
    this.stats.presentMs = performance.now() - tPresent;
  }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time gl.drawArrays in DrawPrimitive',
  `    this._setPrim(primType, primCount);
    this.gl.drawArrays(this._primMode, startVertex, this._primCount);
    this.stats.drawsThisFrame++;`,
  `    this._setPrim(primType, primCount);
    const tDraw = performance.now();
    this.gl.drawArrays(this._primMode, startVertex, this._primCount);
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    this.stats.drawsThisFrame++;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time gl.drawElements in DrawIndexedPrimitive',
  `    this._setPrim(primType, primCount);
    gl.drawElements(this._primMode, this._primCount, is32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, startIdx * (is32 ? 4 : 2));
    this.stats.drawsThisFrame++;`,
  `    this._setPrim(primType, primCount);
    const tDraw = performance.now();
    gl.drawElements(this._primMode, this._primCount, is32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, startIdx * (is32 ? 4 : 2));
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    this.stats.drawsThisFrame++;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time gl.drawArrays in DrawPrimitiveUP',
  `    if (!this._applyStateAndProgram(dev, this._st.vlIsRhw, this._st.vlBgraMask)) return;
    gl.drawArrays(this._primMode, 0, this._primCount);
    this.stats.drawsThisFrame++;`,
  `    if (!this._applyStateAndProgram(dev, this._st.vlIsRhw, this._st.vlBgraMask)) return;
    const tDraw = performance.now();
    gl.drawArrays(this._primMode, 0, this._primCount);
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    this.stats.drawsThisFrame++;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time gl.drawElements in DrawIndexedPrimitiveUP',
  `    if (!this._applyStateAndProgram(dev, this._st.vlIsRhw, this._st.vlBgraMask)) return;
    gl.drawElements(this._primMode, this._primCount, is32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
    this.stats.drawsThisFrame++;`,
  `    if (!this._applyStateAndProgram(dev, this._st.vlIsRhw, this._st.vlBgraMask)) return;
    const tDraw = performance.now();
    gl.drawElements(this._primMode, this._primCount, is32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
    this.stats.glDrawMs = (this.stats.glDrawMs || 0) + (performance.now() - tDraw);
    this.stats.drawsThisFrame++;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time shader compile/link when a program is built',
  `    // Reuse cached / asynchronously precompiled WebGLShader objects (zero synchronous COMPILE_STATUS stall!)
    let vs = this._getOrCompileShaderAsync(gl.VERTEX_SHADER, vsSrc);`,
  `    const tShader = performance.now();
    // Reuse cached / asynchronously precompiled WebGLShader objects (zero synchronous COMPILE_STATUS stall!)
    let vs = this._getOrCompileShaderAsync(gl.VERTEX_SHADER, vsSrc);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: add shader compile/link time to the stats',
  `    const boundSamplers = [];
    gl.useProgram(prog);`,
  `    this.stats.shaderMs = (this.stats.shaderMs || 0) + (performance.now() - tShader);
    const boundSamplers = [];
    gl.useProgram(prog);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time texture upload (2D) in the bind loop',
  `            if (texObj.dirty || !texObj.glTex) this.uploadTexture(texObj);`,
  `            if (texObj.dirty || !texObj.glTex) {
              const tTex = performance.now();
              this.uploadTexture(texObj);
              this.stats.texMs = (this.stats.texMs || 0) + (performance.now() - tTex);
            }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: time texture upload (cube) in the bind loop',
  `            if (texObj.dirty || !texObj.glTex) this.uploadCubeTexture(texObj);`,
  `            if (texObj.dirty || !texObj.glTex) {
              const tTex = performance.now();
              this.uploadCubeTexture(texObj);
              this.stats.texMs = (this.stats.texMs || 0) + (performance.now() - tTex);
            }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: suspicious texture pixel check helper',
  `  uploadTexture(tex) {
    const gl = this.gl;
    this.stats.texUploads++;`,
  `  _checkTexturePixels(rgba, w, h, fmt, lvl) {
    if (!globalThis.__tmnfLogOn || !globalThis.__tmnfLogOn() || !globalThis.__tmnfLogEvent) return;
    if (!rgba || !w || !h) return;
    const stepX = Math.max(1, Math.floor(w / 32));
    const stepY = Math.max(1, Math.floor(h / 32));
    let samples = 0, red = 0, black = 0, alpha0 = 0;
    const colors = new Set();
    for (let y = 0; y < h; y += stepY) {
      for (let x = 0; x < w; x += stepX) {
        const i = (y * w + x) * 4;
        const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
        samples++;
        if (a === 0) alpha0++;
        colors.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
        if (r > 140 && g < 80 && b < 80) red++;
        else if (r < 60 && g < 60 && b < 60) black++;
      }
    }
    if (samples === 0) return;
    let kind = '';
    if (alpha0 === samples) kind = 'all alpha 0';
    else if (colors.size <= 1) kind = 'single colour';
    else if (red > samples * 0.2 && black > samples * 0.2 && (red + black) > samples * 0.85) kind = 'checker-like';
    if (!kind) return;
    const key = kind + ':' + w + 'x' + h + ':' + (fmt >>> 0);
    if (!this._texCheckSeen) this._texCheckSeen = new Set();
    if (this._texCheckSeen.has(key) || this._texCheckSeen.size > 30) return;
    this._texCheckSeen.add(key);
    globalThis.__tmnfLogEvent('tex', 'suspicious ' + kind + ' ' + w + 'x' + h +
      ' fmt=0x' + (fmt >>> 0).toString(16) + ' path=' + texPathName(fmt) +
      ' colours=' + colors.size + ' red=' + Math.round((red * 100) / samples) + '%' +
      ' black=' + Math.round((black * 100) / samples) + '% lvl=' + (lvl || 0) +
      ' after=' + (globalThis.__tmnfLastVfs || '?'));
  }

  uploadTexture(tex) {
    const gl = this.gl;
    this.stats.texUploads++;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: decode log names the path, flags suspicious pixels',
  `            if (globalThis.__tmnfLogEvent) {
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
            gl.texImage2D(gl.TEXTURE_2D, i, gl.RGBA, surf.width, surf.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);`,
  `            if (globalThis.__tmnfLogEvent) {
              const tk = (fmt >>> 0) + ':' + surf.width + 'x' + surf.height + ':' + i;
              if (!this._texLogSeen) this._texLogSeen = new Set();
              if (!this._texLogSeen.has(tk) && this._texLogSeen.size < 60) {
                this._texLogSeen.add(tk);
                globalThis.__tmnfLogEvent('tex', 'decode ' + surf.width + 'x' + surf.height +
                  ' fmt=0x' + (fmt >>> 0).toString(16) + ' lvl=' + i + ' pitch=' + surf.pitch +
                  ' buf=0x' + (surf.bufPtr >>> 0).toString(16) +
                  ' path=' + texPathName(fmt) +
                  ' after=' + (globalThis.__tmnfLastVfs || '?'));
              }
            }
            const rgba = decodeSurfaceToRGBA(mem.u8, surf.bufPtr, surf.width, surf.height, surf.pitch, surf.format);
            this._checkTexturePixels(rgba, surf.width, surf.height, surf.format, i);
            gl.texImage2D(gl.TEXTURE_2D, i, gl.RGBA, surf.width, surf.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: flag suspicious pixels on RGBA surfaces too',
  `          gl.texImage2D(gl.TEXTURE_2D, i, gl.RGBA, surf.width, surf.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, surf.rgba);
          surf.dirty = false;
          maxUploaded = i;
        } else if (surf.bufPtr) {`,
  `          gl.texImage2D(gl.TEXTURE_2D, i, gl.RGBA, surf.width, surf.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, surf.rgba);
          this._checkTexturePixels(surf.rgba, surf.width, surf.height, surf.format, i);
          surf.dirty = false;
          maxUploaded = i;
        } else if (surf.bufPtr) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log shadow map allocations',
  `      tex._isDepthTex = true;
      tex._hasMips = false;
      tex._filterable = true;
      tex.dirty = false;
      return;`,
  `      if (isNew && globalThis.__tmnfLogEvent) {
        globalThis.__tmnfLogEvent('gl', 'shadowmap ' + tex.width + 'x' + tex.height +
          ' fmt=0x' + (tex.format >>> 0).toString(16) +
          ' levels=' + (tex.levels ? tex.levels.length : 0) +
          ' after=' + (globalThis.__tmnfLastVfs || '?'));
      }
      tex._isDepthTex = true;
      tex._hasMips = false;
      tex._filterable = true;
      tex.dirty = false;
      return;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log new FBOs and their completeness',
  `      fboRec = {
        fbo, rb: ownedRb, ownedTex, width: w, height: h,
        isBackbuffer: false, isFlipped: true, isNullColor,
        ownerTex: surf?.ownerTex || null,
        surfPtr: surfPtr || 0, dsPtr: dsPtr || 0,
      };
      this.fbos.set(fboKey, fboRec);
    }`,
  `      if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && globalThis.__tmnfLogEvent) {
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        globalThis.__tmnfLogEvent('gl', 'fbo new key=' + fboKey + ' ' + w + 'x' + h +
          ' fmt=0x' + (surf ? (surf.format >>> 0).toString(16) : '0') +
          ' tex=' + (surf && surf.ownerTex ? '1' : '0') +
          ' rb=' + (ownedRb ? '1' : '0') +
          ' shadow=' + (dsSurf && dsSurf.ownerTex ? '1' : '0') +
          ' status=0x' + (status >>> 0).toString(16));
      }
      fboRec = {
        fbo, rb: ownedRb, ownedTex, width: w, height: h,
        isBackbuffer: false, isFlipped: true, isNullColor,
        ownerTex: surf?.ownerTex || null,
        surfPtr: surfPtr || 0, dsPtr: dsPtr || 0,
      };
      this.fbos.set(fboKey, fboRec);
    }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log backbuffer allocation + completeness',
  `    this.backFbo = { fbo, tex, colorRb, rb, width: w, height: h, isBackbuffer: true, isFlipped: false, isMultisample: samples >= 2 };
    return this.backFbo;`,
  `    if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && globalThis.__tmnfLogEvent) {
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      globalThis.__tmnfLogEvent('gl', 'backbuffer ' + w + 'x' + h + ' msaa=' + samples +
        ' status=0x' + (status >>> 0).toString(16));
    }
    this.backFbo = { fbo, tex, colorRb, rb, width: w, height: h, isBackbuffer: true, isFlipped: false, isMultisample: samples >= 2 };
    return this.backFbo;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log resolve FBO allocation + completeness',
  `    this.resolveFbo = { fbo, tex, width: w, height: h, isBackbuffer: true, isFlipped: false };
    return this.resolveFbo;`,
  `    if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && globalThis.__tmnfLogEvent) {
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      globalThis.__tmnfLogEvent('gl', 'resolve fbo ' + w + 'x' + h +
        ' status=0x' + (status >>> 0).toString(16));
    }
    this.resolveFbo = { fbo, tex, width: w, height: h, isBackbuffer: true, isFlipped: false };
    return this.resolveFbo;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log depth renderbuffer allocations',
  `          if (!dsSurf._glRb) {
            dsSurf._glRb = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, dsSurf._glRb);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, dsSurf.width, dsSurf.height);
          }`,
  `          if (!dsSurf._glRb) {
            dsSurf._glRb = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, dsSurf._glRb);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, dsSurf.width, dsSurf.height);
            if (globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && globalThis.__tmnfLogEvent) {
              globalThis.__tmnfLogEvent('gl', 'rb alloc depth ' + dsSurf.width + 'x' + dsSurf.height +
                ' fmt=0x' + (dsSurf.format >>> 0).toString(16));
            }
          }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log incomplete readback FBOs',
  `    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  }

  readRenderTargetPixels(surfPtr, rect, via) {`,
  `    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE && globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('gl', 'readback FBO incomplete 0x' + status.toString(16) +
        ' ' + surf.width + 'x' + surf.height +
        ' fmt=0x' + (surf.format >>> 0).toString(16) + ' depth=' + isDepth);
    }
    return status === gl.FRAMEBUFFER_COMPLETE;
  }

  readRenderTargetPixels(surfPtr, rect, via) {`,
);

console.log(`[round14] web fixes applied to ${root}`);
