"""Triangle-level QA for a refined suit's maps (numpy + Pillow, outside Blender).

    python3 tools/suits/triangle_qa.py <work_dir> <suit> <old_uv.bin> <old_albedo> <old_orm> [--size 4096]

refine_textures.py bakes every map onto the repacked layout from the scan, with the old maps as
a fallback. On the smallest triangles (a few texels of UV area, thin gear edges) a bake ray can
miss both, leaving the triangle black. This pass checks every triangle against the shipped
suit: its texels in the new albedo are compared with the old albedo sampled through the same
triangle's old UVs, and a triangle that came out black where the old suit was not is re-filled
by rasterising it: each of its texels is carried through its barycentric coordinates to the
exact spot in the old maps (colour, roughness and metal; occlusion is left open and the normal
flat, as small gear edges read that way). The 2K maps are then remade from the corrected 4K ones.

Inputs: <suit>-tri.bin and <suit>-uv.bin from refine_textures.py (per-corner new UVs, glTF V down),
the old per-vertex UVs (glTF V down, the shipped suit's texture transform applied) and its maps."""
import sys
import numpy as np
from PIL import Image

work, suit, old_uv_path, old_albedo_path, old_orm_path = sys.argv[1:6]
tri = np.fromfile(f'{work}/{suit}-tri.bin', np.uint32).reshape(-1, 3)
new_uv = np.fromfile(f'{work}/{suit}-uv.bin', np.float32).reshape(-1, 3, 2).astype(np.float64)
old_uv = np.fromfile(old_uv_path, np.float32).reshape(-1, 2).astype(np.float64)[tri]


def load(path, mode='RGB'):
    return np.asarray(Image.open(path).convert(mode)).astype(np.float32) / 255


albedo = load(f'{work}/{suit}-albedo-hd.webp')
orm = load(f'{work}/{suit}-orm-hd.webp')
normal = load(f'{work}/{suit}-normal-hd.webp')
old_albedo, old_orm = load(old_albedo_path), load(old_orm_path)
H = albedo.shape[0]
h = old_albedo.shape[0]


def bilinear(img, uv):
    n = img.shape[0]
    x = np.clip(uv[:, 0] * n - .5, 0, n - 1.001)
    y = np.clip(uv[:, 1] * n - .5, 0, n - 1.001)
    x0, y0 = x.astype(int), y.astype(int)
    fx, fy = (x - x0)[:, None], (y - y0)[:, None]
    return (img[y0, x0] * (1 - fx) * (1 - fy) + img[y0, x0 + 1] * fx * (1 - fy)
            + img[y0 + 1, x0] * (1 - fx) * fy + img[y0 + 1, x0 + 1] * fx * fy)


def texels(t):
    """The texels of triangle t in the new layout (grown by one), with barycentric coordinates."""
    p = new_uv[t] * H - .5
    lo = np.floor(p.min(0)).astype(int) - 1
    hi = np.ceil(p.max(0)).astype(int) + 1
    xs, ys = np.meshgrid(np.arange(max(lo[0], 0), min(hi[0], H - 1) + 1), np.arange(max(lo[1], 0), min(hi[1], H - 1) + 1))
    xs, ys = xs.ravel(), ys.ravel()
    a, b, c = p
    d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
    if abs(d) < 1e-12:
        w = np.full((len(xs), 3), 1 / 3)
        return xs, ys, w
    w0 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / d
    w1 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / d
    w = np.stack([w0, w1, 1 - w0 - w1], 1)
    # Within a texel of the triangle (so its edge texels are covered too); weights clamped inside.
    edge = max(np.linalg.norm(a - b), np.linalg.norm(b - c), np.linalg.norm(c - a))
    near = (w > -1.0 / max(edge, 1)).all(1)
    w = np.clip(w[near], 0, None)
    w /= w.sum(1, keepdims=True)
    return xs[near], ys[near], w


# Every texel of every triangle: its new albedo against the old albedo at the same spot of the same
# triangle (through its barycentric coordinates and old UVs). Texels that came out black where the
# old suit is not take the old maps; checking every texel also catches triangles that are only
# partly black, which a test at the centre would miss.
bad, fixed = set(), 0
for t in range(len(tri)):
    xs, ys, w = texels(t)
    if not len(xs):
        continue
    now = albedo[ys, xs].mean(1)
    dark = now < .05
    if not dark.any():
        continue
    src = w[dark] @ old_uv[t]
    was = bilinear(old_albedo, src)
    wrong = was.mean(1) > .25
    if not wrong.any():
        continue
    ys2, xs2, src = ys[dark][wrong], xs[dark][wrong], src[wrong]
    albedo[ys2, xs2] = was[wrong]
    o = bilinear(old_orm, src)
    o[:, 0] = 1
    orm[ys2, xs2] = o
    normal[ys2, xs2] = (.5, .5, 1)
    bad.add(t)
    fixed += len(xs2)
bad = sorted(bad)
print(f'{suit}: {len(bad)} of {len(tri)} triangles came out black where the shipped suit is not; '
      f'{fixed} texels re-filled from the old maps through their own UVs')


def save(img, name, quality):
    Image.fromarray((np.clip(img, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{work}/{name}.webp', 'WEBP', quality=quality, method=6)


def half(a):
    n = a.shape[0]
    return a.reshape(n // 2, 2, n // 2, 2, -1).mean((1, 3))


def renormal(n):
    v = n * 2 - 1
    v /= np.maximum(np.linalg.norm(v, axis=2, keepdims=True), 1e-6)
    return v * .5 + .5


save(albedo, f'{suit}-albedo-hd', 92)
save(orm, f'{suit}-orm-hd', 88)
save(normal, f'{suit}-normal-hd', 95)
save(half(albedo), f'{suit}-albedo', 92)
save(half(orm), f'{suit}-orm', 88)
save(renormal(half(normal)), f'{suit}-normal', 95)
print('wrote the 4K maps and the 2K maps made from them')
