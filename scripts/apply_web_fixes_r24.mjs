#!/usr/bin/env node
// Round 24 fixes, applied to the staged Web/ site after round 23.
//
// From the round 23 iPhone report (issue #1 comment, 14:40):
//  - the fps drop at ~20 s into a map (even sitting still, 1080p only) is the
//    original bug; MSAA is not the cause. Go after the one-shot job that
//    fires ~20 s after the map starts:
//      * [mark] lines at the start of every candidate one-shot job in the
//        wrapper/page (launch steps, boot preload, background warm preload,
//        VFS writes / OPFS saves, long timers, slow VFS reads) and in the
//        D3D9/Win32 layer (CreateDevice, Reset, Present resume gap,
//        WriteFile, MapViewOfFile, CreateThread/ResumeThread, SetTimer/
//        KillTimer, long Sleep).
//      * live test switches (checkbox in the page's menu drawer, URL params
//        noq/norb/novc and window.__tmnfSetFlags): occlusion queries,
//        render-target readback and the VAO cache can each be turned off
//        mid-race without rebuilding.
//  - the MSAA (anti-aliasing) switch stays exactly as the user sets it:
//    revert round 23's auto-off-from-1080p so 'auto' keeps the original
//    default (4x up to 1080p, 2x above, 0 on PC0) and 0 / 2 / 4 apply at
//    every resolution; the flare occlusion test keeps working by default.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r24.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round24] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round24] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round24] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js: live test switches + UI, timer marks, launch/VFS marks
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: live test flags, UI switches and long-timer marks',
  `if (params.get('noocc') === '1') window.__tmnfTestNoOcc = true;
const savedRes = (params.get('res') || localStorage.getItem('tmnf_res') || '').trim().toLowerCase();`,
  `if (params.get('noocc') === '1') window.__tmnfTestNoOcc = true;
// Live test switches: occlusion queries, render-target readback and the VAO
// cache can each be turned off while racing (menu drawer checkboxes, the
// noq/norb/novc URL params, or window.__tmnfSetFlags). Defaults are all on,
// so the flare occlusion test (lights) works normally.
window.__tmnfFlags = {
  queries: params.get('noq') !== '1',
  readback: params.get('norb') !== '1',
  vaoCache: params.get('novc') !== '1',
};
window.__tmnfQueryOff = !window.__tmnfFlags.queries;
window.__tmnfReadbackOff = !window.__tmnfFlags.readback;
window.__tmnfVaoCacheOff = !window.__tmnfFlags.vaoCache;
window.__tmnfSetFlags = function (queries, readback, vaoCache) {
  if (queries !== undefined) window.__tmnfFlags.queries = !!queries;
  if (readback !== undefined) window.__tmnfFlags.readback = !!readback;
  if (vaoCache !== undefined) window.__tmnfFlags.vaoCache = !!vaoCache;
  window.__tmnfQueryOff = !window.__tmnfFlags.queries;
  window.__tmnfReadbackOff = !window.__tmnfFlags.readback;
  window.__tmnfVaoCacheOff = !window.__tmnfFlags.vaoCache;
  if (typeof window.__tmnfLogEvent === 'function') {
    window.__tmnfLogEvent('mark', 'flags queries=' + window.__tmnfFlags.queries +
      ' readback=' + window.__tmnfFlags.readback + ' vaoCache=' + window.__tmnfFlags.vaoCache);
  }
  return window.__tmnfFlags;
};
(function () {
  try {
    // Marks for one-shot long timers: the mark names the timer that fires
    // ~20 s after a map starts, if any page job is scheduled by a timer.
    const origSetTimeout = window.setTimeout;
    window.setTimeout = function (fn, ms, ...args) {
      if (typeof fn === 'function' && ms >= 1000) {
        const id = 't' + (window.__tmnfTimerSeq = (window.__tmnfTimerSeq || 0) + 1);
        const t0 = Date.now();
        if (typeof window.__tmnfLogEvent === 'function') {
          window.__tmnfLogEvent('mark', 'timer ' + id + ' set ' + ms + 'ms');
        }
        const wrapped = function (...a) {
          if (typeof window.__tmnfLogEvent === 'function') {
            window.__tmnfLogEvent('mark', 'timer ' + id + ' fired (delay ' + ms +
              'ms, waited ' + (Date.now() - t0) + 'ms)');
          }
          return fn.apply(this, a);
        };
        return origSetTimeout.call(window, wrapped, ms, ...args);
      }
      return origSetTimeout.call(window, fn, ms, ...args);
    };
    const origSetInterval = window.setInterval;
    window.setInterval = function (fn, ms, ...args) {
      if (typeof fn === 'function' && ms >= 500 && typeof window.__tmnfLogEvent === 'function') {
        const id = 'i' + (window.__tmnfTimerSeq = (window.__tmnfTimerSeq || 0) + 1);
        window.__tmnfLogEvent('mark', 'interval ' + id + ' every ' + ms + 'ms');
      }
      return origSetInterval.call(window, fn, ms, ...args);
    };
    document.addEventListener('visibilitychange', () => {
      if (typeof window.__tmnfLogEvent === 'function') {
        window.__tmnfLogEvent('mark', 'visibility ' + (document.hidden ? 'hidden' : 'visible'));
      }
    });
  } catch {}
  try {
    // Live switches in the page's menu drawer (More -> Test switches).
    const drawer = document.getElementById('controlsDrawer');
    if (drawer && !document.getElementById('testSwitches')) {
      const box = document.createElement('div');
      box.id = 'testSwitches';
      box.style.cssText = 'padding:8px 12px;border-top:1px solid rgba(255,255,255,0.15);font-size:12px;color:#fff;display:flex;flex-direction:column;gap:6px;';
      const title = document.createElement('div');
      title.textContent = 'Test switches (live)';
      title.style.cssText = 'font-weight:600;opacity:0.85;';
      box.appendChild(title);
      const mk = (key, label) => {
        const lab = document.createElement('label');
        lab.style.cssText = 'display:flex;align-items:center;gap:8px;';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = window.__tmnfFlags[key] !== false;
        cb.addEventListener('change', () => {
          window.__tmnfSetFlags(
            key === 'queries' ? cb.checked : undefined,
            key === 'readback' ? cb.checked : undefined,
            key === 'vaoCache' ? cb.checked : undefined
          );
        });
        lab.appendChild(cb);
        lab.appendChild(document.createTextNode(label));
        box.appendChild(lab);
      };
      mk('queries', 'Occlusion queries (lights)');
      mk('readback', 'Render-target readback');
      mk('vaoCache', 'VAO cache');
      drawer.appendChild(box);
    }
  } catch {}
})();
const savedRes = (params.get('res') || localStorage.getItem('tmnf_res') || '').trim().toLowerCase();`,
);

replaceOnce(
  'main.js',
  'main: mark the launch steps',
  `async function launch() {
  if (!installedMeta || importing) return;`,
  `async function launch() {
  if (!installedMeta || importing) return;
  if (typeof window.__tmnfLogEvent === 'function') window.__tmnfLogEvent('mark', 'launch start');`,
);

replaceOnce(
  'main.js',
  'main: mark the service worker and asset loads',
  `    await ensureServiceWorkerReady();
    setProgress(8, 'Loading game files...', true);`,
  `    await ensureServiceWorkerReady();
    if (typeof window.__tmnfLogEvent === 'function') window.__tmnfLogEvent('mark', 'service worker ready');
    setProgress(8, 'Loading game files...', true);`,
);

replaceOnce(
  'main.js',
  'main: mark the wasm/exe load',
  `    appendLog(\`[WASM] Loaded clean-room x86_core.wasm (\${(coreBytes.byteLength / 1024).toFixed(1)} KB) + user TmForever.exe (\${(exeBytes.length / 1048576).toFixed(1)} MB)\`);`,
  `    appendLog(\`[WASM] Loaded clean-room x86_core.wasm (\${(coreBytes.byteLength / 1024).toFixed(1)} KB) + user TmForever.exe (\${(exeBytes.length / 1048576).toFixed(1)} MB)\`);
    if (typeof window.__tmnfLogEvent === 'function') {
      window.__tmnfLogEvent('mark', 'wasm+exe loaded ' + Math.round((coreBytes.byteLength + exeBytes.length) / 1024) + 'KB');
    }`,
);

replaceOnce(
  'main.js',
  'main: mark the boot preload done',
  `    appendLog(\`[VFS] Preloaded \${bootFiles.length} assets into RAM (\${opfsFiles.size} OPFS disk handles ready for on-demand streaming).\`);`,
  `    appendLog(\`[VFS] Preloaded \${bootFiles.length} assets into RAM (\${opfsFiles.size} OPFS disk handles ready for on-demand streaming).\`);
    if (typeof window.__tmnfLogEvent === 'function') {
      window.__tmnfLogEvent('mark', 'boot preload done files=' + bootFiles.length);
    }`,
);

replaceOnce(
  'main.js',
  'main: mark the runtime init done',
  `    await runtime.init(coreBytes, exeBytes, { d3dx9Bytes, mapText });
    runtime.d3d9.backend = renderer;`,
  `    await runtime.init(coreBytes, exeBytes, { d3dx9Bytes, mapText });
    if (typeof window.__tmnfLogEvent === 'function') {
      window.__tmnfLogEvent('mark', 'runtime init done');
    }
    runtime.d3d9.backend = renderer;`,
);

replaceOnce(
  'main.js',
  'main: mark the background warm preload start/done',
  `          } else if (!bgWarmStarted && runtime.d3d9.frames >= 8) {
            bgWarmStarted = true;
            const bgLimit = isMobileDevice() ? 64 * 1024 * 1024 : 240 * 1024 * 1024;
            disk.preloadFiles(bgWarmFiles, null, { background: true, maxBytes: bgLimit }).catch(() => {});
          }
          perfCbMs += performance.now() - tickStart;`,
  `          } else if (!bgWarmStarted && runtime.d3d9.frames >= 8) {
            bgWarmStarted = true;
            const bgLimit = isMobileDevice() ? 64 * 1024 * 1024 : 240 * 1024 * 1024;
            if (typeof window.__tmnfLogEvent === 'function') {
              window.__tmnfLogEvent('mark', 'bg warm start files=' + bgWarmFiles.length +
                ' max=' + Math.round(bgLimit / 1048576) + 'MB');
            }
            const bgT0 = performance.now();
            disk.preloadFiles(bgWarmFiles, null, { background: true, maxBytes: bgLimit }).then(() => {
              if (typeof window.__tmnfLogEvent === 'function') {
                window.__tmnfLogEvent('mark', 'bg warm done in ' + Math.round(performance.now() - bgT0) + 'ms');
              }
            }).catch(() => {});
          }
          perfCbMs += performance.now() - tickStart;`,
);

replaceOnce(
  'main.js',
  'main: mark VFS writes, OPFS saves and deletes',
  `    vfs.onFileWrite = (winPath, data) => {
      const rel = toUserRel(winPath);
      if (!rel || data.length > 16 * 1024 * 1024) return;
      saveUserDataFile(rel, data.slice()).catch(() => {});
    };
    vfs.onFileDelete = (winPath) => {
      const rel = toUserRel(winPath);
      if (!rel) return;
      removeUserDataFile(rel).catch(() => {});
    };`,
  `    vfs.onFileWrite = (winPath, data) => {
      const rel = toUserRel(winPath);
      if (!rel || data.length > 16 * 1024 * 1024) return;
      if (typeof window.__tmnfLogEvent === 'function') {
        window.__tmnfLogEvent('mark', 'VFS write ' + rel + ' ' + data.length + 'B');
      }
      const wt0 = performance.now();
      saveUserDataFile(rel, data.slice()).then(() => {
        if (typeof window.__tmnfLogEvent === 'function') {
          window.__tmnfLogEvent('mark', 'OPFS saved ' + rel + ' in ' + Math.round(performance.now() - wt0) + 'ms');
        }
      }).catch(() => {});
    };
    vfs.onFileDelete = (winPath) => {
      const rel = toUserRel(winPath);
      if (!rel) return;
      if (typeof window.__tmnfLogEvent === 'function') {
        window.__tmnfLogEvent('mark', 'VFS delete ' + rel);
      }
      removeUserDataFile(rel).catch(() => {});
    };`,
);

replaceOnce(
  'main.js',
  'main: mark log size thresholds in the 1 s timeline',
  `            window.__tmnfLastFpsLog = now;
            if (!window.__tmnfTimelineStart) window.__tmnfTimelineStart = now;
            sessionAdd('fps',`,
  `            window.__tmnfLastFpsLog = now;
            if (!window.__tmnfTimelineStart) window.__tmnfTimelineStart = now;
            if (!window.__tmnfLogNextMark || sessionLogState.chars >= window.__tmnfLogNextMark) {
              window.__tmnfLogNextMark = sessionLogState.chars + 32768;
              sessionAdd('mark', 'log size=' + Math.round(sessionLogState.chars / 1024) +
                'KB lines=' + sessionLogState.lines.length);
            }
            sessionAdd('fps',`,
);

// ---------------------------------------------------------------------------
// src/runtime/browser_vfs.js: marks for slow synchronous reads
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/browser_vfs.js',
  'vfs: mark slow sync file reads',
  `  readFileSync(relPath) {`,
  `  readFileSync(relPath) {
    const __t0 = performance.now();
    const __r = this._readFileSyncInner(relPath);
    const __ms = performance.now() - __t0;
    if (__ms > 50 && globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('mark', 'slow readFileSync ' + relPath + ' ' +
        Math.round(__ms) + 'ms ' + (__r ? __r.length : 0) + 'B');
    }
    return __r;
  }

  _readFileSyncInner(relPath) {`,
);

replaceOnce(
  'src/runtime/browser_vfs.js',
  'vfs: mark slow range fetches',
  `  _fetchRangeSync(entry, start, endInclusive) {`,
  `  _fetchRangeSync(entry, start, endInclusive) {
    const __t0 = performance.now();
    const __r = this._fetchRangeSyncInner(entry, start, endInclusive);
    const __ms = performance.now() - __t0;
    if (__ms > 50 && globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('mark', 'slow range fetch ' + entry.path + ' ' +
        (endInclusive - start + 1) + 'B ' + Math.round(__ms) + 'ms');
    }
    return __r;
  }

  _fetchRangeSyncInner(entry, start, endInclusive) {`,
);

// ---------------------------------------------------------------------------
// src/runtime/d3d9.js: marks for device create / reset / present resume
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: mark CreateDevice and Reset',
  `      log(\`[D3D9] CreateDevice(\${w}x\${h}) -> 0x\${devPtr.toString(16)}\`);
      return 0;`,
  `      log(\`[D3D9] CreateDevice(\${w}x\${h}) -> 0x\${devPtr.toString(16)}\`);
      if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('mark', 'D3D9 CreateDevice ' + w + 'x' + h);
      return 0;`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: mark Reset',
  `    log(\`[D3D9] Reset(\${s.width}x\${s.height})\`);
    return 0;`,
  `    log(\`[D3D9] Reset(\${s.width}x\${s.height})\`);
    if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('mark', 'D3D9 Reset ' + s.width + 'x' + s.height);
    return 0;`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: mark Present resumed after a gap (map load / transition)',
  `  M(17, 'Present', 4, (s) => {
    d3d.frames++;`,
  `  M(17, 'Present', 4, (s) => {
    const nowP = performance.now();
    if (d3d._lastPresentAt && nowP - d3d._lastPresentAt > 500 && globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('mark', 'Present resumed after ' +
        Math.round(nowP - d3d._lastPresentAt) + 'ms gap at frame ' + d3d.frames);
    }
    d3d._lastPresentAt = nowP;
    d3d.frames++;`,
);

// ---------------------------------------------------------------------------
// src/runtime/win32.js: marks for threads, timers, writes, mappings, sleep
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/win32.js',
  'win32: mark CreateThread / ResumeThread / SuspendThread',
  `    const h = newHandle({ type: 'thread', startAddr, param, flags, exitCode: 0 });
    if (tidPtr) mem.w32(tidPtr, h);
    if (env.traceApi) log(\`[Win32] CreateThread start=0x\${startAddr.toString(16)} (\${runtime.symbols.resolve(startAddr)}) param=0x\${param.toString(16)}\`);
    return h;
  });
  reg(K, 'ResumeThread', 1, () => 1);
  reg(K, 'SuspendThread', 1, () => 0);`,
  `    const h = newHandle({ type: 'thread', startAddr, param, flags, exitCode: 0 });
    if (tidPtr) mem.w32(tidPtr, h);
    if (env.traceApi) log(\`[Win32] CreateThread start=0x\${startAddr.toString(16)} (\${runtime.symbols.resolve(startAddr)}) param=0x\${param.toString(16)}\`);
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('mark', 'CreateThread start=0x' + startAddr.toString(16) +
        ' (' + runtime.symbols.resolve(startAddr) + ') param=0x' + param.toString(16));
    }
    return h;
  });
  reg(K, 'ResumeThread', 1, () => {
    const h = mem.arg(0);
    if (globalThis.__tmnfLogEvent) {
      const o = env.handles.get(h);
      globalThis.__tmnfLogEvent('mark', 'ResumeThread h=0x' + (h >>> 0).toString(16) +
        (o && o.startAddr ? ' start=0x' + o.startAddr.toString(16) + ' (' + runtime.symbols.resolve(o.startAddr) + ')' : ''));
    }
    return 1;
  });
  reg(K, 'SuspendThread', 1, () => {
    const h = mem.arg(0);
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('mark', 'SuspendThread h=0x' + (h >>> 0).toString(16));
    }
    return 0;
  });`,
);

replaceOnce(
  'src/runtime/win32.js',
  'win32: mark long Sleep calls (at most once a second)',
  `  reg(K, 'Sleep', 1, () => { if (mem.arg(0) >= 10) env.shouldYield = true; return 0; });
  reg(K, 'SleepEx', 2, () => { if (mem.arg(0) >= 10) env.shouldYield = true; return 0; });`,
  `  reg(K, 'Sleep', 1, () => {
    const ms = mem.arg(0);
    if (ms >= 10) env.shouldYield = true;
    if (ms >= 100 && globalThis.__tmnfLogEvent) {
      const now = performance.now();
      if (!globalThis.__tmnfLastSleepMark || now - globalThis.__tmnfLastSleepMark > 1000) {
        globalThis.__tmnfLastSleepMark = now;
        globalThis.__tmnfLogEvent('mark', 'Sleep ' + ms + 'ms');
      }
    }
    return 0;
  });
  reg(K, 'SleepEx', 2, () => { if (mem.arg(0) >= 10) env.shouldYield = true; return 0; });`,
);

replaceOnce(
  'src/runtime/win32.js',
  'win32: mark SetTimer / KillTimer',
  `  reg(U, 'SetTimer', 4, () => 1);
  reg(U, 'KillTimer', 2, () => 1);`,
  `  reg(U, 'SetTimer', 4, () => {
    const hwnd = mem.arg(0), id = mem.arg(1), elapse = mem.arg(2);
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('mark', 'SetTimer hwnd=0x' + (hwnd >>> 0).toString(16) +
        ' id=' + id + ' elapse=' + elapse + 'ms');
    }
    return 1;
  });
  reg(U, 'KillTimer', 2, () => {
    const hwnd = mem.arg(0), id = mem.arg(1);
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('mark', 'KillTimer hwnd=0x' + (hwnd >>> 0).toString(16) + ' id=' + id);
    }
    return 1;
  });`,
);

replaceOnce(
  'src/runtime/win32.js',
  'win32: mark file writes',
  `    if (h === 0x11 || h === 0x12) {
      if (outN) mem.w32(outN, len);
      return 1;
    }
    const n = vfs.writeFile(h, mem.u8, buf, len);`,
  `    if (h === 0x11 || h === 0x12) {
      if (outN) mem.w32(outN, len);
      return 1;
    }
    if (globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('mark', 'WriteFile h=0x' + (h >>> 0).toString(16) + ' len=' + len +
        ' after=' + (globalThis.__tmnfLastVfs || '?'));
    }
    const n = vfs.writeFile(h, mem.u8, buf, len);`,
);

replaceOnce(
  'src/runtime/win32.js',
  'win32: mark large file mappings',
  `    const off = mem.arg(3), reqBytes = mem.arg(4);
    const len = reqBytes || (m.data ? Math.max(0, m.data.length - off) : (m.size || 65536));
    const ptr = mem.virtualAlloc(0, len);`,
  `    const off = mem.arg(3), reqBytes = mem.arg(4);
    const len = reqBytes || (m.data ? Math.max(0, m.data.length - off) : (m.size || 65536));
    if (len >= 65536 && globalThis.__tmnfLogEvent) {
      globalThis.__tmnfLogEvent('mark', 'MapViewOfFile len=' + len + ' off=' + off);
    }
    const ptr = mem.virtualAlloc(0, len);`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: live switches + MSAA switch untouched
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: MSAA auto default restored, not tied to resolution',
  `    // Configurable MSAA: 'auto' uses no MSAA from 1080p up (4x MSAA at
    // 1080p was the GPU fill-rate limit on iPhone: 30-40 fps at 1080p vs
    // 60 fps at 960x540 with the same draws); smaller canvases keep 4x
    // (2x on PC1, 0 on PC0). The AA setting can still force 2x / 4x.
    let targetMsaa = quality === 'pc0' ? 0 : (quality === 'pc1' ? 2 : (pixels > 2500000 ? 2 : 4));
    if (pixels >= 1000000) targetMsaa = 0;
    if (aaOpt === '0' || aaOpt === 'off') targetMsaa = 0;
    else if (aaOpt === '2') targetMsaa = 2;
    else if (aaOpt === '4') targetMsaa = 4;`,
  `    // Configurable MSAA is the user's Anti-aliasing setting, for every
    // resolution and with its default unchanged: 'auto' keeps the original
    // default (4x up to 1080p, 2x on 3K/4K, 0 on PC0); 0 / 2 / 4 apply as
    // the user sets them. It is not tied to the resolution.
    let targetMsaa = quality === 'pc0' ? 0 : (quality === 'pc1' ? 2 : (pixels > 2500000 ? 2 : 4));
    if (aaOpt === '0' || aaOpt === 'off') targetMsaa = 0;
    else if (aaOpt === '2') targetMsaa = 2;
    else if (aaOpt === '4') targetMsaa = 4;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: live switch for occlusion queries (issue)',
  `  issueOcclusionQuery(qObj, flags) {
    if (this._testMode) {
      qObj.lastVal = 4096;
      qObj.hasResult = true;
      return;
    }
    const gl = this.gl;`,
  `  issueOcclusionQuery(qObj, flags) {
    if (this._testMode || globalThis.__tmnfQueryOff === true) {
      // Queries switched off (live test switch or ?noocc=1): no GL work;
      // the game always sees the target as visible.
      if (qObj.glQuery && qObj.active && this._activeOccQuery === qObj) {
        this.gl.endQuery(this.gl.ANY_SAMPLES_PASSED);
        qObj.active = false;
        this._activeOccQuery = null;
      }
      qObj.lastVal = 4096;
      qObj.hasResult = true;
      return;
    }
    const gl = this.gl;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: live switch for occlusion query polling',
  `  getOcclusionQueryData(qObj, flush) {
    if (this._testMode) {
      qObj.lastVal = 4096;`,
  `  getOcclusionQueryData(qObj, flush) {
    if (this._testMode || globalThis.__tmnfQueryOff === true) {
      qObj.lastVal = 4096;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: live switch for render-target readback',
  `    const surf = surfPtr ? com.get(surfPtr) : null;
    if (this._testMode) {
      const tw = surf ? Math.max(1, surf.width | 0) : 1;`,
  `    const surf = surfPtr ? com.get(surfPtr) : null;
    if (this._testMode || globalThis.__tmnfReadbackOff === true) {
      const tw = surf ? Math.max(1, surf.width | 0) : 1;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: live switch for the VB VAO cache',
  `    // Fast path: WebGL2 VAO cache for single-stream-0 buffer draws (eliminates ~98% of vertexAttribPointer + bindBuffer!)
    if (!upBuf && isSingleStream0) {`,
  `    // Fast path: WebGL2 VAO cache for single-stream-0 buffer draws (eliminates ~98% of vertexAttribPointer + bindBuffer!)
    if (!upBuf && isSingleStream0 && globalThis.__tmnfVaoCacheOff !== true) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: live switch for the DrawPrimitiveUP VAO cache',
  `    // UP draws reuse the same dynamic vertex buffer every call: cache a VAO
    // per declaration/stride so DrawPrimitiveUP does not issue
    // vertexAttribPointer for every attribute on every draw.
    if (upBuf && upBuf === this.dynVb && !ibObj) {`,
  `    // UP draws reuse the same dynamic vertex buffer every call: cache a VAO
    // per declaration/stride so DrawPrimitiveUP does not issue
    // vertexAttribPointer for every attribute on every draw.
    if (upBuf && upBuf === this.dynVb && !ibObj && globalThis.__tmnfVaoCacheOff !== true) {`,
);

console.log(`[round24] web fixes applied to ${root}`);
