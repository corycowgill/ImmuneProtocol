import * as THREE from './vendor/three.module.js';

// Scenery culling. An instanced batch that carpets the whole arena is always "in view" as a
// single object, so every instance reaches the GPU even when it is behind the camera. These
// helpers split a batch into floor patches with their own bounds: three.js then skips the
// patches outside the view, and cullDecor skips the ones the fog has already hidden.
const center = new THREE.Vector3();
const patches = new Set();
// Pixels across (radius in the drawing buffer) below which a patch takes its coarse mesh, and
// above which it takes the full one back: the gap keeps a patch from flipping at the boundary.
const LOD_COARSE_PX = 10, LOD_FULL_PX = 11;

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
// piece is only a few pixels across. (Giving the largest pieces patches of their own coarsened a
// few percent more but added a third more draw calls, so they share.)
export function chunkInstances(mesh, { cell = 28, pad = 1, lod = null } = {}) {
  const matrices = mesh.instanceMatrix.array;
  const colors = mesh.instanceColor?.array;
  const buckets = new Map();
  if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
  const fullBounds = mesh.geometry.boundingSphere;
  const reach = fullBounds.radius;
  // Static details can use zero sway padding, but an offset coarse mesh can
  // still extend past the full mesh. Include that difference at patch scale.
  let extraRadius = 0;
  if (lod) {
    if (!lod.boundingSphere) lod.computeBoundingSphere();
    const coarse = lod.boundingSphere;
    extraRadius = Math.max(0, fullBounds.center.distanceTo(coarse.center) + coarse.radius - reach);
  }
  const matrix = new THREE.Matrix4();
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
    patch.userData.instances = bucket.length;
    watch(patch, pad + maxScale * extraRadius);
    if (lod) patch.userData.lod = { full: mesh.geometry, coarse: lod, radius: maxScale * reach };
    group.add(patch);
  }
  group.total = mesh.count;
  group.setFraction = fraction => {
    for (const patch of group.children) patch.count = Math.ceil(patch.userData.instances * fraction);
  };
  mesh.parent?.add(group);
  mesh.removeFromParent();
  mesh.dispose();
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

// Hides patches that lie wholly beyond the distance at which exponential fog leaves less than
// one percent of their colour. Patches in a hidden branch of the scene are simply not drawn.
// Also gives each patch that has a coarse mesh the detail its nearest piece needs on screen.
// Patches of arenas that are not in any scene (every arena prepared but the current one) are
// skipped: they cannot be drawn, and are culled afresh on the frame their arena returns, before
// it is drawn.
export function cullDecor(camera, fog, height = 1080) {
  const reach = fog?.density > 0 ? Math.sqrt(-Math.log(.01)) / fog.density : Infinity;
  // Pixels per metre at one metre at the current render resolution.
  const focal = camera.projectionMatrix.elements[5] * height * .5;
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
    patch.visible = near < reach;
    const lod = patch.userData.lod;
    if (!lod || !patch.visible) continue;
    const px = lod.radius * scale * focal / Math.max(near, .01);
    if (px < LOD_COARSE_PX) patch.geometry = lod.coarse;
    else if (px > LOD_FULL_PX) patch.geometry = lod.full;
  }
}
