#!/bin/bash
# Builds the enemy soldier (the Nanonaut, dist/assets/enemies/nanonaut.glb) from its Meshy model, the
# way build_v2.sh builds a suit: regen.py nanonaut <dir> --meshy --pose a-pose makes <dir>/nanonaut-meshy.glb.
#   tools/suits/build_soldier.sh <dir>
set -e
R=$1; OUT=dist/assets/enemies/nanonaut.glb
CHARACTER=nanonaut SKIP_STRIP=1 BAKE_SIZE=4096 blender -b -P tools/nanonaut/prepare_mesh.py -- $R/nanonaut-meshy.glb 60000 2>&1 | grep -E "\[prep\] (high|low|wrote)"
CHARACTER=nanonaut POSE=A-pose env -u HF_TOKEN python3 tools/nanonaut/autorig.py tools/nanonaut/work/rig_input.glb 2>&1 | grep -E "^pipeline"
CHARACTER=nanonaut blender -b -P tools/nanonaut/build_nanonaut.py 2>&1 | grep -E "exported"
# Meshy's deaths, hit reaction, reload and vault (meshy_motion.py takes in tools/nanonaut/motion).
blender -b -P tools/nanonaut/add_clips.py -- $OUT $R/nanonaut-extra.glb MDeathBack,MDeathFront,MDeathBlown,MHit,MReload,MVault 2>&1 | grep -E "add_clips\] authored"
node tools/nanonaut/merge_clips.mjs $R/nanonaut-extra.glb $OUT 2>&1 | grep -o "rest check worst [0-9.]* mm"
FILE=$OUT node tools/suits/finish_v2.mjs export nanonaut $R
python3 tools/suits/v2_materials.py $R nanonaut
FILE=$OUT node tools/suits/finish_v2.mjs apply nanonaut $R
# Smaller to download; then give `nanonaut` a new version in dist/asset-versions.mjs.
node tools/assets/repack.mjs $OUT
