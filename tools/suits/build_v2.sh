#!/bin/bash
# Builds a regenerated suit end to end: rigged/<suit>_v2.glb from the Hunyuan3D model regen.py made.
#   tools/suits/build_v2.sh <suit> <regen_dir>
# prepare (rescale, unwrap, bake) -> auto-rig (Make-It-Animatable, T-pose) -> build (bind, rigid
# gear, the clips) -> the newer clips (add_clips) -> material values -> meshopt.
set -e
suit=$1; R=$2; C=${suit}_v2
# The quality settings: an 80k-triangle game mesh decimated from the full-detail shape (when regen
# kept it), its maps baked at 4K (build_nanonaut.py halves them to 2K for the game: supersampled).
TRIS=${TRIS:-80000}
[ -f $R/$suit-hunyuan21-shape.glb ] && export DETAIL=$R/$suit-hunyuan21-shape.glb
mkdir -p tools/nanonaut/work/$C
CHARACTER=$C BAKE_SIZE=${BAKE_SIZE:-4096} blender -b -P tools/nanonaut/prepare_mesh.py -- $R/$suit-hunyuan21.glb $TRIS 2>&1 | grep -E "\[prep\] (high|detail|low|wrote)"
CHARACTER=$C POSE=T-pose env -u HF_TOKEN python3 tools/nanonaut/autorig.py tools/nanonaut/work/$C/rig_input.glb 2>&1 | grep -E "^pipeline"
CHARACTER=$C blender -b -P tools/nanonaut/build_nanonaut.py 2>&1 | grep -E "exported"
blender -b -P tools/nanonaut/add_clips.py -- dist/assets/suits/rigged/$C.glb $R/$C-extra.glb Bash,Mantle,Sprint,RunL,RunR,RunBack,Vault,DashF,DashB,DashL,DashR 2>&1 | grep -E "add_clips\] authored"
node tools/nanonaut/merge_clips.mjs $R/$C-extra.glb dist/assets/suits/rigged/$C.glb 2>&1 | grep -o "rest check worst [0-9.]* mm"
node tools/suits/finish_v2.mjs export $suit $R
python3 tools/suits/v2_materials.py $R $suit
node tools/suits/finish_v2.mjs apply $suit $R
