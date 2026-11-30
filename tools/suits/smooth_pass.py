"""The surface pass: smooths the TRELLIS scan's lumps out of a suit's geometry and normal map.

    python3 tools/suits/smooth_pass.py <work_dir> <suit>

The suits are decimated AI scans: their plates and helmets carry centimetre-scale dents and
ripples (in the mesh and baked into the normal map) that no real armour has, and the visor, which
should be one clean curved lens, is pitted. This pass, on the exports of
tools/suits/concept_export.mjs (and the visor mask of tools/suits/concept_pass.py):

  surface   Taubin smoothing (alternating shrink and inflate steps, so the suit keeps its volume)
            over the welded mesh, light on the body, strong on the helmet shell; open edges of
            the scan move less, so its holes do not widen
  visor     the lens's vertices are fitted with a sphere and laid onto it, blended into the
            helmet over its rim: one clean dome
  normals   the normal map loses its low-frequency part (the baked dents, a few centimetres
            across) and keeps its fine detail (panel lines, seams, stitching); the lens is flat

Writes <suit>-smooth-pos.bin and -smooth-nrm.bin (world, per vertex) and
<suit>-smooth-normal(-hd).webp, which tools/suits/smooth_apply.mjs writes into the game's files.
"""
import json
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

sys.path.insert(0, __file__.rsplit('/', 1)[0])
from concept_common import load_suit  # noqa: E402

work, suit = sys.argv[1], sys.argv[2]
BODY_ITER, HEAD_ITER = 6, 24          # Taubin passes (each a shrink and an inflate)
LAMBDA, MU = .5, -.53
NORMAL_SIGMA = 10                      # texels at 4K: the dents removed from the normal map

P, N, U, T = load_suit(work, suit)
joints = json.load(open(f'{work}/{suit}-joints.json'))
n = len(P)

# Weld: corners at the same place are one point of the surface.
key = np.round(P * 1e5).astype(np.int64)
_, weld, inverse_count = np.unique(key, axis=0, return_inverse=True, return_counts=True)
weld = weld.ravel()
m = weld.max() + 1
Q = np.zeros((m, 3)); np.add.at(Q, weld, P); Q /= np.bincount(weld, minlength=m)[:, None]
F = weld[T]
F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])]

# Edges, and the open ones (used by one triangle only).
E = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
Es = np.sort(E, 1)
uniq, counts = np.unique(Es, axis=0, return_counts=True)
boundary = np.zeros(m, bool); boundary[uniq[counts == 1].ravel()] = True
edges = np.concatenate([uniq, uniq[:, ::-1]])
deg = np.bincount(edges[:, 0], minlength=m).astype(np.float64)

# Regions: the head (above the neck, near the head joint) and the visor (from the concept pass).
head_j = np.array(joints['Head']); neck_y = joints['Neck'][1]
head = (Q[:, 1] > neck_y - .03) & (np.linalg.norm(Q - head_j, axis=1) < .32)
visor = np.zeros(m, bool)
try:
    vm = np.load(f'{work}/{suit}-visor-mask.npy')
    h = vm.shape[0]
    hit = vm[np.clip((U[:, 1] * h).astype(int), 0, h - 1), np.clip((U[:, 0] * h).astype(int), 0, h - 1)]
    np.logical_or.at(visor, weld, hit)
    visor &= head
except FileNotFoundError:
    pass
print(f'{suit}: {m} surface points, {boundary.sum()} on open edges, {head.sum()} in the helmet, {visor.sum()} on the visor')

# How strongly each point is smoothed: the helmet a lot, the body a little, open edges less.
strength = np.where(head, 1., BODY_ITER / HEAD_ITER)
strength[boundary] *= .35


def laplacian(X):
    acc = np.zeros_like(X)
    np.add.at(acc, edges[:, 0], X[edges[:, 1]])
    # A point no triangle uses (a removed fragment's) stays where it is.
    return np.where(deg[:, None] > 0, acc / np.maximum(deg, 1)[:, None] - X, 0)


X = Q.copy()
for i in range(HEAD_ITER):
    w = (strength * HEAD_ITER > i)[:, None].astype(np.float64)   # body points stop after BODY_ITER
    X += LAMBDA * w * laplacian(X)
    X += MU * w * laplacian(X)

# The visor: a sphere fitted to the lens (least squares), the lens laid onto it, its rim blended.
if visor.sum() > 30:
    V = X[visor]
    A = np.c_[2 * V, np.ones(len(V))]
    b = (V ** 2).sum(1)
    sol, *_ = np.linalg.lstsq(A, b, rcond=None)
    centre = sol[:3]; radius = np.sqrt(sol[3] + (centre ** 2).sum())
    # Distance (along the mesh) from the lens: points within a rim band are blended.
    blend = visor.astype(np.float64)
    for _ in range(3):
        acc = np.zeros(m); np.add.at(acc, edges[:, 0], blend[edges[:, 1]])
        blend = np.maximum(blend, .55 * acc / np.maximum(deg, 1)) * head
    d = X - centre
    onto = centre + d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9) * radius
    err = np.abs(np.linalg.norm(V - centre, axis=1) - radius)
    print(f'{suit}: visor sphere radius {radius * 100:.1f} cm, lens deviation before {err.mean() * 1000:.1f} mm mean, {err.max() * 1000:.1f} mm max')
    X = X + (onto - X) * blend[:, None]

moved = np.linalg.norm(X - Q, axis=1)[deg > 0]
print(f'{suit}: moved mean {moved.mean() * 1000:.2f} mm, 99th percentile {np.percentile(moved, 99) * 1000:.1f} mm, max {moved.max() * 1000:.1f} mm')

# Smooth vertex normals of the new surface (area weighted, shared across UV seams).
fn = np.cross(X[F[:, 1]] - X[F[:, 0]], X[F[:, 2]] - X[F[:, 0]])
VN = np.zeros((m, 3))
for k in range(3):
    np.add.at(VN, F[:, k], fn)
VN /= np.maximum(np.linalg.norm(VN, axis=1, keepdims=True), 1e-12)
# Points the welded faces never touch keep their old normal.
lost = np.linalg.norm(VN, axis=1) < .5
outP = X[weld].astype(np.float32)
outN = VN[weld]
outN[lost[weld]] = N[lost[weld]]
outP.tofile(f'{work}/{suit}-smooth-pos.bin')
outN.astype(np.float32).tofile(f'{work}/{suit}-smooth-nrm.bin')

# --- The normal map: dents out, detail kept ---------------------------------------------------
nm = np.asarray(Image.open(f'{work}/{suit}-normal-hd.webp').convert('RGB')).astype(np.float32) / 255
H = nm.shape[0]
# Which texels belong to the atlas (the map's padding is left alone), and which to the lens.
cover = np.zeros((H, H), bool)
lens = np.zeros((H, H), bool)
uvp = U * H - .5
vis_vert = visor[weld]
for t, (a, b, c) in enumerate(T):
    p = uvp[[a, b, c]]
    lo = np.maximum(np.floor(p.min(0)).astype(int), 0); hi = np.minimum(np.ceil(p.max(0)).astype(int), H - 1)
    cover[lo[1]:hi[1] + 1, lo[0]:hi[0] + 1] = True
    if vis_vert[[a, b, c]].all():
        lens[lo[1]:hi[1] + 1, lo[0]:hi[0] + 1] = True
xy = nm[..., :2] * 2 - 1
mk = cover.astype(np.float32)
low = np.stack([gaussian_filter(xy[..., k] * mk, NORMAL_SIGMA) for k in range(2)], -1) / np.maximum(gaussian_filter(mk, NORMAL_SIGMA), 1e-4)[..., None]
hi_xy = np.where(cover[..., None], xy - low, xy)
hi_xy[lens] = 0
z = np.sqrt(np.clip(1 - (hi_xy ** 2).sum(-1), 0, 1))
out = np.concatenate([hi_xy * .5 + .5, z[..., None] * .5 + .5], -1)
print(f'{suit}: normal map low-frequency removed (mean tilt {np.degrees(np.arcsin(np.clip(np.linalg.norm(xy[cover], axis=1), 0, 1))).mean():.1f} deg -> '
      f'{np.degrees(np.arcsin(np.clip(np.linalg.norm(hi_xy[cover], axis=1), 0, 1))).mean():.1f} deg), {lens.sum()} lens texels flat')


def save(img, name):
    Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{work}/{suit}-smooth-{name}.webp', 'WEBP', quality=95, method=6)


def half(a):
    k = a.shape[0]
    return a.reshape(k // 2, 2, k // 2, 2, -1).mean((1, 3))


def renormal(img):
    v = img * 2 - 1
    v /= np.maximum(np.linalg.norm(v, axis=2, keepdims=True), 1e-6)
    return v * .5 + .5


save(out, 'normal-hd')
save(renormal(half(out)), 'normal')
