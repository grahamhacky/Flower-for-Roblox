'use strict';
/* File operations that survive Windows: antivirus and a closing Roblox can lock files for a moment. */
const fs = require('fs');

const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Runs fn, retrying briefly while a file is locked. */
function retry(fn, tries = 5, wait = 60) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) {
      if (!LOCKED.has(e.code) || i >= tries - 1) throw e;
      sleep(wait * (i + 1));
    }
  }
}
const rename = (a, b, tries) => retry(() => fs.renameSync(a, b), tries);
const rmrf = (p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });

/** True when both files hold the same bytes. */
function same(a, b) {
  try {
    if (fs.statSync(a).size !== fs.statSync(b).size) return false;
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch { return false; }
}

module.exports = { retry, rename, rmrf, same };
