'use strict';
/*
 * End-to-end install test against a fake Roblox CDN (Roblox's real servers aren't reachable from CI
 * sandboxes). Builds packages shaped like the real ones — including backslash paths inside the zips —
 * then runs the real install, engine-settings and mod code over them.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flower-rbx-'));
const home = path.join(tmp, 'home');
const cdnDir = path.join(tmp, 'cdn');
fs.mkdirSync(cdnDir, { recursive: true });

const GUID = 'version-0123456789abcdef';
const FAMILY = { name: 'Source Sans Pro', faces: [{ name: 'Regular', weight: 400, style: 'normal', assetId: 'rbxasset://fonts/SourceSansPro-Regular.ttf' }, { name: 'Bold', weight: 700, style: 'normal', assetId: 'rbxasset://fonts/SourceSansPro-Bold.ttf' }] };
const { PNG } = require('pngjs');
/** 2×1 PNG: a white pixel and a red pixel. */
const testPng = () => { const p = new PNG({ width: 2, height: 1 }); p.data.set([255, 255, 255, 255, 220, 30, 40, 255]); return 'b64:' + PNG.sync.write(p).toString('base64'); };

// zips are made with Python so entry names can contain backslashes, like Roblox's
const packages = {
  'RobloxApp.zip': { '\\': '', 'RobloxPlayerBeta.exe': 'MZ fake player', 'RobloxPlayerBeta.dll': 'dll', '..\\evil.txt': 'nope' },
  'shaders.zip': { '\\': '', '/': '', 'shaders_d3d11.pack': 'shaders' },
  'content-fonts.zip': { 'families\\SourceSansPro.json': JSON.stringify(FAMILY), 'SourceSansPro-Regular.ttf': 'ttf' },
  'content-textures2.zip': {
    'Cursors\\KeyboardMouse\\ArrowCursor.png': 'orig-arrow', 'Cursors\\KeyboardMouse\\ArrowFarCursor.png': 'orig-far',
    'ui\\TopBar\\moreOff.png': testPng(),
    'ui\\InGameMenu\\TouchControls\\jump_button.png': testPng(), 'ui\\LoadingScreen\\LoadingSpinner.png': testPng(),
  },
  'content-sounds.zip': { 'ouch.ogg': 'orig-ouch', 'oof.ogg': 'orig-oof', 'action_jump.mp3': 'orig-jump' },
  'extracontent-textures.zip': { 'ui\\ImageSet\\LuaApp\\img_set_1x_1.png': testPng() },
  'content-brandnew.zip': { 'x.bin': 'new package' },
};
const py = `
import zipfile, json, sys
spec = json.loads(sys.argv[1])
for name, files in spec.items():
    with zipfile.ZipFile(sys.argv[2] + '/' + name, 'w') as z:
        for n, data in files.items():
            if data.startswith('b64:'):
                import base64; data = base64.b64decode(data[4:])
            z.writestr(zipfile.ZipInfo(n), data)
`;
execFileSync('python3', ['-c', py, JSON.stringify(packages), cdnDir]);

const md5 = (f) => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
let manifest = 'v0\n';
for (const name of [...Object.keys(packages), 'RobloxPlayerLauncher.exe']) {
  const f = path.join(cdnDir, name);
  if (!fs.existsSync(f)) fs.writeFileSync(f, 'launcher');
  const size = fs.statSync(f).size;
  manifest += `${name}\n${md5(f)}\n${size}\n${size * 2}\n`;
}
fs.writeFileSync(path.join(cdnDir, `${GUID}-rbxPkgManifest.txt`), manifest.replace(/\n/g, '\r\n'));

let corruptOnce = true;
const server = http.createServer((req, res) => {
  if (req.url === '/v2/client-version/WindowsPlayer') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ version: '0.700.0.7001234', clientVersionUpload: GUID, bootstrapperVersion: '1, 6, 0, 0' }));
  }
  const name = decodeURIComponent(req.url.slice(1)).replace(`${GUID}-`, '');
  const file = name.endsWith('rbxPkgManifest.txt') ? path.join(cdnDir, `${GUID}-rbxPkgManifest.txt`) : path.join(cdnDir, name);
  if (!fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
  if (name === 'content-sounds.zip' && corruptOnce) { corruptOnce = false; return res.end('corrupted bytes'); } // checksum retry path
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.FLOWER_ROBLOX_HOME = home;
  process.env.FLOWER_ROBLOX_CDN = base;
  process.env.FLOWER_ROBLOX_CLIENTSETTINGS = base;

  const deploy = require('../src/deploy');
  const flags = require('../src/flags');
  const mods = require('../src/mods');
  const store = require('../src/store');
  const paths = require('../src/paths');

  // stale older version that should be cleaned up
  fs.mkdirSync(path.join(paths.versions(), 'version-old'), { recursive: true });

  const progress = [];
  const r = await deploy.ensure((p) => progress.push(p), () => {});
  const dir = r.dir;
  assert.strictEqual(r.guid, GUID);
  assert.ok(r.updated);
  const has = (rel) => fs.existsSync(path.join(dir, ...rel.split('/')));
  for (const rel of ['RobloxPlayerBeta.exe', 'AppSettings.xml', 'shaders/shaders_d3d11.pack', 'content/fonts/families/SourceSansPro.json',
    'content/textures/Cursors/KeyboardMouse/ArrowCursor.png', 'content/sounds/ouch.ogg', 'content/brandnew/x.bin']) {
    assert.ok(has(rel), 'missing ' + rel);
  }
  assert.ok(!has('RobloxPlayerLauncher.exe'), 'non-zip entries are skipped');
  assert.ok(!fs.existsSync(path.join(paths.versions(), 'evil.txt')) && !fs.existsSync(path.join(dir, '..', 'evil.txt')), 'no path traversal');
  assert.ok(!fs.existsSync(path.join(paths.versions(), 'version-old')), 'old version removed');
  assert.ok(!fs.existsSync(dir + '.staging'), 'staging cleaned');
  assert.ok(progress.length > 3 && progress.every((p) => p.pct >= 0 && p.pct <= 1), 'progress sane');
  assert.ok(progress.some((p) => /Downloading Roblox/.test(p.text)));
  assert.strictEqual(store.state.load().version, GUID);
  console.log('✓ install from manifest, root "\\" entries (the absolute-path bug), backslash paths, unknown package, checksum retry, cleanup');

  const again = await deploy.ensure(() => {}, () => {});
  assert.strictEqual(again.updated, false);
  console.log('✓ up-to-date install is reused');

  // engine settings
  const written = flags.write(dir, { msaa: '4', renderer: 'vulkan', quality: 12, grass: 'off' }, '{"DFIntTaskSchedulerTargetFps": 240, "FFlagDebugSkyGray": true}');
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'ClientSettings', 'ClientAppSettings.json'), 'utf8'));
  assert.deepStrictEqual(onDisk, written);
  assert.strictEqual(onDisk.FIntDebugForceMSAASamples, '4');
  assert.strictEqual(onDisk.FFlagDebugGraphicsPreferVulkan, 'True');
  assert.strictEqual(onDisk.DFIntDebugFRMQualityLevelOverride, '12');
  assert.strictEqual(onDisk.FIntFRMMaxGrassDistance, '0');
  assert.strictEqual(onDisk.FFlagDebugSkyGray, 'True');
  assert.deepStrictEqual(flags.parseCustom('{"DFIntTaskSchedulerTargetFps": 240}').ignored, ['DFIntTaskSchedulerTargetFps']);
  assert.ok(flags.parseCustom('{oops').error);
  for (const p of Object.values(flags.PRESETS)) for (const k of Object.keys(flags.build(p.values))) assert.ok(flags.ALLOWLIST.has(k), `preset uses non-allowlisted ${k}`);
  assert.strictEqual(flags.matchPreset(flags.PRESETS.performance.values), 'performance');
  assert.strictEqual(flags.matchPreset({}), 'stock');
  assert.strictEqual(flags.build({ grass: '64' }).FIntFRMMaxGrassDistance, '64');
  assert.deepStrictEqual(flags.build({ priority: 'high', updates: 'installed' }), {}, 'launcher settings are not Fast Flags');
  assert.deepStrictEqual(flags.launchOptions({ priority: 'high', updates: 'installed' }), { priority: 'High', preferInstalled: true });
  assert.deepStrictEqual(flags.launchOptions({}), { priority: 'Normal', preferInstalled: false });
  const skipped = await deploy.ensure(() => {}, () => {}, { preferInstalled: true });
  assert.strictEqual(skipped.guid, again.guid, 'update check can be skipped when a build is installed');
  console.log('✓ engine settings → ClientAppSettings.json (presets allowlist-only)');

  // mods: user file + flower cursor + custom font
  const res = path.join(__dirname, '..', 'resources');
  const userMod = path.join(paths.mods(), 'content', 'sounds', 'ouch.ogg');
  fs.mkdirSync(path.dirname(userMod), { recursive: true });
  fs.writeFileSync(userMod, 'my-oof');
  const fontSrc = path.join(tmp, 'Comic.ttf');
  fs.writeFileSync(fontSrc, 'custom-font-bytes');
  const read = (rel) => fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8');
  const arrow = 'content/textures/Cursors/KeyboardMouse/ArrowCursor.png';

  mods.apply(dir, { packs: { 'cursor-flower': true }, font: fontSrc }, res);
  assert.strictEqual(read('content/sounds/ouch.ogg'), 'my-oof');
  assert.ok(fs.readFileSync(path.join(dir, ...arrow.split('/'))).equals(fs.readFileSync(path.join(res, 'packs', 'cursor-flower', ...arrow.split('/')))), 'flower cursor in place');
  assert.strictEqual(read('content/fonts/FlowerFont-Regular.ttf'), 'custom-font-bytes');
  assert.strictEqual(JSON.parse(read('content/fonts/families/SourceSansPro.json')).faces[0].assetId, 'rbxasset://fonts/FlowerFont-Regular.ttf');
  console.log('✓ mods applied (Modifications folder, cursor pack, custom font)');

  // re-apply is idempotent and keeps the true originals backed up
  mods.apply(dir, { packs: { 'cursor-flower': true }, font: fontSrc }, res);
  assert.strictEqual(fs.readFileSync(path.join(dir, mods.BACKUP, 'content', 'sounds', 'ouch.ogg'), 'utf8'), 'orig-ouch');

  // turn everything off → originals return, added files removed
  fs.rmSync(userMod);
  mods.apply(dir, { cursor: '', font: '' }, res);
  assert.strictEqual(read('content/sounds/ouch.ogg'), 'orig-ouch');
  assert.strictEqual(read(arrow), 'orig-arrow');
  assert.strictEqual(JSON.parse(read('content/fonts/families/SourceSansPro.json')).faces[0].assetId, FAMILY.faces[0].assetId);
  assert.ok(!has('content/fonts/FlowerFont-Regular.ttf'));
  assert.deepStrictEqual(store.state.load().overlaid, []);
  console.log('✓ removing mods restores Roblox originals');

  // ---- gallery packs ----
  const packs = require('../src/packs');
  let on = packs.toggle({}, 'cursor-dot', true);
  on = packs.toggle(on, 'cursor-ring', true);
  assert.deepStrictEqual(Object.keys(on), ['cursor-ring'], 'one cursor at a time');
  on = packs.applyBundle(on, 'flower');
  assert.deepStrictEqual(Object.keys(on).sort(), ['cursor-flower', 'flower-ui', 'font-inter', 'sky-dusk', 'sounds-soft']);
  for (const p of packs.PACKS) {
    const files = packs.packFiles(res, p);
    assert.ok(Object.keys(files).length || p.font || p.tint, `${p.id} has content`);
    for (const rel of Object.keys(files)) assert.ok(/^(content|PlatformContent|ExtraContent)\//.test(rel), rel);
    if (p.font) assert.ok(packs.packFont(res, p), `${p.id} fonts`);
  }
  const logs = [];
  mods.apply(dir, { packs: on }, res, (l) => logs.push(l));
  const px = (rel) => PNG.sync.read(fs.readFileSync(path.join(dir, ...rel.split('/')))).data;
  const top = px('content/textures/ui/TopBar/moreOff.png');
  assert.deepStrictEqual([...top.subarray(0, 4)], [249, 196, 214, 255], 'white icon pixel tinted rose');
  assert.deepStrictEqual([...top.subarray(4, 8)], [220, 30, 40, 255], 'coloured pixel untouched');
  assert.ok(px('ExtraContent/textures/ui/ImageSet/LuaApp/img_set_1x_1.png')[1] < 230, 'image set tinted');
  assert.strictEqual(px('content/textures/ui/InGameMenu/TouchControls/jump_button.png')[1], 255, 'touch controls skipped');
  const spinner = fs.readFileSync(path.join(dir, 'content/textures/ui/LoadingScreen/LoadingSpinner.png'));
  assert.ok(spinner.equals(fs.readFileSync(path.join(res, 'packs/flower-ui/content/textures/ui/LoadingScreen/LoadingSpinner.png'))), 'flower spinner');
  assert.notStrictEqual(read('content/sounds/oof.ogg'), 'orig-oof');
  assert.notStrictEqual(read('content/sounds/action_jump.mp3'), 'orig-jump');
  const fam = JSON.parse(read('content/fonts/families/SourceSansPro.json'));
  assert.strictEqual(fam.faces[0].assetId, 'rbxasset://fonts/FlowerFont-Regular.ttf');
  assert.strictEqual(fam.faces[1].assetId, 'rbxasset://fonts/FlowerFont-Bold.ttf');
  assert.ok(logs.some((l) => /tinted 2 images/.test(l)), logs.join(' | '));
  logs.length = 0;
  mods.apply(dir, { packs: on }, res, (l) => logs.push(l));
  assert.ok(!logs.some((l) => /tinted/.test(l)), 'tint is cached');
  assert.ok(px('content/textures/ui/TopBar/moreOff.png')[1] < 230, 'still tinted after re-apply (tinted from the original, not twice)');
  assert.strictEqual(px('content/textures/ui/TopBar/moreOff.png')[1], top[1], 'no double tint');
  console.log('✓ gallery: Flower look (tint, spinner, cursor, Inter with bold, soft sounds), cached tint');

  mods.apply(dir, { packs: {} }, res);
  assert.strictEqual(px('content/textures/ui/TopBar/moreOff.png')[1], 255);
  assert.strictEqual(read('content/sounds/oof.ogg'), 'orig-oof');
  assert.strictEqual(read(arrow), 'orig-arrow');
  console.log('✓ gallery off restores originals');

  // an update must never pull the folder out from under an open game, and a crash mid-apply must not lose originals
  const busy = await deploy.ensure(() => {}, () => {}, { inUse: true });
  assert.strictEqual(busy.updated, false);
  store.state.save({ overlaid: [], added: [] });                       // as if Flower died before saving…
  mods.apply(dir, { packs: { 'sounds-pop': true } }, res);
  store.state.save({ overlaid: [], added: [] });                       // …and again after writing the files
  mods.apply(dir, { packs: { 'sounds-soft': true } }, res);
  mods.apply(dir, { packs: {} }, res);
  assert.strictEqual(read('content/sounds/oof.ogg'), 'orig-oof');
  assert.strictEqual(read('content/sounds/ouch.ogg'), 'orig-ouch');
  fs.mkdirSync(path.join(paths.mods(), 'content'), { recursive: true });
  fs.writeFileSync(path.join(paths.mods(), 'RobloxPlayerBeta.dll'), 'swapped');
  mods.apply(dir, { packs: {} }, res);
  assert.strictEqual(read('RobloxPlayerBeta.dll'), 'dll');
  fs.rmSync(path.join(paths.mods(), 'RobloxPlayerBeta.dll'));
  console.log('✓ originals survive a crash mid-apply; programs are never replaced');

  // slow but steady downloads finish; a dead one moves on to the next mirror
  const net2 = require('../src/net');
  const slow = http.createServer((q, a) => { if (q.url === '/dead') { a.write('x'); return; } let i = 0; const t = setInterval(() => { a.write('part'); if (++i === 8) { clearInterval(t); a.end(); } }, 60); });
  await new Promise((r2) => slow.listen(0, '127.0.0.1', r2));
  const sb = `http://127.0.0.1:${slow.address().port}`;
  let bytes = 0;
  await net2.download([sb + '/dead', sb + '/ok'], path.join(tmp, 'slow.bin'), { md5: crypto.createHash('md5').update('part'.repeat(8)).digest('hex'), stallMs: 200, onBytes: (n) => { bytes += n; } });
  assert.strictEqual(bytes, 32);
  slow.closeAllConnections(); slow.close();
  console.log('✓ slow downloads finish, stalled ones switch mirror');

  // offline: falls back to the installed build
  process.env.FLOWER_ROBLOX_CLIENTSETTINGS = 'http://127.0.0.1:1';
  delete require.cache[require.resolve('../src/deploy')];
  const offline = await require('../src/deploy').ensure(() => {}, () => {});
  assert.strictEqual(offline.guid, GUID);
  console.log('✓ offline launch uses the installed build');

  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\nall install tests passed');
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
