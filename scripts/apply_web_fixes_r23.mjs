#!/usr/bin/env node
// Round 23 fixes, applied to the staged Web/ site after round 22.
//
// From the 960x540 test of round 22 (issue #1 comment, 14:30):
//  - 960x540 is a steady 60 fps, 1920x1080 is 31-40 fps with outside time
//    2x worse and callback the same: the limit is GPU fill-rate, not
//    queries/readback/VAOs/JS. The 1080p canvas was created with 4x MSAA.
//  - default to no MSAA for 1080p and larger canvases ('auto' AA), so
//    1080p runs without the 4x sample cost; the AA setting can still
//    force 2x / 4x.
//  - restore the flare occlusion test (round 22's test mode now only
//    turns on when ?noocc=1 / window.__tmnfTestNoOcc is set).

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r23.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round23] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round23] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round23] ${label}`);
}

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: no MSAA by default at 1080p+, test mode off
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: auto MSAA off for 1080p and larger canvases',
  `    // Configurable MSAA: 'auto' uses 4x MSAA up to 1440p/1080p and 2x MSAA on 3K/4K Retina (0 on PC0)
    let targetMsaa = quality === 'pc0' ? 0 : (quality === 'pc1' ? 2 : (pixels > 2500000 ? 2 : 4));
    if (aaOpt === '0' || aaOpt === 'off') targetMsaa = 0;
    else if (aaOpt === '2') targetMsaa = 2;
    else if (aaOpt === '4') targetMsaa = 4;`,
  `    // Configurable MSAA: 'auto' uses no MSAA from 1080p up (4x MSAA at
    // 1080p was the GPU fill-rate limit on iPhone: 30-40 fps at 1080p vs
    // 60 fps at 960x540 with the same draws); smaller canvases keep 4x
    // (2x on PC1, 0 on PC0). The AA setting can still force 2x / 4x.
    let targetMsaa = quality === 'pc0' ? 0 : (quality === 'pc1' ? 2 : (pixels > 2500000 ? 2 : 4));
    if (pixels >= 1000000) targetMsaa = 0;
    if (aaOpt === '0' || aaOpt === 'off') targetMsaa = 0;
    else if (aaOpt === '2') targetMsaa = 2;
    else if (aaOpt === '4') targetMsaa = 4;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: test mode only when explicitly requested (?noocc=1)',
  `    if (!this._testMode && this._frameId > 180) {`,
  `    if (!this._testMode && this._frameId > 180 && globalThis.__tmnfTestNoOcc === true) {`,
);

// ---------------------------------------------------------------------------
// main.js: ?noocc=1 enables the query/readback-off test mode
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: ?noocc=1 enables the query/readback-off test mode',
  `const params = new URLSearchParams(window.location.search);
const savedRes = (params.get('res') || localStorage.getItem('tmnf_res') || '').trim().toLowerCase();`,
  `const params = new URLSearchParams(window.location.search);
if (params.get('noocc') === '1') window.__tmnfTestNoOcc = true;
const savedRes = (params.get('res') || localStorage.getItem('tmnf_res') || '').trim().toLowerCase();`,
);

console.log(`[round23] web fixes applied to ${root}`);
