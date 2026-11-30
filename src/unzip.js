'use strict';
/*
 * Zip extraction that copes with how Roblox builds its packages: Windows backslash paths and
 * stray root entries like "\" — which stricter extractors reject as "absolute path: /".
 * Every entry is normalised and must stay inside the target folder.
 */
const fs = require('fs');
const path = require('path');
const yauzl = require('yauzl');

/** Turns a raw zip entry name into a safe relative path, or null to skip it. */
function cleanName(raw) {
  const parts = String(raw).replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
  if (!parts.length) return null;                       // "\", "/", "./" — root markers
  if (/^[a-zA-Z]:$/.test(parts[0])) parts.shift();      // "C:\..." just in case
  if (parts.some((p) => p === '..')) return null;        // never write outside the target
  return parts.length ? parts.join('/') : null;
}

function decode(buf, utf8) {
  return utf8 ? buf.toString('utf8') : buf.toString('latin1');
}

function extract(zipFile, targetDir) {
  const root = path.resolve(targetDir);
  return new Promise((resolve, reject) => {
    yauzl.open(zipFile, { lazyEntries: true, decodeStrings: false, autoClose: true }, (err, zip) => {
      if (err) return reject(err);
      let done = false;
      const fail = (e) => { if (!done) { done = true; zip.close(); reject(e); } };
      zip.on('error', fail);
      zip.on('end', () => { if (!done) { done = true; resolve(); } });
      zip.on('entry', (entry) => {
        const utf8 = (entry.generalPurposeBitFlag & 0x800) !== 0;
        const rawName = decode(entry.fileName, utf8);
        const rel = cleanName(rawName);
        const isDir = /[\\/]$/.test(rawName);
        if (!rel) return zip.readEntry();
        const dest = path.join(root, ...rel.split('/'));
        if (dest !== root && !dest.startsWith(root + path.sep)) return zip.readEntry();
        if (isDir) {
          fs.mkdirSync(dest, { recursive: true });
          return zip.readEntry();
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        zip.openReadStream(entry, (e, stream) => {
          if (e) return fail(e);
          const out = fs.createWriteStream(dest);
          stream.on('error', fail);
          out.on('error', fail);
          out.on('finish', () => zip.readEntry());
          stream.pipe(out);
        });
      });
      zip.readEntry();
    });
  });
}

module.exports = { extract, cleanName };
