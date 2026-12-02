'use strict';
/*
 * One launch, start to finish:
 *   install/update → write engine settings → lay mods over the install → start RobloxPlayerBeta
 *   → follow the log for the current game → report "closed" when every Roblox window is gone.
 */
const { spawn, execFile } = require('child_process');
const path = require('path');
const { EventEmitter } = require('events');
const deploy = require('./deploy');
const flags = require('./flags');
const mods = require('./mods');
const store = require('./store');
const api = require('./roblox-api');
const { LogWatch } = require('./logwatch');

const PROCESS = 'RobloxPlayerBeta.exe';

/**
 * How many Roblox Player processes exist, and how many of them have a window.
 * Roblox can leave a windowless process behind for a while after you close it, so "closed"
 * is judged by windows, not just by processes.
 */
function robloxStatus() {
  if (process.platform !== 'win32') return Promise.resolve({ processes: 0, windows: 0 });
  // no double quotes inside, so Windows argument quoting can't mangle it
  const ps = "$p = @(Get-Process -Name RobloxPlayerBeta -ErrorAction SilentlyContinue); " +
    "[string]$p.Count + ' ' + [string]@($p | Where-Object { $_.MainWindowHandle -ne 0 }).Count";
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true, timeout: 8000 }, (err, out) => {
      const m = !err && /(\d+)\s+(\d+)/.exec(String(out));
      if (m) return resolve({ processes: Number(m[1]), windows: Number(m[2]) });
      // PowerShell unavailable: fall back to tasklist (process count only)
      execFile('tasklist', ['/FI', `IMAGENAME eq ${PROCESS}`, '/NH', '/FO', 'CSV'], { windowsHide: true }, (e2, out2) => {
        const n = e2 ? 0 : (String(out2).toLowerCase().match(new RegExp(PROCESS.toLowerCase().replace('.', '\\.'), 'g')) || []).length;
        resolve({ processes: n, windows: n });
      });
    });
  });
}

const robloxRunning = async () => (await robloxStatus()).windows > 0;

/**
 * Decides when Roblox has really closed, from a stream of status samples taken every few seconds.
 * - no Roblox processes at all            → closed
 * - had a window, now none for 2 samples  → closed (a leftover background process doesn't count)
 * - never got a window within the startup grace → closed
 */
class CloseDetector {
  constructor({ startupGraceMs = 120000 } = {}) { this.grace = startupGraceMs; this.started = Date.now(); this.sawWindow = false; this.misses = 0; }
  update({ processes, windows }, now = Date.now()) {
    if (windows > 0) { this.sawWindow = true; this.misses = 0; return false; }
    if (processes === 0) return true;
    if (this.sawWindow) return ++this.misses >= 2;
    return now - this.started > this.grace;
  }
}

/** Turns what the user asked for into the player's command-line argument. */
function argFor(target) {
  if (!target) return null;
  if (typeof target === 'string' && /^roblox(-player)?:/i.test(target)) return target;
  const placeId = api.parsePlace(target);
  if (!placeId) throw new Error('Paste a Roblox game link or a place ID.');
  return `roblox://experiences/start?placeId=${placeId}`;
}

class Launcher extends EventEmitter {
  constructor({ resourcesDir, log }) {
    super();
    this.resourcesDir = resourcesDir;
    this.log = log || (() => {});
    this.busy = false;
    this.running = false;
    this.current = null; // { placeId, name, creator, icon, since }
    this.status = robloxStatus;
    this.monitoring = false;
    this.watch = new LogWatch();
    this.watch.on('event', (ev) => this.onLog(ev));
    this.watch.on('file', (f) => this.log(`Following ${path.basename(f)}`));
  }

  async launch(target) {
    if (this.busy) throw new Error('Already launching.');
    if (process.platform !== 'win32') throw new Error('The Roblox Player only runs on Windows.');
    const arg = argFor(target);
    this.busy = true;
    try {
      const progress = (p) => this.emit('progress', p);
      const settings = store.load();
      const launchOptions = flags.launchOptions(settings.flags);
      const { dir, guid } = await deploy.ensure(progress, this.log, { preferInstalled: launchOptions.preferInstalled });

      progress({ pct: 0.99, text: 'Applying engine settings' });
      const written = flags.write(dir, settings.flags, settings.customFlags);
      this.log(`Engine settings: ${Object.keys(written).length} flag${Object.keys(written).length === 1 ? '' : 's'}.`);
      mods.apply(dir, settings, this.resourcesDir, this.log);

      progress({ pct: 1, text: 'Starting Roblox' });
      const exe = path.join(dir, deploy.EXE);
      const args = arg ? [arg] : [];
      this.log(`> ${deploy.EXE} ${arg ? arg.replace(/gameinfo:[^+]+/i, 'gameinfo:•••') : '(app)'}  [${guid}]`);
      const started = Date.now();
      const child = spawn(exe, args, { cwd: dir, detached: true, stdio: 'ignore', windowsHide: false });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', (e) => reject(new Error(`Couldn't start Roblox: ${e.message}`)));
      });
      child.unref();
      this.raisePriority(child.pid, launchOptions.priority);
      this.setRunning(true, started);
      this.monitor();
    } finally {
      this.busy = false;
    }
  }

  /** Best effort: ask Windows for a higher CPU priority for the game we just started. */
  raisePriority(pid, priority) {
    if (process.platform !== 'win32' || !pid || !priority || priority === 'Normal') return;
    const ps = `$p = Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue; if ($p) { $p.PriorityClass = '${priority === 'High' ? 'High' : 'AboveNormal'}' }`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true, timeout: 5000 }, (err) => {
      if (err) this.log(`[warn] Couldn't raise Roblox's CPU priority: ${err.message}`);
      else this.log(`Roblox CPU priority set to ${priority}.`);
    });
  }

  setRunning(on, since) {
    if (on === this.running) return;
    this.running = on;
    if (on) {
      this.since = since || Date.now();
      this.watch.start(this.since);
      this.emit('state', 'running');
    } else {
      this.watch.stop();
      this.current = null;
      this.emit('game', null);
      this.emit('state', 'closed');
    }
  }

  /**
   * Watches until every Roblox window is gone. Started at launch (not when our process exits),
   * because Roblox can hand off to another process or linger in the background after closing.
   */
  async monitor() {
    if (this.monitoring) return;
    this.monitoring = true;
    const detector = new CloseDetector();
    await new Promise((r) => setTimeout(r, 3000));
    try {
      while (this.running) {
        if (detector.update(await this.status())) break;
        await new Promise((r) => setTimeout(r, 2500));
      }
    } finally { this.monitoring = false; }
    if (this.running) { this.log('Roblox closed.'); this.setRunning(false); }
  }

  /** Re-checks right now (used when the user says Roblox is closed). */
  async recheck() {
    const st = await this.status();
    if (this.running && st.windows === 0) { this.log('Roblox closed.'); this.setRunning(false); }
    return st;
  }

  async onLog(ev) {
    if (ev.type === 'joining') {
      this.log(`Joining place ${ev.placeId}`);
      const base = { placeId: ev.placeId, name: `Place ${ev.placeId}`, creator: '', icon: '', since: Date.now(), jobId: ev.jobId };
      this.current = base;
      this.emit('game', base);
      try {
        const g = await api.game(ev.placeId);
        if (this.current && this.current.placeId === ev.placeId) {
          this.current = { ...base, ...g, since: base.since };
          this.emit('game', this.current);
        }
        remember(g);
        this.emit('recent');
      } catch (e) { this.log(`[warn] Game info: ${e.message}`); }
    } else if (ev.type === 'leaving') {
      if (this.current) this.log(`Left ${this.current.name}`);
      this.current = null;
      this.emit('game', null);
    }
  }
}

function remember(g) {
  const s = store.load();
  const recent = [{ ...g, at: Date.now() }, ...s.recent.filter((r) => r.placeId !== g.placeId)].slice(0, 12);
  store.save({ recent });
}

module.exports = { Launcher, argFor, robloxRunning, robloxStatus, CloseDetector };
