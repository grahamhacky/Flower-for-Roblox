"""Builds the bundled sky packs (resources/packs/sky-*/content/textures/sky/sky512_*.tex).

Every pixel is computed from its 3D view direction, so the six faces meet without seams.
The face layout matches Roblox's default sky (worked out from its edges):
  looking around to the right: Bk -> Rt -> Ft -> Lf; Up/Dn oriented as below.
Roblox reads these .tex files as PNG data, like community sky packs do.
"""
import os, sys, math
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

def sky_clear(d):
    y = d[..., 1]
    col = ramp([(0, (150, 186, 220)), (0.5, (214, 232, 246)), (0.53, (170, 210, 245)), (0.75, (96, 160, 230)), (1, (54, 114, 210))], (y + 1) / 2)
    core, halo = sun_glow(d, (0.4, 0.55, 0.7), 2500, 30)
    return col + core[..., None] * np.array([255, 250, 235]) + halo[..., None] * np.array([255, 245, 220]) * 0.25

SKIES = {'sky-dusk': sky_dusk, 'sky-night': sky_night, 'sky-pastel': sky_pastel, 'sky-aurora': sky_aurora, 'sky-space': sky_space, 'sky-clear': sky_clear}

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
        d = os.path.join(ROOT, pid, 'content', 'textures', 'sky')
        faces = {k: Image.open(os.path.join(d, f'sky512_{k}.tex')).convert('RGB') for k in FACES}
        preview(faces).save(os.path.join(ROOT, '_previews', pid + '.png'))

if __name__ == '__main__':
    if sys.argv[1:] == ['--previews']:
        previews_only(); sys.exit(0)
    only = sys.argv[1:] or list(SKIES)
    for pid in only:
        faces = render(SKIES[pid])
        d = os.path.join(ROOT, pid, 'content', 'textures', 'sky'); os.makedirs(d, exist_ok=True)
        for k, im in faces.items():
            im.save(os.path.join(d, f'sky512_{k}.tex'), format='PNG', optimize=True)
        os.makedirs(os.path.join(ROOT, '_previews'), exist_ok=True)
        preview(faces).save(os.path.join(ROOT, '_previews', pid + '.png'))
        sz = sum(os.path.getsize(os.path.join(d, f)) for f in os.listdir(d))
        print(pid, f'{sz / 1e6:.1f} MB')
