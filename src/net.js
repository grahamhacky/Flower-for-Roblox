'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const fsx = require('./fsx');

const UA = 'FlowerRoblox/1.0 (+https://github.com/grahamhacky/Flower-for-Roblox)';

async function request(url, opts = {}, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) }, signal: AbortSignal.timeout(opts.timeout || 20000) });
      if (res.status >= 500 || res.status === 429) throw new Error(`${res.status} from ${new URL(url).host}`);
      return res;
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastErr;
}

async function getJson(url, opts) {
  const res = await request(url, { ...opts, headers: { Accept: 'application/json', ...((opts && opts.headers) || {}) } });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return res.json();
}

async function postJson(url, body) {
  const res = await request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Accept: 'application/json' } });
  if (!res.ok) throw new Error(`POST ${url} → ${res.status}`);
  return res.json();
}

async function getText(url) {
  const res = await request(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return res.text();
}

const md5File = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('md5');
  fs.createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
});

/** Streams one URL to `file`, giving up only when no data arrives for `stallMs` (slow internet is fine). */
async function fetchTo(url, file, onChunk, stallMs) {
  const ac = new AbortController();
  let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => ac.abort(new Error(`${new URL(url).host} stopped responding`)), stallMs); };
  alive();
  const hash = crypto.createHash('md5');
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ac.signal });
    if (!res.ok || !res.body) throw new Error(`GET ${url} → ${res.status}`);
    const tap = async function* () { for await (const chunk of res.body) { alive(); hash.update(chunk); onChunk(chunk.length); yield chunk; } };
    await pipeline(tap, fs.createWriteStream(file));
  } finally { clearTimeout(timer); }
  return hash.digest('hex');
}

/**
 * Downloads to dest from the first of `urls` that delivers it, reporting bytes as they arrive.
 * When md5 is given the file must match it; a bad copy is thrown away and the next try starts over.
 */
async function download(urls, dest, { md5, onBytes = () => {}, stallMs = 30000, rounds = 2 } = {}) {
  const list = [].concat(urls);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (md5 && fs.existsSync(dest) && (await md5File(dest)) === md5) { onBytes(fs.statSync(dest).size); return dest; }
  let lastErr;
  for (let r = 0; r < rounds; r++) {
    for (const url of list) {
      const tmp = dest + '.part';
      let counted = 0;
      try {
        const got = await fetchTo(url, tmp, (n) => { counted += n; onBytes(n); }, stallMs);
        if (md5 && got !== md5) throw new Error(`Checksum mismatch for ${path.basename(new URL(url).pathname)}`);
        fsx.rename(tmp, dest);
        return dest;
      } catch (e) {
        lastErr = e;
        if (counted) onBytes(-counted); // roll progress back for the next try
        try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
        if (e.code === 'ENOSPC') throw new Error('Your disk is full. Free up about 1 GB and try again.');
      }
    }
  }
  throw lastErr;
}

module.exports = { request, getJson, postJson, getText, download, md5File, UA };
