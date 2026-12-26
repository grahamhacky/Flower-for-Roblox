'use strict';
const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const fsx = require('./fsx');

const DEFAULTS = {
  bloomTheme: 'auto',
  username: '',            // Roblox username shown on the home screen (public profile only)
  userId: 0,
  discordPresence: true,
  discordAppId: '',
  registerProtocol: true,  // make Flower the handler for roblox:// and roblox-player:
  closeOnLaunch: false,
  preset: 'stock',
  flags: {},               // engine setting values keyed by setting id (see flags.js)
  customFlags: '',         // raw JSON the user typed on the Engine page
  packs: {},               // gallery packs that are on, keyed by pack id (see packs.js)
  skyShuffle: false,       // pick a random sky every launch
  cursor: '',              // absolute path to your own cursor PNG | ''
  font: '',                // absolute path to a .ttf/.otf | ''
  recent: [],              // [{ placeId, universeId, name, creator, icon, at }]
};

function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return fallback; }
  try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : fallback; } catch {
    try { fs.writeFileSync(file + '.broken', text); } catch { /* ignore */ } // keep it, don't silently lose settings
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fsx.rename(tmp, file);
}

function load() {
  const s = { ...DEFAULTS, ...readJson(paths.settings(), {}) };
  s.flags = { ...(s.flags || {}) };
  if (!Array.isArray(s.recent)) s.recent = [];
  s.packs = { ...(s.packs || {}) };
  if (s.cursor === 'flower') { s.cursor = ''; s.packs['cursor-flower'] = true; } // from 1.0's cursor switch
  return s;
}

function save(patch) {
  const next = { ...load(), ...patch };
  writeJson(paths.settings(), next);
  return next;
}

/** Install state: which Roblox version is on disk, and which mod files are overlaid on it. */
const state = {
  load: () => readJson(paths.state(), { version: '', installedAt: 0, overlaid: [] }),
  save: (patch) => { const next = { ...state.load(), ...patch }; writeJson(paths.state(), next); return next; },
};

module.exports = { load, save, state, readJson, writeJson, DEFAULTS };
