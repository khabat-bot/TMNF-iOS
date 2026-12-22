#!/usr/bin/env node
// Round 13 fixes, applied to the staged Web/ site after round 12.
//
// From the round 11 test log (issue #1 comment, 12:06):
//  - outside is 21.6 ms with 476 draws: reduce GPU work. The MSAA backbuffer
//    is resolved to a texture and then blitted to the canvas (two full-screen
//    blits); blit the MSAA backbuffer straight to the canvas when possible.
//    Count shader/FFP draws and mipmap generations in the log.
//  - IFC/BREAKC compared LE as NE and NE as LE (D3DSPC_LE=5, D3DSPC_NE=6),
//    so conditional shader code took the wrong branch (lighting shaders).
//  - SetLight logged a garbage range for a directional light: log the whole
//    struct (diffuse/ambient/specular/position/direction/attenuation) and
//    SetMaterial, render-state lighting changes and shader versions/constants
//    so the A07 path can be identified from the log.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/apply_web_fixes_r13.mjs <Web dir>');
  process.exit(2);
}

function replaceOnce(file, label, oldText, newText) {
  const path = join(root, file);
  const text = readFileSync(path, 'utf8');
  const idx = text.indexOf(oldText);
  if (idx < 0) {
    console.error(`[round13] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  if (text.indexOf(oldText, idx + 1) >= 0) {
    console.error(`[round13] ${label}: text is not unique in ${file}`);
    process.exit(1);
  }
  writeFileSync(path, text.slice(0, idx) + newText + text.slice(idx + oldText.length));
  console.log(`[round13] ${label}`);
}

function replaceAll(file, label, oldText, newText) {
  const path = join(root, file);
  let text = readFileSync(path, 'utf8');
  if (!text.includes(oldText)) {
    console.error(`[round13] ${label}: text not found in ${file}`);
    process.exit(1);
  }
  const parts = text.split(oldText);
  writeFileSync(path, parts.join(newText));
  console.log(`[round13] ${label} (${parts.length - 1})`);
}

// ---------------------------------------------------------------------------
// src/runtime/dx9_shader.js: fix IFC/BREAKC comparison codes
// ---------------------------------------------------------------------------

replaceAll(
  'src/runtime/dx9_shader.js',
  'dx9_shader: D3DSPC_LE=5 is <= and D3DSPC_NE=6 is !=',
  `const ops = ['==', '>', '==', '>=', '<', '!=', '<=', '=='];`,
  `const ops = ['==', '>', '==', '>=', '<', '<=', '!=', '=='];`,
);

// ---------------------------------------------------------------------------
// src/runtime/webgl2_renderer.js: direct MSAA -> canvas blit + GPU counters
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: resolve MSAA straight into the canvas when possible',
  `      let readFbo = this.backFbo.fbo;
      if (this.backFbo.isMultisample) {
        const res = this._ensureResolveFbo(this.backFbo.width, this.backFbo.height);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.backFbo.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, res.fbo);
        gl.blitFramebuffer(
          0, 0, this.backFbo.width, this.backFbo.height,
          0, 0, res.width, res.height,
          gl.COLOR_BUFFER_BIT, gl.NEAREST,
        );
        readFbo = res.fbo;
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(
        0, 0, this.backFbo.width, this.backFbo.height,
        0, 0, this.canvas.width, this.canvas.height,
        gl.COLOR_BUFFER_BIT, gl.NEAREST,
      );`,
  `      const bw = this.backFbo.width, bh = this.backFbo.height;
      const cw = this.canvas.width, ch = this.canvas.height;
      let direct = false;
      if (this.backFbo.isMultisample && this._directMsaaBlit !== false) {
        // Resolve the MSAA backbuffer straight into the canvas: one
        // full-screen blit instead of resolve-to-texture then blit to canvas.
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.backFbo.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        gl.blitFramebuffer(0, 0, bw, bh, 0, 0, cw, ch, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        if (gl.getError() === 0) direct = true;
        else this._directMsaaBlit = false;
      }
      if (!direct) {
        let readFbo = this.backFbo.fbo;
        if (this.backFbo.isMultisample) {
          const res = this._ensureResolveFbo(bw, bh);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.backFbo.fbo);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, res.fbo);
          gl.blitFramebuffer(0, 0, bw, bh, 0, 0, res.width, res.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
          readFbo = res.fbo;
        }
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        gl.blitFramebuffer(0, 0, bw, bh, 0, 0, cw, ch, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count mipmap generations',
  `    } else {
      this._bindTex2D(15, tex.glTex);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    tex._hasMips = true;
    tex._needsAutogenMip = false;
  }`,
  `    } else {
      this._bindTex2D(15, tex.glTex);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    this.stats.mipGens = (this.stats.mipGens || 0) + 1;
    tex._hasMips = true;
    tex._needsAutogenMip = false;
  }`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: count shader and fixed-function draws',
  `    return rec;
  }

  _emitAttribPtr(gl, el, loc, stride, baseOff) {`,
  `    if (dev.vsPtr) this.stats.shaderDraws = (this.stats.shaderDraws || 0) + 1;
    else this.stats.ffpDraws = (this.stats.ffpDraws || 0) + 1;
    return rec;
  }

  _emitAttribPtr(gl, el, loc, stride, baseOff) {`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log compiled shader versions and constant usage',
  `    if (!info || !info.glsl) return;
    const gl = this.gl;
    const type = kind === 'v' ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER;`,
  `    if (!info || !info.glsl) return;
    if (globalThis.__tmnfLogEvent && globalThis.__tmnfLogOn && globalThis.__tmnfLogOn() && !obj._logged) {
      obj._logged = true;
      globalThis.__tmnfLogEvent('shader', (kind === 'v' ? 'VS ' : 'PS ') + (info.version || '') +
        ' consts=' + (info.constCount || 0) +
        ' inputs=' + ((info.inputs && info.inputs.length) || 0) +
        ' samplers=' + ((info.samplers && info.samplers.length) || 0));
    }
    const gl = this.gl;
    const type = kind === 'v' ? gl.VERTEX_SHADER : gl.FRAGMENT_SHADER;`,
);

replaceOnce(
  'src/runtime/webgl2_renderer.js',
  'renderer: log D3D9 lighting render states',
  `    const rs = dev.renderStates;
    if ((dirty & 1) !== 0 || rtChanged) {`,
  `    const rs = dev.renderStates;
    if (globalThis.__tmnfLogEvent && globalThis.__tmnfLogOn && globalThis.__tmnfLogOn()) {
      const lr = rs[137] !== 0, am = rs[139] >>> 0, cv = rs[141] !== 0;
      if (st._logLr !== lr || st._logAmb !== am || st._logCv !== cv) {
        st._logLr = lr; st._logAmb = am; st._logCv = cv;
        globalThis.__tmnfLogEvent('light', 'RS lighting=' + lr + ' ambient=0x' + am.toString(16) +
          ' colorvertex=' + cv + ' normalizenormals=' + (rs[143] !== 0) +
          ' localviewer=' + (rs[140] !== 0) + ' specular=' + (rs[29] !== 0));
      }
    }
    if ((dirty & 1) !== 0 || rtChanged) {`,
);

// ---------------------------------------------------------------------------
// src/runtime/d3d9.js: full light struct + material logging (deduplicated)
// ---------------------------------------------------------------------------

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log the full SetLight struct and SetMaterial',
  `      if (globalThis.__tmnfLogEvent) {
        const L = s.lights[idx];
        globalThis.__tmnfLogEvent('light', 'SetLight ' + idx + ' type=' + L.type +
          ' range=' + L.range + ' rgb=' + L.diffuse.r + ',' + L.diffuse.g + ',' + L.diffuse.b);
      }`,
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
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log LightEnable changes (capped)',
  `    s.lightEnabled[idx] = (mem.arg(2) !== 0);
    if (globalThis.__tmnfLogEvent) globalThis.__tmnfLogEvent('light', 'LightEnable ' + idx + '=' + s.lightEnabled[idx]);`,
  `    s.lightEnabled[idx] = (mem.arg(2) !== 0);
    if (globalThis.__tmnfLogEvent && (s._lightEnLogs || 0) < 80) {
      s._lightEnLogs = (s._lightEnLogs || 0) + 1;
      globalThis.__tmnfLogEvent('light', 'LightEnable ' + idx + '=' + s.lightEnabled[idx]);
    }`,
);

replaceOnce(
  'src/runtime/d3d9.js',
  'd3d9: log SetMaterial',
  `      s.material = {
        diffuse: f(0), ambient: f(16), specular: f(32), emissive: f(48),
        power: mem.rf32(p + 64),
      };
      s.lightingVer = (s.lightingVer || 0) + 1;`,
  `      s.material = {
        diffuse: f(0), ambient: f(16), specular: f(32), emissive: f(48),
        power: mem.rf32(p + 64),
      };
      if (globalThis.__tmnfLogEvent) {
        const m = s.material;
        const desc = 'SetMaterial diffuse=' + m.diffuse.join(',') +
          ' ambient=' + m.ambient.join(',') + ' specular=' + m.specular.join(',') +
          ' emissive=' + m.emissive.join(',') + ' power=' + m.power;
        if (s._matLogDesc !== desc) {
          s._matLogDesc = desc;
          globalThis.__tmnfLogEvent('light', desc);
        }
      }
      s.lightingVer = (s.lightingVer || 0) + 1;`,
);

// ---------------------------------------------------------------------------
// main.js: FFP/shader draw counts and mipmap generation in the profile
// ---------------------------------------------------------------------------

replaceOnce(
  'main.js',
  'main: profiled draw type counters',
  `    let lastReadPixelMs = 0;
    let perfCbMs = 0;`,
  `    let lastReadPixelMs = 0;
    let lastFfpDraws = 0;
    let lastShaderDraws = 0;
    let lastMipGens = 0;
    let perfCbMs = 0;`,
);

replaceOnce(
  'main.js',
  'main: deltas for FFP/shader draws and mipmaps',
  `        const readPixelMs = rs ? Math.round(((rs.readPixelsMs || 0) - lastReadPixelMs) * 10) / 10 : 0;
        lastReadPixelMs = rs ? (rs.readPixelsMs || 0) : 0;
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;`,
  `        const readPixelMs = rs ? Math.round(((rs.readPixelsMs || 0) - lastReadPixelMs) * 10) / 10 : 0;
        lastReadPixelMs = rs ? (rs.readPixelsMs || 0) : 0;
        const ffpDraws = rs ? (rs.ffpDraws || 0) - lastFfpDraws : 0;
        const shaderDraws = rs ? (rs.shaderDraws || 0) - lastShaderDraws : 0;
        const mipGens = rs ? (rs.mipGens || 0) - lastMipGens : 0;
        lastFfpDraws = rs ? (rs.ffpDraws || 0) : 0;
        lastShaderDraws = rs ? (rs.shaderDraws || 0) : 0;
        lastMipGens = rs ? (rs.mipGens || 0) : 0;
        const vaosNew = rs ? rs.vaosCreated - lastVaos : 0;`,
);

replaceOnce(
  'main.js',
  'main: FFP/shader/mip counts in the perf object and log',
  `          readbacks: readbacks,
          readbackSyncs: readbackSyncs,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };`,
  `          readbacks: readbacks,
          readbackSyncs: readbackSyncs,
          ffpDraws: ffpDraws,
          shaderDraws: shaderDraws,
          mipGens: mipGens,
          vaosNew: vaosNew,
          progSwitches: progSwitches
        };`,
);

replaceOnce(
  'main.js',
  'main: FFP/shader/mip counts in the session log',
  `          ' vaos=' + window.__tmnfPerf.vaosNew +
          ' progs=' + window.__tmnfPerf.progSwitches);`,
  `          ' ffp=' + window.__tmnfPerf.ffpDraws + ' shader=' + window.__tmnfPerf.shaderDraws +
          ' mips=' + window.__tmnfPerf.mipGens +
          ' vaos=' + window.__tmnfPerf.vaosNew +
          ' progs=' + window.__tmnfPerf.progSwitches);`,
);

console.log(`[round13] web fixes applied to ${root}`);
