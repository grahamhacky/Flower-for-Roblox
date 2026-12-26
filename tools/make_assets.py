"""Builds the bundled mod-pack assets (cursors, spinner, sounds, fonts) into resources/packs.

All art and audio here is generated from scratch; fonts are OFL (Google Fonts) static instances.
Usage: python3 tools/make_assets.py <dir with Google Fonts variable TTFs>
"""
import math, os, sys, subprocess, shutil, wave
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), '..', 'resources', 'packs')
S = 4  # supersampling

def out(*p):
    f = os.path.join(ROOT, *p); os.makedirs(os.path.dirname(f), exist_ok=True); return f

def canvas(size=64): return Image.new('RGBA', (size * S, size * S), (0, 0, 0, 0))
def finish(im, size=64): return im.resize((size, size), Image.LANCZOS)
def dim(im, a):
    im = im.copy(); px = np.array(im); px[..., 3] = (px[..., 3] * a).astype(np.uint8); return Image.fromarray(px)

INK = (20, 8, 14, 235); WHITE = (255, 255, 255, 255); PETAL = (244, 166, 192, 255); POLLEN = (255, 214, 120, 255)

# ---------------- cursors (64x64, hotspot at the centre like Roblox's) ----------------
def cursor_flower():
    im = canvas(); d = ImageDraw.Draw(im); c = 32 * S
    for outline in (True, False):
        for i in range(5):
            a = -math.pi / 2 + i * 2 * math.pi / 5
            px, py = c + math.cos(a) * 6.2 * S, c + math.sin(a) * 6.2 * S
            r = (6.4 if outline else 5.2) * S
            d.ellipse([px - r, py - r, px + r, py + r], fill=INK if outline else (240, 140, 176, 255))
    r = 3.6 * S; d.ellipse([c - r - 1.2 * S, c - r - 1.2 * S, c + r + 1.2 * S, c + r + 1.2 * S], fill=INK)
    d.ellipse([c - r, c - r, c + r, c + r], fill=POLLEN)
    return finish(im)

def cursor_dot():
    im = canvas(); d = ImageDraw.Draw(im); c = 32 * S
    for r, col in ((5.2, INK), (3.6, WHITE)):
        d.ellipse([c - r * S, c - r * S, c + r * S, c + r * S], fill=col)
    return finish(im)

def cursor_cross():
    im = canvas(); d = ImageDraw.Draw(im); c = 32 * S
    for w, col, grow in ((4.2, INK, 1.2), (2.0, WHITE, 0)):
        for (x0, y0, x1, y1) in ((c, c - 12 * S, c, c - 4 * S), (c, c + 4 * S, c, c + 12 * S), (c - 12 * S, c, c - 4 * S, c), (c + 4 * S, c, c + 12 * S, c)):
            g = grow * S
            if x0 == x1: d.rounded_rectangle([x0 - w * S / 2, min(y0, y1) - g, x0 + w * S / 2, max(y0, y1) + g], radius=w * S / 2, fill=col)
            else: d.rounded_rectangle([min(x0, x1) - g, y0 - w * S / 2, max(x0, x1) + g, y0 + w * S / 2], radius=w * S / 2, fill=col)
    r = 1.6 * S; d.ellipse([c - r, c - r, c + r, c + r], fill=PETAL)
    return finish(im)

def cursor_ring():
    im = canvas(); d = ImageDraw.Draw(im); c = 32 * S
    d.ellipse([c - 9 * S, c - 9 * S, c + 9 * S, c + 9 * S], outline=INK, width=int(4.4 * S))
    d.ellipse([c - 8.4 * S, c - 8.4 * S, c + 8.4 * S, c + 8.4 * S], outline=PETAL, width=int(2.4 * S))
    r = 1.8 * S; d.ellipse([c - r, c - r, c + r, c + r], fill=WHITE)
    return finish(im)

def cursor_arrow():
    im = canvas(); d = ImageDraw.Draw(im); c = 32 * S
    pts = [(0, 0), (0, 17), (4.2, 13.2), (7.2, 19.6), (10, 18.4), (7.2, 12.2), (12.6, 12.2)]
    big = [(c + (x - 0.2) * S, c + (y - 0.4) * S) for x, y in pts]
    d.polygon(big, fill=INK)
    d.line(big + [big[0]], fill=INK, width=int(3.2 * S), joint='curve')
    d.polygon([(c + x * S, c + y * S) for x, y in pts], fill=WHITE)
    return finish(im)

def cursor_bloom():
    im = canvas(); d = ImageDraw.Draw(im); c = 32 * S; R = 11 * S
    d.ellipse([c - R, c - R, c + R, c + R], outline=(20, 8, 14, 120), width=int(1.2 * S))
    for i in range(8):
        a = i * math.pi / 4
        px, py = c + math.cos(a) * R, c + math.sin(a) * R
        for r, col in ((2.2, INK), (1.35, PETAL)):
            d.ellipse([px - r * S, py - r * S, px + r * S, py + r * S], fill=col)
    for r, col in ((3.6, INK), (2.2, WHITE)):
        d.ellipse([c - r * S, c - r * S, c + r * S, c + r * S], fill=col)
    return finish(im)

def cursor_square():
    im = canvas(); d = ImageDraw.Draw(im); c = 32 * S; half = 8 * S
    d.rounded_rectangle([c - half, c - half, c + half, c + half], radius=int(2.4 * S), outline=INK, width=int(3.4 * S))
    d.rounded_rectangle([c - half, c - half, c + half, c + half], radius=int(2.4 * S), outline=PETAL, width=int(1.6 * S))
    r = 1.3 * S; d.ellipse([c - r, c - r, c + r, c + r], fill=WHITE)
    return finish(im)

CURSORS = {'flower': cursor_flower, 'bloom': cursor_bloom, 'dot': cursor_dot, 'crosshair': cursor_cross, 'ring': cursor_ring, 'square': cursor_square, 'arrow': cursor_arrow}
for name, fn in CURSORS.items():
    im = fn()
    im.save(out('cursor-' + name, 'content', 'textures', 'Cursors', 'KeyboardMouse', 'ArrowCursor.png'))
    dim(im, 0.55).save(out('cursor-' + name, 'content', 'textures', 'Cursors', 'KeyboardMouse', 'ArrowFarCursor.png'))
    prev = Image.new('RGBA', (64, 64), (0, 0, 0, 0)); prev.alpha_composite(im); prev.resize((128, 128), Image.LANCZOS).save(out('_previews', 'cursor-' + name + '.png'))

# ---------------- Flower UI: loading spinner (Roblox rotates it) ----------------
def spinner():
    size = 100; im = canvas(size); d = ImageDraw.Draw(im); c = 50 * S
    n = 10
    for i in range(n):
        a = -math.pi / 2 + i * 2 * math.pi / n
        t = i / (n - 1)
        col = (int(232 + (255 - 232) * t), int(93 + (214 - 93) * t), int(138 + (120 - 138) * t), int(60 + 195 * t))
        px, py = c + math.cos(a) * 36 * S, c + math.sin(a) * 36 * S
        r = (4.5 + 3.5 * t) * S
        d.ellipse([px - r, py - r, px + r, py + r], fill=col)
    return finish(im, size)
sp = spinner(); sp.save(out('flower-ui', 'content', 'textures', 'ui', 'LoadingScreen', 'LoadingSpinner.png'))

# ---------------- sounds ----------------
SR = 44100
def env(n, a=0.005, r=0.08):
    t = np.arange(n) / SR; e = np.minimum(1, t / a) * np.exp(-t / r); return e
def tone(f0, f1, dur, r=0.1, vol=0.5, harm=0.25):
    n = int(SR * dur); t = np.arange(n) / SR
    f = f0 * (f1 / f0) ** (t / dur); ph = 2 * np.pi * np.cumsum(f) / SR
    s = np.sin(ph) + harm * np.sin(2 * ph); return s * env(n, 0.004, r) * vol
def noise(dur, lp=0.15, r=0.05, vol=0.4):
    n = int(SR * dur); x = np.random.default_rng(7).standard_normal(n)
    y = np.zeros(n); a = lp
    for i in range(1, n): y[i] = y[i - 1] + a * (x[i] - y[i - 1])
    y /= max(1e-9, np.abs(y).max()); return y * env(n, 0.002, r) * vol
def save(path, sig, fmt):
    sig = np.concatenate([sig, np.zeros(int(SR * 0.03))])
    pcm = (np.clip(sig, -1, 1) * 32767).astype(np.int16)
    tmp = path + '.wav'
    with wave.open(tmp, 'wb') as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
    codec = ['-c:a', 'libmp3lame', '-q:a', '4'] if fmt == 'mp3' else ['-c:a', 'libvorbis', '-q:a', '4']
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', tmp, *codec, path], check=True); os.remove(tmp)

snd = lambda pack, name: out(pack, 'content', 'sounds', name)
def death(pack, sig):
    # The game's script asks for uuhhh.mp3, but the files a real install has are oof.ogg and ouch.ogg.
    save(snd(pack, 'uuhhh.mp3'), sig, 'mp3')
    for name in ('oof.ogg', 'ouch.ogg'): save(snd(pack, name), sig, 'ogg')
# Soft: gentle, rounded versions of the character sounds
death('sounds-soft', tone(520, 180, 0.42, r=0.18, vol=0.55) + 0.6 * np.pad(tone(780, 300, 0.3, r=0.12, vol=0.3), (int(SR * 0.05), int(SR * 0.07))))
save(snd('sounds-soft', 'action_jump.mp3'), tone(420, 760, 0.13, r=0.05, vol=0.32), 'mp3')
save(snd('sounds-soft', 'action_jump_land.mp3'), tone(160, 90, 0.12, r=0.04, vol=0.4, harm=0.1), 'mp3')
save(snd('sounds-soft', 'action_footsteps_plastic.mp3'), noise(0.07, 0.06, 0.018, 0.22), 'mp3')
save(snd('sounds-soft', 'action_get_up.mp3'), np.concatenate([tone(440, 440, 0.09, r=0.05, vol=0.25), tone(660, 660, 0.12, r=0.06, vol=0.25)]), 'mp3')
save(snd('sounds-soft', 'action_swim.mp3'), noise(0.35, 0.03, 0.12, 0.18), 'mp3')
save(snd('sounds-soft', 'impact_water.mp3'), noise(0.5, 0.05, 0.16, 0.3), 'mp3')
fall = noise(1.6, 0.02, 10, 0.12); fall *= np.minimum(1, np.arange(len(fall)) / (SR * 0.3))
save(snd('sounds-soft', 'action_falling.ogg'), fall, 'ogg')
# Quiet steps: silent footsteps only
save(snd('sounds-quiet-steps', 'action_footsteps_plastic.mp3'), np.zeros(int(SR * 0.05)), 'mp3')
# Pop: a cute death pop instead of the groan
death('sounds-pop', tone(900, 300, 0.16, r=0.05, vol=0.5, harm=0.4))

# 8-bit: square waves, like a handheld console
def square(f0, f1, dur, r=0.09, vol=0.26):
    n = int(SR * dur); t = np.arange(n) / SR
    f = f0 * (f1 / f0) ** (t / dur); ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sign(np.sin(ph)) * env(n, 0.002, r) * vol

def arp(notes, note=0.055, r=0.16, vol=0.24):
    return np.concatenate([square(f, f * 0.995, note, r=r, vol=vol) for f in notes])

death('sounds-8bit', arp([784, 622, 523, 392, 262], 0.06, 0.05))
save(snd('sounds-8bit', 'action_jump.mp3'), square(440, 880, 0.1, r=0.05, vol=0.24), 'mp3')
save(snd('sounds-8bit', 'action_jump_land.mp3'), square(300, 140, 0.08, r=0.035, vol=0.26), 'mp3')
save(snd('sounds-8bit', 'action_footsteps_plastic.mp3'), square(1400, 700, 0.03, r=0.012, vol=0.12), 'mp3')
save(snd('sounds-8bit', 'action_get_up.mp3'), np.concatenate([square(523, 523, 0.06, r=0.03), square(784, 784, 0.08, r=0.04)]), 'mp3')
save(snd('sounds-8bit', 'action_swim.mp3'), square(320, 520, 0.28, r=0.14, vol=0.16), 'mp3')
save(snd('sounds-8bit', 'impact_water.mp3'), noise(0.32, 0.08, 0.12, 0.28), 'mp3')
save(snd('sounds-8bit', 'action_falling.ogg'), square(700, 90, 1.5, r=6, vol=0.1), 'ogg')

# ---------------- fonts (static instances of OFL variable fonts) ----------------
def build_fonts(src):
    """src holds Google Fonts files: the three variable TTFs below plus the extra ones."""
    from fontTools.ttLib import TTFont
    from fontTools.varLib import instancer
    FONTS = {'font-inter': ('inter_Inter%5Bopsz,wght%5D.ttf', {'opsz': 14}, 'inter_OFL.txt'),
             'font-rounded': ('nunito_Nunito%5Bwght%5D.ttf', {}, 'nunito_OFL.txt'),
             'font-mono': ('jetbrainsmono_JetBrainsMono%5Bwght%5D.ttf', {}, 'jetbrainsmono_OFL.txt'),
             'font-space': ('SpaceGrotesk%5Bwght%5D.ttf', {}, 'spacegrotesk_OFL.txt')}
    for pack, (fname, extra, lic) in FONTS.items():
        if not os.path.exists(os.path.join(src, fname)):
            continue
        for label, w in (('Regular', 400), ('Bold', 700)):
            f = TTFont(os.path.join(src, fname))
            inst = instancer.instantiateVariableFont(f, {'wght': w, **extra})
            inst.save(out(pack, 'fonts', label + '.ttf'))
        shutil.copy(os.path.join(src, lic), out(pack, 'fonts', 'OFL.txt'))
    # Poppins ships as static faces, so they are copied as they are
    if os.path.exists(os.path.join(src, 'Poppins-Regular.ttf')):
        for label, fname in (('Regular', 'Poppins-Regular.ttf'), ('Bold', 'Poppins-Bold.ttf')):
            shutil.copy(os.path.join(src, fname), out('font-poppins', 'fonts', label + '.ttf'))
        shutil.copy(os.path.join(src, 'poppins_OFL.txt'), out('font-poppins', 'fonts', 'OFL.txt'))

if len(sys.argv) > 1:
    build_fonts(sys.argv[1])
print('assets built in', os.path.abspath(ROOT))
