import * as THREE from './vendor/three.module.js';

// Scenery culling. An instanced batch that carpets the whole arena is always "in view" as a
// single object, so every instance reaches the GPU even when it is behind the camera. These
// helpers split a batch into floor patches with their own bounds: three.js then skips the
// patches outside the view, and cullDecor skips the ones the fog has already hidden.
const center = new THREE.Vector3();
const patches = new Set();
// Pixels across (radius in the drawing buffer) below which a patch takes its coarse mesh, and
// above which it takes the full one back: the gap keeps a patch from flipping at the boundary.
export const LOD_COARSE_PX = 10, LOD_BACK = 1.1;
// A mesh that knows its next, coarser one's shape (ground-growth.mjs morphing) is bent onto it from
// this many times the size of the switch down to LOD_BACK times it, so the switch does not show.
// Each level's size must be at least this many times the next one's, or a bend would start late.
export const LOD_BEND = 2.2;
// Rows of the picture being drawn, for a shader that must know how wide a pixel is.
export const PICTURE_ROWS = { value: 1080 };
// Pieces that taper away (level-details.mjs steadySpecular) shrink between these radii, in
// pixels on a 1080-line screen: whole at `full`, gone at `gone`. A tapering patch is sorted by
// size, so the pieces that are gone everywhere in it are simply not sent to the graphics card.
export const TAPER = { full: 2.2, gone: .9 };

// cullDecor decides a patch's visibility from its world matrix after the frame's matrix pass, so
// that pass keeps patches current even while they are hidden (shown-matrices.mjs).
export const isDecorPatch = object => patches.has(object);

function watch(mesh, pad) {
  mesh.computeBoundingSphere();
  mesh.boundingSphere.radius += pad;
  mesh.frustumCulled = true;
  patches.add(mesh);
}

// Replaces a static InstancedMesh with a Group of per-patch InstancedMeshes. `cell` is the patch
// size in the batch's own units and `pad` covers vertex-shader sway. The group stands in for the
// batch: it keeps its transform and visibility, and setFraction(0..1) thins every patch evenly.
// `lod` is an optional coarser version of the geometry (same attributes) for patches whose largest
// piece is only a few pixels across, or a list of versions, the batch's own first, as
// [geometry, radius in pixels it is used down to]. (Giving the largest pieces patches of their
// own coarsened a few percent more but added a third more draw calls, so they share.)
// `taper`: the pieces shrink away in the shader as they fall below a couple of pixels. They are
// laid largest first, so a thinned patch keeps its larger pieces.
// `far`: metres beyond which nothing in the batch can be seen (its shader has faded it out).
export function chunkInstances(mesh, { cell = 28, pad = 1, lod = null, taper = false, far = Infinity } = {}) {
  const matrices = mesh.instanceMatrix.array;
  const colors = mesh.instanceColor?.array;
  const buckets = new Map();
  if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
  const fullBounds = mesh.geometry.boundingSphere;
  const reach = fullBounds.radius;
  // Static details can use zero sway padding, but an offset coarse mesh can
  // still extend past the full mesh. Include that difference at patch scale.
  let extraRadius = 0;
  const levels = !lod ? null : (Array.isArray(lod) ? lod : [[mesh.geometry, LOD_COARSE_PX], [lod, 0]])
    .map(([geometry, px]) => ({ geometry, px }));
  for (const { geometry } of levels ?? []) {
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const coarse = geometry.boundingSphere;
    extraRadius = Math.max(extraRadius, fullBounds.center.distanceTo(coarse.center) + coarse.radius - reach);
  }
  const matrix = new THREE.Matrix4();
  const sizes = taper ? new Float32Array(mesh.count) : null;
  if (taper) for (let i = 0; i < mesh.count; i++) sizes[i] = matrix.fromArray(matrices, i * 16).getMaxScaleOnAxis();
  for (let i = 0; i < mesh.count; i++) {
    const key = Math.floor(matrices[i * 16 + 12] / cell) + ':' + Math.floor(matrices[i * 16 + 14] / cell);
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, bucket = []);
    bucket.push(i);
  }
  const group = new THREE.Group();
  group.name = mesh.name;
  group.position.copy(mesh.position);
  group.quaternion.copy(mesh.quaternion);
  group.scale.copy(mesh.scale);
  group.visible = mesh.visible;
  for (const bucket of buckets.values()) {
    if (taper) bucket.sort((a, b) => sizes[b] - sizes[a]);
    const patch = new THREE.InstancedMesh(mesh.geometry, mesh.material, bucket.length);
    let maxScale = 0;
    bucket.forEach((source, index) => {
      if (lod) maxScale = Math.max(maxScale, matrix.fromArray(matrices, source * 16).getMaxScaleOnAxis());
      patch.instanceMatrix.array.set(matrices.subarray(source * 16, source * 16 + 16), index * 16);
    });
    if (colors) {
      patch.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(bucket.length * 3), 3);
      bucket.forEach((source, index) => patch.instanceColor.array.set(colors.subarray(source * 3, source * 3 + 3), index * 3));
    }
    patch.castShadow = mesh.castShadow;
    patch.receiveShadow = mesh.receiveShadow;
    patch.userData.instances = patch.userData.limit = bucket.length;
    patch.userData.far = far;
    watch(patch, pad + maxScale * extraRadius);
    if (levels?.[0].geometry.morphAttributes.position) patch.morphTargetInfluences = [0]; // (three.js leaves this to each instance)
    if (levels) patch.userData.lod = { levels, level: 0, full: mesh.geometry, coarse: levels.at(-1).geometry, radius: maxScale * reach };
    if (taper) {
      patch.userData.sizes = Float32Array.from(bucket, source => sizes[source]);
      // How far the patch's pieces spread from its middle, across and up: a tighter fit than the
      // sphere, so the patch ahead of the suit is not taken for one at its feet.
      const spread = new THREE.Vector3(), { center: middle } = patch.boundingSphere;
      for (const source of bucket) {
        spread.x = Math.max(spread.x, Math.abs(matrices[source * 16 + 12] - middle.x));
        spread.y = Math.max(spread.y, Math.abs(matrices[source * 16 + 13] - middle.y));
        spread.z = Math.max(spread.z, Math.abs(matrices[source * 16 + 14] - middle.z));
      }
      patch.userData.spread = spread;
    }
    group.add(patch);
  }
  group.total = mesh.count;
  group.setFraction = fraction => {
    for (const patch of group.children) patch.count = patch.userData.limit = Math.ceil(patch.userData.instances * fraction);
  };
  mesh.parent?.add(group);
  mesh.removeFromParent();
  mesh.dispose();
  return group;
}

// One mesh per stretch of floor for pieces that are merged rather than instanced. `parts` are
// { x, z, ... }, and build(parts) makes the geometry of those that fall in one cell.
export function chunkParts(root, parts, build, material, { cell = 28, far = Infinity, name = '' } = {}) {
  if (!parts.length) return null;
  const buckets = new Map();
  for (const part of parts) {
    const key = Math.floor(part.x / cell) + ':' + Math.floor(part.z / cell);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(part);
  }
  const group = new THREE.Group();
  group.name = name;
  for (const bucket of buckets.values()) {
    const patch = new THREE.Mesh(build(bucket), material);
    patch.geometry.computeBoundingSphere();
    patch.boundingSphere = patch.geometry.boundingSphere;
    patch.userData.far = far;
    patches.add(patch);
    group.add(patch);
  }
  root.add(group);
  return group;
}

// A batch whose instances travel (blood cells in a river): fixed patches with explicit bounds
// that the caller refills each frame through begin / push / end.
export function flowPatches(parent, geometry, material, bounds, capacity) {
  const list = bounds.map(sphere => {
    const patch = new THREE.InstancedMesh(geometry, material, capacity);
    patch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    patch.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    patch.instanceColor.setUsage(THREE.DynamicDrawUsage);
    patch.boundingSphere = sphere.clone();
    patch.count = 0;
    patches.add(patch);
    parent.add(patch);
    return patch;
  });
  return {
    patches: list,
    begin() {
      for (const patch of list) patch.count = 0;
    },
    push(index, matrix, color) {
      const patch = list[index];
      if (patch.count >= capacity) return;
      matrix.toArray(patch.instanceMatrix.array, patch.count * 16);
      color.toArray(patch.instanceColor.array, patch.count * 3);
      patch.count++;
    },
    end() {
      for (const patch of list) {
        for (const attribute of [patch.instanceMatrix, patch.instanceColor]) {
          attribute.clearUpdateRanges();
          attribute.addUpdateRange(0, patch.count * attribute.itemSize);
          attribute.needsUpdate = true;
        }
      }
    },
  };
}

// How many of a patch's sizes (largest first) are at least `least`.
function atLeast(sizes, least) {
  let low = 0, high = sizes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sizes[middle] >= least) low = middle + 1; else high = middle;
  }
  return low;
}

// Hides patches that lie wholly beyond the distance at which exponential fog leaves less than
// one percent of their colour. Patches in a hidden branch of the scene are simply not drawn.
// Also gives each patch that has coarser meshes the detail its nearest piece needs on screen, and
// leaves out the pieces of a tapering patch that have shrunk to nothing.
// Patches of arenas that are not in any scene (every arena prepared but the current one) are
// skipped: they cannot be drawn, and are culled afresh on the frame their arena returns, before
// it is drawn.
export function cullDecor(camera, fog, height = 1080) {
  PICTURE_ROWS.value = height;
  const reach = fog?.density > 0 ? Math.sqrt(-Math.log(.01)) / fog.density : Infinity;
  // Pixels per metre at one metre at the current render resolution.
  const focal = camera.projectionMatrix.elements[5] * height * .5;
  // The smallest piece still drawn at one metre (the shader's rule: a 1080-line screen).
  const smallest = TAPER.gone / (camera.projectionMatrix.elements[5] * 540);
  // A batch's patches sit together in the set under one parent, so its answer is reused.
  let parent = null, inScene = false;
  for (const patch of patches) {
    if (!patch.parent) continue;
    if (patch.parent !== parent) {
      parent = patch.parent;
      let top = parent;
      while (top.parent) top = top.parent;
      inScene = !!top.isScene;
    }
    if (!inScene) continue;
    center.copy(patch.boundingSphere.center).applyMatrix4(patch.matrixWorld);
    const scale = patch.matrixWorld.getMaxScaleOnAxis();
    const near = center.distanceTo(camera.position) - patch.boundingSphere.radius * scale;
    const { lod, spread, sizes, limit, far = Infinity } = patch.userData;
    patch.visible = near < reach && near < far;
    if (!patch.visible) continue;
    let nearest = near;
    if (spread) {
      // Distance to the box its pieces' centres fill.
      const { x, y, z } = camera.position;
      nearest = Math.hypot(Math.max(0, Math.abs(x - center.x) - spread.x * scale),
        Math.max(0, Math.abs(y - center.y) - spread.y * scale), Math.max(0, Math.abs(z - center.z) - spread.z * scale));
      patch.count = Math.min(limit, atLeast(sizes, smallest * nearest / scale));
      patch.visible = patch.count > 0;
    }
    if (!lod) continue;
    const px = lod.radius * scale * focal / Math.max(nearest, .01);
    const { levels } = lod;
    let level = lod.level;
    while (level < levels.length - 1 && px < levels[level].px) level++;
    while (level > 0 && px > levels[level - 1].px * LOD_BACK) level--;
    lod.level = level;
    patch.geometry = levels[level].geometry;
    if (patch.morphTargetInfluences) {
      const size = levels[level].px;
      patch.morphTargetInfluences[0] = size && 1 - THREE.MathUtils.smoothstep(px, size * LOD_BACK, size * LOD_BEND);
    }
  }
}
