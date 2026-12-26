'use strict';
/*
 * Minimal Discord Rich Presence over Discord's local IPC pipe (no extra dependency).
 * Frame: int32 opcode, int32 length (little-endian), then UTF-8 JSON.
 */
const net = require('net');
const crypto = require('crypto');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2 };
const pipePath = (i) => (process.platform === 'win32' ? `\\\\?\\pipe\\discord-ipc-${i}` : `${process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || '/tmp'}/discord-ipc-${i}`);

function encode(op, data) {
  const json = Buffer.from(JSON.stringify(data), 'utf8');
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(json.length, 4);
  return Buffer.concat([head, json]);
}

class Presence {
  constructor(log = () => {}) { this.log = log; this.sock = null; this.appId = ''; this.ready = false; this.pending = null; }

  connect(appId) {
    if (!appId) return Promise.resolve(false);
    if (this.sock && this.appId === appId) return Promise.resolve(this.ready);
    this.close();
    this.appId = appId;
    return new Promise((resolve) => {
      const tryPipe = (i) => {
        if (i > 9) { resolve(false); return; }
        const sock = net.createConnection(pipePath(i));
        let buf = Buffer.alloc(0);
        sock.once('error', () => { sock.destroy(); tryPipe(i + 1); });
        sock.once('connect', () => {
          sock.removeAllListeners('error');
          sock.on('error', () => this.drop());
          sock.on('close', () => this.drop());
          this.sock = sock;
          sock.write(encode(OP.HANDSHAKE, { v: 1, client_id: appId }));
        });
        sock.on('data', (d) => {
          buf = Buffer.concat([buf, d]);
          while (buf.length >= 8) {
            const len = buf.readInt32LE(4);
            if (buf.length < 8 + len) break;
            let msg = {};
            try { msg = JSON.parse(buf.subarray(8, 8 + len).toString('utf8')); } catch { /* ignore */ }
            buf = buf.subarray(8 + len);
            if (msg.evt === 'READY' && !this.ready) {
              this.ready = true;
              this.log('Discord presence connected.');
              if (this.pending) this.send(this.pending);
              resolve(true);
            } else if (msg.evt === 'ERROR') {
              const m = (msg.data && msg.data.message) || 'error';
              if (m !== this.lastError) this.log('[warn] Discord: ' + m);
              this.lastError = m;
            }
          }
        });
      };
      tryPipe(0);
      setTimeout(() => resolve(this.ready), 4000).unref();
    });
  }

  send(activity) {
    this.pending = activity;
    if (!this.sock || !this.ready) return;
    this.sock.write(encode(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: activity || undefined }, nonce: crypto.randomUUID() }));
  }

  /** Shows a Roblox game. */
  playing(game, since) {
    const a = {
      type: 0,
      details: trim(game.name, 128),
      state: game.creator ? trim('by ' + game.creator, 128) : 'In a game',
      timestamps: { start: since || Date.now() },
      assets: game.icon ? { large_image: game.icon, large_text: trim(game.name, 128) } : undefined,
      buttons: [{ label: 'View game', url: `https://www.roblox.com/games/${game.placeId}` }],
    };
    this.send(a);
  }

  idle(since) { this.send({ type: 0, details: 'In the Roblox app', state: 'Picking a game', timestamps: { start: since || Date.now() } }); }

  clear() { this.send(null); }

  drop() { this.sock = null; this.ready = false; this.shown = ''; }

  close() {
    if (this.sock) { try { this.sock.write(encode(OP.CLOSE, {})); this.sock.end(); } catch { /* ignore */ } }
    this.drop();
  }
}

const trim = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s.padEnd(2, ' '); };

module.exports = { Presence, encode };
