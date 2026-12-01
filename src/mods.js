'use strict';
/*
 * Mods are files laid over the Roblox install right before launch:
 *   • anything in the Modifications folder, mirroring Roblox's own layout
 *     (e.g. Modifications/content/sounds/uuhhh.mp3 replaces the death sound)
 *   • the custom cursor and custom font chosen on the Mods page
 * Originals are backed up the first time they're replaced and put back when a mod is removed,
 * so turning a mod off never needs a reinstall.
 */
const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const store = require('./store');
const packs = require('./packs');

const BACKUP = '.flower-original';
const CURSORS = ['content/textures/Cursors/KeyboardMouse/ArrowCursor.png', 'content/textures/Cursors/KeyboardMouse/ArrowFarCursor.png'];
const FAMILIES = 'content/fonts/families';

const README = `Flower Roblox — Modifications
==============================

Files here are copied over Roblox every time you press Play. Use the same folder
layout as the Roblox install, for example:

  content/sounds/uuhhh.mp3                        death sound
  content/textures/Cursors/KeyboardMouse/ArrowCursor.png
  content/fonts/...                               fonts
  PlatformContent/pc/textures/...                 world textures

Remove a file and the original comes back on the next launch.
`;

function ensureFolder() {
  const dir = paths.mods();
  fs.mkdirSync(dir, { recursive: true });
  const readme = path.join(dir, 'README.txt');
  if (!fs.existsSync(readme)) fs.writeFileSync(readme, README);
  return dir;
}

function walk(dir, base = dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

/** User files in the Modifications folder (README excluded). */
function userMods() {
  return walk(ensureFolder()).filter((r) => r !== 'README.txt');
}

/** The original (un-modded) copy of a file in the install, if any. */
function original(versionDir, rel) {
  const b = path.join(versionDir, BACKUP, rel);
  if (fs.existsSync(b)) return b;
  const f = path.join(versionDir, rel);
  return fs.existsSync(f) ? f : null;
}

/** Every original file under these install folders (relative paths), including ones currently modded. */
function listOriginals(versionDir, dirs) {
  const set = new Set();
  for (const d of dirs) {
    for (const base of [versionDir, path.join(versionDir, BACKUP)]) {
      for (const rel of walk(path.join(base, ...d.split('/')))) set.add(`${d}/${rel}`);
    }
  }
  return [...set];
}

/**
 * Points every Roblox font family at one font. `spec` is { regular, bold } (bold used for weights >= 600).
 * Returns { rel: absSource }.
 */
function fontOverlay(versionDir, spec) {
  const out = {};
  if (!spec || !spec.regular || !fs.existsSync(spec.regular)) return out;
  const ext = (f) => (path.extname(f).toLowerCase() === '.otf' ? '.otf' : '.ttf');
  const gen = path.join(paths.generated(), 'font');
  fs.rmSync(gen, { recursive: true, force: true });
  fs.mkdirSync(path.join(gen, 'families'), { recursive: true });
  const files = {};
  for (const [kind, src] of [['Regular', spec.regular], ['Bold', spec.bold && fs.existsSync(spec.bold) ? spec.bold : spec.regular]]) {
    const name = `FlowerFont-${kind}${ext(src)}`;
    fs.copyFileSync(src, path.join(gen, name));
    out[`content/fonts/${name}`] = path.join(gen, name);
    files[kind] = `rbxasset://fonts/${name}`;
  }

  const famDir = path.join(versionDir, FAMILIES);
  const famBackup = path.join(versionDir, BACKUP, FAMILIES);
  const names = new Set([...safeList(famDir), ...safeList(famBackup)].filter((n) => n.endsWith('.json')));
  for (const name of names) {
    const rel = `${FAMILIES}/${name}`;
    const src = original(versionDir, rel);
    if (!src) continue;
    let fam;
    try { fam = JSON.parse(fs.readFileSync(src, 'utf8')); } catch { continue; }
    if (!Array.isArray(fam.faces)) continue;
    fam.faces = fam.faces.map((f) => ({ ...f, assetId: Number(f.weight) >= 600 ? files.Bold : files.Regular }));
    const dest = path.join(gen, 'families', name);
    fs.writeFileSync(dest, JSON.stringify(fam, null, 2));
    out[rel] = dest;
  }
  return out;
}

/**
 * Everything that should be laid over the install right now: { relPath: absSource }.
 * Order (later wins): gallery packs, then the Modifications folder, then your own cursor and font.
 */
function plan(versionDir, settings, resourcesDir, log = () => {}) {
  const overlay = {};
  let font = null;
  let chosen = packs.active(settings.packs);
  if (settings.skyShuffle) {
    const skies = packs.skyPacks();
    if (skies.length) {
      const pick = skies[Math.floor(Math.random() * skies.length)];
      chosen = [...chosen.filter((p) => p.group !== 'sky'), pick];
      log(`Sky shuffle: ${pick.name}`);
    }
  }
  for (const pack of chosen) {
    Object.assign(overlay, packs.packFiles(resourcesDir, pack));
    if (pack.tint) Object.assign(overlay, packs.tintFiles(versionDir, pack, (dirs) => listOriginals(versionDir, dirs), (rel) => original(versionDir, rel), log));
    if (pack.font) font = packs.packFont(resourcesDir, pack) || font;
  }
  for (const rel of userMods()) overlay[rel] = path.join(paths.mods(), ...rel.split('/'));
  if (settings.cursor && fs.existsSync(settings.cursor)) {
    for (const rel of CURSORS) overlay[rel] = settings.cursor;
  }
  if (settings.font && fs.existsSync(settings.font)) font = { regular: settings.font, bold: settings.font };
  Object.assign(overlay, fontOverlay(versionDir, font));
  return overlay;
}

/** Applies the overlay to the install, restoring originals for mods that were removed. */
function apply(versionDir, settings, resourcesDir, log = () => {}) {
  const overlay = plan(versionDir, settings, resourcesDir, log);
  const st = store.state.load();
  const before = new Set(st.overlaid || []);
  const backupRoot = path.join(versionDir, BACKUP);

  for (const rel of before) {
    if (rel in overlay) continue;
    const target = path.join(versionDir, rel);
    const backup = path.join(backupRoot, rel);
    if (fs.existsSync(backup)) { fs.copyFileSync(backup, target); fs.rmSync(backup); }
    else fs.rmSync(target, { force: true }); // the mod added a file that wasn't in Roblox
  }

  for (const [rel, src] of Object.entries(overlay)) {
    const target = path.join(versionDir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!before.has(rel) && fs.existsSync(target)) {
      const backup = path.join(backupRoot, rel);
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.copyFileSync(target, backup);
    }
    fs.copyFileSync(src, target);
  }

  const list = Object.keys(overlay);
  store.state.save({ overlaid: list });
  if (list.length) log(`Applied ${list.length} mod file${list.length === 1 ? '' : 's'}.`);
  return list;
}

const safeList = (d) => { try { return fs.readdirSync(d); } catch { return []; } };

module.exports = { apply, plan, userMods, ensureFolder, listOriginals, CURSORS, BACKUP };
