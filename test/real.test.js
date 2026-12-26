'use strict';
/*
 * Checks Flower against the real, current Roblox: downloads it from Roblox with Flower's own code and makes
 * sure every mod still lands on a file that exists. This is what notices when Roblox moves things.
 */
const assert = require('assert');
const fs = require('fs'), path = require('path'), os = require('os');
process.env.FLOWER_ROBLOX_HOME = path.join(os.tmpdir(), 'flower-real');
const deploy = require('../src/deploy'), mods = require('../src/mods'), packs = require('../src/packs'), tex = require('../src/tex'), skybox = require('../src/skybox'), store = require('../src/store');
const RES = path.join(__dirname, '..', 'resources');
const ADDED_ON_PURPOSE = new Set(['content/sounds/uuhhh.mp3']); // the name the game's script asks for

(async () => {
  const r = await deploy.ensure(() => {}, (l) => { console.log(l); assert.ok(!/New package/.test(l), 'Roblox added a package: ' + l); });
  const at = (rel) => path.join(r.dir, ...rel.split('/'));
  for (const f of ['RobloxPlayerBeta.exe', 'RobloxPlayerBeta.dll', 'AppSettings.xml', 'content/fonts/families/BuilderSans.json']) assert.ok(fs.existsSync(at(f)), f);
  console.log('✓ real Roblox installs');

  for (const p of packs.PACKS) for (const rel of Object.keys(packs.packFiles(RES, p))) assert.ok(ADDED_ON_PURPOSE.has(rel) || fs.existsSync(at(rel)), `${p.id}: Roblox has no ${rel}`);
  for (const d of packs.TINT_DIRS) assert.ok(mods.listOriginals(r.dir, [d]).length, 'tint folder is empty: ' + d);
  console.log('✓ every gallery mod replaces files that really exist');

  // our skies must look like Roblox's own files: same format, size, mips and face layout
  const face = (dir, f) => fs.readFileSync(path.join(dir, ...skybox.FACE_FILE(f).split('/')));
  const ours = path.join(RES, 'packs', 'sky-dusk');
  for (const f of packs.SKY_FACES) { const a = face(r.dir, f), b = face(ours, f); assert.strictEqual(a.length, b.length, f); assert.ok(a.subarray(0, 32).equals(b.subarray(0, 32)), f + ' header'); assert.strictEqual(b.toString('ascii', 84, 88), a.toString('ascii', 84, 88)); }
  const F = Object.fromEntries(packs.SKY_FACES.map((f) => [f, tex.decodeDDS(face(r.dir, f))]));
  const n = F.bk.width - 1, px = (im, x, y) => im.data.subarray((y * (n + 1) + x) * 4, (y * (n + 1) + x) * 4 + 3);
  const line = (fn) => Array.from({ length: n + 1 }, (_, i) => fn(i));
  const diff = (a, b) => a.reduce((s, p, i) => s + Math.abs(p[0] - b[i][0]) + Math.abs(p[1] - b[i][1]) + Math.abs(p[2] - b[i][2]), 0) / a.length / 3;
  const right = (im) => line((i) => px(im, n, i)), left = (im) => line((i) => px(im, 0, i)), top = (im) => line((i) => px(im, i, 0));
  const seams = { 'bk>rt': diff(right(F.bk), left(F.rt)), 'rt>ft': diff(right(F.rt), left(F.ft)), 'ft>lf': diff(right(F.ft), left(F.lf)), 'lf>bk': diff(right(F.lf), left(F.bk)), 'up~bk': diff(left(F.up), top(F.bk)) };
  console.log('  seams in Roblox\'s own sky, read with our layout:', JSON.stringify(seams, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v)));
  assert.ok(Math.max(...Object.values(seams)) < 8, 'face layout changed');
  console.log('✓ skies match Roblox\'s own format and layout');

  const snapshot = () => { const o = {}; for (const rel of mods.listOriginals(r.dir, ['content', 'PlatformContent', 'ExtraContent'])) o[rel] = fs.statSync(at(rel)).size; return o; };
  const before = snapshot();
  const bytes = (rel) => fs.readFileSync(at(rel));
  const oof = bytes('content/sounds/oof.ogg'), cjk = bytes('content/fonts/families/NotoSansCJKFallback.json');
  const logs = [];
  mods.apply(r.dir, { packs: packs.applyBundle({}, 'flower') }, RES, (l) => logs.push(l));
  console.log('  ' + logs.join(' | '));
  assert.ok(!logs.some((l) => /warn/.test(l)), 'applied cleanly');
  assert.ok(!bytes('content/sounds/oof.ogg').equals(oof)); assert.ok(bytes('content/fonts/families/NotoSansCJKFallback.json').equals(cjk));
  mods.apply(r.dir, { packs: {} }, RES);
  assert.deepStrictEqual(snapshot(), before);
  assert.ok(bytes('content/sounds/oof.ogg').equals(oof));
  console.log('✓ the Flower look goes on and comes off a real install without a trace');
  assert.strictEqual((await deploy.ensure(() => {}, () => {})).updated, false);
  assert.ok(store.state.load().checkedAt);
  console.log('\nreal Roblox checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
