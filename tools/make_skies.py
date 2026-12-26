"""Builds the bundled sky packs (resources/packs/sky-*/PlatformContent/pc/textures/sky/sky512_*.tex).

Every pixel is computed from its 3D view direction, so the six faces meet without seams.
The face layout matches Roblox's default sky (worked out from its edges):
  looking around to the right: Bk -> Rt -> Ft -> Lf; Up/Dn oriented as below.
Each .tex is a DDS texture with BC1 (DXT1) blocks and a mip chain, the same format as
Roblox's own faces. They replace PlatformContent/pc/textures/sky/sky512_*.tex
(from content-textures3.zip).
"""
import os, sys, math, struct
import numpy as np
from PIL import Image

N = int(os.environ.get('SKY_SIZE', '1024'))
ROOT = os.path.join(os.path.dirname(__file__), '..', 'resources', 'packs')

# (center, right, up) for each face; pixel (x,y) in [0,1] -> c + (2x-1) r + (1-2y) u
FACES = {
    'bk': ((0, 0, -1), (1, 0, 0), (0, 1, 0)),
    'rt': ((1, 0, 0), (0, 0, 1), (0, 1, 0)),
    'ft': ((0, 0, 1), (-1, 0, 0), (0, 1, 0)),
    'lf': ((-1, 0, 0), (0, 0, -1), (0, 1, 0)),
    'up': ((0, 1, 0), (0, 0, 1), (-1, 0, 0)),
    'dn': ((0, -1, 0), (0, 0, 1), (1, 0, 0)),
}

def face_dirs(face, n=N):
    c, r, u = (np.array(v, float) for v in FACES[face])
    t = (np.arange(n) + 0.5) / n
    x, y = np.meshgrid(t, t)
    d = c[None, None] + (2 * x - 1)[..., None] * r + (1 - 2 * y)[..., None] * u
    return d / np.linalg.norm(d, axis=-1, keepdims=True)

# ---------- smooth 3D value noise (continuous across faces) ----------
rng = np.random.default_rng(1234)
PERM = rng.permutation(256); PERM = np.concatenate([PERM, PERM])
GRAD = rng.random(256)
def vnoise(p):
    pi = np.floor(p).astype(int); pf = p - pi
    w = pf * pf * (3 - 2 * pf)
    def h(ix, iy, iz): return GRAD[PERM[PERM[PERM[ix & 255] + (iy & 255)] + (iz & 255)]]
    x0, y0, z0 = pi[..., 0], pi[..., 1], pi[..., 2]
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                wt = (w[..., 0] if dx else 1 - w[..., 0]) * (w[..., 1] if dy else 1 - w[..., 1]) * (w[..., 2] if dz else 1 - w[..., 2])
                out = out + wt * h(x0 + dx, y0 + dy, z0 + dz)
    return out
def fbm(p, octaves=5):
    s, a, f = 0, 0.5, 1
    for _ in range(octaves):
        s = s + a * vnoise(p * f); f *= 2.03; a *= 0.5
    return s

def lerp(a, b, t): return a + (b - a) * t
def ramp(stops, t):
    """stops: [(pos, (r,g,b)), ...] → colour for t (array)."""
    t = np.clip(t, 0, 1); out = np.zeros(t.shape + (3,))
    for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
        m = (t >= p0) & (t <= p1)
        k = ((t - p0) / max(p1 - p0, 1e-6))[..., None]
        out[m] = (np.array(c0) + (np.array(c1) - np.array(c0)) * k)[m]
    return out

def stars(d, density, size=1.0, seed=5):
    """Point stars hashed on a fine 3D grid of directions, so they never cut at face edges."""
    g = d * 260 * size
    cell = np.floor(g); f = g - cell
    h = np.sin((cell * np.array([12.9898, 78.233, 37.719])).sum(-1) + seed) * 43758.5453
    h = h - np.floor(h)
    on = h > 1 - density
    jitter = np.stack([np.modf(h * k)[0] for k in (11.3, 17.7, 23.1)], -1)
    dist = np.linalg.norm(f - (0.25 + 0.5 * jitter), axis=-1)
    bright = np.clip(1 - dist / 0.22, 0, 1) ** 2 * on * (0.5 + 0.5 * np.modf(h * 91.7)[0])
    return bright

def sun_glow(d, sdir, tight, wide):
    s = np.array(sdir, float); s /= np.linalg.norm(s)
    cosang = np.clip((d * s).sum(-1), -1, 1)
    return np.exp((cosang - 1) * tight), np.exp((cosang - 1) * wide)

# ---------- skies ----------
def sky_dusk(d):
    y = d[..., 1]
    col = ramp([(0, (58, 34, 58)), (0.42, (120, 62, 92)), (0.5, (246, 160, 150)), (0.56, (255, 196, 160)), (0.7, (214, 140, 170)), (1, (52, 40, 88))], (y + 1) / 2)
    core, halo = sun_glow(d, (0.2, 0.06, 1), 900, 14)
    col += core[..., None] * np.array([255, 236, 200]) * 0.9 + halo[..., None] * np.array([255, 170, 120]) * 0.45
    cl = fbm(d * np.array([2.2, 7.5, 2.2]) + 3.1)
    band = np.clip((y - 0.02) / 0.35, 0, 1) * np.clip((0.55 - y) / 0.3, 0, 1)
    c = np.clip((cl - 0.52) * 3.2, 0, 1) * band
    cloud = lerp(np.array([255, 190, 200]), np.array([140, 80, 120]), np.clip(y * 2, 0, 1)[..., None])
    return lerp(col, cloud, (c * 0.75)[..., None])

def sky_night(d):
    y = d[..., 1]
    col = ramp([(0, (8, 6, 14)), (0.48, (30, 18, 40)), (0.52, (64, 34, 66)), (0.62, (22, 16, 44)), (1, (6, 6, 18))], (y + 1) / 2)
    neb = fbm(d * 2.6 + 9.4) ; neb2 = fbm(d * 5.1 + 1.7)
    nb = np.clip((neb - 0.48) * 2.5, 0, 1) * np.clip(y * 1.6 + 0.2, 0, 1)
    col += nb[..., None] * lerp(np.array([150, 40, 110]), np.array([70, 50, 160]), neb2[..., None]) * 0.55
    st = stars(d, 0.018) * (y > -0.05)
    col += st[..., None] * np.array([255, 240, 250])
    moon_core, moon_halo = sun_glow(d, (-0.5, 0.45, -0.7), 6000, 60)
    col += np.clip(moon_core * 1.4, 0, 1)[..., None] * np.array([255, 240, 235]) + moon_halo[..., None] * np.array([120, 90, 140]) * 0.25
    return col

def sky_pastel(d):
    y = d[..., 1]
    col = ramp([(0, (196, 182, 214)), (0.5, (250, 224, 232)), (0.6, (214, 214, 246)), (1, (150, 176, 236))], (y + 1) / 2)
    cl = fbm(d * np.array([1.6, 4.2, 1.6]) + 20.0, 6)
    c = np.clip((cl - 0.5) * 3.0, 0, 1) * np.clip(y * 3, 0, 1)
    shade = np.clip(fbm(d * 6 + 4) * 1.2, 0, 1)[..., None]
    cloud = lerp(np.array([255, 250, 252]), np.array([226, 206, 230]), shade)
    return lerp(col, cloud, (c * 0.9)[..., None])

def sky_aurora(d):
    y = d[..., 1]
    col = ramp([(0, (4, 10, 14)), (0.5, (10, 26, 34)), (0.56, (12, 22, 40)), (1, (4, 6, 18))], (y + 1) / 2)
    col += stars(d, 0.012, seed=9)[..., None] * np.array([230, 245, 255]) * (y > 0)[..., None]
    ang = np.arctan2(d[..., 0], -d[..., 2])
    wave = 0.32 + 0.1 * np.sin(ang * 2 + 0.6) + 0.05 * np.sin(ang * 5.0 + 1.3) + 0.06 * (fbm(d * 3 + 2) - 0.5)
    ribbon = np.exp(-((y - wave) / 0.03) ** 2) * 0.6
    above = np.clip(y - wave, 0, None)
    curtain = (y > wave) * np.exp(-above / 0.22) * np.clip(1 - np.exp(-(y - wave + 0.01) / 0.015), 0, 1)
    rays = 0.72 + 0.28 * np.sin(ang * 46 + fbm(d * np.array([6, 1.5, 6])) * 9)
    fold = 0.6 + 0.4 * fbm(d * np.array([3, 0.8, 3]) + 5)
    a = np.clip(ribbon + curtain * 0.8 * rays * fold, 0, 1) * np.clip(y * 4, 0, 1)
    tint = lerp(np.array([70, 250, 160]), np.array([230, 100, 210]), np.clip(above / 0.32, 0, 1)[..., None])
    return col + a[..., None] * tint * 0.8

def sky_space(d):
    col = np.full(d.shape[:-1] + (3,), 3.0)
    gal_n = np.array([0.35, 0.8, 0.48]); gal_n /= np.linalg.norm(gal_n)
    band = np.exp(-((d * gal_n).sum(-1) / 0.22) ** 2)
    dust = fbm(d * 4.5 + 7)
    col += (band * np.clip(dust * 1.4 - 0.2, 0, 1))[..., None] * np.array([120, 90, 150]) * 0.8
    col += (band * np.clip(fbm(d * 9 + 3) - 0.55, 0, 1) * 2)[..., None] * np.array([255, 170, 210]) * 0.5
    col += stars(d, 0.03, seed=3)[..., None] * np.array([255, 255, 255])
    col += stars(d, 0.08 * 1, size=2.1, seed=11)[..., None] * np.array([200, 210, 255]) * 0.5 * band[..., None]
    return col

def sky_sunrise(d):
    y = d[..., 1]
    col = ramp([(0, (34, 38, 72)), (0.44, (74, 86, 132)), (0.485, (238, 166, 138)),
                (0.52, (255, 216, 164)), (0.6, (255, 186, 148)), (0.8, (148, 134, 184)),
                (1, (42, 54, 112))], (y + 1) / 2)
    core, halo = sun_glow(d, (-0.4, 0.02, 1), 1500, 20)
    col += core[..., None] * np.array([255, 244, 214]) + halo[..., None] * np.array([255, 178, 124]) * 0.5
    cl = fbm(d * np.array([1.9, 11.0, 1.9]) + 7.0, 5)
    band = np.clip((y + 0.03) / 0.1, 0, 1) * np.clip((0.36 - y) / 0.22, 0, 1)
    c = np.clip((cl - 0.54) * 3.4, 0, 1) * band
    lit = np.clip(1 - (y - 0.06) * 3.2, 0, 1)[..., None]
    cloud = lerp(np.array([255, 204, 184]), np.array([142, 112, 148]), lit)
    return lerp(col, cloud, (c * 0.82)[..., None])

def sky_storm(d):
    y = d[..., 1]
    col = ramp([(0, (24, 30, 40)), (0.42, (56, 66, 82)), (0.5, (122, 136, 152)),
                (0.56, (154, 166, 178)), (0.74, (68, 78, 96)), (1, (28, 36, 48))], (y + 1) / 2)
    shape = fbm(d * np.array([1.6, 4.0, 1.6]) + 11.0, 6)
    detail = fbm(d * np.array([4.5, 9.0, 4.5]) + 2.3, 5)
    heavy = np.clip((shape - 0.45) * 3.2, 0, 1) * np.clip(y * 2.4 + 0.4, 0, 1)
    tone = np.clip((shape - 0.34) * 1.8 + (detail - 0.5) * 0.55, 0, 1)
    thick = lerp(np.array([30, 34, 44]), np.array([152, 162, 178]), tone[..., None])
    col = lerp(col, thick, (heavy * 0.92)[..., None])
    gap = np.clip((fbm(d * 1.7 + 31.0) - 0.6) * 5.0, 0, 1) * np.clip(0.5 - y, 0, 0.45) * 2.2
    col += gap[..., None] * np.array([255, 226, 186]) * 0.7
    rain = fbm(d * np.array([26.0, 0.7, 26.0]) + 3.0)
    col -= (np.clip(rain - 0.5, 0, 1) * 0.25 * np.clip(y * 3 + 0.4, 0, 1))[..., None] * np.array([78, 88, 102])
    return col

def sky_neon(d):
    y = d[..., 1]
    col = ramp([(0, (12, 8, 26)), (0.44, (32, 16, 58)), (0.492, (186, 40, 132)),
                (0.515, (255, 96, 148)), (0.56, (74, 26, 108)), (0.78, (20, 26, 78)),
                (1, (6, 8, 28))], (y + 1) / 2)
    ang = np.arctan2(d[..., 0], -d[..., 2])
    glow = np.exp(-((y - 0.505) / 0.045) ** 2)
    col += (glow * np.clip(0.55 + 0.45 * np.sin(ang * 3 + 0.9), 0, 1))[..., None] * np.array([255, 52, 132]) * 0.4
    cool = np.exp(-((y - 0.72) / 0.09) ** 2) * np.clip(0.4 + 0.6 * np.sin(ang * 2 - 1.2), 0, 1)
    col += cool[..., None] * np.array([64, 196, 255]) * 0.22
    st = stars(d, 0.01, seed=17) * np.clip((y - 0.12) * 5, 0, 1)
    col += st[..., None] * np.array([220, 230, 255])
    haze = fbm(d * np.array([3.0, 1.2, 3.0]) + 6.0)
    col += (np.clip(haze - 0.55, 0, 1) * np.clip(0.6 - y, 0, 0.35) * 1.6)[..., None] * np.array([255, 120, 170]) * 0.3
    return col

def sky_frost(d):
    y = d[..., 1]
    col = ramp([(0, (190, 202, 218)), (0.45, (222, 231, 242)), (0.5, (240, 246, 252)),
                (0.57, (204, 220, 240)), (0.78, (148, 180, 218)), (1, (94, 134, 188))], (y + 1) / 2)
    core, halo = sun_glow(d, (0.55, 0.14, 0.8), 9000, 40)
    col += core[..., None] * np.array([255, 255, 255]) * 0.9 + halo[..., None] * np.array([206, 230, 255]) * 0.35
    cir = fbm(d * np.array([2.4, 7.4, 2.4]) + 17.0, 6)
    wisp = np.clip((cir - 0.56) * 3.2, 0, 1) * np.clip((y - 0.03) / 0.16, 0, 1) * np.clip((0.5 - y) / 0.2, 0, 1)
    return lerp(col, np.array([255, 255, 255]), (wisp * 0.5)[..., None])

def sky_clear(d):
    y = d[..., 1]
    col = ramp([(0, (150, 186, 220)), (0.5, (214, 232, 246)), (0.53, (170, 210, 245)), (0.75, (96, 160, 230)), (1, (54, 114, 210))], (y + 1) / 2)
    core, halo = sun_glow(d, (0.4, 0.55, 0.7), 2500, 30)
    return col + core[..., None] * np.array([255, 250, 235]) + halo[..., None] * np.array([255, 245, 220]) * 0.25

SKIES = {
    'sky-dusk': sky_dusk, 'sky-night': sky_night, 'sky-pastel': sky_pastel,
    'sky-aurora': sky_aurora, 'sky-space': sky_space, 'sky-clear': sky_clear,
    'sky-sunrise': sky_sunrise, 'sky-storm': sky_storm, 'sky-neon': sky_neon, 'sky-frost': sky_frost,
}

# ---------- DDS (DXT1/BC1), the format Roblox's sky faces use ----------
def _to565(rgb):
    r = (rgb[..., 0].astype(np.uint16) >> 3) & 31
    g = (rgb[..., 1].astype(np.uint16) >> 2) & 63
    b = (rgb[..., 2].astype(np.uint16) >> 3) & 31
    return (r << 11) | (g << 5) | b

def _expand565(c):
    r = ((c >> 11) & 31).astype(np.float32) * 255 / 31
    g = ((c >> 5) & 63).astype(np.float32) * 255 / 63
    b = (c & 31).astype(np.float32) * 255 / 31
    return np.stack([r, g, b], -1)

def encode_bc1(rgb):
    h, w, _ = rgb.shape
    if h % 4 or w % 4:
        rgb = np.pad(rgb, ((0, (-h) % 4), (0, (-w) % 4), (0, 0)), mode='edge')
    blocks = rgb.reshape(rgb.shape[0] // 4, 4, rgb.shape[1] // 4, 4, 3).transpose(0, 2, 1, 3, 4).reshape(-1, 16, 3)
    c0 = _to565(blocks.max(1).astype(np.uint8))
    c1 = _to565(blocks.min(1).astype(np.uint8))
    p0, p1 = _expand565(c0), _expand565(c1)
    pal = np.stack([p0, p1, (2 * p0 + p1) / 3, (p0 + 2 * p1) / 3], 1)
    idx = (((blocks[:, :, None, :] - pal[:, None, :, :]) ** 2).sum(-1)).argmin(-1).astype(np.uint32)
    bits = np.zeros(len(blocks), np.uint32)
    for i in range(16):
        bits |= idx[:, i] << (2 * i)
    out = np.empty((len(blocks), 8), np.uint8)
    out[:, 0] = c0 & 0xFF; out[:, 1] = c0 >> 8
    out[:, 2] = c1 & 0xFF; out[:, 3] = c1 >> 8
    for k in range(4):
        out[:, 4 + k] = (bits >> (8 * k)) & 0xFF
    return out.tobytes()

def dds_header(w, h, mips):
    flags = 0x1 | 0x2 | 0x4 | 0x1000 | 0x20000 | 0x80000  # caps | height | width | pixelformat | mipcount | linearsize
    head = struct.pack('<IIIIIII', 124, flags, h, w, max(1, (w + 3) // 4) * max(1, (h + 3) // 4) * 8, 0, mips)
    pf = struct.pack('<II4sIIIII', 32, 0x4, b'DXT1', 0, 0, 0, 0, 0)
    return b'DDS ' + head + b'\0' * 44 + pf + struct.pack('<IIIII', 0x1000, 0, 0, 0, 0)

def encode_dds(im):
    levels = [np.asarray(im.convert('RGB'), np.uint8)]
    while levels[-1].shape[0] > 1 or levels[-1].shape[1] > 1:
        p = levels[-1]
        levels.append(np.asarray(Image.fromarray(p).resize((max(1, p.shape[1] // 2), max(1, p.shape[0] // 2)), Image.BOX), np.uint8))
    return dds_header(im.width, im.height, len(levels)) + b''.join(encode_bc1(l) for l in levels)

def render(fn, n=N):
    out = {}
    for face in FACES:
        img = np.clip(fn(face_dirs(face, n)), 0, 255)
        # ordered dither so gradients don't band
        bayer = (np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16 - 0.5)
        img = np.clip(img + np.tile(bayer, (n // 4, n // 4))[..., None], 0, 255)
        out[face] = Image.fromarray(img.astype(np.uint8), 'RGB')
    return out

def preview(faces, face_px=160):
    """A 360° horizon strip: Bk, Rt, Ft, Lf side by side (turning right), cropped around the horizon."""
    top, bottom = int(face_px * 0.18), int(face_px * 0.62)
    strip = Image.new('RGB', (face_px * 4, bottom - top))
    for i, f in enumerate(['bk', 'rt', 'ft', 'lf']):
        strip.paste(faces[f].resize((face_px, face_px), Image.LANCZOS).crop((0, top, face_px, bottom)), (i * face_px, 0))
    return strip

def previews_only():
    for pid in SKIES:
        d = os.path.join(ROOT, pid, 'PlatformContent', 'pc', 'textures', 'sky')
        faces = {k: Image.open(os.path.join(d, f'sky512_{k}.tex')).convert('RGB') for k in FACES}
        preview(faces).save(os.path.join(ROOT, '_previews', pid + '.png'))

if __name__ == '__main__':
    if sys.argv[1:] == ['--previews']:
        previews_only(); sys.exit(0)
    only = sys.argv[1:] or list(SKIES)
    for pid in only:
        faces = render(SKIES[pid])
        d = os.path.join(ROOT, pid, 'PlatformContent', 'pc', 'textures', 'sky'); os.makedirs(d, exist_ok=True)
        for k, im in faces.items():
            with open(os.path.join(d, f'sky512_{k}.tex'), 'wb') as fh:
                fh.write(encode_dds(im))
        os.makedirs(os.path.join(ROOT, '_previews'), exist_ok=True)
        preview(faces).save(os.path.join(ROOT, '_previews', pid + '.png'))
        sz = sum(os.path.getsize(os.path.join(d, f)) for f in os.listdir(d))
        print(pid, f'{sz / 1e6:.1f} MB')
