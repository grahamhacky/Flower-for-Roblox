'use strict';
/*
 * roblox:// and roblox-player: links. Before taking them over, Flower remembers who had them
 * (normally Roblox itself) under HKCU\Software\FlowerRoblox\PreviousHandlers, and gives them back when
 * you turn the option off. The uninstaller (build/installer.nsh) reads the same keys.
 */
const fs = require('fs');
const { execFileSync } = require('child_process');

const SCHEMES = ['roblox-player', 'roblox'];
const PREV = 'HKCU\\Software\\FlowerRoblox\\PreviousHandlers';
const cls = (s) => `HKCU\\Software\\Classes\\${s}`;

const reg = (...args) => execFileSync('reg.exe', args, { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const parseValue = (out) => { const m = /REG_(?:EXPAND_)?SZ[ \t]+(.+?)\r?$/m.exec(out || ''); return m ? m[1].trim() : ''; };
const query = (key, name) => { try { return parseValue(reg('query', key, ...(name ? ['/v', name] : ['/ve']))); } catch { return ''; } };
const set = (key, name, value) => reg('add', key, ...(name ? ['/v', name] : ['/ve']), '/t', 'REG_SZ', '/d', value, '/f');

const handler = (scheme) => query(cls(scheme) + '\\shell\\open\\command');
const exeOf = (command) => { const m = /^"([^"]+)"|^(\S+)/.exec(command || ''); return m ? m[1] || m[2] : ''; };
const sameExe = (command, exe) => exeOf(command).toLowerCase() === String(exe).toLowerCase();
const isFlower = (command) => /flower roblox/i.test(exeOf(command));

/** Remembers whoever handles the links now, unless that's already Flower. */
function remember(exe) {
  for (const s of SCHEMES) {
    const cur = handler(s);
    if (cur && !sameExe(cur, exe) && !isFlower(cur)) set(PREV, s, cur);
  }
}

/** Gives the links back to whoever had them, if that program still exists. */
function restore() {
  for (const s of SCHEMES) {
    const prev = query(PREV, s);
    if (!prev || !fs.existsSync(exeOf(prev))) continue;
    set(cls(s), '', 'URL: Roblox Protocol');
    set(cls(s), 'URL Protocol', '');
    set(cls(s) + '\\shell\\open\\command', '', prev);
  }
}

module.exports = { SCHEMES, remember, restore, handler, sameExe, parseValue, exeOf };
