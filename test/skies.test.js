'use strict';
/* Skies, imported packs and sky shuffle. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { PNG } = require('pngjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flower-sky-'));
process.env.FLOWER_ROBLOX_HOME = path.join(tmp, 'home');
const skybox = require('../src/skybox');
const tex = require('../src/tex');
const packs = require('../src/packs');
const importer = require('../src/importer');
const mods = require('../src/mods');
const res = path.join(__dirname, '..', 'resources');

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const px = (f, x, y) => [...f.data.subarray((y * f.width + x) * 4, (y * f.width + x) * 4 + 3)];
const col = (f, x) => Array.from({ length: f.height }, (_, y) => px(f, x, y));
const row = (f, y) => Array.from({ length: f.width }, (_, x) => px(f, x, y));
const diff = (a, b) => mean(a.map((p, i) => Math.abs(p[0] - b[i][0]) + Math.abs(p[1] - b[i][1]) + Math.abs(p[2] - b[i][2])) ) / 3;
const rev = (a) => [...a].reverse();

/** Seams between faces, using the edge pairs measured on Roblox's own default sky. */
function seams(F) {
  const n = F.bk.width - 1;
  return {
    'bk>rt': diff(col(F.bk, n), col(F.rt, 0)), 'rt>ft': diff(col(F.rt, n), col(F.ft, 0)),
    'ft>lf': diff(col(F.ft, n), col(F.lf, 0)), 'lf>bk': diff(col(F.lf, n), col(F.bk, 0)),
    'up~bk': diff(col(F.up, 0), row(F.bk, 0)), 'up~ft': diff(rev(col(F.up, n)), row(F.ft, 0)),
    'up~lf': diff(rev(row(F.up, 0)), row(F.lf, 0)), 'up~rt': diff(row(F.up, n), row(F.rt, 0)),
    'dn~bk': diff(rev(col(F.dn, 0)), row(F.bk, n)), 'dn~ft': diff(col(F.dn, n), row(F.ft, n)),
    'dn~lf': diff(rev(row(F.dn, n)), row(F.lf, n)), 'dn~rt': diff(row(F.dn, 0), row(F.rt, n)),
  };
}
// sky faces are DDS (DXT1), exactly like Roblox's own sky512_*.tex
const readTex = (file) => tex.decodeDDS(fs.readFileSync(file));

// 0) Roblox reads the default faces from PlatformContent/pc/textures/sky (content-textures3.zip)
assert.strictEqual(skybox.FACE_FILE('bk'), 'PlatformContent/pc/textures/sky/sky512_bk.tex');

// 1) bundled skies: six DDS (DXT1) faces each, seamless with Roblox's layout
const SKIES = packs.PACKS.filter((x) => x.group === 'sky');
assert.strictEqual(SKIES.length, 10, 'ten bundled skies');
for (const p of SKIES) {
  const F = {};
  for (const f of packs.SKY_FACES) {
    const file = path.join(res, 'packs', p.id, ...skybox.FACE_FILE(f).split('/'));
    assert.ok(fs.existsSync(file), `${p.id} ${f}`);
    F[f] = readTex(file);
    assert.strictEqual(F[f].width, 1024);
  }
  const s = seams(F);
  const worst = Math.max(...Object.values(s));
  assert.ok(worst < 6, `${p.id} seam ${JSON.stringify(s)}`);
  assert.ok(fs.existsSync(path.join(res, 'packs', '_previews', p.id + '.png')), `${p.id} preview`);
}
console.log(`✓ ${SKIES.length} bundled skies are complete and seamless in Roblox's face layout`);

// 2) panorama → faces: smooth test panorama stays seamless, and a wrong layout would not be
const W = 512, H = 256;
const pano = { width: W, height: H, data: Buffer.alloc(W * H * 4) };
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const lon = (x / W) * 2 * Math.PI, lat = (0.5 - y / H) * Math.PI;
  const i = (y * W + x) * 4;
  pano.data[i] = 128 + 120 * Math.cos(lon) * Math.cos(lat);
  pano.data[i + 1] = 128 + 120 * Math.sin(lon) * Math.cos(lat);
  pano.data[i + 2] = 128 + 120 * Math.sin(lat);
  pano.data[i + 3] = 255;
}
const faces = skybox.panoramaToFaces(pano, 128);
const s = seams(faces);
assert.ok(Math.max(...Object.values(s)) < 3, 'panorama seams ' + JSON.stringify(s));
assert.ok(diff(col(faces.bk, 127), col(faces.ft, 0)) > 20, 'sanity: non-neighbours differ');
// the middle of the photo faces Bk; the top of the photo is the Up face
const mid = px(faces.bk, 64, 64), centre = px(pano, W / 2, H / 2);
assert.ok(Math.abs(mid[0] - centre[0]) < 4 && Math.abs(mid[1] - centre[1]) < 4, `bk centre ${mid} vs ${centre}`);
assert.ok(px(faces.up, 64, 64)[2] > 240 && px(faces.dn, 64, 64)[2] < 15, 'up is up');
assert.strictEqual(skybox.faceSizeFor(8192), 1024);
assert.strictEqual(skybox.faceSizeFor(2048), 512);
console.log('✓ 360° panorama → sky faces (seamless, upright, centred)');

(async () => {
  // 3) importing a panorama
  const panoFile = path.join(tmp, 'Sunset_Beach.png');
  const pp = new PNG({ width: W, height: H }); pano.data.copy(pp.data); fs.writeFileSync(panoFile, PNG.sync.write(pp));
  const sky = importer.importPanorama(panoFile);
  assert.strictEqual(sky.category, 'Skies');
  assert.strictEqual(sky.name, 'Sunset Beach');
  const sp = packs.byId(sky.id);
  assert.ok(sp && sp.imported && sp.group === 'sky');
  const files = packs.packFiles(res, sp);
  assert.deepStrictEqual(Object.keys(files).sort(), packs.SKY_FACES.map((f) => skybox.FACE_FILE(f)).sort());
  assert.ok(packs.previewData(res, sky.id).image.startsWith('data:image/png'));
  const square = path.join(tmp, 'square.png');
  const sq = new PNG({ width: 64, height: 64 }); fs.writeFileSync(square, PNG.sync.write(sq));
  assert.throws(() => importer.importPanorama(square), /twice as wide/);
  console.log('✓ panorama import makes a sky pack');

  // 4) importing zips: a nested sky pack, a nested texture pack, and junk
  const zip = (name, entries) => {
    const f = path.join(tmp, name);
    execFileSync('python3', ['-c', `
import zipfile, json, sys, base64
with zipfile.ZipFile(sys.argv[1], 'w') as z:
    for n, d in json.loads(sys.argv[2]).items():
        z.writestr(n, base64.b64decode(d))`, f, JSON.stringify(entries)]);
    return f;
  };
  const face = PNG.sync.write(Object.assign(new PNG({ width: 32, height: 32 }), {})).toString('base64');
  const skyZip = zip('Purple Night.zip', Object.fromEntries(packs.SKY_FACES.map((f) => [`Purple Night/sky512_${f}.tex`, face])));
  const z1 = await importer.importZip(skyZip);
  assert.strictEqual(z1.category, 'Skies');
  assert.ok(fs.existsSync(path.join(packs.byId(z1.id).dir, 'PlatformContent/pc/textures/sky/sky512_up.tex')));
  const texZip = zip('OG_Textures.zip', {
    'OG Textures/PlatformContent/pc/textures/grass/diffuse.dds': Buffer.from('DDS grass').toString('base64'),
    'OG Textures/PlatformContent/pc/textures/brick/diffuse.dds': Buffer.from('DDS brick').toString('base64'),
    'OG Textures/readme.txt': Buffer.from('hi').toString('base64'),
  });
  const z2 = await importer.importZip(texZip);
  assert.strictEqual(z2.category, 'Textures');
  assert.strictEqual(z2.name, 'OG Textures');
  assert.deepStrictEqual(Object.keys(packs.packFiles(res, packs.byId(z2.id))).sort(), ['PlatformContent/pc/textures/brick/diffuse.dds', 'PlatformContent/pc/textures/grass/diffuse.dds']);
  await assert.rejects(importer.importZip(zip('junk.zip', { 'notes.txt': 'aGk=' })), /No Roblox files/);
  await assert.rejects(importer.importZip(zip('half.zip', { 'sky512_bk.tex': face })), /missing/);
  assert.ok(!fs.readdirSync(packs.userDir()).some((n) => n.startsWith('.import-')), 'temp folders cleaned');
  console.log('✓ zip import: sky packs and texture packs (nested folders), bad zips rejected');

  // 5) skies are one-at-a-time across built-in and imported
  let on = packs.toggle({}, 'sky-night', true);
  on = packs.toggle(on, sky.id, true);
  assert.deepStrictEqual(Object.keys(on), [sky.id]);
  on = packs.toggle(on, z2.id, true);
  assert.deepStrictEqual(Object.keys(on).sort(), [sky.id, z2.id].sort(), 'texture packs stack with a sky');

  // 6) applying to an install: imported texture + sky land in Roblox's folders; shuffle picks one sky
  const dir = path.join(tmp, 'version-x');
  fs.mkdirSync(path.join(dir, 'PlatformContent/pc/textures/grass'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'PlatformContent/pc/textures/grass/diffuse.dds'), 'orig grass');
  fs.mkdirSync(path.join(dir, 'PlatformContent/pc/textures/sky'), { recursive: true });
  for (const f of packs.SKY_FACES) fs.writeFileSync(path.join(dir, `PlatformContent/pc/textures/sky/sky512_${f}.tex`), 'orig sky');
  mods.apply(dir, { packs: on }, res);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'PlatformContent/pc/textures/grass/diffuse.dds'), 'utf8'), 'DDS grass');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'PlatformContent/pc/textures/sky/sky512_ft.tex')).subarray(0, 4).toString(), 'DDS ');
  const seen = new Set();
  for (let i = 0; i < 30; i++) {
    const logs = [];
    mods.plan(dir, { packs: {}, skyShuffle: true }, res, (l) => logs.push(l));
    seen.add(logs.find((l) => l.startsWith('Sky shuffle')));
  }
  assert.ok(seen.size >= 4, 'shuffle varies: ' + [...seen].join(', '));
  const planned = mods.plan(dir, { packs: { 'sky-night': true }, skyShuffle: true }, res, () => {});
  const skyFiles = Object.entries(planned).filter(([r]) => r.startsWith('PlatformContent/pc/textures/sky/'));
  assert.strictEqual(skyFiles.length, 6, 'exactly one sky laid down while shuffling');
  console.log('✓ applying imported packs + sky shuffle');

  // 7) removing an imported pack restores Roblox's files next launch
  importer.removePack(z2.id);
  assert.ok(!packs.byId(z2.id));
  mods.apply(dir, { packs: {} }, res);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'PlatformContent/pc/textures/grass/diffuse.dds'), 'utf8'), 'orig grass');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'PlatformContent/pc/textures/sky/sky512_ft.tex'), 'utf8'), 'orig sky');
  assert.throws(() => importer.removePack('sky-dusk'), /Only imported/);
  console.log('✓ removing packs restores originals; built-ins can\'t be deleted');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\nall sky/import tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
