'use strict';
/*
 * Clicks through the whole app: real main process, preload and interface. Only the edges are fake —
 * Roblox's web servers, the file pickers, Discord, and the game process itself.
 *   Linux: xvfb-run electron --no-sandbox test/ui.test.js     Windows: electron test/ui.test.js
 */
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), nodeNet = require('net');
const { EventEmitter } = require('events');
const { app, dialog, shell, clipboard, nativeImage, BrowserWindow } = require('electron');
const { PNG } = require('pngjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flower-ui-'));
const GUID = 'version-0123456789abcdef';
Object.assign(process.env, { FLOWER_ROBLOX_HOME: path.join(tmp, 'home'), FLOWER_ROBLOX_LOGS: path.join(tmp, 'logs'), XDG_RUNTIME_DIR: tmp });
app.setPath('userData', path.join(tmp, 'electron'));
fs.mkdirSync(process.env.FLOWER_ROBLOX_LOGS, { recursive: true });

// --- a small but correctly shaped Roblox install
const ver = path.join(process.env.FLOWER_ROBLOX_HOME, 'Versions', GUID);
const put = (rel, data) => { const f = path.join(ver, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
const white = (() => { const p = new PNG({ width: 2, height: 2 }); p.data.fill(255); return PNG.sync.write(p); })();
put('RobloxPlayerBeta.exe', 'MZ');
put('content/sounds/oof.ogg', 'orig-oof'); put('content/sounds/ouch.ogg', 'orig-ouch');
put('content/textures/Cursors/KeyboardMouse/ArrowCursor.png', white);
put('content/textures/ui/TopBar/a.png', white); put('ExtraContent/textures/ui/ImageSet/LuaApp/img_set_1x_1.png', white);
for (const f of ['bk', 'dn', 'ft', 'lf', 'rt', 'up']) put(`PlatformContent/pc/textures/sky/sky512_${f}.tex`, 'orig-sky');
put('PlatformContent/pc/textures/studs.dds', 'orig-studs');
const face = (w) => ({ name: String(w), weight: w, style: 'normal', assetId: 'rbxasset://fonts/orig.ttf' });
put('content/fonts/families/Arimo.json', JSON.stringify({ name: 'Arimo', faces: [face(400), face(700)] }));
put('content/fonts/families/NotoSansCJKFallback.json', JSON.stringify({ name: 'CJK', faces: [face(400)] }));
const read = (rel) => fs.readFileSync(path.join(ver, ...rel.split('/')));

const cdn = http.createServer((q, r) => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify({ version: '0.751.0.1', clientVersionUpload: GUID })); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 9000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { try { v = await fn(); if (v) return v; } catch { /* not yet */ } await wait(60); } throw new Error('Timed out: ' + what); };
let n = 0;
const ok = (name) => { n++; console.log('✓ ' + name); };

(async () => {
  await new Promise((r) => cdn.listen(0, '127.0.0.1', r));
  process.env.FLOWER_ROBLOX_CLIENTSETTINGS = `http://127.0.0.1:${cdn.address().port}`;
  process.env.NO_PROXY = process.env.no_proxy = '127.0.0.1';
  const store = require('../src/store');
  store.state.save({ version: GUID, robloxVersion: '0.751.0.1', installedAt: Date.now() });

  // Roblox web APIs
  const net = require('../src/net');
  const realGet = net.getJson;
  net.getJson = async (url, o) => {
    if (/127\.0\.0\.1/.test(url)) return realGet(url, o);
    let m;
    if ((m = /places\/(\d+)\/universe/.exec(url))) return { universeId: Number(m[1]) + 1 };
    if (/v1\/games\?/.test(url)) return { data: [{ name: 'Test Game', creator: { name: 'Builder' }, playing: 1234 }] };
    return { data: [{ imageUrl: '' }] };
  };
  net.postJson = async () => ({ data: [{ id: 7, name: 'Builderman', displayName: 'Builder Man' }] });

  // the game process
  const L = require('../src/launch');
  const game = { spawned: [], processes: 0, windows: 0, exit: null };
  let launcher;
  class Fake extends L.Launcher {
    constructor(o) {
      super(o); launcher = this; this.allowAnyOs = true;
      this.status = async () => ({ processes: game.processes, windows: game.windows });
      this.spawn = (exe, args) => { const c = new EventEmitter(); c.pid = 0; c.unref = () => {}; game.spawned.push({ exe, args }); game.child = c; setImmediate(() => { game.processes = 1; if (game.opens !== false) game.windows = 1; c.emit('spawn'); }); return c; };
      this.makeFeed = (cb) => ({ start() { this.t = setInterval(() => cb({ processes: game.processes, windows: game.windows }), 150); return this; }, stop() { clearInterval(this.t); } });
    }
  }
  L.Launcher = Fake;
  const quitGame = async () => { game.processes = game.windows = 0; await until('launcher sees Roblox close', () => !launcher.running); };

  // Discord
  const { encode } = require('../src/discord');
  const discord = [];
  const pipe = process.platform === 'win32' ? '\\\\?\\pipe\\discord-ipc-9' : path.join(tmp, 'discord-ipc-9');
  const dsrv = nodeNet.createServer((s) => { let b = Buffer.alloc(0); s.on('error', () => {}); s.on('data', (d) => { b = Buffer.concat([b, d]); while (b.length >= 8 && b.length >= 8 + b.readInt32LE(4)) { const len = b.readInt32LE(4), op = b.readInt32LE(0); const j = JSON.parse(b.subarray(8, 8 + len)); b = b.subarray(8 + len); if (op === 0) s.write(encode(1, { evt: 'READY' })); else if (j.cmd) discord.push(j.args.activity || null); } }); });

  const opened = []; shell.openPath = async (p) => { opened.push(p); return ''; }; shell.openExternal = async (u) => { opened.push(u); };
  let pick = null; dialog.showOpenDialog = async () => (pick ? { canceled: false, filePaths: [pick] } : { canceled: true, filePaths: [] });
  let quits = 0; app.quit = () => { quits++; };
  app.requestSingleInstanceLock = () => true;

  const problems = [];
  app.on('browser-window-created', (_e, w) => w.webContents.on('console-message', (e) => { const lv = e.level, msg = e.message; if (lv === 'error' || lv === 3) problems.push(msg); }));
  require('../main.js');

  const mainWin = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !w.webContents.getURL().includes('mode=boot'));
  const bootWin = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes('mode=boot'));
  let w = await until('main window', mainWin);
  const js = (code) => w.webContents.executeJavaScript(`(async()=>{${code}})()`, true);
  const $ = (sel, prop = 'textContent') => js(`const e=document.querySelector(${JSON.stringify(sel)}); return e && e[${JSON.stringify(prop)}]`);
  const click = (sel) => js(`const e=document.querySelector(${JSON.stringify(sel)}); if(!e) throw new Error('no element ${sel.replace(/['"]/g, '')}'); e.click()`);
  const type = (sel, v, ev = 'input') => js(`const e=document.querySelector(${JSON.stringify(sel)}); e.value=${JSON.stringify(v)}; e.dispatchEvent(new Event(${JSON.stringify(ev)},{bubbles:true}))`);
  const label = () => $('#play .play-label');
  const lastArgs = () => game.spawned[game.spawned.length - 1].args;
  const shots = process.env.SHOTS; if (shots) fs.mkdirSync(shots, { recursive: true });
  const shot = async (name) => { if (shots) fs.writeFileSync(path.join(shots, name + '.png'), (await w.webContents.capturePage()).toPNG()); };

  await until('interface ready', async () => (await $('#rbx-version')) === 'Roblox 0.751.0.1');
  await until('intro ends', () => js(`return !document.body.classList.contains('intro')`), 12000);
  await wait(1800); await shot('home');
  ok('opens, plays the intro and shows the installed Roblox version');

  for (const p of ['engine', 'mods', 'settings', 'log', 'home']) { await click(`.nav[data-page=${p}]`); assert.ok(await js(`return document.querySelector('#page-${p}').classList.contains('active')`)); }
  ok('every page opens');

  // engine
  const flags = require('../src/flags');
  await click('.nav[data-page=engine]');
  for (const [key, p] of Object.entries(flags.PRESETS)) {
    await click(`[data-preset=${key}]`);
    await until(key + ' preset', async () => (await js(`return document.querySelector('#preset-list .on').dataset.preset`)) === key);
    assert.deepStrictEqual(flags.build(store.load().flags), flags.build(p.values), key);
  }
  await wait(300); await shot('engine');
  await click('[data-preset=stock]');
  for (const s of flags.SETTINGS) {
    if (s.range) { await js(`const r=document.querySelector('input[data-flag=${s.id}]'); r.value=12; r.dispatchEvent(new Event('change'))`); await until(s.id, () => store.load().flags[s.id] === 12); continue; }
    for (const [v] of s.options.slice(1)) { await click(`.seg[data-flag=${s.id}] [data-v="${v}"]`); await until(`${s.id}=${v}`, () => store.load().flags[s.id] === v); }
  }
  await type('#custom-flags', '{oops'); await until('bad JSON is flagged', () => js(`return document.querySelector('#custom-flags').classList.contains('bad')`));
  await type('#custom-flags', '{"FIntDebugForceMSAASamples": 4, "FFlagNope": true}'); await until('off-list flag is flagged', async () => /1 flag that isn't/.test(await $('#custom-note')));
  await click('[data-preset=balanced]'); await until('balanced', () => store.load().preset === 'balanced');
  ok(`all ${Object.keys(flags.PRESETS).length} presets, all ${flags.SETTINGS.length} engine settings and custom flags`);

  // gallery
  const packs = require('../src/packs');
  await click('.nav[data-page=mods]');
  await until('gallery', () => js(`return document.querySelectorAll('[data-pack]').length === ${packs.PACKS.length}`));
  for (const p of packs.PACKS) {
    await click(`[data-pack="${p.id}"]`); await until(p.id + ' on', () => js(`const e=document.querySelector('[data-pack="${p.id}"]'); return e && e.classList.contains('on')`));
    if (p.group) assert.strictEqual(packs.active(store.load().packs).filter((x) => x.group === p.group).length, 1, p.group);
    const d = packs.previewData(path.join(__dirname, '..', 'resources'), p.id);
    if (['cursor', 'spinner', 'sky'].includes(p.preview)) assert.ok(d.image, p.id + ' preview');
    if (p.sample) assert.ok(d.audio, p.id + ' sample');
    if (p.font) assert.ok(d.font, p.id + ' font');
  }
  await until('previews drawn', () => js(`return [...document.querySelectorAll('[data-pv]')].every(e=>e.style.backgroundImage) && [...document.querySelectorAll('[data-font]')].every(e=>e.style.fontFamily)`));
  for (const p of packs.PACKS.filter((x) => x.sample)) assert.ok(await js(`const d=await window.flower.packs.preview('${p.id}'); const a=new Audio(d.audio); return new Promise(r=>{a.oncanplaythrough=()=>r(a.duration>0.05); a.onerror=()=>r(false); a.load()})`), p.id + ' plays');
  ok(`all ${packs.PACKS.length} gallery mods switch on, one per kind, with working previews and sounds`);

  // bring your own
  const { execFileSync } = require('child_process');
  const zip = path.join(tmp, 'Old Studs.zip');
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', `import zipfile,sys
z=zipfile.ZipFile(sys.argv[1],'w')
z.writestr('Pack/PlatformContent/pc/textures/studs.dds','my-studs'); z.writestr('Pack/PlatformContent/pc/textures/grass/diffuse.dds','grass'); z.close()`, zip]);
  pick = null; await click('#import-zip'); await wait(300); assert.strictEqual(packs.userPacks().length, 0, 'cancel does nothing');
  pick = zip; await click('#import-zip'); await until('zip pack', () => packs.userPacks().length === 1);
  await until('zip pack on', () => packs.active(store.load().packs).some((p) => p.imported));
  assert.match(packs.userPacks()[0].desc, /1 of 2 exist in your Roblox/);
  const jpg = path.join(tmp, 'Beach.jpg');
  const W = 1024, H = 512, bmp = Buffer.alloc(W * H * 4); for (let i = 0; i < W * H; i++) { bmp[i * 4] = 200; bmp[i * 4 + 1] = i % W / 4; bmp[i * 4 + 2] = 40; bmp[i * 4 + 3] = 255; }
  fs.writeFileSync(jpg, nativeImage.createFromBitmap(bmp, { width: W, height: H }).toJPEG(90));
  pick = jpg; await click('#import-pano'); const sky = await until('photo sky', () => packs.userPacks().find((p) => p.group === 'sky'), 20000);
  await until('photo sky on', () => store.load().packs[sky.id]);
  const cur = path.join(tmp, 'cur.png'); fs.writeFileSync(cur, white);
  pick = cur; await click('#cursor-pick'); await until('own cursor', () => store.load().cursor && !packs.active(store.load().packs).some((p) => p.group === 'cursor'));
  const font = path.join(tmp, 'My Font.ttf'); fs.copyFileSync(path.join(__dirname, '..', 'resources', 'packs', 'font-inter', 'fonts', 'Regular.ttf'), font);
  pick = font; await click('#font-pick'); await until('own font', async () => (await $('#font-name', 'value')) === 'My Font.ttf');
  await click('#mods-open'); await until('mods folder', () => opened.some((p) => /Modifications$/.test(p)));
  await wait(400); await shot('mods');
  ok('imports a zip (and says what still exists in Roblox), a 360° photo, a cursor and a font');

  // play
  await click('.nav[data-page=home]');
  await type('#game-input', 'nonsense'); await click('#play'); await wait(200); assert.strictEqual(game.spawned.length, 0); assert.ok(await js(`return document.querySelector('#game-field').classList.contains('bad')`));
  await type('#game-input', 'https://www.roblox.com/games/606849621/x?privateServerLinkCode=77'); await until('private server preview', async () => /Test Game/.test(await $('#game-preview')) && /Private server/.test(await $('#game-preview')));
  await shot('link');
  await click('#play'); await until('playing', async () => (await label()) === 'Playing');
  assert.deepStrictEqual(lastArgs(), ['roblox://experiences/start?placeId=606849621&linkCode=77']);
  assert.strictEqual(JSON.parse(read('ClientSettings/ClientAppSettings.json')).FIntDebugForceMSAASamples, '4', 'custom flags win');
  assert.strictEqual(read('PlatformContent/pc/textures/studs.dds').toString(), 'my-studs');
  assert.strictEqual(read('PlatformContent/pc/textures/sky/sky512_up.tex').toString('latin1', 0, 4), 'DDS ');
  assert.strictEqual(read('content/sounds/oof.ogg').toString('latin1', 0, 4), 'OggS'); assert.strictEqual(read('content/sounds/ouch.ogg').toString('latin1', 0, 4), 'OggS');
  assert.ok(PNG.sync.read(read('ExtraContent/textures/ui/ImageSet/LuaApp/img_set_1x_1.png')).data[1] < 255, 'big icon sheets are tinted');
  assert.match(read('content/fonts/families/Arimo.json').toString(), /FlowerFont/); assert.doesNotMatch(read('content/fonts/families/NotoSansCJKFallback.json').toString(), /FlowerFont/);
  ok('Play starts the private server with engine settings, sky, sounds, tint, font and textures in place');

  // while playing: log, Discord opened late, recent
  const rlog = (name, text) => fs.appendFileSync(path.join(process.env.FLOWER_ROBLOX_LOGS, name), text);
  const join = (id) => `x [FLog::Output] ! Joining game 'a1b2c3d4-0000-1111-2222-333344445555' place ${id} at 128.116.1.2\n`;
  rlog('0.751_A_Player_1_last.log', join(606849621));
  await until('recent', () => js(`return document.querySelectorAll('.rc').length === 1`));
  await until('status names the game', async () => /Playing Test Game/.test(await $('#status-text')));
  await new Promise((r) => dsrv.listen(pipe, r));
  await click('.nav[data-page=mods]'); await type('#discordAppId', ' 1312345678901234567 ', 'change');
  await until('Discord shows the game', () => discord.some((a) => a && a.details === 'Test Game'), 12000);
  ok('follows the game, fills Recent, and Discord works even when opened or set up mid-game');

  // second game while open
  await click('.nav[data-page=home]'); await wait(1100);
  const studs = fs.statSync(path.join(ver, 'PlatformContent/pc/textures/studs.dds')).mtimeMs;
  await type('#game-input', '1818'); await until('join button', async () => (await label()) === 'Join'); await click('#play');
  await until('second start', () => game.spawned.length === 2); await until('not stuck on Launching', async () => (await label()) === 'Playing');
  assert.strictEqual(fs.statSync(path.join(ver, 'PlatformContent/pc/textures/studs.dds')).mtimeMs, studs, 'files of an open game are left alone');
  rlog('0.751_B_Player_2_last.log', join(1818));
  await until('follows the new log', () => js(`return document.querySelectorAll('.rc').length === 2`), 12000);
  ok('joins a second game while Roblox is open, without getting stuck or touching its files');

  await quitGame(); await until('ready again', async () => (await label()) === 'Play' && (await $('#status-text')) === 'Ready');
  await until('Discord cleared', () => discord[discord.length - 1] === null);
  ok('notices Roblox closing and clears Discord');

  game.opens = false; await click('#play'); await until('running', () => launcher.running); game.processes = 0; game.child.emit('exit', 3221226505);
  await until('crash message', async () => /closed right after starting \(0xc0000409\)/.test(await $('#toasts'))); game.opens = true;
  await until('usable after crash', async () => (await label()) === 'Play');
  ok('tells you when Roblox dies on startup');

  // everything off → Roblox untouched
  await click('.nav[data-page=mods]');
  for (const p of packs.userPacks()) { await js(`document.querySelector('[data-remove-pack="${p.id}"]').click()`); await until('removed ' + p.name, () => !packs.byId(p.id)); await wait(150); }
  await click('#cursor-clear'); await click('#font-clear'); await until('own files cleared', () => !store.load().cursor && !store.load().font);
  for (const p of packs.active(store.load().packs)) { await click(`[data-pack="${p.id}"]`); await until(p.id + ' off', () => !store.load().packs[p.id]); await wait(120); }
  await click('.nav[data-page=home]'); await type('#game-input', ''); await click('#play'); await until('playing', () => launcher.running); await until('idle ui', async () => (await label()) === 'Playing');
  assert.deepStrictEqual(lastArgs(), []);
  assert.strictEqual(read('content/sounds/oof.ogg').toString(), 'orig-oof'); assert.strictEqual(read('PlatformContent/pc/textures/sky/sky512_bk.tex').toString(), 'orig-sky');
  assert.strictEqual(read('PlatformContent/pc/textures/studs.dds').toString(), 'orig-studs'); assert.ok(read('content/textures/ui/TopBar/a.png').equals(white));
  assert.ok(!fs.existsSync(path.join(ver, 'PlatformContent/pc/textures/grass/diffuse.dds')) && !fs.existsSync(path.join(ver, 'content/sounds/uuhhh.mp3')));
  assert.doesNotMatch(read('content/fonts/families/Arimo.json').toString(), /FlowerFont/);
  await quitGame();
  ok('switching everything off puts every original Roblox file back');

  // bundle + shuffle
  await click('.nav[data-page=mods]'); await click('#bundle-btn'); await until('Flower look', async () => /Applied/.test(await $('#bundle-btn'))); await click('#bundle-btn'); await until('Flower look off', async () => (await $('#bundle-btn')) === 'Apply');
  await click('#sky-shuffle'); await until('shuffle', () => store.load().skyShuffle); await click('#sky-shuffle');
  // settings
  await click('.nav[data-page=settings]');
  await type('#username', 'Builderman'); await click('#username-save'); await until('account chip', async () => /Builderman/.test(await $('#account')));
  for (const id of ['closeOnLaunch', 'registerProtocol']) { const v = store.load()[id]; await click('#' + id); await until(id, () => store.load()[id] === !v); await click('#' + id); await until(id, () => store.load()[id] === v); }
  const themes = await js(`return [...document.querySelectorAll('[data-theme]')].map(b=>b.dataset.theme)`);
  for (const t of themes) { await click(`[data-theme="${t}"]`); await until('theme ' + t, () => store.load().bloomTheme === t); }
  await click('#install-open'); await wait(500); await shot('settings');
  await click('.nav[data-page=log]'); let copied = ''; const wt = clipboard.writeText; clipboard.writeText = (t) => { copied = t; return wt.call(clipboard, t); }; await click('#copy-log'); await until('log copied', () => /Engine settings/.test(copied)); await shot('log');
  ok('Flower look, sky shuffle, username, switches, bloom themes and Copy log');

  // website links
  const link = (id) => `roblox-player:1+launchmode:play+gameinfo:SECRET+placelauncherurl:https%3A%2F%2Fx%3FplaceId%3D${id}`;
  app.emit('second-instance', {}, ['x', link(1)]); await until('link with the launcher open', () => /placeId%3D1$/.test((lastArgs()[0] || ''))); await until('running', () => launcher.running);
  await until('ui settles', async () => (await label()) === 'Playing'); await quitGame();
  w.close(); await until('window closed', () => !mainWin());
  const before = game.spawned.length;
  app.emit('second-instance', {}, ['x', link(2)]); const b = await until('small window', bootWin);
  await until('starts', () => game.spawned.length === before + 1); if (shots) { await wait(1500); if (!b.isDestroyed()) fs.writeFileSync(path.join(shots, 'boot.png'), (await b.webContents.capturePage()).toPNG()); }
  await until('small window goes away', () => !bootWin()); assert.ok(launcher.running);
  app.emit('second-instance', {}, ['x', link(3)]); await until('SECOND website game with no window open', () => game.spawned.length === before + 2 && /placeId%3D3$/.test(lastArgs()[0]));
  await until('small window goes away', () => !bootWin()); assert.strictEqual(quits, 0, 'stays alive for the game');
  app.emit('second-instance', {}, ['x']); w = await until('reopens', mainWin); await until('shows the running game', async () => (await label()) === 'Playing');
  assert.ok(!fs.readFileSync(path.join(process.env.FLOWER_ROBLOX_HOME, 'flower.log'), 'utf8').includes('SECRET'), 'join tickets never reach the log');
  w.close(); await until('closed', () => !mainWin()); game.processes = game.windows = 0; await until('quits when the game ends', () => quits > 0);
  ok('website Play links work with the launcher open, closed, and again behind a running game; then Flower quits');

  // offline
  cdn.close(); cdn.closeAllConnections();
  assert.deepStrictEqual(problems.filter((p) => !/Autofill|DevTools|Electron Security/.test(p)), [], 'no errors in the interface');
  ok('no errors in the interface console');
  console.log(`\nall ${n} app checks passed`);
  dsrv.close();
  app.exit(0);
})().catch((e) => { console.error('\n✗ ' + (e.stack || e)); app.exit(1); });
