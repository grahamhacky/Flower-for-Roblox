'use strict';
/*
 * Installs and updates the Roblox Player straight from Roblox's own deployment CDN —
 * the same files the official installer downloads, just fetched and laid out by Flower.
 *
 *   1. ask clientsettings which build is live         → "version-abc123…"
 *   2. read that build's rbxPkgManifest.txt           → list of zips + md5s
 *   3. download each zip (md5-checked), extract it into the folder Roblox expects
 *   4. write AppSettings.xml, then drop older versions
 */
const fs = require('fs');
const path = require('path');
const { extract } = require('./unzip');
const net = require('./net');
const paths = require('./paths');
const store = require('./store');
const fsx = require('./fsx');

const CLIENT_SETTINGS = process.env.FLOWER_ROBLOX_CLIENTSETTINGS || 'https://clientsettingscdn.roblox.com';
const MIRRORS = process.env.FLOWER_ROBLOX_CDN
  ? [process.env.FLOWER_ROBLOX_CDN]
  : ['https://setup.rbxcdn.com', 'https://setup-aws.rbxcdn.com', 'https://setup-ak.rbxcdn.com', 'https://roblox-setup.cachefly.net', 'https://s3.amazonaws.com/setup.roblox.com'];

const EXE = 'RobloxPlayerBeta.exe';
const DAY = 24 * 3600e3;

/** Where each package unpacks to, relative to the version folder (matches the official layout). */
const PACKAGE_DIRS = {
  'RobloxApp.zip': '',
  'Libraries.zip': '',
  'redist.zip': '',
  'WebView2.zip': '',
  'shaders.zip': 'shaders/',
  'ssl.zip': 'ssl/',
  'WebView2RuntimeInstaller.zip': 'WebView2RuntimeInstaller/',
  'content-avatar.zip': 'content/avatar/',
  'content-configs.zip': 'content/configs/',
  'content-fonts.zip': 'content/fonts/',
  'content-sky.zip': 'content/sky/',
  'content-sounds.zip': 'content/sounds/',
  'content-textures2.zip': 'content/textures/',
  'content-models.zip': 'content/models/',
  'content-textures3.zip': 'PlatformContent/pc/textures/',
  'content-terrain.zip': 'PlatformContent/pc/terrain/',
  'content-platform-fonts.zip': 'PlatformContent/pc/fonts/',
  'content-platform-dictionaries.zip': 'PlatformContent/pc/shared_compression_dictionaries/',
  'extracontent-luapackages.zip': 'ExtraContent/LuaPackages/',
  'extracontent-translations.zip': 'ExtraContent/translations/',
  'extracontent-models.zip': 'ExtraContent/models/',
  'extracontent-textures.zip': 'ExtraContent/textures/',
  'extracontent-places.zip': 'ExtraContent/places/',
};

/** Best guess for a package Roblox adds later, so a new zip doesn't break installs. */
function dirFor(name) {
  if (name in PACKAGE_DIRS) return PACKAGE_DIRS[name];
  const m = /^(content|extracontent)-([a-z0-9-]+)\.zip$/i.exec(name);
  if (m) return (m[1].toLowerCase() === 'content' ? 'content/' : 'ExtraContent/') + m[2] + '/';
  return '';
}

const APP_SETTINGS = `<?xml version="1.0" encoding="UTF-8"?>
<Settings>
	<ContentFolder>content</ContentFolder>
	<BaseUrl>http://www.roblox.com</BaseUrl>
</Settings>
`;

/** Reads the build's package list from the first mirror that has it; returns { base, text }. */
async function fetchManifest(guid) {
  let lastErr;
  for (const base of MIRRORS) {
    try {
      const res = await net.request(`${base}/${guid}-rbxPkgManifest.txt`, { timeout: 10000 }, 1);
      if (res.ok) return { base, text: await res.text() };
      lastErr = new Error(`${new URL(base).host} → ${res.status}`);
    } catch (e) { lastErr = e; }
  }
  throw new Error(`No Roblox mirror had ${guid}: ${lastErr && lastErr.message}`);
}

/** The live Windows Player build, e.g. { version: '0.700.0.7000877', guid: 'version-…' }. */
async function latest() {
  const j = await net.getJson(`${CLIENT_SETTINGS}/v2/client-version/WindowsPlayer`);
  if (!j || !/^version-[0-9a-f]+$/i.test(j.clientVersionUpload || '')) throw new Error('Roblox returned an unexpected version response.');
  return { version: j.version, guid: j.clientVersionUpload };
}

/** rbxPkgManifest.txt: "v0" then repeating groups of name / md5 / packed size / unpacked size. */
function parseManifest(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines[0] !== 'v0') throw new Error('Unknown package manifest format: ' + lines[0]);
  const out = [];
  for (let i = 1; i + 3 < lines.length; i += 4) {
    const [name, md5, packed, size] = lines.slice(i, i + 4);
    if (!/\.zip$/i.test(name)) continue; // RobloxPlayerLauncher.exe and friends aren't needed
    out.push({ name, md5: md5.toLowerCase(), packed: Number(packed), size: Number(size) });
  }
  return out;
}

const versionDir = (guid) => path.join(paths.versions(), guid);

function isInstalled(guid) {
  return !!guid && fs.existsSync(path.join(versionDir(guid), EXE)) && store.state.load().version === guid;
}

/**
 * Makes sure the newest Roblox is installed. Returns { guid, dir, updated }.
 * onProgress({ pct, text }) is called throughout.
 */
async function ensure(onProgress = () => {}, log = () => {}, { preferInstalled = false, inUse = false } = {}) {
  const st = store.state.load();
  const have = st.version;
  const keep = (why) => { log(why); return { guid: have, dir: versionDir(have), updated: false }; };
  if (isInstalled(have)) {
    // Updating replaces the folder Roblox is running from, so never do it under an open game.
    if (inUse) return keep(`Roblox is open, using ${have}. Updates wait until it's closed.`);
    if (preferInstalled && Date.now() - (st.checkedAt || 0) < DAY) return keep(`Using installed Roblox ${have} (update check skipped).`);
  }
  onProgress({ pct: 0.02, text: 'Checking Roblox version' });
  let live;
  try {
    live = await latest();
    store.state.save({ checkedAt: Date.now() });
  } catch (e) {
    if (isInstalled(have)) return keep(`[warn] Could not reach Roblox (${e.message}). Launching the installed ${have}.`);
    throw new Error(`Could not reach Roblox to install it: ${e.message}`);
  }
  if (isInstalled(live.guid)) return { guid: live.guid, dir: versionDir(live.guid), updated: false };

  log(`Installing Roblox ${live.version} (${live.guid})`);
  onProgress({ pct: 0.04, text: 'Reading package list' });
  const { base, text } = await fetchManifest(live.guid);
  const pkgs = parseManifest(text);
  if (!pkgs.some((p) => p.name === 'RobloxApp.zip')) throw new Error('Roblox package list has no RobloxApp.zip.');

  const total = pkgs.reduce((a, p) => a + p.packed, 0) || 1;
  let got = 0;
  const report = (text) => onProgress({ pct: 0.05 + 0.8 * Math.min(1, got / total), text });
  const dl = paths.downloads();
  fs.mkdirSync(dl, { recursive: true });

  // download, four at a time
  const queue = [...pkgs];
  const files = {};
  const worker = async () => {
    while (queue.length) {
      const p = queue.shift();
      files[p.name] = await net.download([base, ...MIRRORS.filter((m) => m !== base)].map((m) => `${m}/${live.guid}-${p.name}`), path.join(dl, p.md5), {
        md5: p.md5,
        onBytes: (n) => { got += n; report(`Downloading Roblox · ${fmtMb(got)} of ${fmtMb(total)}`); },
      });
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  // extract into a staging folder, then swap it in so a failed install never leaves a broken build
  const dir = versionDir(live.guid);
  const staging = dir + '.staging';
  fsx.rmrf(staging);
  fs.mkdirSync(staging, { recursive: true });
  for (let i = 0; i < pkgs.length; i++) {
    const p = pkgs[i];
    const sub = dirFor(p.name);
    if (!(p.name in PACKAGE_DIRS)) log(`[warn] New package ${p.name} → ${sub || '(root)'}`);
    onProgress({ pct: 0.86 + 0.12 * (i / pkgs.length), text: `Unpacking ${p.name}` });
    const target = path.join(staging, sub);
    fs.mkdirSync(target, { recursive: true });
    await extract(files[p.name], target);
  }
  fs.writeFileSync(path.join(staging, 'AppSettings.xml'), APP_SETTINGS);
  if (!fs.existsSync(path.join(staging, EXE))) throw new Error(`${EXE} missing after unpacking — Roblox may have changed its packages.`);

  fsx.rmrf(dir);
  fsx.rename(staging, dir, 12); // antivirus often holds a freshly unpacked folder for a second
  store.state.save({ version: live.guid, robloxVersion: live.version, installedAt: Date.now(), overlaid: [], added: [] });

  // tidy up: old versions and the download cache
  for (const name of safeList(paths.versions())) {
    if (name === live.guid) continue;
    try { fsx.rmrf(path.join(paths.versions(), name)); }
    catch { log(`[warn] ${name} is still in use; it'll be removed next update.`); }
  }
  try { fs.rmSync(dl, { recursive: true, force: true }); } catch { /* ignore */ }
  onProgress({ pct: 0.99, text: 'Roblox installed' });
  log(`Roblox ${live.version} installed.`);
  return { guid: live.guid, dir, updated: true };
}

/** Forces a clean reinstall on the next launch. */
function reset() {
  store.state.save({ version: '', overlaid: [], added: [] });
  fsx.rmrf(paths.versions());
}

const safeList = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const fmtMb = (b) => (b / 1048576).toFixed(b > 100 * 1048576 ? 0 : 1) + ' MB';

module.exports = { ensure, latest, parseManifest, dirFor, versionDir, isInstalled, reset, EXE, PACKAGE_DIRS };
