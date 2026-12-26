'use strict';
/*
 * Follows the Roblox Player's own log file to know which game you're in
 * (for Discord presence and the Recent list). Read-only; nothing is injected.
 */
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { StringDecoder } = require('string_decoder');
const paths = require('./paths');

const PATTERNS = {
  joining: /! Joining game '([0-9a-f-]+)' place (\d+) at ([0-9.]+)/i,
  joined: /\[FLog::Network\] serverId: ([0-9.]+)\|(\d+)/,
  privateServer: /GameJoinUtil::joinGamePostPrivateServer/,
  teleport: /\[FLog::SingleSurfaceApp\] initiateTeleport/,
  leaving: /\[FLog::SingleSurfaceApp\] leaveUGCGameInternal|\[FLog::Network\] Time to disconnect replication data/,
};

/** Parses one log line into an event, or null. */
function parseLine(line) {
  let m;
  if ((m = PATTERNS.joining.exec(line))) return { type: 'joining', jobId: m[1], placeId: Number(m[2]), server: m[3] };
  if ((m = PATTERNS.joined.exec(line))) return { type: 'joined', server: m[1] };
  if (PATTERNS.privateServer.test(line)) return { type: 'private' };
  if (PATTERNS.teleport.test(line)) return { type: 'teleport' };
  if (PATTERNS.leaving.test(line)) return { type: 'leaving' };
  return null;
}

class LogWatch extends EventEmitter {
  constructor() { super(); this.timer = null; this.since = 0; this.reset(null); }

  reset(file) { this.file = file; this.pos = 0; this.rest = ''; this.ticks = 0; this.dec = new StringDecoder('utf8'); }

  /** Call before starting Roblox: logs that already exist belong to earlier sessions. */
  mark() { try { this.old = new Set(fs.readdirSync(paths.robloxLogs())); } catch { this.old = new Set(); } }

  /** Starts looking for a Player log created after `since` (ms). */
  start(since = Date.now()) {
    this.stop();
    this.since = since - 5000;
    this.timer = setInterval(() => this.tick(), 1000);
    this.tick();
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.reset(null); }

  findLog() {
    const dir = paths.robloxLogs();
    let best = null;
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!/player/i.test(name) || !name.endsWith('.log') || (this.old && this.old.has(name))) continue;
        const st = fs.statSync(path.join(dir, name));
        if (st.mtimeMs < this.since) continue;
        if (!best || st.birthtimeMs > best.t) best = { f: path.join(dir, name), t: st.birthtimeMs || st.mtimeMs };
      }
    } catch { /* no log folder yet */ }
    return best && best.f;
  }

  tick() {
    // Joining another game can start a fresh Roblox process with its own log, so keep looking for a newer one.
    if (!this.file || ++this.ticks % 4 === 0) {
      const newest = this.findLog();
      if (newest && newest !== this.file) { this.reset(newest); this.emit('file', newest); }
      if (!this.file) return;
    }
    let fd;
    try {
      const size = fs.statSync(this.file).size;
      if (size < this.pos) this.pos = 0;
      if (size === this.pos) return;
      fd = fs.openSync(this.file, 'r');
      const buf = Buffer.alloc(Math.min(size - this.pos, 4 * 1048576));
      fs.readSync(fd, buf, 0, buf.length, this.pos);
      this.pos += buf.length;
      const text = this.rest + this.dec.write(buf);
      const lines = text.split(/\r?\n/);
      this.rest = lines.pop();
      for (const line of lines) {
        const ev = parseLine(line);
        if (ev) this.emit('event', ev);
      }
    } catch { /* file rotated or locked; try again next tick */ }
    finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ } }
  }
}

module.exports = { LogWatch, parseLine };
