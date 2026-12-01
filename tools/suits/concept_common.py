"""Shared helpers for the concept pass (tools/suits/concept_pass.py): loading an exported suit and an
orthographic z-buffer of it seen from the front."""
import numpy as np
from PIL import Image


def load_suit(work, suit):
    P = np.fromfile(f'{work}/{suit}-pos.bin', np.float32).reshape(-1, 3).astype(np.float64)
    N = np.fromfile(f'{work}/{suit}-nrm.bin', np.float32).reshape(-1, 3).astype(np.float64)
    U = np.fromfile(f'{work}/{suit}-uvs.bin', np.float32).reshape(-1, 2).astype(np.float64)
    T = np.fromfile(f'{work}/{suit}-idx.bin', np.uint32).reshape(-1, 3)
    return P, N, U, T


def zbuffer(P, T, size, bounds, facing=1):
    """Front-most depth per pixel of an orthographic view along -facing*Z (facing=1: seen from +Z).
    bounds = (x0, x1, y0, y1) in metres mapped onto size = (w, h) pixels, y up."""
    w, h = size
    x0, x1, y0, y1 = bounds
    px = (P[:, 0] - x0) / (x1 - x0) * w
    py = (y1 - P[:, 1]) / (y1 - y0) * h
    depth = P[:, 2] * facing
    zb = np.full((h, w), -np.inf)
    tri = np.full((h, w), -1, np.int64)
    for t, (a, b, c) in enumerate(T):
        xs = px[[a, b, c]]; ys = py[[a, b, c]]
        lo_x, hi_x = int(max(0, np.floor(xs.min()))), int(min(w - 1, np.ceil(xs.max())))
        lo_y, hi_y = int(max(0, np.floor(ys.min()))), int(min(h - 1, np.ceil(ys.max())))
        if lo_x > hi_x or lo_y > hi_y:
            continue
        gx, gy = np.meshgrid(np.arange(lo_x, hi_x + 1) + .5, np.arange(lo_y, hi_y + 1) + .5)
        d = (ys[1] - ys[2]) * (xs[0] - xs[2]) + (xs[2] - xs[1]) * (ys[0] - ys[2])
        if abs(d) < 1e-12:
            continue
        w0 = ((ys[1] - ys[2]) * (gx - xs[2]) + (xs[2] - xs[1]) * (gy - ys[2])) / d
        w1 = ((ys[2] - ys[0]) * (gx - xs[2]) + (xs[0] - xs[2]) * (gy - ys[2])) / d
        w2 = 1 - w0 - w1
        inside = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
        if not inside.any():
            continue
        z = w0 * depth[a] + w1 * depth[b] + w2 * depth[c]
        sub = zb[lo_y:hi_y + 1, lo_x:hi_x + 1]
        better = inside & (z > sub)
        sub[better] = z[better]
        tri[lo_y:hi_y + 1, lo_x:hi_x + 1][better] = t
    return zb, tri


def silhouette(image, threshold=28):
    """The figure's mask in a concept image (a plain light or dark backdrop): pixels that differ
    from the backdrop colour sampled at the corners."""
    a = np.asarray(image.convert('RGB')).astype(np.float64)
    # Letterbox bars (columns or rows of near-black, as some concepts have) are not the backdrop
    # and not the figure.
    bar_cols = (a.max(2) < 32).all(0)
    bar_rows = (a.max(2) < 32).all(1)
    inner = a[~bar_rows][:, ~bar_cols]
    corners = np.concatenate([inner[:8, :8].reshape(-1, 3), inner[:8, -8:].reshape(-1, 3), inner[-8:, :8].reshape(-1, 3), inner[-8:, -8:].reshape(-1, 3)])
    bg = np.median(corners, 0)
    mask = np.abs(a - bg).max(2) > threshold
    mask[:, bar_cols] = False
    mask[bar_rows] = False
    return mask
