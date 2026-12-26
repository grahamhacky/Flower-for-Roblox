'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage, clipboard } = require('electron');
const store = require('./src/store');
const paths = require('./src/paths');
const deploy = require('./src/deploy');
const flags = require('./src/flags');
const mods = require('./src/mods');
const packs = require('./src/packs');
const importer = require('./src/importer');
const api = require('./src/roblox-api');
const { Launcher, robloxStatus } = require('./src/launch');
const { Presence } = require('./src/discord');
const protocol = require('./src/protocol');
let autoUpdater = null;
try { autoUpdater = require('electron-updater').autoUpdater; } catch { /* dev without the dep */ }

const { SCHEMES } = protocol;
const RES = app.isPackaged ? process.resourcesPath : path.join(__dirname, 'resources');

let win = null;      // main launcher window
let bootWin = null;  // small window used when a game link launches Flower
let pendingTarget = null;

const logLines = [];
function log(line) {
  const l = String(line);
  logLines.push(l);
  if (logLines.length > 2000) logLines.shift();
  broadcast('log', l);
  console.log('[flower]', l);
  try { // also kept on disk, so a problem can still be looked at after Flower was closed
    const file = path.join(paths.root(), 'flower.log');
    if (logLines.length === 1) {
      fs.mkdirSync(paths.root(), { recursive: true });
      if (fs.existsSync(file) && fs.statSync(file).size > 1e6) fs.rmSync(file);
    }
    fs.appendFileSync(file, `${new Date().toISOString()} ${l}\n`);
  } catch { /* logging must never break anything */ }
}
process.on('uncaughtException', (e) => log('[error] ' + ((e && e.stack) || e)));
process.on('unhandledRejection', (e) => log('[error] ' + ((e && e.stack) || e)));

function broadcast(channel, payload) {
  for (const w of [win, bootWin]) if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
}

/* ---------------- single instance + protocol ---------------- */
const uriFrom = (argv) => argv.find((a) => SCHEMES.some((s) => a.toLowerCase().startsWith(s + ':')));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const uri = uriFrom(argv);
    if (uri) { openLink(uri); return; }
    showMain();
  });
}

const protoArgs = () => (process.defaultApp ? [path.resolve(process.argv[1] || '.')] : []);
function registerProtocols(on) {
  if (process.platform !== 'win32') return;
  try {
    if (on) {
      protocol.remember(process.execPath);
      for (const s of SCHEMES) app.setAsDefaultProtocolClient(s, process.execPath, protoArgs());
    } else {
      for (const s of SCHEMES) app.removeAsDefaultProtocolClient(s, process.execPath, protoArgs());
      protocol.restore();
    }
  } catch (e) { log('[warn] Roblox links: ' + e.message); }
}
const protocolStatus = () => ({ registered: SCHEMES.every((s) => app.isDefaultProtocolClient(s, process.execPath, protoArgs())) });

/* ---------------- windows ---------------- */
const common = {
  frame: false,
  backgroundColor: '#0b090c',
  show: false,
  ...(app.isPackaged ? {} : { icon: path.join(__dirname, 'build', 'icon.png') }), // packaged: the exe's own icon
  webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
};

function guard(w) {
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e) => e.preventDefault());
}

function showMain() {
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return win; }
  win = new BrowserWindow({ ...common, width: 1120, height: 700, minWidth: 940, minHeight: 600, title: 'Flower Roblox' });
  guard(win);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { win.show(); setTimeout(initUpdater, 2500); });
  win.on('maximize', () => win.webContents.send('window:maximized', true));
  win.on('unmaximize', () => win.webContents.send('window:maximized', false));
  win.on('closed', () => { win = null; maybeQuit(); });
  if (bootWin && !bootWin.isDestroyed()) bootWin.close();
  return win;
}

function showBoot(target) {
  pendingTarget = target;
  if (bootWin && !bootWin.isDestroyed()) bootWin.destroy();
  const w = bootWin = new BrowserWindow({ ...common, width: 460, height: 360, resizable: false, maximizable: false, title: 'Flower Roblox' });
  guard(w);
  w.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { mode: 'boot' } });
  w.once('ready-to-show', () => w.show());
  w.on('closed', () => { if (bootWin === w) bootWin = null; maybeQuit(); });
  return w;
}

/** Quit once nothing is visible and Roblox isn't running (presence needs us alive while it is). */
function maybeQuit() {
  setTimeout(() => {
    const visible = [win, bootWin].some((w) => w && !w.isDestroyed());
    if (!visible && !launcher.running && !launcher.busy) app.quit();
  }, 300);
}

/* ---------------- launching ---------------- */
const launcher = new Launcher({ resourcesDir: RES, log });
const presence = new Presence(log);

launcher.on('progress', (p) => broadcast('launch:progress', p));
launcher.on('recent', () => broadcast('recent:changed'));
const takeMissedError = () => { const m = missedError; missedError = ''; return m; };
let missedError = ''; // a crash nobody saw because no window was open
launcher.on('crashed', (m) => {
  if (win && !win.isDestroyed()) { broadcast('launch:error', m); return; }
  missedError = m;
  showMain();
});
launcher.on('game', (g) => { broadcast('launch:game', g); syncPresence(); });

/** Makes Discord match what's happening now. Also run on a timer, so it doesn't matter which was opened first. */
async function syncPresence() {
  const s = store.load();
  if (!launcher.running || !s.discordPresence || !s.discordAppId) {
    if (presence.ready) presence.clear();
    presence.close();
    return;
  }
  if (!(await presence.connect(s.discordAppId)) || !launcher.running) return;
  const g = launcher.current;
  const key = g ? `${g.placeId}|${g.name}|${g.icon}` : 'idle';
  if (presence.shown === key) return;
  presence.shown = key;
  if (g) presence.playing(g, g.since); else presence.idle(launcher.since);
}
let presenceTimer = null;

launcher.on('state', (st) => {
  broadcast('launch:state', st);
  clearInterval(presenceTimer);
  if (st === 'running') {
    presenceTimer = setInterval(syncPresence, 15000);
    const w = bootWin;
    setTimeout(() => { if (w && !w.isDestroyed()) w.close(); }, 2200);
    if (store.load().closeOnLaunch && win) setTimeout(() => { if (win && !win.isDestroyed()) win.close(); }, 1500);
  }
  syncPresence();
  if (st === 'closed') maybeQuit();
});

async function launchNow(target) {
  try { await launcher.launch(target); }
  catch (e) { log('[error] ' + e.message); broadcast('launch:error', e.message); }
}

/** A roblox:// link from the browser. Works whether Flower is closed, open, or running quietly behind a game. */
function openLink(uri) {
  if (launcher.busy) { // a double click on the website's Play button
    log('Already starting Roblox, ignored a second link.');
    const w = [win, bootWin].find((x) => x && !x.isDestroyed());
    if (w) w.show();
    return;
  }
  if (win && !win.isDestroyed()) { broadcast('launch:external', { link: true }); launchNow(uri); } else showBoot(uri);
}

/* ---------------- IPC ---------------- */
const handle = (channel, fn) => ipcMain.handle(channel, async (_e, ...args) => {
  try { return { ok: true, data: await fn(...args) }; } catch (e) { log(`[error] ${channel}: ${e.message}`); return { ok: false, error: e.message }; }
});
const senderWin = (e) => BrowserWindow.fromWebContents(e.sender);

ipcMain.on('window', (e, action) => {
  const w = senderWin(e);
  if (!w) return;
  if (action === 'minimize') w.minimize();
  if (action === 'maximize') (w.isMaximized() ? w.unmaximize() : w.maximize());
  if (action === 'close') w.close();
});

handle('app:info', () => ({ error: takeMissedError(), version: app.getVersion(), platform: process.platform, log: logLines.slice(-400), running: launcher.running, busy: launcher.busy, current: launcher.current }));
handle('app:copy', (text) => { clipboard.writeText(String(text)); return true; });
handle('settings:get', () => store.load());
handle('settings:set', (patch) => {
  const allowed = ['bloomTheme', 'discordPresence', 'discordAppId', 'closeOnLaunch', 'preset', 'flags', 'customFlags', 'registerProtocol', 'skyShuffle'];
  const clean = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => allowed.includes(k)));
  if ('discordAppId' in clean) clean.discordAppId = String(clean.discordAppId).replace(/\D/g, '').slice(0, 24);
  if ('registerProtocol' in clean) registerProtocols(!!clean.registerProtocol);
  const next = store.save(clean);
  if ('discordAppId' in clean || 'discordPresence' in clean) { presence.shown = ''; syncPresence(); }
  return next;
});

handle('flags:describe', () => flags.describe());
handle('flags:preview', (values, custom) => ({ flags: flags.build(values, custom), custom: flags.parseCustom(custom), preset: flags.matchPreset(values || {}) }));

handle('roblox:status', async () => {
  const st = store.state.load();
  return { installed: deploy.isInstalled(st.version) ? st.version : '', robloxVersion: st.robloxVersion || '', installedAt: st.installedAt || 0, dir: paths.root() };
});
handle('roblox:checkLatest', () => deploy.latest());
handle('roblox:reinstall', async () => {
  if (launcher.running || (await robloxStatus()).processes > 0) throw new Error('Close Roblox first (check Task Manager for RobloxPlayerBeta).');
  deploy.reset();
  return true;
});
handle('roblox:openFolder', () => { fs.mkdirSync(paths.root(), { recursive: true }); return shell.openPath(paths.root()); });
handle('roblox:user', async (username) => {
  if (!username) return store.save({ username: '', userId: 0 });
  const u = await api.user(username);
  store.save({ username: u.name, userId: u.id });
  return u;
});
handle('roblox:me', async () => {
  const s = store.load();
  if (!s.userId) return null;
  return { id: s.userId, name: s.username, headshot: await api.headshot(s.userId).catch(() => '') };
});
handle('roblox:game', (input) => {
  const id = api.parsePlace(input);
  if (!id) throw new Error('Paste a Roblox game link or a place ID.');
  return api.game(id);
});
handle('recent:get', () => store.load().recent);
handle('recent:remove', (placeId) => store.save({ recent: store.load().recent.filter((r) => r.placeId !== placeId) }).recent);

handle('launch', (target) => launcher.launch(target || null));
handle('launch:recheck', () => launcher.recheck());
handle('boot:ready', () => {
  const target = pendingTarget;
  pendingTarget = null;
  launchNow(target);
  return { link: !!target };
});
handle('boot:openMain', () => { showMain(); return true; });

handle('mods:status', () => {
  const s = store.load();
  return { userFiles: mods.userMods(), folder: mods.ensureFolder(), cursor: s.cursor, font: s.font ? (s.fontName || path.basename(s.font)) : '' };
});
handle('mods:openFolder', () => shell.openPath(mods.ensureFolder()));
handle('packs:list', () => packs.describe(store.load().packs));
handle('packs:set', (id, on) => {
  const s = store.load();
  const next = packs.toggle(s.packs, id, !!on);
  const patch = { packs: next };
  const p = packs.byId(id);
  if (on && p.group === 'cursor') patch.cursor = '';   // a gallery cursor replaces your own
  if (on && p.group === 'font') patch.font = '';
  store.save(patch);
  return packs.describe(next);
});
handle('packs:bundle', (key, on) => {
  const s = store.load();
  let next = s.packs;
  if (on) next = packs.applyBundle(next, key);
  else for (const id of packs.BUNDLES[key].packs) next = packs.toggle(next, id, false);
  store.save({ packs: next, ...(on ? { cursor: '', font: '' } : {}) });
  return packs.describe(next);
});
handle('packs:preview', (id) => packs.previewData(RES, id));

/** Reads PNG or JPG through Electron into RGBA. */
function decodeImage(file) {
  const img = nativeImage.createFromPath(file);
  if (img.isEmpty()) return importer.decodePngFile(file);
  const { width, height } = img.getSize();
  const data = Buffer.from(img.toBitmap()); // BGRA
  for (let i = 0; i < data.length; i += 4) { const b = data[i]; data[i] = data[i + 2]; data[i + 2] = b; }
  return { width, height, data };
}
handle('packs:import', async (kind) => {
  const owner = BrowserWindow.getFocusedWindow() || win;
  if (kind === 'panorama') {
    const r = await dialog.showOpenDialog(owner, { title: 'Choose a 360° panorama', filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }], properties: ['openFile'] });
    if (r.canceled) return null;
    log(`Making a sky from ${path.basename(r.filePaths[0])}…`);
    const pack = importer.importPanorama(r.filePaths[0], { decodeFile: decodeImage });
    log(`Sky "${pack.name}" added.`);
    return pack;
  }
  const r = await dialog.showOpenDialog(owner, { title: 'Import a sky or texture pack', filters: [{ name: 'Zip', extensions: ['zip'] }], properties: ['openFile'] });
  if (r.canceled) return null;
  const st = store.state.load();
  const dir = deploy.isInstalled(st.version) ? deploy.versionDir(st.version) : null;
  const added = new Set(st.added || []);
  const inRoblox = dir && ((rel) => !added.has(rel) && fs.existsSync(path.join(dir, ...rel.split('/'))));
  const pack = await importer.importZip(r.filePaths[0], { decodeFile: decodeImage, inRoblox });
  log(`Imported "${pack.name}" (${pack.category}).`);
  return pack;
});
handle('packs:remove', (id) => {
  const s = store.load();
  importer.removePack(id);
  if (s.packs[id]) { const next = { ...s.packs }; delete next[id]; store.save({ packs: next }); }
  return packs.describe(store.load().packs);
});
handle('mods:cursor', async (choice) => {
  if (choice === 'pick') {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a cursor image', filters: [{ name: 'PNG image', extensions: ['png'] }], properties: ['openFile'] });
    if (r.canceled) return store.load().cursor;
    const dest = path.join(paths.generated(), 'cursor.png');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(r.filePaths[0], dest);
    const s = store.load();
    let next = s.packs;
    for (const p of packs.PACKS) if (p.group === 'cursor') next = packs.toggle(next, p.id, false);
    return store.save({ cursor: dest, packs: next }).cursor;
  }
  return store.save({ cursor: '' }).cursor;
});
handle('mods:font', async (choice) => {
  if (choice === 'pick') {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a font', filters: [{ name: 'Fonts', extensions: ['ttf', 'otf'] }], properties: ['openFile'] });
    if (r.canceled) return '';
    const ext = path.extname(r.filePaths[0]).toLowerCase();
    const dest = path.join(paths.generated(), 'font-source' + ext);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(r.filePaths[0], dest);
    let next = store.load().packs;
    for (const p of packs.PACKS) if (p.group === 'font') next = packs.toggle(next, p.id, false);
    store.save({ font: dest, fontName: path.basename(r.filePaths[0]), packs: next });
    return path.basename(r.filePaths[0]);
  }
  store.save({ font: '', fontName: '' });
  return '';
});
handle('mods:cursorPreview', () => {
  const s = store.load();
  const file = s.cursor;
  if (!file || !fs.existsSync(file)) return '';
  return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
});

handle('protocol:status', () => protocolStatus());

/* ---------------- auto-update ---------------- */
let updaterReady = false;
function initUpdater() {
  if (!autoUpdater || !app.isPackaged || updaterReady) return;
  updaterReady = true;
  autoUpdater.autoDownload = false;
  autoUpdater.on('update-available', (i) => broadcast('updater:available', { version: i.version }));
  autoUpdater.on('download-progress', (p) => broadcast('updater:progress', { percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => broadcast('updater:ready', { version: i.version }));
  autoUpdater.on('error', (e) => log('[warn] Updater: ' + (e && e.message)));
  autoUpdater.checkForUpdates().catch(() => {});
}
handle('updater:download', () => autoUpdater && autoUpdater.downloadUpdate());
handle('updater:install', () => {
  if (launcher.busy) throw new Error('Wait until Roblox has started.');
  return autoUpdater && autoUpdater.quitAndInstall();
});

/* ---------------- boot ---------------- */
app.whenReady().then(() => {
  const s = store.load();
  log(`Flower Roblox ${app.getVersion()}`);
  importer.migrate(log);
  const uri = uriFrom(process.argv);
  if (uri) openLink(uri); else showMain();
  if (s.registerProtocol) registerProtocols(true);
});

app.on('window-all-closed', () => maybeQuit());
app.on('before-quit', () => presence.close());
