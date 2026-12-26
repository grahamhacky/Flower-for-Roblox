'use strict';
/* Starts the real Roblox through Flower's Launcher on Windows and records what happens. */
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync, spawnSync } = require('child_process');
process.env.FLOWER_ROBLOX_HOME = process.env.FLOWER_ROBLOX_HOME || path.join(os.tmpdir(), 'flower-real');
const { Launcher } = require('../src/launch');
const deploy = require('../src/deploy'), store = require('../src/store'), mods = require('../src/mods');
const RES = path.join(__dirname, '..', 'resources');
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
const ps = (c) => { const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', c], { encoding: 'utf8' }); return (r.stdout + r.stderr).trim(); };
const shot = (n) => ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${process.cwd()}\\${n}.png')`);
const procs = () => ps("Get-Process Roblox* -EA 0 | % { '{0} pid={1} win={2} [{3}] mb={4} prio={5}' -f $_.Name,$_.Id,$_.MainWindowHandle,$_.MainWindowTitle,[int]($_.WorkingSet64/1MB),$_.PriorityClass }");
const reg = () => ['roblox', 'roblox-player'].map((s) => s + ' => ' + ps(`(Get-ItemProperty 'HKCU:\\Software\\Classes\\${s}\\shell\\open\\command' -EA 0).'(default)'`)).join(' | ');
const logdir = path.join(process.env.LOCALAPPDATA, 'Roblox', 'logs');
const logs = () => { try { return fs.readdirSync(logdir).filter((f) => f.endsWith('.log')).map((f) => f + ':' + fs.statSync(path.join(logdir, f)).size); } catch { return []; } };
(async () => {
  const T = Date.now(), say = (...a) => console.log(((Date.now() - T) / 1000).toFixed(1), ...a);
  store.save({ packs: { 'sky-aurora': true, 'cursor-dot': true, 'font-inter': true, 'flower-ui': true, 'sounds-soft': true }, flags: { priority: 'above', msaa: '2' } });
  const L = new Launcher({ resourcesDir: RES, log: (l) => say('LOG', l) });
  L.on('state', (s) => say('STATE', s)); L.on('game', (g) => say('GAME', JSON.stringify(g)));
  say('REG before', reg());
  await L.launch(null);
  for (let i = 0; i < 6; i++) { await wait(5); say('PROCS', procs() || '(none)', '| running', L.running); }
  shot('launch-app'); say('LOGS', logs()); say('REG after', reg());
  const dir = deploy.versionDir(store.state.load().version);
  const locked = []; for (const rel of store.state.load().overlaid) { try { fs.closeSync(fs.openSync(path.join(dir, rel), 'r+')); } catch (e) { locked.push(rel + ' ' + e.code); } }
  say('LOCKED while running', locked.length, locked.slice(0, 8));
  say('--- join a place while open'); try { await L.launch('1818'); } catch (e) { say('SECOND LAUNCH ERROR', e.message); }
  for (let i = 0; i < 5; i++) { await wait(5); say('PROCS', procs() || '(none)', '| running', L.running); }
  shot('launch-place'); say('LOGS', logs());
  say('--- close windows'); ps("Get-Process RobloxPlayerBeta -EA 0 | % { $_.CloseMainWindow() }");
  for (let i = 0; i < 5; i++) { await wait(3); say('PROCS', procs() || '(none)', '| running', L.running); }
  ps('Stop-Process -Name RobloxPlayerBeta -Force -EA 0'); await wait(6); say('END running', L.running);
  for (const f of fs.readdirSync(logdir).filter((x) => x.endsWith('.log'))) { const t = fs.readFileSync(path.join(logdir, f), 'utf8').split(/\r?\n/); console.log('=== ' + f, t.length); console.log(t.filter((l) => /FFlag|allow|ClientAppSettings|warn|error|Joining|leave|teleport|join|sky|font|sound|Asset|version|deeplink|SingleSurface|launch/i.test(l)).slice(0, 70).map((l) => l.slice(0, 260)).join('\n')); }
  process.exit(0);
})().catch((e) => { console.error('FATAL', e); shot('fatal'); process.exit(1); });
