// TMNF iOS add-on worker.
// Writes car skins, mods and GameData files into the game's OPFS storage
// (tmnf_game/) and keeps tmnf_meta/manifest.json and tmnf_meta/checksum.txt
// in line. Runs in a dedicated worker because OPFS writes
// (createSyncAccessHandle) work only in workers on iOS 16.4 - 18.

var GAME_DIR = 'tmnf_game';
var META_DIR = 'tmnf_meta';
var MANIFEST_PATH = 'manifest.json';
var CHECKSUM_PATH = 'checksum.txt';
var ADDONS_PATH = 'addons.json';
var BACKUP_DIR = 'addon_backups';
var MAX_BYTES = 64 * 1024 * 1024;
var ALLOWED_ROOTS = ['gamedata/skins/', 'gamedata/stadium/'];
var ENTRY_RE = /<packdesc>\s*<name>([\s\S]*?)<\/name>\s*<root>([\s\S]*?)<\/root>\s*<file>([\s\S]*?)<\/file>\s*<checksum>([\s\S]*?)<\/checksum>\s*<size>([\s\S]*?)<\/size>\s*<lastuse>([\s\S]*?)<\/lastuse>\s*<\/packdesc>/g;

function fail(message) { return { ok: false, message: message }; }
function ok(message, extra) {
  var o = { ok: true, message: message || '' };
  if (extra) for (var k in extra) o[k] = extra[k];
  return o;
}

// ---- OPFS helpers ----

async function getRoot() { return navigator.storage.getDirectory(); }

function splitRel(sub, rel) {
  var s = String(rel).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return [sub].concat(s ? s.split('/') : []);
}

async function getDir(root, parts, create) {
  var cur = root;
  for (var i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    cur = await cur.getDirectoryHandle(parts[i], { create: !!create });
  }
  return cur;
}

async function readBytes(root, sub, rel) {
  try {
    var parts = splitRel(sub, rel);
    var name = parts.pop();
    var dir = await getDir(root, parts, false);
    var fh = await dir.getFileHandle(name, { create: false });
    var f = await fh.getFile();
    return new Uint8Array(await f.arrayBuffer());
  } catch (e) {
    return null;
  }
}

async function writeBytes(root, sub, rel, bytes) {
  var parts = splitRel(sub, rel);
  var name = parts.pop();
  var dir = await getDir(root, parts, true);
  var fh = await dir.getFileHandle(name, { create: true });
  if (typeof fh.createSyncAccessHandle === 'function') {
    var sah = await fh.createSyncAccessHandle();
    try {
      sah.truncate(0);
      sah.write(bytes, { at: 0 });
      try { sah.flush(); } catch (e) {}
    } finally {
      sah.close();
    }
  } else if (typeof fh.createWritable === 'function') {
    var w = await fh.createWritable();
    await w.write(bytes);
    await w.close();
  } else {
    throw new Error('OPFS write is not available.');
  }
}

async function deleteFile(root, sub, rel) {
  try {
    var parts = splitRel(sub, rel);
    var name = parts.pop();
    var dir = await getDir(root, parts, false);
    await dir.removeEntry(name);
    return true;
  } catch (e) {
    return false;
  }
}

async function readText(root, sub, rel) {
  var bytes = await readBytes(root, sub, rel);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

async function writeText(root, sub, rel, text) {
  await writeBytes(root, sub, rel, new TextEncoder().encode(text));
}

// ---- Pure-JS MD5 (RFC 1321), same as the game installer ----

var MD5_S = new Uint8Array([
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
]);
var MD5_K = new Uint32Array(64);
for (var mi = 0; mi < 64; mi++) MD5_K[mi] = Math.floor(Math.abs(Math.sin(mi + 1)) * 0x100000000) >>> 0;

function md5Bytes(data) {
  var len = data.length;
  var bitLenLo = (len << 3) >>> 0;
  var bitLenHi = (len >>> 29) >>> 0;
  var paddedLen = (((len + 8) >>> 6) + 1) << 6;
  var buf = new Uint8Array(paddedLen);
  buf.set(data, 0);
  buf[len] = 0x80;
  var dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, bitLenLo, true);
  dv.setUint32(paddedLen - 4, bitLenHi, true);
  var a0 = 0x67452301, b0 = 0xEFCDAB89, c0 = 0x98BADCFE, d0 = 0x10325476;
  var M = new Uint32Array(16);
  for (var off = 0; off < paddedLen; off += 64) {
    for (var j = 0; j < 16; j++) M[j] = dv.getUint32(off + j * 4, true);
    var A = a0, B = b0, C = c0, D = d0;
    for (var i = 0; i < 64; i++) {
      var F, g;
      if (i < 16) { F = (B & C) | ((~B) & D); g = i; }
      else if (i < 32) { F = (D & B) | ((~D) & C); g = (5 * i + 1) & 15; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
      else { F = C ^ (B | (~D)); g = (7 * i) & 15; }
      var sum = (A + F + MD5_K[i] + M[g]) >>> 0;
      var s = MD5_S[i];
      var rot = ((sum << s) | (sum >>> (32 - s))) >>> 0;
      A = D; D = C; C = B; B = (B + rot) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  var out = new Uint8Array(16);
  var odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true); odv.setUint32(4, b0, true);
  odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
  return out;
}

// ---- Manifest (tmnf_meta/manifest.json) ----

// Same directory table as buildManifestFromFileList in the port's opfs_store.js.
function rebuildDirs(files) {
  var dirsMap = new Map();
  function ensureDir(dirPath) {
    var low = dirPath.toLowerCase();
    if (!dirsMap.has(low)) dirsMap.set(low, new Map());
    if (dirPath !== '') {
      var idx = dirPath.lastIndexOf('/');
      var parent = idx >= 0 ? dirPath.slice(0, idx) : '';
      var name = idx >= 0 ? dirPath.slice(idx + 1) : dirPath;
      ensureDir(parent);
      var pm = dirsMap.get(parent.toLowerCase());
      if (!pm.has(name.toLowerCase())) pm.set(name.toLowerCase(), { name: name, isDir: true, size: 0 });
    }
  }
  ensureDir('');
  var clean = {};
  for (var k in files) {
    var item = files[k];
    if (!item || !item.path) continue;
    var cleanPath = String(item.path).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanPath) continue;
    var idx = cleanPath.lastIndexOf('/');
    var parent = idx >= 0 ? cleanPath.slice(0, idx) : '';
    var name = idx >= 0 ? cleanPath.slice(idx + 1) : cleanPath;
    ensureDir(parent);
    dirsMap.get(parent.toLowerCase()).set(name.toLowerCase(), { name: name, isDir: false, size: item.size || 0 });
    clean[cleanPath.toLowerCase()] = { path: cleanPath, size: item.size || 0 };
  }
  var dirs = {};
  dirsMap.forEach(function (m, key) { dirs[key] = Array.from(m.values()); });
  return { dirs: dirs, files: clean };
}

function updateManifest(manifest, files) {
  var rebuilt = rebuildDirs(files);
  manifest.dirs = rebuilt.dirs;
  manifest.files = rebuilt.files;
  manifest.fileCount = Object.keys(rebuilt.files).length;
  var total = 0;
  for (var k in rebuilt.files) total += rebuilt.files[k].size || 0;
  manifest.totalBytes = total;
  return manifest;
}

// ---- TrackMania Config\checksum.txt (Skins scan cache) ----
// The game scans GameData/Skins once and keeps the list with each zip's MD5
// and size in Config\checksum.txt (seeded at launch from tmnf_meta/checksum.txt).
// A new skin or mod zip is not in the seeded cache, so the game would skip it.
// We change the same cache: add / replace / remove the entry for the file.

function pad2(v) { return String(v).padStart(2, '0'); }

function tmStamp() {
  var now = new Date();
  return pad2(now.getDate()) + '/' + pad2(now.getMonth() + 1) + '/' + now.getFullYear() + ' ' + pad2(now.getHours()) + ':' + pad2(now.getMinutes());
}

function formatTmSize(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }

function parseChecksum(text) {
  var map = new Map();
  if (!text) return map;
  ENTRY_RE.lastIndex = 0;
  var m;
  while ((m = ENTRY_RE.exec(text)) !== null) {
    var file = m[3];
    map.set(file.toLowerCase(), { name: m[1], root: m[2], file: file, checksum: m[4], size: m[5], lastuse: m[6] });
  }
  return map;
}

function buildChecksum(map) {
  var keys = [];
  map.forEach(function (v, k) { keys.push(k); });
  keys.sort(function (a, b) { return map.get(a).file.localeCompare(map.get(b).file); });
  var lines = ['<?xml version="1.0" encoding="utf-8" ?>', '<cache version=4.0>'];
  for (var i = 0; i < keys.length; i++) {
    var e = map.get(keys[i]);
    lines.push('\t<packdesc>');
    lines.push('\t\t<name>' + e.name + '</name>');
    lines.push('\t\t<root>' + e.root + '</root>');
    lines.push('\t\t<file>' + e.file + '</file>');
    lines.push('\t\t<checksum>' + e.checksum + '</checksum>');
    lines.push('\t\t<size>' + e.size + '</size>');
    lines.push('\t\t<lastuse>' + e.lastuse + '</lastuse>');
    lines.push('\t</packdesc>');
  }
  lines.push('</cache>\n');
  return lines.join('\r\n');
}

function checksumWinPath(relPath) {
  return relPath.slice('GameData/'.length).replace(/\//g, '\\');
}

function checksumSet(map, relPath, bytes) {
  var relWin = checksumWinPath(relPath);
  var md5 = md5Bytes(bytes);
  var rev = '';
  for (var i = 15; i >= 0; i--) rev += md5[i].toString(16).padStart(2, '0').toUpperCase();
  map.set(relWin.toLowerCase(), {
    name: relWin,
    root: 'data',
    file: relWin,
    checksum: '0x' + rev,
    size: formatTmSize(bytes.length),
    lastuse: tmStamp()
  });
}

// ---- Target paths ----

function sanitizeFileName(name) {
  var base = String(name || '').replace(/\\/g, '/').split('/').pop() || '';
  base = base.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
  if (/^\.+$/.test(base)) base = '';
  return base;
}

function validSegmentList(path) {
  var segs = path.split('/');
  if (!segs.length) return false;
  for (var i = 0; i < segs.length; i++) {
    var s = segs[i];
    if (!s || s === '.' || s === '..') return false;
    if (/[<>:"|?*\x00-\x1f]/.test(s)) return false;
    if (/[ .]$/.test(s)) return false;
  }
  return true;
}

function resolveTarget(kind, fileName, overridePath) {
  var clean = sanitizeFileName(fileName);
  if (!/\.zip$/i.test(clean)) {
    return { error: 'Only .zip files can be imported. Code plugins (.asi, .dll) and .exe files do not work.' };
  }
  var lowName = clean.toLowerCase();
  if (lowName.indexOf('asi-loader') !== -1 || lowName.indexOf('asi_loader') !== -1) {
    return { error: 'Code plugins (ASI Loader, .asi, .dll) do not work in this app. Only zip car skins and mods can be imported.' };
  }
  var rel;
  if (kind === 'skin') {
    rel = 'GameData/Skins/Vehicles/StadiumCar/' + clean;
  } else if (kind === 'mod') {
    rel = 'GameData/Skins/Stadium/Mod/' + clean;
  } else if (kind === 'override') {
    var sub = String(overridePath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (sub.toLowerCase().indexOf('gamedata/') === 0) sub = sub.slice('gamedata/'.length);
    if (!sub || sub.slice(-1) === '/') {
      return { error: 'Type the full file path under GameData, for example Stadium/Media/Texture/Image/LoadScreen.dds.' };
    }
    rel = 'GameData/' + sub + (sub.toLowerCase().slice(-4) === '.zip' ? '' : '');
  } else {
    return { error: 'Pick a target folder first.' };
  }
  rel = rel.replace(/\/+/g, '/');
  if (!validSegmentList(rel)) return { error: 'That path has characters that are not allowed.' };
  var lower = rel.toLowerCase();
  var allowed = false;
  for (var i = 0; i < ALLOWED_ROOTS.length; i++) {
    if (lower.indexOf(ALLOWED_ROOTS[i]) === 0) allowed = true;
  }
  if (!allowed) return { error: 'That path is outside the allowed folders (GameData/Skins and GameData/Stadium).' };
  return { rel: rel, lower: lower, clean: clean };
}

// ---- Actions ----

async function install(args) {
  var url = args && args.url;
  var name = args && args.name;
  var kind = args && args.kind;
  var overridePath = args && args.overridePath;
  var t = resolveTarget(kind, name, overridePath);
  if (t.error) return fail(t.error);
  var rel = t.rel;
  var lower = t.lower;

  var root = await getRoot();
  var manifestText = await readText(root, META_DIR, MANIFEST_PATH);
  if (!manifestText) return fail('The game files are not installed yet. Install the game first.');
  var manifest;
  try { manifest = JSON.parse(manifestText); } catch (e) { manifest = null; }
  if (!manifest || !manifest.files) return fail('The game file list is damaged.');

  var resp;
  try {
    resp = await fetch(url, { cache: 'no-store' });
  } catch (e) {
    return fail('Could not read the picked file.');
  }
  if (!resp || !resp.ok) return fail('Could not read the picked file.');
  var buf = await resp.arrayBuffer();
  if (!buf || buf.byteLength === 0) return fail('The picked file is empty.');
  if (buf.byteLength > MAX_BYTES) return fail('The file is too large. The limit is 64 MB.');
  var bytes = new Uint8Array(buf);
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) && (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08))) {
    return fail('This is not a .zip file. Only zip car skins and mods can be imported.');
  }

  var addonsText = await readText(root, META_DIR, ADDONS_PATH);
  var addons = [];
  if (addonsText) {
    try {
      var parsed = JSON.parse(addonsText);
      if (Array.isArray(parsed)) addons = parsed;
    } catch (e) {}
  }
  var existing = null;
  for (var i = 0; i < addons.length; i++) {
    if (addons[i] && String(addons[i].relPath || '').toLowerCase() === lower) existing = addons[i];
  }

  // Keep the original game file the first time an add-on replaces it.
  var replaced = false;
  if (existing) {
    replaced = !!existing.replaced;
  } else if (manifest.files[lower]) {
    var origBytes = await readBytes(root, GAME_DIR, manifest.files[lower].path || rel);
    if (origBytes) {
      try {
        await writeBytes(root, META_DIR, BACKUP_DIR + '/' + lower, origBytes);
      } catch (e) {
        return fail('Could not back up the original file. Nothing was changed.');
      }
      replaced = true;
    }
  }

  var checksumText = (await readText(root, META_DIR, CHECKSUM_PATH)) || '';
  var isSkinArea = lower.indexOf('gamedata/skins/') === 0;
  var newChecksumText = checksumText;
  if (isSkinArea) {
    var cm = parseChecksum(checksumText);
    checksumSet(cm, rel, bytes);
    newChecksumText = buildChecksum(cm);
  }

  var files = {};
  for (var fk in manifest.files) files[fk] = manifest.files[fk];
  files[lower] = { path: rel, size: bytes.length };
  var newManifest = {};
  for (var mk in manifest) newManifest[mk] = manifest[mk];
  updateManifest(newManifest, files);
  var newManifestText = JSON.stringify(newManifest);

  var record = {
    id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    name: rel.split('/').pop(),
    relPath: rel,
    kind: kind,
    size: bytes.length,
    installedAt: new Date().toISOString(),
    replaced: replaced
  };
  var newAddons = [];
  for (var ai = 0; ai < addons.length; ai++) {
    if (addons[ai] !== existing) newAddons.push(addons[ai]);
  }
  newAddons.push(record);

  try {
    await writeBytes(root, GAME_DIR, rel, bytes);
    if (isSkinArea) await writeText(root, META_DIR, CHECKSUM_PATH, newChecksumText);
    await writeText(root, META_DIR, MANIFEST_PATH, newManifestText);
    await writeText(root, META_DIR, ADDONS_PATH, JSON.stringify(newAddons));
  } catch (e) {
    // Put the game folders back the way they were.
    try {
      if (!existing && !replaced) {
        await deleteFile(root, GAME_DIR, rel);
      } else if (!existing && replaced) {
        var back = await readBytes(root, META_DIR, BACKUP_DIR + '/' + lower);
        if (back) await writeBytes(root, GAME_DIR, rel, back);
      }
      await writeText(root, META_DIR, CHECKSUM_PATH, checksumText);
      await writeText(root, META_DIR, MANIFEST_PATH, manifestText);
      await writeText(root, META_DIR, ADDONS_PATH, addonsText || '[]');
    } catch (e2) {}
    return fail('The file could not be saved. Nothing was changed.');
  }

  var message;
  if (kind === 'skin') message = 'Car skin installed. Restart the game, then pick the car or skin in your profile.';
  else if (kind === 'mod') message = 'Mod installed. Restart the game, then pick it in the editor.';
  else message = 'File installed. Restart the game to load it.';
  if (replaced) message += ' The original game file is backed up.';
  return ok(message, { id: record.id, relPath: rel, replaced: replaced });
}

async function remove(args) {
  var id = args && args.id;
  var root = await getRoot();
  var manifestText = await readText(root, META_DIR, MANIFEST_PATH);
  var addonsText = await readText(root, META_DIR, ADDONS_PATH);
  if (!manifestText || !addonsText) return fail('The installed add-on list was not found.');
  var manifest, addons;
  try {
    manifest = JSON.parse(manifestText);
    addons = JSON.parse(addonsText);
  } catch (e) {
    return fail('The installed add-on list is damaged.');
  }
  if (!manifest || !manifest.files || !Array.isArray(addons)) return fail('The installed add-on list is damaged.');
  var rec = null;
  for (var i = 0; i < addons.length; i++) {
    if (addons[i] && addons[i].id === id) rec = addons[i];
  }
  if (!rec) return fail('This add-on is not in the list.');

  var rel = String(rec.relPath || '');
  var lower = rel.toLowerCase();
  var backupBytes = null;
  if (rec.replaced) {
    backupBytes = await readBytes(root, META_DIR, BACKUP_DIR + '/' + lower);
    if (!backupBytes) return fail('The backup of the original file is missing. Nothing was changed.');
  }
  var checksumText = (await readText(root, META_DIR, CHECKSUM_PATH)) || '';
  var checksumMap = parseChecksum(checksumText);
  var checksumChanged = false;
  var files = {};
  for (var k in manifest.files) files[k] = manifest.files[k];

  try {
    if (backupBytes) {
      await writeBytes(root, GAME_DIR, rel, backupBytes);
      files[lower] = { path: rel, size: backupBytes.length };
      if (lower.indexOf('gamedata/skins/') === 0) {
        checksumSet(checksumMap, rel, backupBytes);
        checksumChanged = true;
      }
    } else {
      await deleteFile(root, GAME_DIR, rel);
      delete files[lower];
      if (lower.indexOf('gamedata/skins/') === 0) {
        if (checksumMap.delete(checksumWinPath(rel).toLowerCase())) checksumChanged = true;
      }
    }
    updateManifest(manifest, files);
    var newAddons = [];
    for (var ai = 0; ai < addons.length; ai++) {
      if (addons[ai] && addons[ai].id !== id) newAddons.push(addons[ai]);
    }
    await writeText(root, META_DIR, MANIFEST_PATH, JSON.stringify(manifest));
    if (checksumChanged) await writeText(root, META_DIR, CHECKSUM_PATH, buildChecksum(checksumMap));
    await writeText(root, META_DIR, ADDONS_PATH, JSON.stringify(newAddons));
  } catch (e) {
    return fail('Could not remove the add-on. Nothing was changed.');
  }
  if (rec.replaced) await deleteFile(root, META_DIR, BACKUP_DIR + '/' + lower);
  return ok(rec.replaced ? 'Removed. The original game file is back.' : 'Removed.', { id: id });
}

async function list() {
  var root = await getRoot();
  var manifestText = await readText(root, META_DIR, MANIFEST_PATH);
  var addonsText = await readText(root, META_DIR, ADDONS_PATH);
  var addons = [];
  if (addonsText) {
    try {
      var parsed = JSON.parse(addonsText);
      if (Array.isArray(parsed)) addons = parsed;
    } catch (e) {}
  }
  var out = [];
  for (var i = addons.length - 1; i >= 0; i--) {
    var a = addons[i];
    if (!a) continue;
    out.push({
      id: a.id,
      name: a.name || String(a.relPath || '').split('/').pop(),
      relPath: a.relPath,
      kind: a.kind || 'skin',
      size: a.size || 0,
      replaced: !!a.replaced,
      installedAt: a.installedAt || ''
    });
  }
  return JSON.stringify({ ok: true, installed: !!manifestText, addons: out });
}

self.onmessage = async function (ev) {
  var msg = ev.data || {};
  var result;
  try {
    if (msg.op === 'install') result = JSON.stringify(await install(msg.args));
    else if (msg.op === 'remove') result = JSON.stringify(await remove(msg.args));
    else if (msg.op === 'list') result = await list();
    else result = JSON.stringify(fail('Unknown action.'));
  } catch (e) {
    result = JSON.stringify(fail('Add-on action failed: ' + ((e && e.message) || String(e))));
  }
  self.postMessage({ id: msg.id, result: result });
};
