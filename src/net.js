'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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

/**
 * Downloads url → dest, streaming, reporting bytes as they arrive. When md5 is given the
 * finished file must match it, otherwise it's deleted and the download is retried.
 */
async function download(url, dest, { md5, onBytes } = {}, tries = 3) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (md5 && fs.existsSync(dest) && (await md5File(dest)) === md5) { onBytes && onBytes(fs.statSync(dest).size); return dest; }
  let lastErr;
  for (let i = 0; i < tries; i++) {
    const tmp = dest + '.part';
    let counted = 0;
    try {
      const res = await request(url, { timeout: 120000 }, 2);
      if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
      const out = fs.createWriteStream(tmp);
      const hash = crypto.createHash('md5');
      for await (const chunk of res.body) {
        hash.update(chunk);
        counted += chunk.length;
        onBytes && onBytes(chunk.length);
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      }
      await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
      const got = hash.digest('hex');
      if (md5 && got !== md5) throw new Error(`Checksum mismatch for ${path.basename(dest)}`);
      fs.renameSync(tmp, dest);
      return dest;
    } catch (e) {
      lastErr = e;
      onBytes && counted && onBytes(-counted); // roll progress back for the retry
      try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    }
  }
  throw lastErr;
}

module.exports = { request, getJson, postJson, getText, download, md5File, UA };
