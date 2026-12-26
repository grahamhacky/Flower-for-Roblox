'use strict';
/*
 * One launch, start to finish:
 *   install/update → write engine settings → lay mods over the install → start RobloxPlayerBeta
 *   → follow the log for the current game → report "closed" when every Roblox window is gone.
 */
const { spawn, execFile } = require('child_process');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const deploy = require('./deploy');
const flags = require('./flags');
const mods = require('./mods');
const store = require('./store');
const api = require('./roblox-api');
const { LogWatch } = require('./logwatch');
const { parseTarget } = require('./target');

const PROCESS = 'RobloxPlayerBeta.exe';

// No double quotes in here, so Windows argument quoting can't mangle it.
const SAMPLE = "$p = @(Get-Process -Name RobloxPlayerBeta -ErrorAction SilentlyContinue); " +
  "[Console]::Out.WriteLine([string]$p.Count + ' ' + [string]@($p | Where-Object { $_.MainWindowHandle -ne 0 }).Count)";
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];
const parseSample = (line) => { const m = /^\s*(\d+)\s+(\d+)\s*$/m.exec(String(line)); return m ? { processes: Number(m[1]), windows: Number(m[2]) } : null; };

const countProcesses = () => new Promise((resolve) => {
  execFile('tasklist', ['/FI', `IMAGENAME eq ${PROCESS}`, '/NH', '/FO', 'CSV'], { windowsHide: true }, (err, out) => {
    resolve(err ? 0 : String(out).toLowerCase().split(PROCESS.toLowerCase()).length - 1);
  });
});

/**
 * How many Roblox Player processes exist, and how many of them have a window.
 * Roblox can leave a windowless process behind for a while after you close it, so "closed"
 * is judged by windows, not just by processes.
 */
async function robloxStatus() {
  if (process.platform !== 'win32') return { processes: 0, windows: 0 };
  const n = await countProcesses(); // quick; only ask PowerShell about windows when there's something to ask
  if (!n) return { processes: 0, windows: 0 };
  return new Promise((resolve) => {
    execFile('powershell.exe', [...PS_ARGS, SAMPLE], { windowsHide: true, timeout: 10000 }, (err, out) => resolve((!err && parseSample(out)) || { processes: n, windows: n }));
  });
}

/**
 * Streams status samples while Roblox is open. One quiet PowerShell does all of them: starting a new one
 * every couple of seconds would steal CPU from the game. It exits by itself if Flower goes away.
 */
class StatusFeed {
  constructor(onSample) { this.onSample = onSample; this.child = null; this.timer = null; this.stopped = false; }
  start() {
    if (process.platform !== 'win32') return this;
    const loop = `while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) { ${SAMPLE}; Start-Sleep -Milliseconds 2000 }`;
    this.child = spawn('powershell.exe', [...PS_ARGS, loop], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let rest = '';
    this.child.stdout.on('data', (d) => {
      const lines = (rest + d).split(/\r?\n/);
      rest = lines.pop();
      for (const l of lines) { const s = parseSample(l); if (s && !this.stopped) this.onSample(s); }
    });
    const fallback = () => { if (!this.stopped && !this.timer) this.timer = setInterval(async () => { const s = await robloxStatus(); if (!this.stopped) this.onSample(s); }, 5000); };
    this.child.on('error', fallback);
    this.child.on('exit', fallback);
    return this;
  }
  stop() { this.stopped = true; clearInterval(this.timer); if (this.child) this.child.kill(); }
}

/**
 * Decides when Roblox has really closed, from a stream of status samples.
 * - no processes for 2 samples            → closed (one empty sample can be a hand-off between processes)
 * - had a window, now none for 2 samples  → closed (a leftover background process doesn't count)
 * - never got a window within the startup grace → closed
 */
class CloseDetector {
  constructor({ startupGraceMs = 120000 } = {}) { this.grace = startupGraceMs; this.started = Date.now(); this.sawWindow = false; this.misses = 0; }
  update({ processes, windows }, now = Date.now()) {
    if (windows > 0) { this.sawWindow = true; this.misses = 0; return false; }
    if (processes === 0 || this.sawWindow) return ++this.misses >= 2;
    this.misses = 0;
    return now - this.started > this.grace;
  }
}

/** Turns what the user asked for into the player's command-line argument. */
function argFor(target) {
  const t = parseTarget(target);
  if (t.kind === 'bad') throw new Error('That isn\'t a Roblox game link, private server link or place ID.');
  return t.arg;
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
    this.spawn = spawn;
    this.makeFeed = (cb) => new StatusFeed(cb);
    this.feed = null;
    this.watch = new LogWatch();
    this.watch.on('event', (ev) => this.onLog(ev));
    this.watch.on('file', (f) => this.log(`Following ${path.basename(f)}`));
  }

  async launch(target) {
    if (this.busy) throw new Error('Already launching.');
    const arg = argFor(target);
    if (process.platform !== 'win32' && !this.allowAnyOs) throw new Error('The Roblox Player only runs on Windows.');
    this.busy = true;
    try {
      const progress = (p) => this.emit('progress', p);
      const settings = store.load();
      const options = flags.launchOptions(settings.flags);
      const open = (await this.status()).windows > 0;
      const { dir, guid } = await deploy.ensure(progress, this.log, { preferInstalled: options.preferInstalled, inUse: open });

      if (open) {
        this.log('Roblox is already open, so changed settings and mods apply after you close it.');
      } else {
        progress({ pct: 0.99, text: 'Applying engine settings and mods' });
        const n = Object.keys(flags.write(dir, settings.flags, settings.customFlags)).length;
        this.log(`Engine settings: ${n} flag${n === 1 ? '' : 's'}.`);
        mods.apply(dir, settings, this.resourcesDir, this.log);
      }

      progress({ pct: 1, text: 'Starting Roblox' });
      this.log(`> ${deploy.EXE} ${arg ? arg.replace(/(gameinfo:|(?:link|access|ServerAccess)?code=)[^+&]+/gi, '$1•••') : '(app)'}  [${guid}]`);
      if (!this.running) this.watch.mark();
      const started = Date.now();
      const child = this.spawn(path.join(dir, deploy.EXE), arg ? [arg] : [], { cwd: dir, detached: true, stdio: 'ignore' });
      await new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', (e) => reject(new Error(e.code === 'ENOENT' || e.code === 'EACCES'
          ? 'Windows wouldn\'t start Roblox. Your antivirus may have removed it: use Settings → Reinstall.' : `Couldn't start Roblox: ${e.message}`)));
      });
      this.raisePriority(child.pid, options.priority);
      this.lastExit = null;
      child.once('exit', (code) => { this.lastExit = { code, after: Date.now() - started }; });
      child.unref();
      if (this.running) this.emit('state', 'running'); // joined another game while Roblox was open
      else this.setRunning(true, started);
      this.monitor();
    } finally {
      this.busy = false;
    }
  }

  /** Best effort, right after the start: Roblox's anti-cheat locks its process down soon after. */
  raisePriority(pid, priority) {
    const level = { AboveNormal: os.constants.priority.PRIORITY_ABOVE_NORMAL, High: os.constants.priority.PRIORITY_HIGH }[priority];
    if (level === undefined || !pid) return;
    try { os.setPriority(pid, level); this.log(`Roblox CPU priority: ${priority}.`); }
    catch (e) { this.log(`[warn] Windows wouldn't change Roblox's CPU priority (${e.code || e.message}).`); }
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
      if (this.feed) { this.feed.stop(); this.feed = null; }
      this.current = null;
      this.emit('game', null);
      this.emit('state', 'closed');
    }
  }

  /** Watches until every Roblox window is gone, and says so if Roblox never really opened. */
  monitor() {
    if (this.feed) return;
    const detector = this.detector = new CloseDetector();
    this.feed = this.makeFeed((sample) => {
      if (!this.running || this.busy || !detector.update(sample)) return;
      const x = this.lastExit;
      if (!detector.sawWindow && x && x.code) {
        const hex = '0x' + (x.code >>> 0).toString(16);
        this.log(`[error] Roblox closed ${Math.round(x.after / 1000)}s after starting, code ${hex}.`);
        this.emit('crashed', `Roblox closed right after starting (${hex}). Restart your PC and try again. If it keeps happening, turn off imported packs or use Settings → Reinstall.`);
      } else this.log('Roblox closed.');
      this.setRunning(false);
    }).start();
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

module.exports = { Launcher, argFor, robloxStatus, parseSample, StatusFeed, CloseDetector };
