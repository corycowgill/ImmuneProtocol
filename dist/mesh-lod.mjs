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
import { allAtOnce, bitByBit } from './background-work.mjs';
import { offThread } from './off-thread.mjs';

// Share of the triangles kept, and the size on screen (radius in pixels) a version may be drawn
// up to however small its error: the outline is not all there is to see close to.
const LEVELS = [{ keep: .5, below: 90 }, { keep: .25, below: 45 }, { keep: .1, below: 22 }];
// The most a version may stray from the full shape, in pixels on screen.
const PIXEL_ERROR = 1;
// Simple shapes are left alone, and a version that hardly helps is not kept.
const WORTH_IT = 4000, HELPS = .8;
// A scan whose texture is cut into thousands of islands has a seam on nearly every edge, and the
// simplifier may not move a seam: it stalls near the full count. Small on screen (radius in pixels),
// the texture on such a model is a pixel or two an island anyway, so there its surface is simplified
// as if whole, and each corner takes whichever of the point's texture places suits its triangle best.
// On the very heaviest (the Valve Colony's 110,000) that already pays at twice the size.
const SEAMLESS_BELOW = 45, HUGE = 40000;
// Triangles past which a model with no coarser version at all is worth a warning.
const HEAVY = 12000;

export const lodsReady = MeshoptSimplifier.supported
  ? MeshoptSimplifier.ready.then(() => true, () => false) : Promise.resolve(false);

// Gives a geometry its coarser versions. Call after lodsReady, before it is first drawn.
export function buildLods(geometry) { allAtOnce(lodSteps(geometry)); }

// The same without holding the page up: a scan takes up to a fifth of a second. In a worker, or here
// with a `pause` between the levels.
export async function buildLodsGently(geometry, pause) {
  const given = shapeOf(geometry);
  if (!given) return;
  wear(geometry, await offThread('simplify', given).catch(() => bitByBit(simplified(given), pause)));
}

export function* lodSteps(geometry) {
  const given = shapeOf(geometry);
  if (given) wear(geometry, yield* simplified(given));
}

// What the simplifier needs of a geometry, as plain numbers; null for one it has nothing to do for.
function shapeOf(geometry) {
  const { index } = geometry, { position, uv } = geometry.attributes;
  if (geometry.userData.lods || !index || index.count < WORTH_IT * 3 || !MeshoptSimplifier.supported) return null;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  return { full: Uint32Array.from(index.array), points: numbers(position, 0, 3), us: uv ? numbers(uv, 0, 1) : null,
    vs: uv ? numbers(uv, 1, 1) : null, radius: geometry.boundingSphere.radius };
}

// `size` numbers of every vertex from the `first` on, as getX() and its like would give them one at a
// time, which for a mission's models takes a third of a second.
export function numbers(attribute, first, size) {
  const { array, stride = attribute.itemSize } = attribute.data ?? attribute, from = (attribute.offset ?? 0) + first;
  const whole = attribute.normalized ? Math.round(1 / THREE.MathUtils.denormalize(1, array)) : 1;
  const out = new Float32Array(attribute.count * size);
  for (let i = 0, at = 0; i < attribute.count; i++) {
    for (let k = 0; k < size; k++) out[at++] = Math.max(array[i * stride + from + k] / whole, whole > 1 ? -1 : -Infinity);
  }
  return out;
}

function wear(geometry, made) {
  const { index } = geometry;
  if (!made) {
    if (index.count > HEAVY * 3) console.warn(`${geometry.name || 'A model'} of ${index.count / 3} triangles has no coarser version: it is drawn whole at any distance`);
    return;
  }
  const { joined, lods } = made, { constructor } = index.array;
  geometry.setIndex(new THREE.BufferAttribute(joined instanceof constructor ? joined : constructor.from(joined), 1));
  geometry.setDrawRange(0, lods[0].count);
  geometry.userData.lods = lods;
}

// The coarser versions: every level's faces one after another, and where each starts. null if none helps.
export function* simplified({ full, points, us, vs, radius }) {
  // The simplifier measures error as a share of the model's size.
  const reach = MeshoptSimplifier.getScale(points, 3) / radius, vertices = points.length / 3;
  const lods = [{ start: 0, count: full.length, error: 0, below: Infinity }], versions = [full];
  const seamless = us ? (full.length > HUGE * 3 ? Infinity : SEAMLESS_BELOW) : 0;
  let total = full.length, whole = null;
  for (const { keep, below } of LEVELS) {
    const target = Math.floor(full.length * keep / 3) * 3;
    // Once it has stalled it would stall at every coarser level too, and a model with a seam on
    // nearly every edge has half again as many vertices as triangles: then it is not even tried.
    const stalls = whole || vertices * 3 > full.length * 1.5;
    yield;
    let [version, error] = stalls ? [full, 0] : MeshoptSimplifier.simplify(full, points, 3, target, .06);
    if (version.length > target * 1.5 && below <= seamless) {
      yield;
      // It starts from the last level that worked, and each level from the one before: quicker, and out
      // by the sum of what they are.
      whole ??= { ...weld(versions.at(-1), points), off: lods.at(-1).error / reach };
      yield;
      const [faces, off] = MeshoptSimplifier.simplify(whole.faces, whole.points, 3, target, .06);
      if (faces.length < version.length * HELPS) [version, error] = [texture(faces, whole.places, us, vs), whole.off + off];
      whole.faces = faces;
      whole.off += off;
    }
    if (version.length > lods.at(-1).count * HELPS) continue;
    lods.push({ start: total, count: version.length, error: error * reach, below });
    versions.push(version);
    total += version.length;
  }
  if (lods.length < 2) return null;
  const joined = new Uint32Array(total);
  versions.reduce((offset, version) => { joined.set(version, offset); return offset + version.length; }, 0);
  return { joined, lods };
}

// The faces of a model with the vertices at one point made one. `places` has the model's vertices at
// each point of it. (The simplifier counts every vertex it is given, so the points are listed anew.)
function weld(index, points) {
  const count = points.length / 3, places = [], kept = [], to = new Uint32Array(count);
  // Vertices by the bits of their position, in an open-addressed table: a scan has up to 180,000.
  const bits = new Uint32Array(points.buffer, points.byteOffset, points.length), mask = 2 ** Math.ceil(Math.log2(count * 2)) - 1;
  const table = new Int32Array(mask + 1).fill(-1);
  for (let i = 0; i < count; i++) {
    const x = bits[i * 3], y = bits[i * 3 + 1], z = bits[i * 3 + 2];
    let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
    slot = (slot ^ slot >>> 15) & mask;
    while (table[slot] >= 0 && (bits[table[slot] * 3] !== x || bits[table[slot] * 3 + 1] !== y || bits[table[slot] * 3 + 2] !== z)) slot = slot + 1 & mask;
    if (table[slot] < 0) {
      table[slot] = i;
      to[i] = places.length;
      places.push([]);
      kept.push(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
    } else to[i] = to[table[slot]];
    places[to[i]].push(i);
  }
  const faces = [];
  for (let i = 0; i < index.length; i += 3) {
    const a = to[index[i]], b = to[index[i + 1]], c = to[index[i + 2]];
    if (a !== b && b !== c && a !== c) faces.push(a, b, c);
  }
  return { faces: Uint32Array.from(faces), points: Float32Array.from(kept), places };
}

// Gives each corner of welded faces back a vertex of the model: of those at its point, the three
// that lie closest together on the texture.
const CLOSE = 1e-4; // (a hundredth of the texture) squared: on one island
function texture(faces, places, us, vs) {
  const out = new Uint32Array(faces.length);
  let least = 0;
  const nearest = (vertex, others) => {
    let best = others[0];
    least = Infinity;
    for (let i = 0; i < others.length; i++) {
      const du = us[vertex] - us[others[i]], dv = vs[vertex] - vs[others[i]], away = du * du + dv * dv;
      if (away < least) { least = away; best = others[i]; }
    }
    return best;
  };
  for (let i = 0; i < faces.length; i += 3) {
    const at = [places[faces[i]], places[faces[i + 1]], places[faces[i + 2]]];
    let closest = Infinity;
    for (let k = 0; k < 3 && closest >= CLOSE; k++) {
      const [here, next, last] = [at[k], at[(k + 1) % 3], at[(k + 2) % 3]];
      for (let j = 0; j < here.length; j++) {
        const b = nearest(here[j], next), toB = least, c = nearest(here[j], last);
        if (toB + least >= closest) continue;
        closest = toB + least;
        out[i + k] = here[j]; out[i + (k + 1) % 3] = b; out[i + (k + 2) % 3] = c;
        if (closest < CLOSE) break;
      }
    }
  }
  return out;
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

// Draws a model built from many small parts as one mesh per material. Takes every mesh shown under
// `root`, bakes where it stands into its vertices and returns the fused meshes, in root's own space;
// `leave(object)` keeps a branch out of it (whatever moves, blinks or is switched on its own).
const place = new THREE.Matrix4(), toRoot = new THREE.Matrix4(), turn = new THREE.Matrix3(), point = new THREE.Vector3();
export const fuse = (root, leave) => allAtOnce(fuseSteps(root, leave));
export function* fuseSteps(root, leave = () => false) {
  root.updateWorldMatrix(true, true);
  toRoot.copy(root.matrixWorld).invert();
  const batches = new Map();
  (function gather(object) {
    if (object !== root && (!object.visible || leave(object))) return;
    if (object.isMesh && !object.isSkinnedMesh && !object.isInstancedMesh && !Array.isArray(object.material)) {
      if (!batches.has(object.material)) batches.set(object.material, []);
      batches.get(object.material).push(object);
    }
    object.children.forEach(gather);
  })(root);
  const fused = [];
  for (const [material, parts] of batches) {
    yield;
    // Every attribute any part has: one without it reads zeroes.
    const sizes = new Map();
    let vertices = 0, indices = 0;
    for (const { geometry } of parts) {
      for (const [name, attribute] of Object.entries(geometry.attributes)) sizes.set(name, Math.max(sizes.get(name) ?? 0, attribute.itemSize));
      vertices += geometry.attributes.position.count;
      indices += geometry.index?.count ?? geometry.attributes.position.count;
    }
    const data = new Map([...sizes].map(([name, size]) => [name, new Float32Array(vertices * size)]));
    const order = new Uint32Array(indices);
    let vertex = 0, index = 0;
    for (const part of parts) {
      const { attributes, index: own } = part.geometry, count = attributes.position.count;
      place.multiplyMatrices(toRoot, part.matrixWorld);
      turn.getNormalMatrix(place);
      for (const [name, size] of sizes) {
        const from = attributes[name], to = data.get(name);
        if (!from) continue;
        for (let i = 0; i < count; i++) {
          const at = (vertex + i) * size;
          if (name === 'position' || name === 'normal') {
            point.fromBufferAttribute(from, i);
            if (name === 'position') point.applyMatrix4(place); else point.applyMatrix3(turn).normalize();
            point.toArray(to, at);
          } else for (let k = 0; k < from.itemSize; k++) to[at + k] = from.getComponent(i, k);
        }
      }
      // A mirrored part's triangles are wound the other way round.
      const flip = place.determinant() < 0, total = own?.count ?? count;
      for (let i = 0; i < total; i++) {
        const corner = flip ? i - i % 3 + (2 - i % 3) : i;
        order[index++] = vertex + (own ? own.getX(corner) : corner);
      }
      vertex += count;
    }
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of sizes) geometry.setAttribute(name, new THREE.BufferAttribute(data.get(name), size));
    geometry.setIndex(new THREE.BufferAttribute(vertices > 65535 ? order : Uint16Array.from(order), 1));
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = parts.some(part => part.castShadow);
    mesh.receiveShadow = parts.some(part => part.receiveShadow);
    mesh.renderOrder = parts[0].renderOrder;
    fused.push(mesh);
  }
  return fused;
}
