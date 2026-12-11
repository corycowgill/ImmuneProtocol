// Level of detail for the pathogens. A scan is 14-30 thousand triangles (a Nanonaut soldier 60)
// and a late wave fields eighty of them, most far enough away to cover a few dozen pixels: several
// triangles for every pixel, each with its morph targets worked out. At that size the shape a
// quarter of the triangles make is the same to within a pixel.
//
// buildLods() simplifies a model's triangles once, as it loads (meshoptimizer, a few milliseconds
// each). The coarser versions reuse the model's own vertices and only add to its index list, so
// they cost next to no memory and the morphs, skin and textures need no second copy. useLods()
// makes a placed model draw the coarsest version whose outline is out by less than a pixel where
// it stands; anything else that shows the model (the guide, the briefing) draws all of it.
import * as THREE from './vendor/three.module.js';
import { MeshoptSimplifier } from './vendor/meshopt_simplifier.mjs';

// Share of the triangles kept, and the size on screen (radius in pixels) a version may be drawn
// up to however small its error: the outline is not all there is to see close to.
const LEVELS = [{ keep: .5, below: 90 }, { keep: .25, below: 45 }, { keep: .1, below: 22 }];
// The most a version may stray from the full shape, in pixels on screen.
const PIXEL_ERROR = 1;
// Simple shapes are left alone, and a version that hardly helps is not kept.
const WORTH_IT = 4000, HELPS = .8;

export const lodsReady = MeshoptSimplifier.supported
  ? MeshoptSimplifier.ready.then(() => true, () => false) : Promise.resolve(false);

// Gives a geometry its coarser versions. Call after lodsReady, before it is first drawn.
export function buildLods(geometry) {
  const { index } = geometry, { position } = geometry.attributes;
  if (geometry.userData.lods || !index || index.count < WORTH_IT * 3 || !MeshoptSimplifier.supported) return;
  const points = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    points[i * 3] = position.getX(i);
    points[i * 3 + 1] = position.getY(i);
    points[i * 3 + 2] = position.getZ(i);
  }
  const full = Uint32Array.from(index.array);
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  // The simplifier measures error as a share of the model's size.
  const reach = MeshoptSimplifier.getScale(points, 3) / geometry.boundingSphere.radius;
  const lods = [{ start: 0, count: full.length, error: 0, below: Infinity }], versions = [full];
  let total = full.length;
  for (const { keep, below } of LEVELS) {
    const [version, error] = MeshoptSimplifier.simplify(full, points, 3, Math.floor(full.length * keep / 3) * 3, .06);
    if (version.length > lods.at(-1).count * HELPS) continue;
    lods.push({ start: total, count: version.length, error: error * reach, below });
    versions.push(version);
    total += version.length;
  }
  if (lods.length < 2) return;
  const joined = new index.array.constructor(total);
  versions.reduce((offset, version) => { joined.set(version, offset); return offset + version.length; }, 0);
  geometry.setIndex(new THREE.BufferAttribute(joined, 1));
  geometry.setDrawRange(0, full.length);
  geometry.userData.lods = lods;
}

// Which version to draw for a model `radius` pixels across on screen (pure; tested).
export function chooseLod(lods, radius) {
  for (let i = lods.length - 1; i > 0; i--) {
    if (radius < lods[i].below && lods[i].error * radius < PIXEL_ERROR) return lods[i];
  }
  return lods[0];
}

const center = new THREE.Vector3(), eye = new THREE.Vector3();
// three.js calls these on each mesh either side of drawing it; the range belongs to the shared
// geometry, so it is put back for the next thing that draws it.
function before(renderer, scene, camera, geometry) {
  const { center: middle, radius } = geometry.boundingSphere;
  const size = radius * this.matrixWorld.getMaxScaleOnAxis();
  const distance = center.copy(middle).applyMatrix4(this.matrixWorld).distanceTo(eye.setFromMatrixPosition(camera.matrixWorld));
  const height = renderer.getRenderTarget()?.height ?? renderer.domElement.height;
  const pixels = size * camera.projectionMatrix.elements[5] * .5 * height / Math.max(distance - size, .01);
  const { start, count } = chooseLod(geometry.userData.lods, pixels);
  geometry.setDrawRange(start, count);
}
function after(renderer, scene, camera, geometry) {
  geometry.setDrawRange(0, geometry.userData.lods[0].count);
}

// Turns the versions on for one placed copy of a model.
export function useLods(model) {
  model.traverse(part => {
    if (!part.isMesh || !part.geometry.userData.lods) return;
    part.onBeforeRender = before;
    part.onAfterRender = after;
  });
}
