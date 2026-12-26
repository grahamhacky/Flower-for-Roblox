'use strict';
/* Control: does an untouched Roblox even run on this machine? */
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn, spawnSync } = require('child_process');
process.env.FLOWER_ROBLOX_HOME = process.env.FLOWER_ROBLOX_HOME || path.join(os.tmpdir(), 'flower-real');
const deploy = require('../src/deploy'), store = require('../src/store');
const ps = (c) => { const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', c], { encoding: 'utf8' }); return (r.stdout + r.stderr).trim(); };
const run = (exe, args, cwd) => new Promise((res) => { const t = Date.now(); const c = spawn(exe, args, { cwd, stdio: 'ignore' }); const k = setTimeout(() => { res(`alive after 25s: ${ps('Get-Process Roblox* | % { $_.Name + " " + $_.MainWindowHandle + " " + $_.MainWindowTitle }')}`); c.kill(); }, 25000); c.on('exit', (code, sig) => { clearTimeout(k); res(`exit ${code} (0x${(code >>> 0).toString(16)}) ${sig || ''} after ${Date.now() - t}ms`); }); c.on('error', (e) => res('spawn error ' + e.message)); });
(async () => {
  const dir = deploy.versionDir(store.state.load().version), exe = path.join(dir, deploy.EXE);
  console.log('STOCK (no args)', await run(exe, [], dir));
  console.log('STOCK --app', await run(exe, ['--app'], dir));
  console.log('MODEL', ps('(Get-CimInstance Win32_ComputerSystem) | % { $_.Manufacturer + " / " + $_.Model + " / hypervisor=" + $_.HypervisorPresent }'), '| GPU', ps('(Get-CimInstance Win32_VideoController).Name'));
  console.log('EVENTS', ps("Get-WinEvent -FilterHashtable @{LogName='Application'; StartTime=(Get-Date).AddMinutes(-3)} -EA 0 | ? { $_.Message -match 'Roblox' } | select -First 4 | % { $_.Message.Substring(0, [Math]::Min(600, $_.Message.Length)) }"));
  for (const f of ['materials.json', 'materials2022.json']) console.log(f, fs.readFileSync(path.join(dir, 'PlatformContent/pc/terrain', f), 'utf8').slice(0, 1500));
  const b = fs.readFileSync(path.join(dir, 'RobloxPlayerBeta.dll'));
  for (const s of ['uuhhh', 'ouch.ogg', 'oof.ogg', 'sky512_', 'textures/sky', 'pc/textures', 'grass/diffuse', 'FlagAllowlist']) { const i = b.indexOf(s); console.log('STR', s, i < 0 ? 'no' : JSON.stringify(b.subarray(Math.max(0, i - 80), i + 100).toString('latin1').replace(/[^\x20-\x7e]+/g, '|'))); }
  for (const f of ['ouch.ogg', 'oof.ogg']) { const x = fs.readFileSync(path.join(dir, 'content/sounds', f)); console.log('SND', f, x.length, x.subarray(0, 4).toString()); }
})();
