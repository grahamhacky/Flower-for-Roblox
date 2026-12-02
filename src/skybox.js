'use strict';
/*
 * 360° panorama (equirectangular) → Roblox skybox faces.
 *
 * Face layout matches Roblox's default sky, worked out from where its six images meet:
 * turning right you see Bk → Rt → Ft → Lf, with Up and Dn rotated to line up with them.
 * tools/make_skies.py uses the same table.
 */

// [center, right, up] per face; pixel (x, y) in 0..1 → center + (2x−1)·right + (1−2y)·up
const FACES = {
  bk: [[0, 0, -1], [1, 0, 0], [0, 1, 0]],
  rt: [[1, 0, 0], [0, 0, 1], [0, 1, 0]],
  ft: [[0, 0, 1], [-1, 0, 0], [0, 1, 0]],
  lf: [[-1, 0, 0], [0, 0, -1], [0, 1, 0]],
  up: [[0, 1, 0], [0, 0, 1], [-1, 0, 0]],
  dn: [[0, -1, 0], [0, 0, 1], [1, 0, 0]],
};
// Current Roblox builds ship the six default faces in content-textures3.zip, which unpacks to
// PlatformContent/pc/textures/sky/. (content/textures/ has no sky folder any more.)
const FACE_FILE = (f) => `PlatformContent/pc/textures/sky/sky512_${f}.tex`;

/** Bilinear sample of an RGBA image at (u, v) in 0..1, wrapping horizontally. */
function sample(img, u, v, out, o) {
  const { width: w, height: h, data } = img;
  const x = u * w - 0.5, y = Math.min(h - 1, Math.max(0, v * h - 0.5));
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const xa = ((x0 % w) + w) % w, xb = (xa + 1) % w, yb = Math.min(h - 1, y0 + 1);
  for (let c = 0; c < 3; c++) {
    const p00 = data[(y0 * w + xa) * 4 + c], p10 = data[(y0 * w + xb) * 4 + c];
    const p01 = data[(yb * w + xa) * 4 + c], p11 = data[(yb * w + xb) * 4 + c];
    out[o + c] = Math.round((p00 * (1 - fx) + p10 * fx) * (1 - fy) + (p01 * (1 - fx) + p11 * fx) * fy);
  }
  out[o + 3] = 255;
}

/** Direction → equirect (u, v). The middle of the photo ends up on the Bk face; turning right moves right in the photo. */
function dirToUV(x, y, z) {
  const u = 0.5 + Math.atan2(x, -z) / (2 * Math.PI);
  const v = 0.5 - Math.asin(Math.max(-1, Math.min(1, y))) / Math.PI;
  return [u, v];
}

/**
 * Converts an RGBA panorama { width, height, data } into six square RGBA faces.
 * Returns { bk: {width, height, data}, … }.
 */
function panoramaToFaces(img, size) {
  const n = size || faceSizeFor(img.width);
  const faces = {};
  for (const [name, [c, r, u]] of Object.entries(FACES)) {
    const data = Buffer.alloc(n * n * 4);
    for (let py = 0; py < n; py++) {
      const ty = 1 - 2 * ((py + 0.5) / n);
      for (let px = 0; px < n; px++) {
        const tx = 2 * ((px + 0.5) / n) - 1;
        let dx = c[0] + tx * r[0] + ty * u[0];
        let dy = c[1] + tx * r[1] + ty * u[1];
        let dz = c[2] + tx * r[2] + ty * u[2];
        const len = Math.hypot(dx, dy, dz);
        dx /= len; dy /= len; dz /= len;
        const [uu, vv] = dirToUV(dx, dy, dz);
        sample(img, uu, vv, data, (py * n + px) * 4);
      }
    }
    faces[name] = { width: n, height: n, data };
  }
  return faces;
}

/** A quarter of the panorama width, rounded to a power of two, between 256 and 1024. */
function faceSizeFor(panoWidth) {
  const q = Math.max(256, Math.min(1024, panoWidth / 4));
  return 2 ** Math.round(Math.log2(q));
}

/** Horizon strip preview (Bk Rt Ft Lf) from faces, as RGBA. */
function previewStrip(faces, facePx = 160) {
  const top = Math.floor(facePx * 0.18), bottom = Math.floor(facePx * 0.62);
  const w = facePx * 4, h = bottom - top;
  const data = Buffer.alloc(w * h * 4);
  ['bk', 'rt', 'ft', 'lf'].forEach((f, i) => {
    const src = faces[f];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < facePx; x++) {
        const sx = Math.min(src.width - 1, Math.floor((x / facePx) * src.width));
        const sy = Math.min(src.height - 1, Math.floor(((y + top) / facePx) * src.height));
        src.data.copy(data, (y * w + i * facePx + x) * 4, (sy * src.width + sx) * 4, (sy * src.width + sx) * 4 + 4);
      }
    }
  });
  return { width: w, height: h, data };
}

module.exports = { FACES, FACE_FILE, panoramaToFaces, faceSizeFor, previewStrip, dirToUV };
