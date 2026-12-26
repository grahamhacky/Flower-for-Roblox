'use strict';
/* Installs the real Roblox Player with Flower's own code and reports what is actually in it. */
const fs = require('fs'), path = require('path'), os = require('os');
process.env.FLOWER_ROBLOX_HOME = process.env.FLOWER_ROBLOX_HOME || path.join(os.tmpdir(), 'flower-real');
const deploy = require('../src/deploy');
const walk = (d, b = d, o = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); e.isDirectory() ? walk(f, b, o) : o.push(path.relative(b, f).split(path.sep).join('/')); } return o; };
(async () => {
  const t0 = Date.now();
  const r = await deploy.ensure(() => {}, (l) => console.log('LOG', l));
  console.log('INSTALL', r.guid, ((Date.now() - t0) / 1000).toFixed(1) + 's');
  const files = walk(r.dir);
  console.log('FILES', files.length);
  console.log('ROOT', files.filter((f) => !f.includes('/')).join(' '));
  const fam = files.filter((f) => f.startsWith('content/fonts/families/'));
  console.log('FAMILIES', fam.length, fam.map((f) => path.basename(f, '.json')).join(' '));
  for (const f of fam) { const j = JSON.parse(fs.readFileSync(path.join(r.dir, f))); if (/icon|emoji|symbol/i.test(f)) console.log('ICONFAM', f, JSON.stringify(j)); }
  console.log('ICONFILES', files.filter((f) => /icon|emoji/i.test(f) && /\.(json|ttf|otf|ttc)$/i.test(f)).join('\n  '));
  console.log('SOUNDS', files.filter((f) => f.startsWith('content/sounds/')).join(' '));
  for (const f of files.filter((f) => /sky512|\/sky\//i.test(f))) { const b = fs.readFileSync(path.join(r.dir, f)); console.log('SKY', f, b.length, b.subarray(0, 4).toString('latin1'), b.subarray(0, 4).toString() === 'DDS ' ? `${b.readUInt32LE(16)}x${b.readUInt32LE(12)} mips=${b.readUInt32LE(28)} ${b.toString('ascii', 84, 88)} flags=${b.readUInt32LE(8).toString(16)}` : ''); }
  console.log('CURSORS', files.filter((f) => /Cursors\//.test(f)).join(' '));
  console.log('PCTEX', [...new Set(files.filter((f) => f.startsWith('PlatformContent/pc/textures/')).map((f) => f.split('/')[3]))].join(' '));
  const packs = require('../src/packs');
  for (const p of packs.PACKS) for (const rel of Object.keys(packs.packFiles(path.join(__dirname, '..', 'resources'), p))) if (!files.includes(rel)) console.log('NOTARGET', p.id, rel);
  for (const d of packs.PACKS.find((p) => p.tint).tint.dirs) console.log('TINTDIR', d, files.filter((f) => f.startsWith(d + '/')).length);
  fs.writeFileSync('files.txt', files.join('\n'));
})().catch((e) => { console.error(e); process.exit(1); });
