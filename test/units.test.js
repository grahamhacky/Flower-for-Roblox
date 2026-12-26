'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');

const { parseLine, LogWatch } = require('../src/logwatch');
const { parsePlace } = require('../src/roblox-api');
const { argFor, CloseDetector, parseSample } = require('../src/launch');
const { parseManifest, dirFor } = require('../src/deploy');
const { Presence, encode } = require('../src/discord');
const tex = require('../src/tex');

// log lines in the format the Roblox Player writes
const JOIN = "2026-11-28T22:10:01.123Z,12.345678,1a2b,6 [FLog::Output] ! Joining game 'a1b2c3d4-0000-1111-2222-333344445555' place 920587237 at 128.116.1.2";
assert.deepStrictEqual(parseLine(JOIN), { type: 'joining', jobId: 'a1b2c3d4-0000-1111-2222-333344445555', placeId: 920587237, server: '128.116.1.2' });
assert.strictEqual(parseLine('2026-11-28T22:20:00Z,1,1,6 [FLog::SingleSurfaceApp] leaveUGCGameInternal').type, 'leaving');
assert.strictEqual(parseLine('[FLog::Network] Time to disconnect replication data: 0.01').type, 'leaving');
assert.strictEqual(parseLine('[FLog::Network] serverId: 128.116.1.2|53640').type, 'joined');
assert.strictEqual(parseLine('[FLog::Graphics] nothing to see'), null);
console.log('✓ Roblox log lines parsed');

assert.strictEqual(parsePlace('https://www.roblox.com/games/920587237/Adopt-Me'), '920587237');
assert.strictEqual(parsePlace('https://www.roblox.com/es/games/606849621/Jailbreak'), '606849621');
assert.strictEqual(parsePlace('roblox://experiences/start?placeId=1818'), '1818');
assert.strictEqual(parsePlace('  2753915549 '), '2753915549');
assert.strictEqual(parsePlace('hello'), null);
assert.strictEqual(argFor('https://www.roblox.com/games/1818/x'), 'roblox://experiences/start?placeId=1818');
assert.strictEqual(argFor('roblox-player:1+launchmode:play+gameinfo:abc'), 'roblox-player:1+launchmode:play+gameinfo:abc');
assert.strictEqual(argFor(null), null);
assert.throws(() => argFor('nope'));
console.log('✓ game links and launch arguments');

assert.strictEqual(argFor('https://www.roblox.com/games/1818/x?privateServerLinkCode=99'), 'roblox://experiences/start?placeId=1818&linkCode=99');
assert.strictEqual(argFor('https://www.roblox.com/share?code=abc123&type=Server'), 'roblox://navigation/share_links?code=abc123&type=Server');
assert.throws(() => argFor('https://notroblox.com/games/1818'));
assert.deepStrictEqual(parseSample('2 1\r'), { processes: 2, windows: 1 });
console.log('✓ private server and share links');

// closing detection
const run = (samples, grace) => { const d = new CloseDetector({ startupGraceMs: grace || 120000 }); const t0 = Date.now(); return samples.findIndex((s, i) => d.update(s, t0 + i * 2500)); };
const W = { processes: 1, windows: 1 }, BG = { processes: 1, windows: 0 }, NONE = { processes: 0, windows: 0 };
assert.strictEqual(run([W, W, NONE, NONE]), 3, 'all processes gone → closed');
assert.strictEqual(run([NONE, W, W, NONE, W]), -1, 'hand-off between processes is not a close');
assert.strictEqual(run([W, W, BG, BG, BG]), 3, 'window gone, background process lingers → closed after 2 samples');
assert.strictEqual(run([W, BG, W, BG, BG]), 4, 'brief window loss (teleport) does not close');
assert.strictEqual(run([BG, BG, BG, W, W]), -1, 'loading without a window yet is still open');
assert.strictEqual(run([BG, BG, BG, BG], 5000), 3, 'never got a window → closed after the grace period');
console.log('✓ Roblox close detection (lingering background process)');

// sky faces: DDS with DXT1 blocks, like Roblox's own sky512_*.tex
const sheet = { width: 16, height: 16, data: Buffer.alloc(16 * 16 * 4) };
for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
  const i = (y * 16 + x) * 4;
  sheet.data[i] = x * 15; sheet.data[i + 1] = y * 15; sheet.data[i + 2] = 128; sheet.data[i + 3] = 255;
}
const dds = tex.encodeDDS(sheet);
assert.strictEqual(dds.toString('ascii', 0, 4), 'DDS ');
assert.strictEqual(dds.toString('ascii', 84, 88), 'DXT1');
assert.strictEqual(dds.readUInt32LE(16), 16, 'width in header');
assert.strictEqual(dds.readUInt32LE(28), 5, 'full mip chain for 16px');
const back = tex.decodeDDS(dds);
assert.strictEqual(back.width, 16);
assert.strictEqual(back.height, 16);
const err = [...sheet.data].reduce((a, v, i) => (i % 4 === 3 ? a : a + Math.abs(v - back.data[i])), 0) / (16 * 16 * 3);
assert.ok(err < 10, 'BC1 round trip error ' + err.toFixed(2));
console.log('✓ sky faces encode as DDS (DXT1) with mips');

assert.deepStrictEqual(parseManifest('v0\nRobloxApp.zip\nABCDEF\n10\n20\nRobloxPlayerLauncher.exe\n00\n1\n1\n'), [{ name: 'RobloxApp.zip', md5: 'abcdef', packed: 10, size: 20 }]);
assert.throws(() => parseManifest('v1\n'));
assert.strictEqual(dirFor('content-textures3.zip'), 'PlatformContent/pc/textures/');
assert.strictEqual(dirFor('extracontent-newthing.zip'), 'ExtraContent/newthing/');
console.log('✓ manifest parsing and package layout');

(async () => {
  // log watcher follows a growing file
  const logs = fs.mkdtempSync(path.join(os.tmpdir(), 'rbxlogs-'));
  process.env.FLOWER_ROBLOX_LOGS = logs;
  const w = new LogWatch();
  const events = [];
  w.on('event', (e) => events.push(e.type));
  w.start(Date.now());
  const file = path.join(logs, '0.700.0_20261128T221000Z_Player_ABC12_last.log');
  fs.writeFileSync(file, 'boot\n' + JOIN.slice(0, 40));
  await new Promise((r) => setTimeout(r, 1300));
  fs.appendFileSync(file, JOIN.slice(40) + '\n[FLog::SingleSurfaceApp] leaveUGCGameInternal\n');
  await new Promise((r) => setTimeout(r, 1300));
  w.stop();
  assert.deepStrictEqual(events, ['joining', 'leaving']);
  console.log('✓ log watcher handles partial lines');

  // Discord IPC: a fake Discord on a unix socket checks the handshake and activity frames
  if (process.platform !== 'win32') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dipc-'));
    process.env.XDG_RUNTIME_DIR = dir;
    const frames = [];
    const srv = net.createServer((s) => {
      let buf = Buffer.alloc(0);
      s.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 8 && buf.length >= 8 + buf.readInt32LE(4)) {
          const len = buf.readInt32LE(4);
          const op = buf.readInt32LE(0);
          frames.push({ op, data: JSON.parse(buf.subarray(8, 8 + len).toString()) });
          buf = buf.subarray(8 + len);
          if (op === 0) s.write(encode(1, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 } }));
        }
      });
    }).listen(path.join(dir, 'discord-ipc-0'));
    const p = new Presence(() => {});
    assert.ok(await p.connect('1312345678901234567'));
    p.playing({ placeId: 1818, name: 'Classic Crossroads', creator: 'Roblox', icon: 'https://tr.rbxcdn.com/x.png' }, 1000);
    await new Promise((r) => setTimeout(r, 200));
    p.close();
    srv.close();
    assert.strictEqual(frames[0].op, 0);
    assert.strictEqual(frames[0].data.client_id, '1312345678901234567');
    const act = frames.find((f) => f.data.cmd === 'SET_ACTIVITY').data.args.activity;
    assert.strictEqual(act.details, 'Classic Crossroads');
    assert.strictEqual(act.state, 'by Roblox');
    assert.strictEqual(act.assets.large_image, 'https://tr.rbxcdn.com/x.png');
    assert.strictEqual(act.buttons[0].url, 'https://www.roblox.com/games/1818');
    console.log('✓ Discord presence handshake + activity');
  }
  console.log('\nall unit tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
