#!/bin/bash
# Builds a regenerated suit end to end: rigged/<suit>_v2.glb from the Hunyuan3D model regen.py made.
#   tools/suits/build_v2.sh <suit> <regen_dir> [hunyuan21|meshy]
# prepare (rescale, unwrap, bake) -> auto-rig (Make-It-Animatable, T-pose) -> build (bind, rigid
# gear, the clips) -> the newer clips (add_clips) -> material values -> meshopt.
set -e
suit=$1; R=$2; C=${suit}_v2
# Meshy's 300k-triangle model is the high-poly source: the game mesh is decimated to 60k and its
# normal map baked from it. Hunyuan's own 40k mesh is kept whole. Maps are baked at 4K
# (build_nanonaut.py halves them to 2K for the game: supersampled, not resampled 2K to 2K).
GEN=${3:-meshy}
if [ $GEN = meshy ]; then TRIS=${TRIS:-60000}; else TRIS=${TRIS:-40000}; fi
mkdir -p tools/nanonaut/work/$C
# FROM=build: rebuild from the rigged mesh already in work/ (after a change to the build or clips).
if [ "$FROM" != build ]; then
CHARACTER=$C SKIP_STRIP=1 BAKE_SIZE=${BAKE_SIZE:-4096} blender -b -P tools/nanonaut/prepare_mesh.py -- $R/$suit-$GEN.glb $TRIS 2>&1 | grep -E "\[prep\] (high|low|wrote)"
CHARACTER=$C POSE=T-pose env -u HF_TOKEN python3 tools/nanonaut/autorig.py tools/nanonaut/work/$C/rig_input.glb 2>&1 | grep -E "^pipeline"
fi
CHARACTER=$C blender -b -P tools/nanonaut/build_nanonaut.py 2>&1 | grep -E "exported"
blender -b -P tools/nanonaut/add_clips.py -- dist/assets/suits/rigged/$C.glb $R/$C-extra.glb Bash,Mantle,Sprint,RunL,RunR,RunBack,Vault,DashF,DashB,DashL,DashR 2>&1 | grep -E "add_clips\] authored"
node tools/nanonaut/merge_clips.mjs $R/$C-extra.glb dist/assets/suits/rigged/$C.glb 2>&1 | grep -o "rest check worst [0-9.]* mm"
node tools/suits/finish_v2.mjs export $suit $R
python3 tools/suits/v2_materials.py $R $suit
node tools/suits/finish_v2.mjs apply $suit $R
# The High tier's 4K copy, then the build becomes the suit the game wears (rigged/<suit>.glb).
tools/suits/hd_v2.sh $suit $R/hd
mv dist/assets/suits/rigged/$C.glb dist/assets/suits/rigged/$suit.glb
# Smaller to download; then give `suits` a new version in dist/asset-versions.mjs.
node tools/assets/repack.mjs dist/assets/suits/rigged/$suit.glb dist/assets/suits/rigged/hd/$suit.glb
