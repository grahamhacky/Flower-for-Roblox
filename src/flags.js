'use strict';
/*
 * Engine settings → ClientAppSettings.json.
 *
 * Since late 2025 the Roblox client only honours Fast Flags on its public allowlist and
 * silently ignores everything else, so every setting here maps to allowlisted flags only.
 * Custom JSON is still accepted; keys off the list are written but flagged in the UI.
 */
const fs = require('fs');
const path = require('path');

const ALLOWLIST = new Set([
  'DFIntCSGLevelOfDetailSwitchingDistance', 'DFIntCSGLevelOfDetailSwitchingDistanceL12',
  'DFIntCSGLevelOfDetailSwitchingDistanceL23', 'DFIntCSGLevelOfDetailSwitchingDistanceL34',
  'FFlagHandleAltEnterFullscreenManually', 'DFFlagTextureQualityOverrideEnabled', 'DFIntTextureQualityOverride',
  'FIntDebugForceMSAASamples', 'DFFlagDisableDPIScale', 'FFlagDebugGraphicsPreferD3D11', 'FFlagDebugSkyGray',
  'DFFlagDebugPauseVoxelizer', 'DFIntDebugFRMQualityLevelOverride', 'FIntFRMMaxGrassDistance', 'FIntFRMMinGrassDistance',
  'FFlagDebugGraphicsPreferVulkan', 'FFlagDebugGraphicsPreferOpenGL', 'FIntGrassMovementReducedMotionFactor',
]);

const CSG = ['DFIntCSGLevelOfDetailSwitchingDistance', 'DFIntCSGLevelOfDetailSwitchingDistanceL12', 'DFIntCSGLevelOfDetailSwitchingDistanceL23', 'DFIntCSGLevelOfDetailSwitchingDistanceL34'];

/** Each setting: options [value, label], and what flags a value produces. 'auto' always produces none. */
const SETTINGS = [
  {
    id: 'renderer', group: 'Rendering', name: 'Graphics API', desc: 'Which GPU backend Roblox uses. Vulkan can help on AMD; D3D11 is the most stable.',
    options: [['auto', 'Auto'], ['d3d11', 'Direct3D 11'], ['vulkan', 'Vulkan'], ['opengl', 'OpenGL']],
    apply: (v) => ({ d3d11: { FFlagDebugGraphicsPreferD3D11: 'True' }, vulkan: { FFlagDebugGraphicsPreferVulkan: 'True' }, opengl: { FFlagDebugGraphicsPreferOpenGL: 'True' } }[v] || {}),
  },
  {
    id: 'msaa', group: 'Rendering', name: 'Anti-aliasing', desc: 'Smooths jagged edges. Off is fastest; 4× is a good look on a strong GPU.',
    options: [['auto', 'Auto'], ['1', 'Off'], ['2', '2×'], ['4', '4×'], ['8', '8×']],
    apply: (v) => (v === 'auto' ? {} : { FIntDebugForceMSAASamples: v }),
  },
  {
    id: 'textures', group: 'Rendering', name: 'Texture quality', desc: 'Overrides the texture resolution Roblox picks for your graphics level.',
    options: [['auto', 'Auto'], ['0', 'Lowest'], ['1', 'Low'], ['2', 'Medium'], ['3', 'High']],
    apply: (v) => (v === 'auto' ? {} : { DFFlagTextureQualityOverrideEnabled: 'True', DFIntTextureQualityOverride: v }),
  },
  {
    id: 'quality', group: 'Rendering', name: 'Graphics level', desc: 'Locks the graphics level (1–21) instead of letting Roblox change it on the fly.',
    range: [0, 21], zeroLabel: 'Auto',
    apply: (v) => (Number(v) > 0 ? { DFIntDebugFRMQualityLevelOverride: String(Math.min(21, Math.round(Number(v)))) } : {}),
  },
  {
    id: 'fullscreen', group: 'Display', name: 'Alt + Enter fullscreen', desc: 'Exclusive fullscreen can lower input lag and lets the GPU skip the desktop compositor.',
    options: [['auto', 'Borderless'], ['exclusive', 'Exclusive']],
    apply: (v) => (v === 'exclusive' ? { FFlagHandleAltEnterFullscreenManually: 'False' } : {}),
  },
  {
    id: 'dpi', group: 'Display', name: 'DPI scaling', desc: 'Turn off on high-DPI screens for a sharper picture and a little more FPS.',
    options: [['auto', 'On'], ['off', 'Off']],
    apply: (v) => (v === 'off' ? { DFFlagDisableDPIScale: 'True' } : {}),
  },
  {
    id: 'grass', group: 'World', name: 'Grass', desc: 'How far terrain grass is drawn. Shorter or off is a big win on low-end PCs in outdoor games.',
    options: [['auto', 'Shown'], ['off', 'Off'], ['32', 'Near · 32'], ['64', 'Medium · 64'], ['120', 'Far · 120']],
    apply: (v) => {
      if (v === 'off') return { FIntFRMMinGrassDistance: '0', FIntFRMMaxGrassDistance: '0' };
      if (v === '32' || v === '64' || v === '120') return { FIntFRMMinGrassDistance: '0', FIntFRMMaxGrassDistance: v };
      return {};
    },
  },
  {
    id: 'grassMotion', group: 'World', name: 'Grass movement', desc: 'Stops grass swaying in the wind.',
    options: [['auto', 'Sway'], ['still', 'Still']],
    apply: (v) => (v === 'still' ? { FIntGrassMovementReducedMotionFactor: '0' } : {}),
  },
  {
    id: 'csg', group: 'World', name: 'Union detail', desc: 'Uses the simplest model for unions and meshes at every distance.',
    options: [['auto', 'Normal'], ['low', 'Lowest']],
    apply: (v) => (v === 'low' ? Object.fromEntries(CSG.map((k) => [k, '0'])) : {}),
  },
  {
    id: 'voxelizer', group: 'World', name: 'Freeze lighting', desc: 'Stops lighting from re-calculating as things move. Faster, but shadows can look stale.',
    options: [['auto', 'Live'], ['frozen', 'Frozen']],
    apply: (v) => (v === 'frozen' ? { DFFlagDebugPauseVoxelizer: 'True' } : {}),
  },
  {
    id: 'sky', group: 'World', name: 'Sky', desc: 'Replaces the skybox with flat grey. Mostly a look, slightly faster.',
    options: [['auto', 'Normal'], ['gray', 'Grey']],
    apply: (v) => (v === 'gray' ? { FFlagDebugSkyGray: 'True' } : {}),
  },
  {
    id: 'priority', group: 'Performance', name: 'CPU priority', desc: 'Flower asks Windows to give Roblox more CPU time right after it starts. High can smooth out stutter on a busy PC. Not a Fast Flag.',
    options: [['auto', 'Normal'], ['above', 'Above normal'], ['high', 'High']],
    apply: () => ({}),
  },
  {
    id: 'updates', group: 'Performance', name: 'Update check', desc: 'Starts a moment faster by checking for a new Roblox once a day instead of every launch. Roblox can turn away old versions, so if a game won\'t let you in, switch this back. Not a Fast Flag.',
    options: [['auto', 'Check each launch'], ['installed', 'Once a day']],
    apply: () => ({}),
  },
];

const PRESETS = {
  stock: { name: 'Stock', desc: 'Roblox as it ships', values: {} },
  performance: {
    name: 'Performance', desc: 'Max FPS on any PC',
    values: { renderer: 'd3d11', msaa: '1', textures: '0', quality: 1, grass: 'off', grassMotion: 'still', csg: 'low', dpi: 'off' },
  },
  balanced: { name: 'Balanced', desc: 'Smooth and still good-looking', values: { renderer: 'd3d11', msaa: '2', grass: 'off', grassMotion: 'still' } },
  quality: { name: 'Quality', desc: 'Sharpest picture, strong GPU', values: { msaa: '4', textures: '3', quality: 21, fullscreen: 'exclusive' } },
  potato: {
    name: 'Potato', desc: 'Everything off, for old laptops',
    values: { renderer: 'd3d11', msaa: '1', textures: '0', quality: 1, grass: 'off', grassMotion: 'still', csg: 'low', dpi: 'off', fullscreen: 'exclusive', sky: 'gray', voxelizer: 'frozen', priority: 'high' },
  },
  competitive: {
    name: 'Competitive', desc: 'Max FPS, still easy to read',
    values: { renderer: 'd3d11', msaa: '1', textures: '1', quality: 6, grass: '32', grassMotion: 'still', dpi: 'off', fullscreen: 'exclusive', priority: 'above' },
  },
  lite: {
    name: 'Lite', desc: 'Gentle on a warm laptop',
    values: { renderer: 'd3d11', msaa: '1', textures: '1', quality: 4, grass: '32', grassMotion: 'still', dpi: 'off', priority: 'above' },
  },
};

function valueOf(values, s) {
  const v = values[s.id];
  if (s.range) return Number(v) || 0;
  return s.options.some(([k]) => k === String(v)) ? String(v) : 'auto';
}

/** Which preset (if any) the current values exactly match. */
function matchPreset(values) {
  for (const [key, p] of Object.entries(PRESETS)) {
    if (SETTINGS.every((s) => String(valueOf(values, s)) === String(valueOf(p.values, s)))) return key;
  }
  return 'custom';
}

/** Parses the user's custom JSON. Returns { flags, error, ignored[] }. */
function parseCustom(text) {
  const t = String(text || '').trim();
  if (!t) return { flags: {}, error: null, ignored: [] };
  let obj;
  try { obj = JSON.parse(t); } catch (e) { return { flags: {}, error: e.message, ignored: [] }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { flags: {}, error: 'Must be a JSON object like { "FlagName": "value" }', ignored: [] };
  const flags = {};
  for (const [k, v] of Object.entries(obj)) flags[k] = typeof v === 'string' ? v : typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v);
  return { flags, error: null, ignored: Object.keys(flags).filter((k) => !ALLOWLIST.has(k)) };
}

/** The full flag object for these settings. */
function build(values = {}, custom = '') {
  const out = {};
  for (const s of SETTINGS) Object.assign(out, s.apply(valueOf(values, s)));
  Object.assign(out, parseCustom(custom).flags);
  return out;
}

function write(versionDir, values, custom) {
  const flags = build(values, custom);
  const dir = path.join(versionDir, 'ClientSettings');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ClientAppSettings.json'), JSON.stringify(flags, null, 2));
  return flags;
}

/** Public description for the renderer. */
const describe = () => ({
  settings: SETTINGS.map(({ apply, ...s }) => s),
  presets: Object.entries(PRESETS).map(([key, p]) => ({ key, name: p.name, desc: p.desc, values: p.values })),
  allowlist: [...ALLOWLIST],
});

/** Values only Flower uses (no Fast Flag behind them). */
const LAUNCH_PRIORITY = { above: 'AboveNormal', high: 'High' };
function launchOptions(values = {}) {
  const v = values || {};
  return {
    priority: LAUNCH_PRIORITY[v.priority] || 'Normal',
    preferInstalled: v.updates === 'installed',
  };
}

module.exports = { SETTINGS, PRESETS, ALLOWLIST, build, write, parseCustom, matchPreset, describe, launchOptions };
