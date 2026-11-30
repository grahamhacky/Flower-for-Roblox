'use strict';
/*
 * Where everything lives. On Windows: %LOCALAPPDATA%\Flower Roblox\…
 * FLOWER_ROBLOX_HOME overrides the root (used by the tests).
 */
const path = require('path');
const os = require('os');

const localAppData = () => process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const root = () => process.env.FLOWER_ROBLOX_HOME || path.join(localAppData(), 'Flower Roblox');

module.exports = {
  root,
  versions: () => path.join(root(), 'Versions'),
  downloads: () => path.join(root(), 'Downloads'),
  mods: () => path.join(root(), 'Modifications'),
  generated: () => path.join(root(), 'Generated'),
  state: () => path.join(root(), 'State.json'),
  settings: () => path.join(root(), 'Settings.json'),
  /** Roblox's own log folder (written by the player regardless of who launched it). */
  robloxLogs: () => process.env.FLOWER_ROBLOX_LOGS || path.join(localAppData(), 'Roblox', 'logs'),
};
