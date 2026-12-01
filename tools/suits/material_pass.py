"""The material pass: gives each suit's surfaces their own material response.

    python3 tools/suits/material_pass.py <work_dir> <suit>

The scanned suits carried one roughness almost everywhere (an art review measured 82-88% of texels
in a single 0.4-0.6 band) and no metal, so painted plate, fabric, rubber and hardware all caught
the light the same way. This pass classifies every texel of the colour map (the concept pass's,
tools/suits/concept_pass.py) into the suit's materials, by colour, as its concept art shows them:

  lifeline     white painted plate (satin), red trim (satin), black rubber, grey fabric
  vanguard     olive military paint (worn, matte-ish), yellow stripes, dark webbing and rubber,
               bare metal hardware
  wraith       matte black fabric, dark satin stealth plating
  bathysphere  polished copper and brass (metal), steel (metal), dark rubber

Each class has a roughness and a metalness; the memberships are soft (smoothsteps), so classes
blend at their borders. The scan's own fine roughness variation (its local deviation from a blur)
is kept on top, so surfaces do not go flat. Occlusion (red) is untouched, and so are the visor
texels the concept pass made glossy. Writes <suit>-material-orm(-hd).webp; concept_apply.mjs
prefers it to the concept pass's ORM map.
"""
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

work, suit = sys.argv[1], sys.argv[2]


def ss(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def band(x, lo, hi, soft=.03):
    return ss(x, lo - soft, lo + soft) * (1 - ss(x, hi - soft, hi + soft))


# Each suit: a list of (name, membership(h, s, v) -> 0..1, roughness, metalness). Memberships are
# normalised; anything no class claims keeps a fallback.
CLASSES = {
    'lifeline': [
        ('plate', lambda h, s, v: ss(v, .55, .72) * (1 - ss(s, .18, .32)), .34, 0.),
        ('red trim', lambda h, s, v: (band(h, 0, .04) + band(h, .94, 1)) * ss(s, .35, .55) * ss(v, .25, .4), .42, 0.),
        ('rubber', lambda h, s, v: 1 - ss(v, .14, .26), .72, 0.),
        ('fabric', lambda h, s, v: ss(v, .2, .3) * (1 - ss(v, .5, .65)) * (1 - ss(s, .25, .4)), .82, 0.),
    ],
    # Thresholds from each suit's own colour distribution (its maps are muted beside the concept).
    'vanguard': [
        ('olive paint', lambda h, s, v: band(h, .06, .22, .04) * ss(s, .05, .1) * ss(v, .36, .44), .55, 0.),
        ('yellow stripe', lambda h, s, v: band(h, .1, .17) * ss(s, .3, .45) * ss(v, .5, .6), .48, 0.),
        ('webbing', lambda h, s, v: 1 - ss(v, .34, .42), .86, 0.),
        ('hardware', lambda h, s, v: ss(v, .6, .7) * (1 - ss(s, .04, .08)), .38, .75),
        ('fabric', lambda h, s, v: (1 - ss(s, .04, .08)) * ss(v, .38, .45) * (1 - ss(v, .6, .7)), .8, 0.),
    ],
    'wraith': [
        ('fabric', lambda h, s, v: 1 - ss(v, .25, .3), .86, 0.),
        ('plating', lambda h, s, v: ss(v, .27, .32) * (1 - ss(v, .4, .46)), .34, 0.),
        ('hardware', lambda h, s, v: ss(v, .42, .5), .3, .8),
    ],
    'bathysphere': [
        ('copper', lambda h, s, v: band(h, .02, .095) * ss(s, .45, .6) * ss(v, .4, .5), .3, 1.),
        ('brass', lambda h, s, v: band(h, .095, .17) * ss(s, .45, .6) * ss(v, .45, .55), .28, 1.),
        ('steel', lambda h, s, v: (1 - ss(s, .12, .2)) * ss(v, .45, .55), .4, .85),
        ('canvas', lambda h, s, v: (1 - ss(v, .38, .46)) + (1 - ss(s, .4, .5)) * ss(s, .12, .2), .7, 0.),
    ],
}


def hsv(rgb):
    mx, mn = rgb.max(-1), rgb.min(-1)
    v = mx
    s = np.where(mx > 1e-6, (mx - mn) / np.maximum(mx, 1e-6), 0)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    d = np.maximum(mx - mn, 1e-6)
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) / 6
    return h % 1, s, v


def half(a):
    n = a.shape[0]
    return a.reshape(n // 2, 2, n // 2, 2, -1).mean((1, 3))


# --albedo / --orm / --out: another suit build's maps (the regenerated suits, tools/suits/finish_v2.mjs).
opt = lambda name, default: sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default
albedo = np.asarray(Image.open(opt('--albedo', f'{work}/{suit}-concept-albedo-hd.webp')).convert('RGB')).astype(np.float32) / 255
orm = np.asarray(Image.open(opt('--orm', f'{work}/{suit}-concept-orm-hd.webp')).convert('RGB')).astype(np.float32) / 255
OUT_PREFIX = opt('--out', None)
# Classify on the colour a little blurred, so a material is decided by its area and not by
# single-texel scan noise.
smooth = np.stack([gaussian_filter(albedo[..., k], 2) for k in range(3)], -1)
h, s, v = hsv(smooth)
weights = np.stack([fn(h, s, v) for _, fn, _, _ in CLASSES[suit]], -1).astype(np.float32)
total = weights.sum(-1, keepdims=True)
claimed = np.clip(total, 0, 1)[..., 0]
weights = weights / np.maximum(total, 1e-6)
rough_c = np.array([r for _, _, r, _ in CLASSES[suit]], np.float32)
metal_c = np.array([m for _, _, _, m in CLASSES[suit]], np.float32)
rough = (weights * rough_c).sum(-1)
metal = (weights * metal_c).sum(-1)
# The scan's fine roughness variation on top of the class value; unclaimed texels keep their own.
old_r = orm[..., 1]
detail = old_r - gaussian_filter(old_r, 6)
new_r = np.clip(rough + detail * .7, .05, 1)
new_r = claimed * new_r + (1 - claimed) * old_r
new_m = claimed * metal + (1 - claimed) * orm[..., 2]
# The visor (glossy from the concept pass) is left as it is.
visor = old_r < .15
new_r[visor] = old_r[visor]
new_m[visor] = orm[..., 2][visor]
out = orm.copy()
out[..., 1] = new_r
out[..., 2] = new_m
dominant = weights.argmax(-1)
names = [n for n, *_ in CLASSES[suit]]
covered = claimed > .5
print(f'{suit}: ' + ', '.join(f'{names[i]} {np.mean(dominant[covered] == i) * 100:.0f}%' for i in range(len(names)))
      + f'; {covered.mean() * 100:.0f}% of the map classified; roughness spread {np.percentile(new_r, 10):.2f}-{np.percentile(new_r, 90):.2f}'
      f' (was {np.percentile(old_r, 10):.2f}-{np.percentile(old_r, 90):.2f}); metal on {np.mean(new_m > .5) * 100:.1f}% of texels')


def save(img, name):
    path = f'{OUT_PREFIX}-{name}.webp' if OUT_PREFIX else f'{work}/{suit}-material-{name}.webp'
    Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)).save(path, 'WEBP', quality=90, method=6)


save(out, 'orm-hd')
save(half(out), 'orm')
if '--debug' in sys.argv:
    palette = np.array([[.9, .9, .9], [.9, .2, .2], [.2, .6, 1], [1, .8, .2], [.4, .9, .4]], np.float32)
    vis = (weights[..., :, None] * palette[:len(names)]).sum(-2) * claimed[..., None]
    Image.fromarray((np.clip(vis[::4, ::4], 0, 1) * 255).astype(np.uint8)).save(f'{work}/{suit}-material-classes.png')
