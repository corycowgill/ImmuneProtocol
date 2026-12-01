#!/bin/bash
# The High tier's 4K copy of a regenerated suit (rigged/hd/<suit>.glb), from its build's own 4K
# bakes (prepare_mesh.py BAKE_SIZE=4096 in tools/nanonaut/work/<suit>_v2/): colour and normal as
# baked, the ORM through the same material remap as the 2K file (v2_materials.py).
#   tools/suits/hd_v2.sh <suit> <scratch_dir>
set -e
suit=$1; T=$2; W=tools/nanonaut/work/${suit}_v2
mkdir -p $T
cp $W/nanonaut_orm.png $T/${suit}_v2-orm.png
python3 tools/suits/v2_materials.py $T $suit
python3 - "$W" "$T" "$suit" <<'PY'
import sys
from PIL import Image
W, T, s = sys.argv[1:]
Image.open(f'{T}/{s}_v2-material-orm-hd.webp').save(f'{T}/{s}_v2-4k-orm.webp', 'WEBP', quality=90, method=6)
for name in ('albedo', 'normal'):
    Image.open(f'{W}/nanonaut_{name}.png').convert('RGB').save(f'{T}/{s}_v2-4k-{name}.webp', 'WEBP', quality=90, method=6)
PY
node tools/suits/finish_v2.mjs hd $suit $T
