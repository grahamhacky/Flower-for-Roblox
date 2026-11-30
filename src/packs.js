'use strict';
/*
 * Mod gallery: bundled packs that are laid over Roblox like any other mod.
 *
 * A pack can bring
 *   • files   — everything under resources/packs/<id>/content (same layout as Roblox)
 *   • font    — Regular/Bold TTFs that every Roblox font family is pointed at
 *   • tint    — recolours Roblox's own UI images on your PC at launch (nothing of Roblox's is shipped)
 * Packs in the same `group` are mutually exclusive (one cursor, one font, one sound set).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PNG } = require('pngjs');
const paths = require('./paths');

const PETAL = [249, 196, 214];

const PACKS = [
  {
    id: 'flower-ui', name: 'Flower UI', category: 'Interface', tag: 'Experimental',
    desc: 'Tints Roblox\'s menu, top-bar and app icons rose, and swaps the loading spinner for a ring of petals.',
    preview: 'spinner',
    tint: {
      color: PETAL,
      dirs: ['content/textures/ui/TopBar', 'content/textures/ui/MenuBar', 'content/textures/ui/Settings/MenuBarIcons', 'content/textures/ui/InGameMenu', 'content/textures/ui/ImageSet/InGameMenu', 'content/textures/ui/ImageSet/LuaApp'],
      skip: ['TouchControls'],
    },
  },
  { id: 'cursor-flower', name: 'Flower', category: 'Cursors', group: 'cursor', desc: 'A little rose with a pollen centre.', preview: 'cursor' },
  { id: 'cursor-dot', name: 'Dot', category: 'Cursors', group: 'cursor', desc: 'A clean white dot. Great for shooters.', preview: 'cursor' },
  { id: 'cursor-crosshair', name: 'Crosshair', category: 'Cursors', group: 'cursor', desc: 'Four ticks and a pink centre.', preview: 'cursor' },
  { id: 'cursor-ring', name: 'Ring', category: 'Cursors', group: 'cursor', desc: 'A petal-pink ring around a dot.', preview: 'cursor' },
  { id: 'cursor-arrow', name: 'Arrow', category: 'Cursors', group: 'cursor', desc: 'A classic arrow instead of Roblox\'s hand.', preview: 'cursor' },
  {
    id: 'sounds-soft', name: 'Soft', category: 'Sounds', group: 'sounds', desc: 'Rounded, quieter jump, land, footstep, swim and death sounds.',
    preview: 'sound', sample: 'content/sounds/uuhhh.mp3',
  },
  { id: 'sounds-pop', name: 'Pop', category: 'Sounds', group: 'sounds', desc: 'A cute pop when you reset instead of the groan.', preview: 'sound', sample: 'content/sounds/uuhhh.mp3' },
  { id: 'sounds-quiet-steps', name: 'Quiet steps', category: 'Sounds', group: 'sounds', desc: 'Silences footsteps. Everything else stays stock.', preview: 'sound', sample: null },
  { id: 'font-inter', name: 'Inter', category: 'Fonts', group: 'font', desc: 'The clean sans-serif Flower itself uses.', preview: 'font', font: { family: 'Inter' } },
  { id: 'font-rounded', name: 'Nunito', category: 'Fonts', group: 'font', desc: 'Soft and rounded, easy to read.', preview: 'font', font: { family: 'Nunito' } },
  { id: 'font-mono', name: 'JetBrains Mono', category: 'Fonts', group: 'font', desc: 'Monospace, like Flower\'s labels.', preview: 'font', font: { family: 'JetBrains Mono' } },
];

const BUNDLES = {
  flower: { name: 'The Flower look', packs: ['flower-ui', 'cursor-flower', 'font-inter', 'sounds-soft'] },
};

const byId = (id) => PACKS.find((p) => p.id === id);
const packDir = (resourcesDir, id) => path.join(resourcesDir, 'packs', id);

/** Returns a new enabled-map with `id` toggled, keeping groups exclusive. */
function toggle(enabled, id, on) {
  const pack = byId(id);
  if (!pack) throw new Error('Unknown pack: ' + id);
  const next = { ...enabled };
  if (on && pack.group) for (const p of PACKS) if (p.group === pack.group) delete next[p.id];
  if (on) next[id] = true; else delete next[id];
  return next;
}

function applyBundle(enabled, key) {
  const b = BUNDLES[key];
  if (!b) throw new Error('Unknown bundle');
  return b.packs.reduce((acc, id) => toggle(acc, id, true), { ...enabled });
}

/** Active packs in gallery order. */
const active = (enabled) => PACKS.filter((p) => enabled && enabled[p.id]);

/** Plain files a pack lays over Roblox: { rel: abs }. */
function packFiles(resourcesDir, pack) {
  const base = packDir(resourcesDir, pack.id);
  const out = {};
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else out[path.relative(base, full).split(path.sep).join('/')] = full;
    }
  };
  walk(path.join(base, 'content'));
  return out;
}

/** The font files a font pack provides: { regular, bold }. */
function packFont(resourcesDir, pack) {
  const dir = path.join(packDir(resourcesDir, pack.id), 'fonts');
  const regular = path.join(dir, 'Regular.ttf');
  if (!fs.existsSync(regular)) return null;
  const bold = path.join(dir, 'Bold.ttf');
  return { regular, bold: fs.existsSync(bold) ? bold : regular };
}

/* ---------------- tint ---------------- */

/**
 * Recolours whitish UI pixels toward `color`, keeping their brightness and alpha.
 * Coloured pixels (thumbnails, red badges, etc.) are left alone.
 */
function tintBuffer(buf, color) {
  const png = PNG.sync.read(buf);
  const d = png.data;
  const [tr, tg, tb] = color;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    if (sat > 0.18 || max < 150) continue;
    const k = Math.min(1, (max - 150) / 80); // fade in over light greys
    const l = max / 255;
    d[i] = Math.round(r + (tr * l - r) * k);
    d[i + 1] = Math.round(g + (tg * l - g) * k);
    d[i + 2] = Math.round(b + (tb * l - b) * k);
  }
  return PNG.sync.write(png, { colorType: 6 });
}

/**
 * Builds tinted copies of the pack's target images from the *original* Roblox files,
 * cached under Generated/tint. `original(rel)` resolves the un-modded source.
 */
function tintFiles(versionDir, pack, listOriginals, original, log = () => {}) {
  const out = {};
  const cacheRoot = path.join(paths.generated(), 'tint', pack.id);
  const key = pack.tint.color.join(',');
  let made = 0, failed = 0;
  for (const rel of listOriginals(pack.tint.dirs)) {
    if (!/\.png$/i.test(rel) || pack.tint.skip.some((s) => rel.includes(s))) continue;
    const src = original(rel);
    if (!src) continue;
    const dest = path.join(cacheRoot, ...rel.split('/'));
    const stamp = dest + '.src';
    try {
      const buf = fs.readFileSync(src);
      const sig = `${key}|${crypto.createHash('md5').update(buf).digest('hex')}`;
      if (!(fs.existsSync(dest) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === sig)) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, tintBuffer(buf, pack.tint.color));
        fs.writeFileSync(stamp, sig);
        made++;
      }
      out[rel] = dest;
    } catch { failed++; }
  }
  if (made) log(`Flower UI: tinted ${made} image${made === 1 ? '' : 's'}.`);
  if (failed) log(`[warn] Flower UI: skipped ${failed} image${failed === 1 ? '' : 's'} it couldn't read.`);
  return out;
}

/** Public list for the renderer. */
function describe(enabled) {
  return {
    packs: PACKS.map((p) => ({ id: p.id, name: p.name, category: p.category, group: p.group || null, desc: p.desc, tag: p.tag || '', preview: p.preview, hasSample: !!p.sample, font: p.font || null, on: !!(enabled && enabled[p.id]) })),
    bundles: Object.entries(BUNDLES).map(([key, b]) => ({ key, name: b.name, packs: b.packs, on: b.packs.every((id) => enabled && enabled[id]) })),
  };
}

/** Data for previews: cursor/spinner image, sound sample or font file as data URLs. */
function previewData(resourcesDir, id) {
  const p = byId(id);
  if (!p) throw new Error('Unknown pack');
  const dir = packDir(resourcesDir, id);
  const url = (file, mime) => (fs.existsSync(file) ? `data:${mime};base64,${fs.readFileSync(file).toString('base64')}` : '');
  if (p.preview === 'cursor') return { image: url(path.join(dir, 'content/textures/Cursors/KeyboardMouse/ArrowCursor.png'), 'image/png') };
  if (p.preview === 'spinner') return { image: url(path.join(dir, 'content/textures/ui/LoadingScreen/LoadingSpinner.png'), 'image/png') };
  if (p.preview === 'sound') return { audio: p.sample ? url(path.join(dir, ...p.sample.split('/')), 'audio/mpeg') : '' };
  if (p.preview === 'font') return { font: url(path.join(dir, 'fonts', 'Regular.ttf'), 'font/ttf') };
  return {};
}

module.exports = { PACKS, BUNDLES, byId, toggle, applyBundle, active, packFiles, packFont, tintFiles, tintBuffer, describe, previewData };
