'use strict';
/* Windows only: watches a real process called RobloxPlayerBeta.exe (a tiny window compiled on the spot) open and close. */
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
if (process.platform !== 'win32') { console.log('skipped: Windows only'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flower-close-'));
process.env.FLOWER_ROBLOX_HOME = path.join(tmp, 'home'); process.env.FLOWER_ROBLOX_LOGS = tmp;
const { Launcher, robloxStatus } = require('../src/launch');
const deploy = require('../src/deploy'), store = require('../src/store');
const { execFileSync } = require('child_process');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const dir = deploy.versionDir('version-aa'); fs.mkdirSync(dir, { recursive: true });
  const cs = "class P{[System.STAThread]static void Main(){System.Windows.Forms.Application.Run(new System.Windows.Forms.Form());}}";
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -TypeDefinition '${cs}' -ReferencedAssemblies System.Windows.Forms -OutputType WindowsApplication -OutputAssembly '${path.join(dir, deploy.EXE)}'`]);
  store.state.save({ version: 'version-aa', checkedAt: Date.now() }); store.save({ flags: { updates: 'installed', priority: 'above' } });
  const logs = [], L = new Launcher({ resourcesDir: path.join(__dirname, '..', 'resources'), log: (l) => { logs.push(l); console.log('  ' + l); } });
  assert.deepStrictEqual(await robloxStatus(), { processes: 0, windows: 0 });
  await L.launch(null); await wait(7000);
  assert.deepStrictEqual(await robloxStatus(), { processes: 1, windows: 1 }); assert.ok(L.running);
  assert.ok(logs.some((l) => /CPU priority: AboveNormal/.test(l)));
  const prio = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-Process RobloxPlayerBeta).PriorityClass'], { encoding: 'utf8' }).trim();
  assert.strictEqual(prio, 'AboveNormal');
  console.log('✓ sees the window and sets CPU priority');
  const t = Date.now(); execFileSync('powershell.exe', ['-NoProfile', '-Command', '$null = (Get-Process RobloxPlayerBeta).CloseMainWindow()']);
  while (L.running && Date.now() - t < 20000) await wait(100);
  assert.ok(!L.running); console.log(`✓ notices it closed after ${((Date.now() - t) / 1000).toFixed(1)}s`);
  await wait(2500);
  const left = execFileSync('powershell.exe', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "name='powershell.exe'" | ? { $_.ParentProcessId -eq ${process.pid} -and $_.ProcessId -ne $PID }).Count`], { encoding: 'utf8' }).trim();
  assert.strictEqual(left, '0'); console.log('✓ leaves no watcher behind');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
