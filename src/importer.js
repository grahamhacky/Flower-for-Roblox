'use strict';
/*
 * Turns things you bring into gallery packs:
 *   • a .zip of Roblox files (texture packs, sky packs, sound packs, anything in Roblox's layout)
 *   • a 360° panorama photo, which becomes a sky
 * Imported packs live in %LOCALAPPDATA%\Flower Roblox\Packs\<id>\ and show up in the gallery.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PNG } = require('pngjs');
const { extract } = require('./unzip');
const packs = require('./packs');
const skybox = require('./skybox');
const tex = require('./tex');
const fsx = require('./fsx');

const SKY_RE = /(^|\/)sky512_(bk|dn|ft|lf|rt|up)\.(tex|png)$/i;
const ROOT_RE = new RegExp(`(^|/)(${packs.ROOTS.join('|')})/`, 'i');

const encodePng = ({ width, height, data }) => {
  const png = new PNG({ width, height });
  data.copy(png.data);
  return PNG.sync.write(png, { colorType: 2 }); // RGB: skies are opaque, files stay smaller
};

/** Default decoder (PNG and Roblox's DDS). The app passes one that also reads JPG via Electron. */
const decodePngFile = (file) => {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return null; }
  try { const p = PNG.sync.read(buf); return { width: p.width, height: p.height, data: p.data }; } catch { /* maybe DDS */ }
  try { return tex.decodeDDS(buf); } catch { return null; }
};

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

const newId = (name) => 'user-' + (String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'pack') + '-' + crypto.randomBytes(3).toString('hex');
const prettify = (file) => path.basename(file, path.extname(file)).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'My pack';

/** Downscales RGBA to `w` wide (nearest), for previews. */
function shrink(img, w) {
  if (img.width <= w) return img;
  const h = Math.max(1, Math.round((img.height / img.width) * w));
  const data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = Math.floor((x / w) * img.width), sy = Math.floor((y / h) * img.height);
    img.data.copy(data, (y * w + x) * 4, (sy * img.width + sx) * 4, (sy * img.width + sx) * 4 + 4);
  }
  return { width: w, height: h, data };
}

function finish(tmp, meta) {
  const id = newId(meta.name);
  fs.writeFileSync(path.join(tmp, 'pack.json'), JSON.stringify({ ...meta, created: Date.now() }, null, 2));
  const dest = path.join(packs.userDir(), id);
  fsx.rename(tmp, dest);
  return { id, ...meta };
}

function tmpDir() {
  const d = path.join(packs.userDir(), `.import-${crypto.randomBytes(4).toString('hex')}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/** Imports a .zip in Roblox's layout. Returns the new pack's { id, name, category }. */
async function importZip(zipPath, { decodeFile = decodePngFile, inRoblox = null } = {}) {
  const raw = tmpDir();
  const tmp = tmpDir();
  try {
    await extract(zipPath, raw);
    const files = walk(raw);
    const sky = {};
    let placed = 0;
    for (const rel of files) {
      const m = SKY_RE.exec(rel);
      if (m) { sky[m[2].toLowerCase()] = rel; continue; }
      const r = ROOT_RE.exec(rel);
      if (!r) continue;
      const target = rel.slice(r.index + r[1].length); // from the Roblox root folder on
      const fixed = target.replace(/^[^/]+/, (seg) => packs.ROOTS.find((x) => x.toLowerCase() === seg.toLowerCase()));
      fs.mkdirSync(path.dirname(path.join(tmp, fixed)), { recursive: true });
      fs.copyFileSync(path.join(raw, rel), path.join(tmp, fixed));
      placed++;
    }
    const skyCount = Object.keys(sky).length;
    if (skyCount && skyCount < 6) throw new Error(`This sky pack is missing ${packs.SKY_FACES.filter((f) => !sky[f]).map((f) => `sky512_${f}`).join(', ')}.`);
    const faces = {};
    for (const [f, rel] of Object.entries(sky)) {
      const dest = path.join(tmp, ...skybox.FACE_FILE(f).split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const img = decodeFile(path.join(raw, rel));
      // Roblox loads DDS (DXT1) sky faces; packs that already ship .tex are kept as they are.
      const already = fs.readFileSync(path.join(raw, rel)).toString('latin1', 0, 4) === 'DDS ';
      if (img && !already) fs.writeFileSync(dest, tex.encodeDDS(img));
      else fs.copyFileSync(path.join(raw, rel), dest);
      faces[f] = img;
    }
    if (!placed && !skyCount) throw new Error('No Roblox files in this zip. It needs content/, PlatformContent/ or ExtraContent/ folders, or a set of sky512_*.tex sky files.');

    const name = prettify(zipPath);
    let meta;
    if (skyCount && !placed) {
      if (packs.SKY_FACES.every((f) => faces[f])) fs.writeFileSync(path.join(tmp, 'preview.png'), encodePng(skybox.previewStrip(faces)));
      meta = { name, category: 'Skies', group: 'sky', preview: 'sky', desc: 'Imported sky.' };
    } else {
      const textures = walk(tmp).some((r) => /^PlatformContent\/pc\/textures\//i.test(r));
      const pic = walk(tmp).find((r) => /\.png$/i.test(r) && decodeFile(path.join(tmp, r)));
      if (pic) fs.writeFileSync(path.join(tmp, 'preview.png'), encodePng(shrink(decodeFile(path.join(tmp, pic)), 320)));
      const total = placed + (skyCount ? 6 : 0);
      meta = {
        name, category: textures ? 'Textures' : 'Imported', group: null, preview: pic ? 'image' : 'none',
        desc: `${total} file${total === 1 ? '' : 's'}${textures ? ' · world textures' : ''}${skyCount ? ' · includes a sky' : ''}.`,
      };
    }
    // Roblox streams most material textures from its servers now, so tell people when a pack can't do anything.
    if (inRoblox) {
      const list = walk(tmp).filter((r) => packs.ROOTS.includes(r.split('/')[0]));
      const hits = list.filter(inRoblox).length;
      if (hits < list.length) meta.desc = meta.desc.replace(/\.$/, '') + ` · ${hits} of ${list.length} exist in your Roblox.`;
      if (!hits) meta.warning = 'Current Roblox doesn\'t have any of these files any more, so this pack probably won\'t change anything.';
    }
    return finish(tmp, meta);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  } finally {
    fs.rmSync(raw, { recursive: true, force: true });
  }
}

/** Makes a sky pack from a 360° panorama (equirectangular, about twice as wide as tall). */
function importPanorama(imagePath, { decodeFile = decodePngFile } = {}) {
  const img = decodeFile(imagePath);
  if (!img) throw new Error('Couldn\'t read that image. Use a PNG or JPG.');
  const ratio = img.width / img.height;
  if (ratio < 1.7 || ratio > 2.3) throw new Error(`That image is ${img.width}×${img.height}. A 360° panorama is about twice as wide as it is tall (like 4096×2048).`);
  const tmp = tmpDir();
  try {
    const faces = skybox.panoramaToFaces(img);
    for (const [f, face] of Object.entries(faces)) {
      const dest = path.join(tmp, ...skybox.FACE_FILE(f).split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, tex.encodeDDS(face));
    }
    fs.writeFileSync(path.join(tmp, 'preview.png'), encodePng(skybox.previewStrip(faces)));
    return finish(tmp, { name: prettify(imagePath), category: 'Skies', group: 'sky', preview: 'sky', desc: `From your ${img.width}×${img.height} panorama.` });
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}

/** Deletes an imported pack. Built-in packs can't be removed. */
function removePack(id) {
  const p = packs.byId(id);
  if (!p || !p.imported) throw new Error('Only imported packs can be removed.');
  fs.rmSync(p.dir, { recursive: true, force: true });
}

/** Skies imported with 1.2 were saved as PNGs in a folder Roblox doesn't read. Rewrites them in place. */
function migrate(log = () => {}) {
  for (const p of packs.userPacks()) {
    const old = path.join(p.dir, 'content', 'textures', 'sky');
    if (!fs.existsSync(old)) continue;
    try {
      for (const f of packs.SKY_FACES) {
        const src = path.join(old, `sky512_${f}.tex`);
        const img = fs.existsSync(src) && decodePngFile(src);
        if (!img) continue;
        const dest = path.join(p.dir, ...skybox.FACE_FILE(f).split('/'));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, tex.encodeDDS(img));
      }
      fsx.rmrf(old);
      log(`Repaired imported sky "${p.name}".`);
    } catch (e) { log(`[warn] Couldn't repair "${p.name}": ${e.message}`); }
  }
}

module.exports = { migrate, importZip, importPanorama, removePack, encodePng, decodePngFile };
