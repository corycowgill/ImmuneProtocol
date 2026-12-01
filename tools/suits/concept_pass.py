"""The concept pass: brings each suit's concept art (tools/suits/reference/<suit>.jpg, a front view in
a T-pose) back onto its scanned model, whose maps lost much of it (an art review found Vanguard grey
instead of olive, Lifeline without its black visor, cyan eyes and red cross, Wraith without its
purple light strips, Bathysphere's porthole and lamps unlit).

    python3 tools/suits/concept_pass.py <work_dir> <suit> [--debug]

Input: the exports of tools/suits/concept_export.mjs in <work_dir> (bind-pose mesh, joints, the
shipped 4K colour and ORM maps). Output, beside them: <suit>-concept-albedo-hd.webp,
-orm-hd.webp, -emissive-hd.webp (and the 2K copies), which tools/suits/concept_apply.mjs writes
into the game's suit files.

How:
  alignment   the concept is scaled to the model by its height and centred on its torso; the
              model stands in an A-pose and the concept in a T-pose, so a point on an arm is
              turned about its shoulder by the difference before it looks the concept up
  visibility  an orthographic depth buffer of the model from the front: only texels the front
              view actually shows take the concept's detail
  colour      the concept's colour at low frequency, the scan's at high frequency: each texel is
              scaled by (concept blurred) / (scan blurred), sharp-ish (about 4 mm) where the front
              view shows it, broad (about 3 cm, weaker) on the sides and back, so a back takes
              the suit's colours but not the chest's emblem
  materials   from the concept, front view only: its lights (bright, saturated, brighter than
              their surroundings) become an emissive map, and the visor (per suit, in the head)
              becomes glossy, non-metal glass or a gold visor
"""
import json
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, binary_dilation, binary_erosion, label

sys.path.insert(0, __file__.rsplit('/', 1)[0])
from concept_common import load_suit, zbuffer, silhouette  # noqa: E402

work, suit = sys.argv[1], sys.argv[2]
DEBUG = '--debug' in sys.argv

# Per suit: what its visor looks like in the concept (within the head) and the material it gets,
# and which lights glow. Colours are judged in HSV (0-1).
SUITS = {
    # A black visor with two cyan eye lights.
    'lifeline': dict(back=.2, sharp=1.2, visor=lambda h, s, v: v < .28, visor_rough=.07, visor_metal=0., glow=lambda h, s, v: (v > .55) & (s > .35) & (h > .42) & (h < .6)),
    # A gold-orange visor; small amber lamps.
    'vanguard': dict(back=.8, sharp=3.5, visor=lambda h, s, v: (h > .05) & (h < .15) & (s > .45) & (v > .35), visor_rough=.12, visor_metal=.85, glow=lambda h, s, v: (v > .85) & (s > .5) & (h < .14)),
    # A black visor; violet light strips.
    'wraith': dict(back=.5, sharp=2, visor=lambda h, s, v: v < .2, visor_rough=.06, visor_metal=0., glow=lambda h, s, v: (v > .5) & (s > .3) & (h > .68) & (h < .85)),
    # A glass porthole (lit teal) in a copper helmet; amber lamps at the knees, belt and boots.
    'bathysphere': dict(back=.6, sharp=2, contrast=1.35, visor=lambda h, s, v: (h > .4) & (h < .58) & (s > .2) & (v > .35), visor_rough=.05, visor_metal=0.,
                        glow=lambda h, s, v: ((v > .9) & (s > .4) & (h > .07) & (h < .16)) | ((v > .6) & (s > .3) & (h > .4) & (h < .58))),
}
spec = SUITS[suit]

P, N, U, T = load_suit(work, suit)
joints = json.load(open(f'{work}/{suit}-joints.json'))
albedo = np.asarray(Image.open(f'{work}/{suit}-albedo-hd.webp').convert('RGB')).astype(np.float32) / 255
orm = np.asarray(Image.open(f'{work}/{suit}-orm-hd.webp').convert('RGB')).astype(np.float32) / 255
H = albedo.shape[0]

# --- The concepts, aligned to the model -------------------------------------------------------------
height = P[:, 1].max() - P[:, 1].min()
floor_y = P[:, 1].min()


def align(path, mirror):
    """A concept image laid over the model: its pixels, silhouette, and where a model point lands
    on it. `mirror`: a view from behind, where the model's +x is on the image's left."""
    img = Image.open(path).convert('RGB')
    ref = np.asarray(img).astype(np.float32) / 255
    mask = silhouette(img)
    # The figure: its largest blob (no specks of backdrop noise, no stray part of a neighbouring
    # figure where a generated view came as a turnaround sheet).
    mask = binary_dilation(binary_erosion(mask, iterations=1), iterations=1)
    blobs, count = label(mask)
    if count > 1:
        mask = blobs == (np.bincount(blobs.ravel())[1:].argmax() + 1)
    # The figure's outline is anti-aliased into the backdrop: colour is only taken from well inside it.
    core = binary_erosion(mask, iterations=3)
    rows = np.where(mask.any(1))[0]
    top, foot = rows.min(), rows.max()
    scale = (foot - top) / height            # concept pixels per metre
    # Centre: the figure's mid-line across the hips and chest (the torso's columns, not the arms).
    y_hips, y_chest = joints['Hips'][1], joints['Spine2'][1] if 'Spine2' in joints else joints['Neck'][1] - .2
    band = [int(foot - (y - floor_y) * scale) for y in (y_chest, y_hips)]
    fill = mask[band[0]:band[1]].mean(0)
    torso_cols = np.where(fill > .8)[0]
    cx = torso_cols.mean() if len(torso_cols) else np.where(mask[band[0]:band[1]].any(0))[0].mean()
    flip = -1 if mirror else 1

    def to_ref(x, y):
        return cx + flip * x * scale, foot - (y - floor_y) * scale

    # Arms: the concept's own arm angle (from its silhouette) against the model's (shoulder to hand).
    def concept_arm_angle(side):
        sx, sy = to_ref(joints[f'{side}Arm'][0], joints[f'{side}Arm'][1])
        hx, _ = to_ref(joints[f'{side}Hand'][0], joints[f'{side}Hand'][1])
        pts = []
        for x in np.linspace(sx + (hx - sx) * .35, sx + (hx - sx) * 1.6, 12):
            x = int(np.clip(x, 0, ref.shape[1] - 1))
            ys = np.where(mask[:, x])[0]
            near = ys[np.abs(ys - sy) < scale * .35]
            if len(near):
                pts.append((x - sx, near.mean() - sy))
        if len(pts) < 3:
            return 0.
        d = np.array(pts)
        return np.arctan(np.polyfit(d[:, 0], d[:, 1], 1)[0])      # radians, image y down

    arms = {}
    for side, sign in (('Left', 1), ('Right', -1)):
        sh = np.array(joints[f'{side}Arm'][:2]); hd = np.array(joints[f'{side}Hand'][:2])
        model = np.arctan2(hd[1] - sh[1], (hd[0] - sh[0]) * sign)          # below horizontal: negative
        concept = -concept_arm_angle(side) * sign * flip                   # image y down -> up positive
        arms[side] = dict(shoulder=sh, sign=sign, turn=concept - model)
        print(f'{suit} {"back" if mirror else "front"} {side} arm: model {np.degrees(model):.0f} deg, concept {np.degrees(concept):.0f} deg')

    def coords(p):
        """Concept pixel coordinates for model points (n,3), the arms turned into the concept's pose."""
        x, y = p[:, 0].copy(), p[:, 1].copy()
        for a in arms.values():
            sh, sign = a['shoulder'], a['sign']
            rel = np.stack([(x - sh[0]) * sign, y - sh[1]], 1)
            # How much of the arm's turn applies: none at the shoulder's inside, all a hand's width out.
            k = np.clip((rel[:, 0] + .02) / .1, 0, 1) * (sign * x > abs(sh[0]) * .8)
            ang = a['turn'] * k
            c, sn = np.cos(ang), np.sin(ang)
            rx = rel[:, 0] * c - rel[:, 1] * sn
            ry = rel[:, 0] * sn + rel[:, 1] * c
            x = np.where(k > 0, sh[0] + rx * sign, x)
            y = np.where(k > 0, sh[1] + ry, y)
        return np.stack(to_ref(x, y), 1)

    return dict(img=img, ref=ref, mask=mask, core=core, coords=coords)


front_view = align(f'tools/suits/reference/{suit}.jpg', False)
ref_img, ref, mask, core, ref_coords = (front_view[k] for k in ('img', 'ref', 'mask', 'core', 'coords'))
# A view from behind (tools/suits/reference/<suit>-back.jpg), when there is one.
import os  # noqa: E402
back_path = f'tools/suits/reference/{suit}-back.jpg'
back_view = align(back_path, True) if os.path.exists(back_path) else None


def align_side(path, right):
    """A side view (tools/suits/reference/<suit>-side.jpg: the suit's left side, facing the image's
    left) laid over the model: the image's horizontal is the model's depth (its front, +z, to the
    left). The right side is the same view mirrored. Returns where a model point lands on it."""
    img = Image.open(path).convert('RGB')
    if right:
        img = img.transpose(Image.FLIP_LEFT_RIGHT)
    ref = np.asarray(img).astype(np.float32) / 255
    mask = silhouette(img)
    mask = binary_dilation(binary_erosion(mask, iterations=1), iterations=1)
    blobs, count = label(mask)
    if count > 1:
        mask = blobs == (np.bincount(blobs.ravel())[1:].argmax() + 1)
    core = binary_erosion(mask, iterations=3)
    rows = np.where(mask.any(1))[0]
    top, foot = rows.min(), rows.max()
    scale = (foot - top) / height
    # The torso's mid-line between hips and chest, set on the hips' depth.
    y_hips, y_chest = joints['Hips'][1], joints['Spine2'][1] if 'Spine2' in joints else joints['Neck'][1] - .2
    band = [int(foot - (y - floor_y) * scale) for y in (y_chest, y_hips)]
    cols = np.where(mask[band[0]:band[1]].any(0))[0]
    cx = (cols.min() + cols.max()) / 2
    z0 = joints['Hips'][2]
    flip = 1 if right else -1          # left view: the front (+z) toward the image's left

    def coords(p):
        return np.stack([cx + flip * (p[:, 2] - z0) * scale, foot - (p[:, 1] - floor_y) * scale], 1)

    return dict(ref=ref, core=core, coords=coords)


side_path = f'tools/suits/reference/{suit}-side.jpg'
side_views = [align_side(side_path, right) for right in (False, True)] if os.path.exists(side_path) else []


# --- The front view's depth buffer ----------------------------------------------------------------------
bounds = (P[:, 0].min() - .01, P[:, 0].max() + .01, P[:, 1].min() - .01, P[:, 1].max() + .01)
ZW = 900
zsize = (int(ZW * (bounds[1] - bounds[0]) / (bounds[3] - bounds[2])), ZW)
zb, _ = zbuffer(P, T, zsize, bounds, 1)


back_bounds = (bounds[1], bounds[0], bounds[2], bounds[3])
zb_back, _ = zbuffer(P, T, zsize, back_bounds, -1)


def back_depth(p):
    px = np.clip(((p[:, 0] - back_bounds[0]) / (back_bounds[1] - back_bounds[0]) * zsize[0]).astype(int), 0, zsize[0] - 1)
    py = np.clip(((bounds[3] - p[:, 1]) / (bounds[3] - bounds[2]) * zsize[1]).astype(int), 0, zsize[1] - 1)
    return zb_back[py, px]


# From each side: the model turned so that side faces the depth buffer's camera.
def side_buffer(sign):
    Q = np.stack([-sign * P[:, 2], P[:, 1], sign * P[:, 0]], 1)
    b = (Q[:, 0].min() - .01, Q[:, 0].max() + .01, bounds[2], bounds[3])
    size = (int(ZW * (b[1] - b[0]) / (b[3] - b[2])) + 1, ZW)
    zbs, _ = zbuffer(Q, T, size, b, 1)

    def depth(p):
        q0, q2 = -sign * p[:, 2], sign * p[:, 0]
        px = np.clip(((q0 - b[0]) / (b[1] - b[0]) * size[0]).astype(int), 0, size[0] - 1)
        py = np.clip(((b[3] - p[:, 1]) / (b[3] - b[2]) * size[1]).astype(int), 0, size[1] - 1)
        return q2 >= zbs[py, px] - .012
    return depth


def front_depth(p):
    px = np.clip(((p[:, 0] - bounds[0]) / (bounds[1] - bounds[0]) * zsize[0]).astype(int), 0, zsize[0] - 1)
    py = np.clip(((bounds[3] - p[:, 1]) / (bounds[3] - bounds[2]) * zsize[1]).astype(int), 0, zsize[1] - 1)
    return zb[py, px]


# --- Every texel: where it is on the model ----------------------------------------------------------
pos_map = np.zeros((H, H, 3), np.float32)
nrm_map = np.zeros((H, H, 3), np.float32)
cover = np.zeros((H, H), bool)
uvp = U * H - .5
for a, b, c in T:
    p = uvp[[a, b, c]]
    lo = np.floor(p.min(0)).astype(int); hi = np.ceil(p.max(0)).astype(int)
    lo = np.maximum(lo, 0); hi = np.minimum(hi, H - 1)
    if (hi < lo).any():
        continue
    xs, ys = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
    xs, ys = xs.ravel(), ys.ravel()
    d = (p[1, 1] - p[2, 1]) * (p[0, 0] - p[2, 0]) + (p[2, 0] - p[1, 0]) * (p[0, 1] - p[2, 1])
    if abs(d) < 1e-12:
        continue
    w0 = ((p[1, 1] - p[2, 1]) * (xs - p[2, 0]) + (p[2, 0] - p[1, 0]) * (ys - p[2, 1])) / d
    w1 = ((p[2, 1] - p[0, 1]) * (xs - p[2, 0]) + (p[0, 0] - p[2, 0]) * (ys - p[2, 1])) / d
    w = np.stack([w0, w1, 1 - w0 - w1], 1)
    edge = 1.0 / max(np.linalg.norm(p[0] - p[1]), np.linalg.norm(p[1] - p[2]), np.linalg.norm(p[2] - p[0]), 1)
    inside = (w > -edge).all(1)
    if not inside.any():
        continue
    w = np.clip(w[inside], 0, None); w /= w.sum(1, keepdims=True)
    xs, ys = xs[inside], ys[inside]
    pos_map[ys, xs] = w @ P[[a, b, c]]
    nrm_map[ys, xs] = w @ N[[a, b, c]]
    cover[ys, xs] = True
print(f'{suit}: {cover.mean() * 100:.1f}% of the atlas covered')

yy, xx = np.nonzero(cover)
pts = pos_map[yy, xx].astype(np.float64)
nz = nrm_map[yy, xx, 2] / np.maximum(np.linalg.norm(nrm_map[yy, xx], axis=1), 1e-6)
rc = ref_coords(pts)
visible = (pts[:, 2] >= front_depth(pts) - .012) & (nz > 0)
facing = np.clip((nz - .15) / .4, 0, 1) * visible
inside_ref = core[np.clip(rc[:, 1].astype(int), 0, mask.shape[0] - 1), np.clip(rc[:, 0].astype(int), 0, mask.shape[1] - 1)]


def sample(img, coords):
    h, w = img.shape[:2]
    x = np.clip(coords[:, 0] - .5, 0, w - 1.001); y = np.clip(coords[:, 1] - .5, 0, h - 1.001)
    x0, y0 = x.astype(int), y.astype(int); fx, fy = (x - x0)[:, None], (y - y0)[:, None]
    return (img[y0, x0] * (1 - fx) * (1 - fy) + img[y0, x0 + 1] * fx * (1 - fy) + img[y0 + 1, x0] * (1 - fx) * fy + img[y0 + 1, x0 + 1] * fx * fy)


def masked_blur(img, m, sigma):
    m = m.astype(np.float32)
    num = np.stack([gaussian_filter(img[..., k] * m, sigma) for k in range(3)], -1)
    den = gaussian_filter(m, sigma)[..., None]
    return num / np.maximum(den, 1e-4)


# The concept, blurred inside its silhouette (no backdrop bleeding in), sharp-ish and broad.
mm = core.astype(np.float32)
# How sharp the front takes the concept: fine for clean emblems (Lifeline's cross), softer for a
# grimy concept whose texture would come out as blotches once it is off by a few millimetres.
ref_s = masked_blur(ref, mm, spec['sharp'])
ref_b = masked_blur(ref, mm, 12)
cs = sample(ref_s, rc)
cb = sample(ref_b, rc)
# The scan's own colour at matching scales, blurred within the atlas's islands.
tex_s = masked_blur(albedo, cover, 4)[yy, xx]
tex_b = masked_blur(albedo, cover, 30)[yy, xx]
# Colour and brightness are moved separately: the hue and saturation freely, the brightness only
# darker freely but brighter only a little, since the concept's studio lighting (bright rim light along the figure's
# edges, which the model's sides look up) is lighting, not paint.
def transfer(target, source, lum_range):
    lt = target.mean(1, keepdims=True) + .02
    ls = source.mean(1, keepdims=True) + .02
    tint = np.clip((target + .02) / lt / ((source + .02) / ls), .35, 2.8)
    return tint * np.clip(lt / ls, *lum_range)


ratio_s = transfer(cs, tex_s, (.3, 1.3))
ratio_b = transfer(cb, tex_b, (.4, 1.12))
wf = facing * inside_ref
# The back: what the view from behind shows, taken the same way.
wk = np.zeros_like(wf)
ratio_k = np.ones_like(ratio_s)
if back_view:
    rk = back_view['coords'](pts)
    seen = (-pts[:, 2] >= back_depth(pts) - .012) & (nz < 0)
    facing_back = np.clip((-nz - .15) / .4, 0, 1) * seen
    core_k = back_view['core']
    inside_k = core_k[np.clip(rk[:, 1].astype(int), 0, core_k.shape[0] - 1), np.clip(rk[:, 0].astype(int), 0, core_k.shape[1] - 1)]
    back_s = masked_blur(back_view['ref'], core_k.astype(np.float32), spec['sharp'])
    ck = sample(back_s, rk)
    ratio_k = transfer(ck, tex_s, (.3, 1.3))
    wk = facing_back * inside_k * (1 - wf)
# The sides: what a view from each side shows (the left view, and the right as its mirror image).
ws = np.zeros_like(wf)
ratio_side = np.ones_like(ratio_s)
if side_views:
    nx = nrm_map[yy, xx, 0] / np.maximum(np.linalg.norm(nrm_map[yy, xx], axis=1), 1e-6)
    for view, sign in zip(side_views, (1, -1)):
        seen = side_buffer(sign)(pts) & (sign * nx > 0)
        facing_side = np.clip((sign * nx - .15) / .4, 0, 1) * seen
        rs = view['coords'](pts)
        cs_core = view['core']
        inside_s = cs_core[np.clip(rs[:, 1].astype(int), 0, cs_core.shape[0] - 1), np.clip(rs[:, 0].astype(int), 0, cs_core.shape[1] - 1)]
        side_s = masked_blur(view['ref'], cs_core.astype(np.float32), max(spec['sharp'], 2))
        w = facing_side * inside_s
        ratio_side = np.where(w[:, None] > ws[:, None], transfer(sample(side_s, rs), tex_s, (.3, 1.3)), ratio_side)
        ws = np.maximum(ws, w)
    # Where a surface faces both a side and the front or back, the views share it by how squarely it faces each.
    total = wf + wk + ws
    over = np.maximum(total, 1)
    wf, wk, ws = wf / over, wk / over, ws / over
# How far the sides (and a back without its own view) take the concept's broad colours (a white
# suit with red straps on its front must not turn pink behind; an olive suit is olive all round).
wb = np.clip(1 - wf - wk - ws, 0, 1) * spec['back'] * inside_ref
scaleRGB = wf[:, None] * ratio_s + wk[:, None] * ratio_k + ws[:, None] * ratio_side + wb[:, None] * ratio_b + np.clip(1 - wf - wk - ws - wb, 0, 1)[:, None]
out = albedo.copy()
out[yy, xx] = np.clip(albedo[yy, xx] * scaleRGB, 0, 1)

# --- Lights and visor, from the concept (front view only) ------------------------------------------
def hsv(rgb):
    mx, mn = rgb.max(1), rgb.min(1)
    v = mx; s = np.where(mx > 1e-6, (mx - mn) / np.maximum(mx, 1e-6), 0)
    r, g, b = rgb[:, 0], rgb[:, 1], rgb[:, 2]
    d = np.maximum(mx - mn, 1e-6)
    h = np.where(mx == r, (g - b) / d % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) / 6
    return h % 1, s, v


h, s, v = hsv(cs)
neck_y = joints['Neck'][1]
head = pts[:, 1] > neck_y - .02
front = (facing > .3) & inside_ref
# Lights stand out from what is around them.
local = sample(ref_b, rc).max(1)
glow = spec['glow'](h, s, v) & (v > local * spec.get('contrast', 1.08)) & front
visor = spec['visor'](h, s, v) & head & front & ~glow
emissive = np.zeros_like(albedo)
emissive[yy[glow], xx[glow]] = np.clip(cs[glow] * 1.25, 0, 1)
orm_out = orm.copy()
# The visor, feathered over a few texels at its edge (a hard mask stepped along the concept's own
# pixels and drew a jagged line where glass meets shell): its colour is the concept's own (a glass
# reads by its reflections, not its texture), its surface glossy.
vis = np.zeros((H, H), np.float32); vis[yy[visor], xx[visor]] = 1
cov = cover.astype(np.float32)
vis = np.clip(gaussian_filter(vis, 2.2) / np.maximum(gaussian_filter(cov, 2.2), 1e-4), 0, 1) * cover
vis = np.clip((vis - .25) / .5, 0, 1)
vis = vis * vis * (3 - 2 * vis)
vw = vis[yy, xx][:, None]
out[yy, xx] = out[yy, xx] * (1 - vw) + cs * vw
orm_out[yy, xx, 1] = orm[yy, xx, 1] * (1 - vw[:, 0]) + spec['visor_rough'] * vw[:, 0]
orm_out[yy, xx, 2] = orm[yy, xx, 2] * (1 - vw[:, 0]) + spec['visor_metal'] * vw[:, 0]
orm_out[yy, xx, 0] = np.maximum(orm[yy, xx, 0], .85 * vw[:, 0])
# Lights carry their colour in the albedo too.
out[yy[glow], xx[glow]] = cs[glow]
print(f'{suit}: {glow.sum()} light texels, {visor.sum()} visor texels, {(wf > .5).mean() * 100:.0f}% of texels take the front '
      f'sharp, {(wk > .5).mean() * 100:.0f}% the back, {(ws > .5).mean() * 100:.0f}% the sides, {(wb > .3).mean() * 100:.0f}% broad')

# Seams: grow the edits a few texels past the islands so mip levels do not pull in the old colours.
def grow(img, m, n=4):
    img = img.copy(); m = m.copy()
    for _ in range(n):
        nb = binary_dilation(m) & ~m
        acc = np.zeros_like(img); cnt = np.zeros(img.shape[:2], np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            sh = np.roll(np.roll(img, dy, 0), dx, 1); shm = np.roll(np.roll(m, dy, 0), dx, 1)
            acc += sh * shm[..., None]; cnt += shm
        img[nb] = acc[nb] / np.maximum(cnt[nb], 1)[:, None]
        m |= nb
    return img


out = grow(out, cover)
orm_out = grow(orm_out, cover)
em_mask = np.zeros((H, H), bool); em_mask[yy[glow], xx[glow]] = True
emissive = grow(emissive, cover)


def save(img, name, q):
    Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{work}/{suit}-concept-{name}.webp', 'WEBP', quality=q, method=6)


def half(a):
    n = a.shape[0]
    return a.reshape(n // 2, 2, n // 2, 2, -1).mean((1, 3))


# The visor's texels, for tools/suits/smooth_pass.py (which makes the lens a clean dome).
vm = np.zeros((H, H), bool); vm[yy[visor], xx[visor]] = True
np.save(f'{work}/{suit}-visor-mask.npy', vm[::4, ::4] | vm[1::4, 1::4] | vm[2::4, 2::4])
# The lights are small soft spots: 1K is plenty for them, in both suit files (a 2K or 4K map of
# mostly black cost every suit on screen tens of megabytes of graphics memory).
def quarter(a):
    n = a.shape[0]
    return a.reshape(n // 4, 4, n // 4, 4, -1).mean((1, 3))


save(out, 'albedo-hd', 92); save(orm_out, 'orm-hd', 88); save(quarter(emissive), 'emissive-hd', 90)
save(half(out), 'albedo', 92); save(half(orm_out), 'orm', 88); save(quarter(emissive), 'emissive', 90)

if DEBUG:
    # The model from the front coloured by the concept as aligned, and by the new albedo.
    vc_ref = sample(ref_s, ref_coords(P))
    vc_new = out[np.clip((U[:, 1] * H).astype(int), 0, H - 1), np.clip((U[:, 0] * H).astype(int), 0, H - 1)]
    vc_old = albedo[np.clip((U[:, 1] * H).astype(int), 0, H - 1), np.clip((U[:, 0] * H).astype(int), 0, H - 1)]
    size = (int(500 * (bounds[1] - bounds[0]) / (bounds[3] - bounds[2])), 500)
    _, tri = zbuffer(P, T, size, bounds, 1)
    _, tri_b = zbuffer(P, T, size, (bounds[1], bounds[0], bounds[2], bounds[3]), -1)
    panels = []
    for colours, tb in ((vc_old, tri), (vc_ref, tri), (vc_new, tri), (vc_old, tri_b), (vc_new, tri_b)):
        img = np.zeros((size[1], size[0], 3), np.float32); m = tb >= 0
        img[m] = colours[T[tb[m], 0]]
        panels.append(Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)))
    panels.append(ref_img.resize((int(ref_img.width * 500 / ref_img.height), 500)))
    g = Image.new('RGB', (sum(p.width for p in panels) + 8 * len(panels), 500))
    x = 0
    for p in panels:
        g.paste(p, (x, 0)); x += p.width + 8
    g.save(f'{work}/{suit}-concept-debug.jpg')
    print('debug sheet', f'{work}/{suit}-concept-debug.jpg')
