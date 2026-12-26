'use strict';
/*
 * Roblox's sky512_*.tex files are DDS textures with BC1 (DXT1) blocks, not PNGs with another
 * extension — Roblox's own six faces are DDS, and that is what the client's texture loader expects.
 * This encodes an RGBA image into a DDS (magic "DDS ", fourCC "DXT1") with a full mip chain,
 * and decodes it back for previews and tests.
 */

const DDSD = { CAPS: 0x1, HEIGHT: 0x2, WIDTH: 0x4, PIXELFORMAT: 0x1000, MIPMAPCOUNT: 0x20000, LINEARSIZE: 0x80000 };
const DDPF_FOURCC = 0x4;
const DDSCAPS_TEXTURE = 0x1000;

function header(width, height, mips) {
  const b = Buffer.alloc(128);
  b.write('DDS ', 0, 'ascii');
  b.writeUInt32LE(124, 4);
  b.writeUInt32LE(DDSD.CAPS | DDSD.HEIGHT | DDSD.WIDTH | DDSD.PIXELFORMAT | DDSD.MIPMAPCOUNT | DDSD.LINEARSIZE, 8);
  b.writeUInt32LE(height, 12);
  b.writeUInt32LE(width, 16);
  b.writeUInt32LE(Math.max(1, Math.ceil(width / 4)) * Math.max(1, Math.ceil(height / 4)) * 8, 20);
  b.writeUInt32LE(0, 24); // depth
  b.writeUInt32LE(mips, 28);
  b.writeUInt32LE(32, 76); // pixel format size
  b.writeUInt32LE(DDPF_FOURCC, 80);
  b.write('DXT1', 84, 'ascii');
  b.writeUInt32LE(DDSCAPS_TEXTURE, 108);
  return b;
}

const to565 = (r, g, b) => (((r >> 3) & 31) << 11) | (((g >> 2) & 63) << 5) | ((b >> 3) & 31);
const expand = (c) => [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31];

/** One BC1 (DXT1) block from 16 RGB pixels. Always uses the four-colour mode. */
function block(out, o, px) {
  let minR = 255, minG = 255, minB = 255, maxR = 0, maxG = 0, maxB = 0;
  for (let i = 0; i < 16; i++) {
    const p = i * 4;
    const r = px[p], g = px[p + 1], b = px[p + 2];
    if (r < minR) minR = r; if (r > maxR) maxR = r;
    if (g < minG) minG = g; if (g > maxG) maxG = g;
    if (b < minB) minB = b; if (b > maxB) maxB = b;
  }
  const c0 = to565(maxR, maxG, maxB), c1 = to565(minR, minG, minB);
  const p0 = expand(c0), p1 = expand(c1);
  const pal = [p0, p1, [(2 * p0[0] + p1[0]) / 3, (2 * p0[1] + p1[1]) / 3, (2 * p0[2] + p1[2]) / 3],
    [(p0[0] + 2 * p1[0]) / 3, (p0[1] + 2 * p1[1]) / 3, (p0[2] + 2 * p1[2]) / 3]];
  let bits = 0;
  for (let i = 0; i < 16; i++) {
    const p = i * 4, r = px[p], g = px[p + 1], b = px[p + 2];
    let best = 0, bestD = Infinity;
    for (let k = 0; k < 4; k++) {
      const q = pal[k];
      const d = (r - q[0]) ** 2 + (g - q[1]) ** 2 + (b - q[2]) ** 2;
      if (d < bestD) { bestD = d; best = k; }
    }
    bits |= best << (i * 2);
  }
  out.writeUInt16LE(c0, o);
  out.writeUInt16LE(c1, o + 2);
  out.writeUInt32LE(bits >>> 0, o + 4);
}

/** Encodes RGBA into a DDS buffer, one BC1 block per 4×4 pixels. */
function encodeBC1(img) {
  const { width, height, data } = img;
  const bx = Math.max(1, Math.ceil(width / 4)), by = Math.max(1, Math.ceil(height / 4));
  const out = Buffer.alloc(bx * by * 8);
  const px = Buffer.alloc(64);
  for (let byi = 0; byi < by; byi++) {
    for (let bxi = 0; bxi < bx; bxi++) {
      for (let y = 0; y < 4; y++) {
        const sy = Math.min(height - 1, byi * 4 + y);
        for (let x = 0; x < 4; x++) {
          const sx = Math.min(width - 1, bxi * 4 + x);
          const s = (sy * width + sx) * 4, d = (y * 4 + x) * 4;
          px[d] = data[s]; px[d + 1] = data[s + 1]; px[d + 2] = data[s + 2]; px[d + 3] = 255;
        }
      }
      block(out, (byi * bx + bxi) * 8, px);
    }
  }
  return out;
}

/** Box-filters an image to half size (at least 1×1). */
function halve(img) {
  const w = Math.max(1, Math.floor(img.width / 2)), h = Math.max(1, Math.floor(img.height / 2));
  const data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        const at = (px, py) => img.data[((Math.min(img.height - 1, py)) * img.width + Math.min(img.width - 1, px)) * 4 + c];
        data[(y * w + x) * 4 + c] = Math.round((at(x * 2, y * 2) + at(x * 2 + 1, y * 2) + at(x * 2, y * 2 + 1) + at(x * 2 + 1, y * 2 + 1)) / 4);
      }
    }
  }
  return { width: w, height: h, data };
}

/** RGBA image → DDS buffer with a full mip chain. */
function encodeDDS(img, { mipmaps = true } = {}) {
  const levels = [{ width: img.width, height: img.height, data: img.data }];
  while (mipmaps && (levels[levels.length - 1].width > 1 || levels[levels.length - 1].height > 1)) {
    levels.push(halve(levels[levels.length - 1]));
  }
  return Buffer.concat([header(img.width, img.height, levels.length), ...levels.map(encodeBC1)]);
}

/** DDS (DXT1) buffer → { width, height, data } RGBA, first mip level only. */
function decodeDDS(buf) {
  if (buf.length < 128 || buf.toString('ascii', 0, 4) !== 'DDS ') throw new Error('Not a DDS file');
  const height = buf.readUInt32LE(12), width = buf.readUInt32LE(16);
  const fourCC = buf.toString('ascii', 84, 88);
  if (fourCC !== 'DXT1') throw new Error(`Unsupported DDS format: ${fourCC}`);
  const bx = Math.max(1, Math.ceil(width / 4)), by = Math.max(1, Math.ceil(height / 4));
  const data = Buffer.alloc(width * height * 4);
  for (let byi = 0; byi < by; byi++) {
    for (let bxi = 0; bxi < bx; bxi++) {
      const o = 128 + (byi * bx + bxi) * 8;
      const c0 = buf.readUInt16LE(o), c1 = buf.readUInt16LE(o + 2), bits = buf.readUInt32LE(o + 4);
      const p0 = expand(c0), p1 = expand(c1);
      const pal = c0 > c1
        ? [p0, p1, [(2 * p0[0] + p1[0]) / 3, (2 * p0[1] + p1[1]) / 3, (2 * p0[2] + p1[2]) / 3], [(p0[0] + 2 * p1[0]) / 3, (p0[1] + 2 * p1[1]) / 3, (p0[2] + 2 * p1[2]) / 3]]
        : [p0, p1, [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2], [0, 0, 0]];
      for (let i = 0; i < 16; i++) {
        const x = bxi * 4 + (i % 4), y = byi * 4 + Math.floor(i / 4);
        if (x >= width || y >= height) continue;
        const k = (bits >>> (i * 2)) & 3, d = (y * width + x) * 4;
        data[d] = Math.round(pal[k][0]); data[d + 1] = Math.round(pal[k][1]);
        data[d + 2] = Math.round(pal[k][2]); data[d + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

module.exports = { encodeDDS, decodeDDS, encodeBC1 };
