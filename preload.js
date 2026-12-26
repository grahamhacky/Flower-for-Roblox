'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = async (channel, ...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const on = (channel, cb) => {
  const fn = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('flower', {
  window: {
    minimize: () => ipcRenderer.send('window', 'minimize'),
    maximize: () => ipcRenderer.send('window', 'maximize'),
    close: () => ipcRenderer.send('window', 'close'),
    onMaximized: (cb) => on('window:maximized', cb),
  },
  app: { info: () => call('app:info'), copy: (text) => call('app:copy', text) },
  settings: { get: () => call('settings:get'), set: (p) => call('settings:set', p) },
  flags: { describe: () => call('flags:describe'), preview: (v, c) => call('flags:preview', v, c) },
  roblox: {
    status: () => call('roblox:status'),
    checkLatest: () => call('roblox:checkLatest'),
    reinstall: () => call('roblox:reinstall'),
    openFolder: () => call('roblox:openFolder'),
    user: (name) => call('roblox:user', name),
    me: () => call('roblox:me'),
    game: (input) => call('roblox:game', input),
  },
  recent: { get: () => call('recent:get'), remove: (id) => call('recent:remove', id), onChange: (cb) => on('recent:changed', cb) },
  mods: {
    status: () => call('mods:status'),
    openFolder: () => call('mods:openFolder'),
    cursor: (c) => call('mods:cursor', c),
    cursorPreview: () => call('mods:cursorPreview'),
    font: (c) => call('mods:font', c),
  },
  packs: {
    list: () => call('packs:list'),
    set: (id, on) => call('packs:set', id, on),
    bundle: (key, on) => call('packs:bundle', key, on),
    preview: (id) => call('packs:preview', id),
    import: (kind) => call('packs:import', kind),
    remove: (id) => call('packs:remove', id),
  },
  protocol: { status: () => call('protocol:status') },
  launch: {
    start: (target) => call('launch', target),
    recheck: () => call('launch:recheck'),
    onProgress: (cb) => on('launch:progress', cb),
    onState: (cb) => on('launch:state', cb),
    onGame: (cb) => on('launch:game', cb),
    onError: (cb) => on('launch:error', cb),
    onExternal: (cb) => on('launch:external', cb),
  },
  boot: { ready: () => call('boot:ready'), openMain: () => call('boot:openMain') },
  log: { on: (cb) => on('log', cb) },
  updater: {
    download: () => call('updater:download'),
    install: () => call('updater:install'),
    onAvailable: (cb) => on('updater:available', cb),
    onProgress: (cb) => on('updater:progress', cb),
    onReady: (cb) => on('updater:ready', cb),
  },
});
