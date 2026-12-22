#!/usr/bin/env node
// Round 9 fixes, applied to the staged Web/ site after the round 8 fixes.
//
// Follow-up from the iPhone test of bd64e9b / 02f88c0 (issue #1 comments):
//  - fps looks capped at 30 (half-rate vsync when a frame just misses 16.7 ms)
//  - the mouse sometimes double clicks in cursor mode
//  - the game audio stays silent after switching apps and returning
//  - (A07 lights were fixed in round 8; the red glow timing is accepted)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r9.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round9] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round9] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round9] ${label}`);
}

// ---------------------------------------------------------------------------
// main.js
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: skip hidden stats DOM updates (keep the rAF budget for the game)',
  `        stFps.textContent = fpsStr;
        if (stAdvFps) stAdvFps.textContent = fpsStr;`,
  `        const showStats = !statsOverlay || !statsOverlay.classList.contains('hidden');
        if (showStats) {
          stFps.textContent = fpsStr;
          if (stAdvFps) stAdvFps.textContent = fpsStr;
        }`,
);

replaceOnce(
  'main.js',
  'main: wrap the hidden stats rows',
  `        stMips.textContent = (((insns - lastInsns) / 1e6) / dt).toFixed(1);`,
  `        if (showStats) {
        stMips.textContent = (((insns - lastInsns) / 1e6) / dt).toFixed(1);`,
);

replaceOnce(
  'main.js',
  'main: close the hidden stats block',
  `        if (stInsn) stInsn.textContent = \`\${(insns / 1e6).toFixed(1)}M\`;
        lastTs = now;`,
  `        if (stInsn) stInsn.textContent = \`\${(insns / 1e6).toFixed(1)}M\`;
        }
        lastTs = now;`,
);

replaceOnce(
  'main.js',
  'main: expose audio resume for the app foreground/background switch',
  `    runtime.openal.unlock(preAudioCtx);
    inputBridge = attachInputBridge(canvas, runtime);`,
  `    runtime.openal.unlock(preAudioCtx);
    window.__tmnfResumeAudio = function () {
      try { runtime.openal.resume(); } catch {}
      try {
        if (preAudioCtx && preAudioCtx.state !== 'running') preAudioCtx.resume().catch(() => {});
      } catch {}
    };
    inputBridge = attachInputBridge(canvas, runtime);`,
);

// ---------------------------------------------------------------------------
// src/runtime/openal.js
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/openal.js',
  'openal: resume the Web Audio context after an app switch',
  `      if (al.audioCtx.state === 'suspended') {
        al.audioCtx.resume().catch(() => {});
      }
    },
    setMuted(m) {`,
  `      if (al.audioCtx.state === 'suspended') {
        al.audioCtx.resume().catch(() => {});
      }
    },
    resume() {
      // iOS suspends the Web Audio context while the app is in the
      // background or after an interruption; resume it so playing sources
      // and newly queued buffers make sound again.
      if (al.audioCtx && al.audioCtx.state !== 'running') {
        al.audioCtx.resume().catch(() => {});
      }
    },
    setMuted(m) {`,
);

// ---------------------------------------------------------------------------
// src/runtime/input_bridge.js: one tap -> exactly one click
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/input_bridge.js',
  'input: debounce native cursor clicks',
  `  const pointerState = { x: 0, y: 0, down: false, ready: false };`,
  `  const pointerState = { x: 0, y: 0, down: false, ready: false };
  let pointerLastClickAt = 0;`,
);

replaceOnce(
  'src/runtime/input_bridge.js',
  'input: one click per native tap',
  `    click: function () {
      pointerDown(performance.now());
      pointerUp(performance.now());
    },`,
  `    click: function () {
      // One tap can reach this from more than one path (the native overlay
      // tap, a synthesized page touch or a pointer release). Collapse any
      // duplicate within 80 ms so one tap is exactly one down and one up.
      const now = performance.now();
      if (pointerLastClickAt > 0 && now - pointerLastClickAt < 80) return;
      pointerLastClickAt = now;
      pointerDown(now);
      pointerUp(now);
    },`,
);

replaceOnce(
  'src/runtime/input_bridge.js',
  'input: ignore a synthetic canvas touch right after a native tap',
  `    // Never scroll, zoom, or let the browser synthesize mouse events from touches.
    e.preventDefault();
    if (activeCanvasTouchId !== null || canvasPressDown || e.changedTouches.length === 0) return;`,
  `    // Never scroll, zoom, or let the browser synthesize mouse events from touches.
    e.preventDefault();
    // A native cursor tap just sent its click; do not send a second one if a
    // touch is synthesized for the same tap.
    if (pointerLastClickAt > 0 && performance.now() - pointerLastClickAt < 120) return;
    if (activeCanvasTouchId !== null || canvasPressDown || e.changedTouches.length === 0) return;`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: no per-draw light uploads when lighting is off
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: skip fixed-function light uploads while lighting is off',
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
    }`,
  `    if (rec.uLighting && (progChanged || (dirty & (1 | 256)) !== 0)) {
      const rsL = dev.renderStates;
      let anyLight = false;
      for (let i = 0; i < 8; i++) {
        if (dev.lights && dev.lights[i] && dev.lightEnabled && dev.lightEnabled[i]) { anyLight = true; break; }
      }
      const amb = rsL[139] >>> 0;
      const litOn = (rsL[137] !== 0 && (anyLight || (amb & 0xFFFFFF) !== 0)) ? 1 : 0;
      if (litOn === 0 && rec.lastLitOn === 0) {
        // Lighting is off on consecutive draws: no per-draw light uploads.
        if (rec.lastLightUni !== 0) {
          gl.uniform1f(rec.uLighting, 0);
          rec.lastLightUni = 0;
        }
      } else {
        const vm = (dev.transformSetMask & 1) ? dev._matView : IDENTITY_MAT4;
        const wm = (dev.transformSetMask & 4) ? dev._matWorld : IDENTITY_MAT4;
        for (let i = 0; i < 8; i++) {
          const L = dev.lights ? dev.lights[i] : null;
          const en = dev.lightEnabled ? dev.lightEnabled[i] : false;
          if (!L || !en) { _lSpot[i * 4 + 2] = 0; continue; }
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
        const ambR = ((amb >>> 16) & 0xFF) / 255;
        const ambG = ((amb >>> 8) & 0xFF) / 255;
        const ambB = (amb & 0xFF) / 255;
        const mat = dev.material || {
          diffuse: [1, 1, 1, 1], ambient: [1, 1, 1, 1], specular: [0, 0, 0, 0], emissive: [0, 0, 0, 0], power: 0,
        };
        gl.uniform1f(rec.uLighting, litOn);
        rec.lastLightUni = litOn;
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
      rec.lastLitOn = litOn;
    }`,
);

console.log(`[round9] web fixes applied to ${root}`);
