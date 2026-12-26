'use strict';
/*
 * Mods are files laid over the Roblox install right before launch:
 *   • anything in the Modifications folder, mirroring Roblox's own layout
 *     (e.g. Modifications/content/sounds/oof.ogg replaces the death sound)
 *   • the custom cursor and custom font chosen on the Mods page
 * Originals are backed up the first time they're replaced and put back when a mod is removed,
 * so turning a mod off never needs a reinstall.
 */
const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const store = require('./store');
const packs = require('./packs');
const fsx = require('./fsx');

const BACKUP = '.flower-original';
const CURSORS = ['content/textures/Cursors/KeyboardMouse/ArrowCursor.png', 'content/textures/Cursors/KeyboardMouse/ArrowFarCursor.png'];
const FAMILIES = 'content/fonts/families';
// Fallback for Chinese, Japanese and Korean text. Our fonts don't have those letters, so leave it alone.
const KEEP_FAMILIES = /CJK|Emoji|Icon/i;
const PROGRAMS = /\.(exe|dll|sys)$/i;

const README = `Flower Roblox — Modifications
==============================

Files here are copied over Roblox every time you press Play. Use the same folder
layout as the Roblox install, for example:

  content/sounds/oof.ogg, ouch.ogg                death sound (replace both)
  content/textures/Cursors/KeyboardMouse/ArrowCursor.png
  content/fonts/...                               fonts
  PlatformContent/pc/textures/sky/...             sky, studs, water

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
    else if (e.isFile() && !e.name.endsWith('.tmp')) out.push(path.relative(base, full).split(path.sep).join('/'));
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
  const names = new Set([...safeList(famDir), ...safeList(famBackup)].filter((n) => n.endsWith('.json') && !KEEP_FAMILIES.test(n)));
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
  // Swapping programs or DLLs is what the anti-cheat looks for. Mods are pictures, sounds and fonts only.
  for (const rel of Object.keys(overlay)) if (PROGRAMS.test(rel)) { delete overlay[rel]; log(`[warn] Skipped ${rel}: Flower never replaces programs.`); }
  if (settings.cursor && fs.existsSync(settings.cursor)) {
    for (const rel of CURSORS) overlay[rel] = settings.cursor;
  }
  if (settings.font && fs.existsSync(settings.font)) font = { regular: settings.font, bold: settings.font };
  Object.assign(overlay, fontOverlay(versionDir, font));
  return overlay;
}

/**
 * Applies the overlay to the install and restores originals for mods that were removed.
 *
 * What's on disk is the source of truth, so a crash halfway never loses an original:
 *   • a file under .flower-original means "replaced; this is Roblox's copy"
 *   • state.added lists files a mod brought that Roblox doesn't have
 * One locked file (Roblox still closing, antivirus) is reported and skipped instead of stopping the launch.
 */
function apply(versionDir, settings, resourcesDir, log = () => {}) {
  const overlay = plan(versionDir, settings, resourcesDir, log);
  const backupRoot = path.join(versionDir, BACKUP);
  const at = (root, rel) => path.join(root, ...rel.split('/'));
  const st = store.state.load();
  const has = (rel) => fs.existsSync(at(backupRoot, rel));
  const added = new Set(st.added || []);
  for (const rel of st.overlaid || []) if (!has(rel)) added.add(rel); // from versions that only kept one list
  const failed = [];
  const attempt = (rel, fn) => { try { fsx.retry(fn, 3); return true; } catch (e) { failed.push(`${rel} (${e.code || e.message})`); return false; } };

  // 1) put Roblox's own files back where a mod is gone
  for (const rel of walk(backupRoot)) {
    if (rel in overlay) continue;
    attempt(rel, () => { fs.copyFileSync(at(backupRoot, rel), at(versionDir, rel)); fs.rmSync(at(backupRoot, rel)); });
  }
  for (const rel of [...added]) {
    if (rel in overlay) continue;
    if (attempt(rel, () => fs.rmSync(at(versionDir, rel), { force: true }))) added.delete(rel);
  }

  // 2) note which files are new before writing any of them
  for (const rel of Object.keys(overlay)) if (!has(rel) && !fs.existsSync(at(versionDir, rel))) added.add(rel);
  store.state.save({ added: [...added] });

  // 3) back up, then lay the mods down
  const done = [];
  for (const [rel, src] of Object.entries(overlay)) {
    const target = at(versionDir, rel);
    const ok = attempt(rel, () => {
      if (!has(rel) && !added.has(rel)) {
        const backup = at(backupRoot, rel);
        fs.mkdirSync(path.dirname(backup), { recursive: true });
        fs.copyFileSync(target, backup + '.tmp');
        fs.renameSync(backup + '.tmp', backup);
      }
      if (fsx.same(src, target)) return;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(src, target);
    });
    if (ok) done.push(rel);
  }

  store.state.save({ overlaid: done });
  if (done.length) log(`Applied ${done.length} mod file${done.length === 1 ? '' : 's'}.`);
  if (failed.length) log(`[warn] ${failed.length} mod file${failed.length === 1 ? ' was' : 's were'} locked and skipped: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? '…' : ''}. Close Roblox fully and press Play again.`);
  return done;
}

const safeList = (d) => { try { return fs.readdirSync(d); } catch { return []; } };

module.exports = { apply, plan, userMods, ensureFolder, listOriginals, CURSORS, BACKUP };
