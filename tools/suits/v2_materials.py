"""Material values for a regenerated suit (Hunyuan3D maps, tools/suits/regen.py).

    python3 tools/suits/v2_materials.py <work_dir> <suit>

Hunyuan3D-2.1's metallic-roughness map separates the suit's materials well but on a glossy,
metallic scale (roughness 0.2-0.3 almost everywhere, metal through the paint), so painted armour
rendered as polished gold. Its own relative differences are kept and moved onto a physical range:
roughness from its 5th-95th percentile spread to 0.35-0.8 (plate to fabric), and metal only where
the map is confident (above 0.45: hardware, Bathysphere's copper and brass), the rest paint.
Reads <suit>_v2-orm.png (tools/suits/finish_v2.mjs export); writes <suit>_v2-material-orm-hd.webp."""
import sys
import numpy as np
from PIL import Image

work, suit = sys.argv[1], sys.argv[2]
orm = np.asarray(Image.open(f'{work}/{suit}_v2-orm.png').convert('RGB')).astype(np.float32) / 255
r, m = orm[..., 1], orm[..., 2]
used = orm.sum(-1) > .05
lo, hi = np.percentile(r[used], 5), np.percentile(r[used], 95)
rough = np.clip(.35 + (r - lo) / max(hi - lo, 1e-3) * .45, .25, .9)
metal = np.clip((m - .45) / .15, 0, 1)
# Metal parts stay smooth-ish; paint keeps its spread.
rough = rough * (1 - metal) + np.minimum(rough, .4) * metal
out = orm.copy()
out[..., 1], out[..., 2] = rough, metal
print(f'{suit} v2: roughness {np.percentile(r[used], 10):.2f}-{np.percentile(r[used], 90):.2f} -> '
      f'{np.percentile(rough[used], 10):.2f}-{np.percentile(rough[used], 90):.2f}; metal on {np.mean(metal[used] > .5) * 100:.1f}% (was {np.mean(m[used] > .5) * 100:.1f}%)')
Image.fromarray((np.clip(out, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{work}/{suit}_v2-material-orm-hd.webp', 'WEBP', quality=90, method=6)
