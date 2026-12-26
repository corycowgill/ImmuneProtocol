import { arteryClotHeight, suitSolids } from './solids.mjs';
import { ARTERY_VALVE, arteryVesselFootprints } from './artery-vessels.mjs';
import * as THREE from './vendor/three.module.js';
import { allAtOnce } from './background-work.mjs';
import { chunkInstances, chunkParts, flowPatches, LOD_COARSE_PX } from './decor-chunks.mjs';
import { floorLayout } from './floor-layout.mjs';
import { ARENA_GROWTH, beyondRim } from './arena-scale.mjs';

// Half-extents of the playable floor, for scenery scattered across or around it.
const FLOOR_X = 42 * ARENA_GROWTH;
const FLOOR_Z = 59 * ARENA_GROWTH;
import { bioTexture } from './bio-textures.mjs';
import { keyDirection } from './tissue-light.mjs';
import { levelDetailSteps, placement } from './level-details.mjs';
import { morphing, turned } from './ground-growth.mjs';
import { landmarkSteps, crystalBurst, crystalStone, glassy, landmarkSeed, roofHeight, roofScale } from './landmarks.mjs';

// Large-scale set dressing and ambient VFX for every arena: blood-cell rivers and a pumping valve
// gate in the bloodstream, patrolling white blood cells, the villus forest of the small intestine,
// the microbiome of the colon, the macrophage of the lymph node and the firing neural web.
// Nothing here changes gameplay except the macrophage, which mirrors the lymph-node hazard.

const TAU = Math.PI * 2;

export function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Photographic-style maps for the organ shells (floor, wall, canopy).
export function bioSurface(name) {
  return { map: bioTexture(name), normalMap: bioTexture(name, [1, 1], true), roughnessMap: null };
}

export function bioMaterial(name, repeat, options = {}) {
  return new THREE.MeshPhysicalMaterial({
    map: bioTexture(name, repeat), normalMap: bioTexture(name, repeat, true),
    normalScale: new THREE.Vector2(.8, .8), roughness: .42, clearcoat: .6, clearcoatRoughness: .25,
    ...tissueSheen(options),
  });
}

// Sheen is a grazing-angle term: a white or near-white sheen colour draws a white halo along every
// silhouette of a prop, which reads as a glitchy shimmer against the arenas' tissue. Tissue keeps
// a soft wet catch on its edges in its own colour instead, at a gentler strength.
export function tissueSheen(options) {
  if (!options.sheen || options.sheenColor === undefined) return options;
  const sheen = new THREE.Color(options.sheenColor);
  if (Math.min(sheen.r, sheen.g, sheen.b) < .8) return options;
  const own = new THREE.Color(options.color ?? 0xffffff);
  return { ...options, sheen: Math.min(options.sheen, .35), sheenColor: own.multiplyScalar(.55), sheenRoughness: Math.max(options.sheenRoughness ?? .6, .6) };
}

// The suit swaying growth parts around: its position (x, z), the reach and the strength of the push.
export const SWAY_PUSH = { value: new THREE.Vector4(0, 0, 2.8, 0) };

// Bends geometry with height (local y >= 0) so instanced fingers, rods and fronds sway in the current,
// and part around the suit as it wades through them.
export function addSway(material, time, amount, speed, key) {
  material.onBeforeCompile = shader => {
    shader.uniforms.swayTime = time;
    shader.uniforms.swayPush = SWAY_PUSH;
    shader.vertexShader = 'uniform float swayTime;\nuniform vec4 swayPush;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 swayRoot = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      #else
        vec3 swayRoot = vec3(0.0);
      #endif
      float swayPhase = swayRoot.x * 0.27 + swayRoot.z * 0.19;
      float swayHeight = max(position.y, 0.0);
      float swayBend = swayHeight * swayHeight * ${amount.toFixed(4)};
      transformed.x += sin(swayTime * ${speed.toFixed(3)} + swayPhase) * swayBend;
      transformed.z += cos(swayTime * ${(speed * .77).toFixed(3)} + swayPhase * 1.3) * swayBend * 0.7;
      #ifdef USE_INSTANCING
        // Pushed away from the suit, tips most, as a world-space bend carried back into the instance.
        vec2 swayAway = swayRoot.xz - swayPush.xy;
        float swayDistance = length(swayAway);
        float swayShove = swayPush.w * (1.0 - smoothstep(swayPush.z * 0.35, swayPush.z, swayDistance));
        if (swayShove > 0.001) {
          float swayTip = clamp(position.y, 0.0, 1.2);
          vec3 swayWorld = vec3(swayAway / max(swayDistance, 0.001), 0.0).xzy;
          swayWorld = vec3(swayWorld.x, -0.35, swayWorld.z) * swayShove * swayTip * swayTip;
          transformed += inverse(mat3(instanceMatrix)) * swayWorld;
        }
      #endif`);
  };
  material.customProgramCacheKey = () => 'sway-' + key;
  return material;
}

// Soft-body wobble with a pseudopod that stretches toward `reach` (object space).
export function addMembrane(material, time, reach, key) {
  material.onBeforeCompile = shader => {
    shader.uniforms.blobTime = time;
    shader.uniforms.blobReach = reach;
    shader.vertexShader = 'uniform float blobTime;\nuniform vec4 blobReach;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 blobDir = normalize(position);
      float blobWave = sin(position.x * 3.1 + blobTime * 1.7) * sin(position.z * 2.7 - blobTime * 1.3)
        + 0.6 * sin(position.y * 4.3 + blobTime * 2.3);
      float blobFoot = pow(max(dot(blobDir, normalize(blobReach.xyz)), 0.0), 5.0);
      transformed += blobDir * (blobWave * 0.055 + blobFoot * blobReach.w);
      transformed.y *= 1.0 - 0.06 * sin(blobTime * 0.9);`);
  };
  material.customProgramCacheKey = () => 'membrane-' + key;
  return material;
}

// A ball blown up from a cube: six patches of even squares instead of a globe's meridians, so the
// texture has no poles to pinch into stars at, no sliver triangles are spent there, and the outline
// is round from every side. `n` squares along each cube edge (4n round its waist, 12n² triangles).
// shape(x, y, z, gradient) returns how far the surface stands from the centre in that direction and
// fills in the gradient of that distance, from which the normals are exact across the patches' seams.
// The texture is laid as on a globe, once round the waist and once from pole to pole, but it turns
// back on itself at each of the waist's four corners, and each cap carries on from the nearest side.
// So the two patches at an edge show the same thing along it, and no line runs round the ball.
const FACES = [[0, 0, 1, 1, 0, 0], [1, 0, 0, 0, 0, -1], [0, 0, -1, -1, 0, 0], [-1, 0, 0, 0, 0, 1], [0, 1, 0, 1, 0, 0], [0, -1, 0, 1, 0, 0]];
export function quiltedBall(n, shape) {
  const side = n + 1, count = 6 * side * side;
  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  const index = new (count > 65535 ? Uint32Array : Uint16Array)(36 * n * n);
  const gradient = [0, 0, 0];
  let v = 0, k = 0;
  FACES.forEach(([ox, oy, oz, rx, , rz], face) => {
    // The patch's own up: the ball's y on the four sides, front to back on the caps.
    const ux = 0, uy = face < 4 ? 1 : 0, uz = face < 4 ? 0 : -oy;
    for (let j = 0; j <= n; j++) {
      const t = Math.tan((j / n - .5) * Math.PI / 2);
      for (let i = 0; i <= n; i++, v++) {
        const s = Math.tan((i / n - .5) * Math.PI / 2);
        const inverse = 1 / Math.sqrt(1 + s * s + t * t);
        const x = (ox + rx * s + ux * t) * inverse, y = (oy + uy * t) * inverse, z = (oz + rz * s + uz * t) * inverse;
        const reach = shape(x, y, z, gradient);
        position[v * 3] = x * reach; position[v * 3 + 1] = y * reach; position[v * 3 + 2] = z * reach;
        // The normal of a surface at distance `reach`: outward, tipped against the part of the gradient that lies along it.
        const outward = gradient[0] * x + gradient[1] * y + gradient[2] * z;
        const a = x * (reach + outward) - gradient[0], b = y * (reach + outward) - gradient[1], c = z * (reach + outward) - gradient[2];
        const length = 1 / Math.sqrt(a * a + b * b + c * c);
        normal[v * 3] = a * length; normal[v * 3 + 1] = b * length; normal[v * 3 + 2] = c * length;
        // How far along the nearest side it lies, and how far in from that side's edge.
        let near = face, along = i / n, rise = .25 + j / n / 2;
        if (face > 3) {
          const across = i / n, back = face === 4 ? j / n : 1 - j / n, inward = Math.min(back, 1 - across, 1 - back, across);
          near = inward === back ? 0 : inward === 1 - across ? 1 : inward === 1 - back ? 2 : 3;
          along = [across, back, 1 - across, 1 - back][near];
          rise = face === 4 ? .75 + inward / 2 : .25 - inward / 2;
        }
        uv[v * 2] = (near % 2 ? 1 - along : along) / 4;
        uv[v * 2 + 1] = rise;
        if (!i || !j) continue;
        // A cap's squares are cut along its diagonals, where the texture turns from one side's to the next.
        const under = v - side, back = v - side - 1;
        index.set(face > 3 && (2 * i - 1 - n) * (2 * j - 1 - n) < 0 ? [back, under, v - 1, under, v, v - 1] : [back, under, v, back, v, v - 1], k);
        k += 6;
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

// A lumpy cell, nodule or sac. detail 0 is a small far one, 1 to 2 a cell, 4 to 5 a mound to stand beside.
export function lumpySphere(detail, strength, seed) {
  const random = seeded(seed);
  const waves = Array.from({ length: 6 }, () => [random() * 4 + 1, random() * 4 + 1, random() * 4 + 1, random() * TAU]).flat();
  return quiltedBall(Math.max(3, Math.round(4 + detail * 3)), (x, y, z, gradient) => {
    let bump = 0, gx = 0, gy = 0, gz = 0;
    for (let w = 0; w < 24; w += 4) {
      const phase = x * waves[w] + y * waves[w + 1] + z * waves[w + 2] + waves[w + 3], slope = Math.cos(phase);
      bump += Math.sin(phase);
      gx += waves[w] * slope; gy += waves[w + 1] * slope; gz += waves[w + 2] * slope;
    }
    const scale = strength / 6;
    gradient[0] = gx * scale; gradient[1] = gy * scale; gradient[2] = gz * scale;
    return 1 + bump * scale;
  });
}

export function fingerGeometry(rows = 20, radial = 20) {
  // Unit-height villus: flared foot, slightly knobbly shaft, rounded tip. Height runs along +y.
  const profile = [];
  for (let i = 0; i <= rows; i++) {
    // Rings bunch up toward the tip so even low-poly fingers end in a rounded cap.
    const y = 1 - (1 - i / rows) ** 1.7;
    const radius = .5 + .28 * Math.exp(-y * 14) + .035 * Math.sin(y * 19);
    profile.push(new THREE.Vector2(radius * (y > .86 ? Math.sqrt(Math.max(0, 1 - ((y - .86) / .14) ** 2)) : 1), y));
  }
  profile.push(new THREE.Vector2(0, 1));
  return new THREE.LatheGeometry(profile, radial);
}

// The rivers carry hundreds of cells overhead and beyond the walls, each a few pixels wide, so
// the biconcave disc keeps its silhouette with a coarse profile.
const DRIFT_CELL = [[0, -.085], [.4, -.125], [.74, -.215], [.97, -.11], [1, 0], [.97, .11], [.74, .215], [.4, .125], [0, .085]];
// The same disc for the cells packed in a clot, a metre across and met at arm's length.
const CLOT_CELL = Array.from({ length: 17 }, (_, i) => {
  const r = [0, .22, .42, .58, .72, .84, .93, .985, 1][i > 8 ? 16 - i : i], rim = Math.sqrt(1 - Math.max(0, (r - .72) / .28) ** 2);
  return [r, (i > 8 ? 1 : -1) * (.085 + .13 * Math.sin(Math.min(1, r / .72) * Math.PI / 2) ** 2.4) * rim];
});
export function redCellGeometry(segments = 14, profile = DRIFT_CELL) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);
}

// A rod-shaped bacterium standing up y, its texture laid by the metre from end to end. (three.js's
// capsule gives every ring the same share of it, which smears a tenth of a tile down the shaft
// and crowds the rest onto the two caps.)
export function rodGeometry(radius, length, cap, sides) {
  const geometry = new THREE.CapsuleGeometry(radius, length, cap, sides);
  const { position, uv } = geometry.attributes, bend = radius * Math.PI / 2;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i), past = Math.max(0, Math.abs(y) - length / 2);
    const from = length / 2 + bend + Math.sign(y) * (Math.min(length / 2, Math.abs(y)) + radius * Math.asin(Math.min(1, past / radius)));
    uv.setY(i, from / (length + 2 * bend));
  }
  return geometry;
}

// Joins parts into one indexed geometry, keeping every attribute any of them has (missing ones are
// zero): one draw, and a vertex shared by several triangles is still worked out only once.
export function mergeGeometries(parts) {
  const merged = new THREE.BufferGeometry();
  const vertices = parts.reduce((sum, geometry) => sum + geometry.attributes.position.count, 0);
  for (const name of new Set(parts.flatMap(geometry => Object.keys(geometry.attributes)))) {
    const size = parts.find(geometry => geometry.attributes[name]).attributes[name].itemSize;
    const data = new Float32Array(vertices * size);
    let offset = 0;
    for (const geometry of parts) {
      const attribute = geometry.attributes[name], count = geometry.attributes.position.count;
      if (attribute?.isInterleavedBufferAttribute) {
        for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) data[offset + i * size + k] = attribute.getComponent(i, k);
      } else if (attribute) data.set(attribute.array, offset);
      offset += count * size;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(data, size));
  }
  // Parts that share no vertices at all need no index either.
  if (parts.some(geometry => geometry.index)) {
    const total = parts.reduce((sum, geometry) => sum + (geometry.index?.count ?? geometry.attributes.position.count), 0);
    const index = new (vertices > 65535 ? Uint32Array : Uint16Array)(total);
    let at = 0, base = 0;
    for (const geometry of parts) {
      const count = geometry.attributes.position.count;
      if (geometry.index) for (const value of geometry.index.array) index[at++] = value + base;
      else for (let i = 0; i < count; i++) index[at++] = i + base;
      base += count;
    }
    merged.setIndex(new THREE.BufferAttribute(index, 1));
  }
  for (const geometry of parts) geometry.dispose();
  return merged;
}

// A centripetal Catmull-Rom curve (THREE.CatmullRomCurve3) that works out each span's cubic once
// instead of on every getPoint. A tube samples its curve hundreds of times (arc lengths, frames,
// rings), each sample redoing three Math.pow knot spacings and three cubics, which made building
// the scattered filaments and tubes most of an arena's load. The arithmetic below is three.js's
// own (CatmullRomCurve3.getPoint, CubicPoly) in the same order, so every point is bit-for-bit the
// same; closed curves and other curve types use the stock code. Its points must not move once it
// has been sampled.
const knotScratch = new THREE.Vector3();
function spanCubic(points, index) {
  const count = points.length;
  let p0, p3;
  // Both phantom end points go through one scratch vector, exactly as in three.js (with two
  // points the start's phantom is overwritten by the end's).
  if (index > 0) p0 = points[index - 1];
  else p0 = knotScratch.subVectors(points[0], points[1]).add(points[0]);
  const p1 = points[index], p2 = points[index + 1];
  if (index + 2 < count) p3 = points[index + 2];
  else p3 = knotScratch.subVectors(points[count - 1], points[count - 2]).add(points[count - 1]);
  let dt0 = Math.pow(p0.distanceToSquared(p1), .25);
  let dt1 = Math.pow(p1.distanceToSquared(p2), .25);
  let dt2 = Math.pow(p2.distanceToSquared(p3), .25);
  if (dt1 < 1e-4) dt1 = 1;
  if (dt0 < 1e-4) dt0 = dt1;
  if (dt2 < 1e-4) dt2 = dt1;
  const cubic = new Float64Array(12);
  ['x', 'y', 'z'].forEach((axis, k) => {
    const x0 = p0[axis], x1 = p1[axis], x2 = p2[axis], x3 = p3[axis];
    let t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1;
    let t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2;
    t1 *= dt1;
    t2 *= dt1;
    cubic[k * 4] = x1;
    cubic[k * 4 + 1] = t1;
    cubic[k * 4 + 2] = -3 * x1 + 3 * x2 - 2 * t1 - t2;
    cubic[k * 4 + 3] = 2 * x1 - 2 * x2 + t1 + t2;
  });
  return cubic;
}

export class SplineCurve extends THREE.CatmullRomCurve3 {
  getPoint(t, optionalTarget = new THREE.Vector3()) {
    const points = this.points, count = points.length;
    const p = (count - 1) * t;
    let index = Math.floor(p), weight = p - index;
    if (weight === 0 && index === count - 1) {
      index = count - 2;
      weight = 1;
    }
    if (this.closed || this.curveType !== 'centripetal' || !(index >= 0 && index <= count - 2)) return super.getPoint(t, optionalTarget);
    const spans = this.spans ??= [];
    const c = spans[index] ??= spanCubic(points, index);
    const w2 = weight * weight, w3 = w2 * weight;
    return optionalTarget.set(c[0] + c[1] * weight + c[2] * w2 + c[3] * w3, c[4] + c[5] * weight + c[6] * w2 + c[7] * w3,
      c[8] + c[9] * weight + c[10] * w2 + c[11] * w3);
  }

  // Curve.getLengths and Curve.getTangent as in three.js, sampling into reused vectors instead of
  // allocating one per sample (a tube takes a couple of hundred), with the same results.
  getLengths(divisions = this.arcLengthDivisions) {
    if (this.cacheArcLengths && this.cacheArcLengths.length === divisions + 1 && !this.needsUpdate) return this.cacheArcLengths;
    this.needsUpdate = false;
    const cache = [0];
    let last = this.getPoint(0, new THREE.Vector3()), current = new THREE.Vector3(), sum = 0;
    for (let p = 1; p <= divisions; p++) {
      this.getPoint(p / divisions, current);
      sum += current.distanceTo(last);
      cache.push(sum);
      [last, current] = [current, last];
    }
    this.cacheArcLengths = cache;
    return cache;
  }

  getTangent(t, optionalTarget) {
    const delta = .0001;
    let t1 = t - delta, t2 = t + delta;
    if (t1 < 0) t1 = 0;
    if (t2 > 1) t2 = 1;
    const pt1 = this.getPoint(t1, tangentStart), pt2 = this.getPoint(t2, tangentEnd);
    const tangent = optionalTarget || new THREE.Vector3();
    return tangent.copy(pt2).sub(pt1).normalize();
  }
}
const tangentStart = new THREE.Vector3(), tangentEnd = new THREE.Vector3();

// A strand of tissue along a curve: a fibre, a fold, a vessel, a limb. This is what most of the
// scenery is made of, so its two old faults are dealt with here once:
//   - it is closed. ends = [start, end] is how many metres each end takes to round off to a point:
//     about its own radius for a blunt tip, much more for a long taper. 0 leaves it open, for an
//     end that is buried in something;
//   - its texture is not stretched. It tiles every `tile` metres along the strand and round it,
//     however long or thick that is (tile 0: once along it and once round).
// radius is a number, or a function of 0..1 along it. With `along` = [a, b] each vertex also carries
// how many metres along it lies, running from a to b, and the strand's radius there. `flat` =
// [direction, ratio] makes it a band: full width across that direction, ratio of it in thickness.
const ROUND_CAP = [0, .06, .3, .62], COARSE_CAP = [0, .1, .5];
export function strand(points, { radius = .1, segments = 24, radial = 8, ends = [0, 0], tile = 2.6, along = null, flat = null } = {}) {
  const curve = Array.isArray(points) ? new SplineCurve(points.map(point => Array.isArray(point) ? new THREE.Vector3(...point) : point)) : points;
  const length = curve.getLength(), radiusAt = typeof radius === 'function' ? radius : () => radius;
  const cap = radial > 6 ? ROUND_CAP : COARSE_CAP;
  const head = Math.min(ends[0], length * .5), tail = Math.min(ends[1], length * .5);
  // The rings, in metres along it: bunched where an end rounds off, even in between.
  const rings = [];
  if (head) for (const step of cap) rings.push(step * head);
  for (let i = 0; i <= segments; i++) rings.push(head + (length - head - tail) * i / segments);
  if (tail) for (let i = cap.length - 1; i >= 0; i--) rings.push(length - cap[i] * tail);
  const thickness = rings.map(at => {
    const close = Math.min(head ? at / head : 1, tail ? (length - at) / tail : 1);
    // Rounding can put the last ring a hair past the end, where a radius like (1 - t) ** 1.2 is no number.
    return radiusAt(Math.min(1, at / length)) * (close < 1 ? Math.sqrt(Math.max(0, 1 - (1 - close) ** 2)) : 1);
  });
  let mean = 0;
  for (let i = 0; i <= 8; i++) mean += radiusAt(i / 8) / 9;
  const round = tile ? Math.max(1, Math.round(TAU * mean / tile)) : 1;
  const width = radial + 1, count = rings.length * width;
  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  const metres = along ? new Float32Array(count * 2) : null;
  const index = [];
  const at = new THREE.Vector3(), tangent = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), out = new THREE.Vector3();
  curve.getTangentAt(0, tangent);
  // Any direction across the first ring; each later ring carries it along, so the strand never twists.
  if (flat) side.copy(flat[0]);
  else side.set(Math.abs(tangent.x) < .6 ? 1 : 0, Math.abs(tangent.x) < .6 ? 0 : 1, 0);
  const thin = flat?.[1] ?? 1;
  rings.forEach((metre, ring) => {
    const t = Math.min(1, metre / length);
    curve.getPointAt(t, at);
    curve.getTangentAt(t, tangent);
    side.addScaledVector(tangent, -side.dot(tangent)).normalize();
    up.crossVectors(tangent, side);
    const before = Math.max(0, ring - 1), after = Math.min(rings.length - 1, ring + 1);
    const slope = (thickness[after] - thickness[before]) / Math.max(1e-5, rings[after] - rings[before]);
    const closed = (!ring && head) || (ring === rings.length - 1 && tail);
    for (let k = 0; k <= radial; k++) {
      const i = ring * width + k, angle = k / radial * TAU, c = Math.cos(angle), s = Math.sin(angle);
      const across = c * thickness[ring], through = s * thickness[ring] * thin;
      position[i * 3] = at.x + side.x * across + up.x * through;
      position[i * 3 + 1] = at.y + side.y * across + up.y * through;
      position[i * 3 + 2] = at.z + side.z * across + up.z * through;
      out.copy(side).multiplyScalar(c * thin).addScaledVector(up, s);
      if (flat) out.normalize();
      if (closed) out.copy(tangent).multiplyScalar(ring ? 1 : -1);
      else out.addScaledVector(tangent, -slope).normalize();
      normal[i * 3] = out.x; normal[i * 3 + 1] = out.y; normal[i * 3 + 2] = out.z;
      uv[i * 2] = metre / (tile || length); uv[i * 2 + 1] = k / radial * round;
      if (metres) { metres[i * 2] = along[0] + (along[1] - along[0]) * t; metres[i * 2 + 1] = thickness[ring]; }
      if (!ring || !k) continue;
      const a = i - width - 1, b = i - 1, d = i - width;
      if (ring > 1 || !head) index.push(a, d, b);
      if (ring < rings.length - 1 || !tail) index.push(b, d, i);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (metres) geometry.setAttribute('along', new THREE.BufferAttribute(metres, 2));
  geometry.setIndex(index);
  return geometry;
}

// The strands' plainer forms: a tube of one thickness, and one that thins from r0 to r1 like a
// dendrite. Both ends are rounded off, and the texture runs once along and once round (their
// materials set how often it repeats).
export function tube(points, radius, segments = 24, radial = 7) {
  return strand(points, { radius, segments: Math.max(4, segments - 4), radial, ends: [radius, radius], tile: 0 });
}
export function taperedTube(points, r0, r1, segments = 30, radial = 9) {
  return strand(points, { radius: t => THREE.MathUtils.lerp(r0, r1, t ** .8), segments: Math.max(4, segments - 4), radial, ends: [r0, r1], tile: 0 });
}

function glowSprite(map, color, scale, opacity) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map, color, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  sprite.scale.set(scale, scale, 1);
  return sprite;
}

// A glow many metres wide is one flat card: close to, it would cut through whatever stands about it
// in a hard line. So it thins out as the eye comes near, from `far` metres to a trace at `near`.
export function thinUpClose(glow, near, far) {
  const at = new THREE.Vector3(), eye = new THREE.Vector3();
  glow.userData.opacity = glow.material.opacity;
  glow.onBeforeRender = (renderer, scene, camera) => {
    const distance = at.setFromMatrixPosition(glow.matrixWorld).distanceTo(eye.setFromMatrixPosition(camera.matrixWorld));
    glow.material.opacity = glow.userData.opacity * THREE.MathUtils.lerp(.08, 1, THREE.MathUtils.smoothstep(distance, near, far));
  };
  return glow;
}

// Many soft additive glows in one draw: cards whose `halo` attribute is each one's width in metres
// and its brightness. Each stands a little behind the body it surrounds and faces the camera's place,
// whichever way the camera looks: or the trunk that rises from the body would lean through the card
// and be cut in two, dark in front and lit behind. Right under a body, where it still would be, the
// glow is gone.
function haloBatch(map, places, colorOf) {
  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1));
  geometry.instanceCount = places.length;
  const at = new Float32Array(places.length * 3), tint = new Float32Array(places.length * 3), color = new THREE.Color();
  places.forEach((place, i) => { place.toArray(at, i * 3); color.set(colorOf(i)).toArray(tint, i * 3); });
  geometry.setAttribute('at', new THREE.InstancedBufferAttribute(at, 3));
  geometry.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 3));
  geometry.setAttribute('halo', new THREE.InstancedBufferAttribute(new Float32Array(places.length * 2), 2).setUsage(THREE.DynamicDrawUsage));
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: { map: { value: map } },
    vertexShader: `attribute vec3 at, tint; attribute vec2 halo; varying vec2 vUv; varying vec4 vTint;
      void main() {
        vec4 view = modelViewMatrix * vec4(at, 1.0);
        float distant = length(view.xyz), away = 1. + 2.4 / distant;
        vec3 to = view.xyz / distant, right = normalize(vec3(-to.z, 0., to.x));
        vUv = uv; vTint = vec4(tint, halo.y * smoothstep(2.5, 5., distant));
        view.xyz = view.xyz * away + (right * position.x + cross(right, to) * position.y) * halo.x * away;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying vec4 vTint;
      void main() { gl_FragColor = vTint * texture2D(map, vUv); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  mesh.name = 'halos';
  mesh.frustumCulled = false;
  return mesh;
}

// Sampled spline so hundreds of cells can be placed each frame without arc-length searches.
function sampledPath(points, closed = false, samples = 256) {
  const curve = new SplineCurve(points.map(point => new THREE.Vector3(...point)), closed);
  const frames = curve.computeFrenetFrames(samples, closed);
  const positions = curve.getSpacedPoints(samples);
  return { positions, tangents: frames.tangents, normals: frames.normals, binormals: frames.binormals, samples, closed };
}

const tempA = new THREE.Vector3();
const tempB = new THREE.Vector3();
const tempQ = new THREE.Quaternion();
const tempE = new THREE.Euler();
const tempM = new THREE.Matrix4();
const tempS = new THREE.Vector3();

function samplePath(path, t, out, tangent) {
  const f = (path.closed ? ((t % 1) + 1) % 1 : THREE.MathUtils.clamp(t, 0, 1)) * path.samples;
  const i = Math.min(path.samples - 1, Math.floor(f));
  const k = f - i;
  out.lerpVectors(path.positions[i], path.positions[i + 1], k);
  if (tangent) tangent.copy(path.tangents[i]);
  return i;
}

// ---------------------------------------------------------------- bloodstream

function bloodRiver(root, rivers, count, time, random) {
  const material = bioMaterial('red-cell', [1, 1], {
    color: 0xffffff, roughness: .34, clearcoat: .55, clearcoatRoughness: .3, sheen: .7, sheenColor: 0xff9c8a,
    sheenRoughness: .45, emissive: 0x3a0306, emissiveIntensity: .35,
  });
  // Each river is cut into stretches with their own bounds, so the stretches behind the camera
  // are skipped. Cells are dealt back into the stretch they are passing through every frame.
  const STRETCHES = 6;
  const bounds = [];
  for (const flow of rivers) {
    flow.patch = bounds.length;
    const { positions, samples } = flow.path;
    for (let stretch = 0; stretch < STRETCHES; stretch++) {
      const from = Math.floor(stretch / STRETCHES * samples);
      const to = Math.ceil((stretch + 1) / STRETCHES * samples);
      const sphere = new THREE.Sphere().setFromPoints(positions.slice(from, to + 1));
      // Room for the eddies that swing cells off the stream line, and for the cells themselves.
      sphere.radius += flow.radius * 1.2 + flow.cell * 1.6;
      bounds.push(sphere);
    }
  }
  const cells = flowPatches(root, redCellGeometry(), material, bounds, count);
  const totalWeight = rivers.reduce((sum, river) => sum + river.share, 0);
  const state = [];
  let riverIndex = 0;
  let quota = 0;
  for (let i = 0; i < count; i++) {
    while (i >= quota + Math.round(rivers[riverIndex].share / totalWeight * count) && riverIndex < rivers.length - 1) {
      quota += Math.round(rivers[riverIndex].share / totalWeight * count);
      riverIndex++;
    }
    const river = rivers[riverIndex];
    const radius = Math.sqrt(random()) * river.radius;
    const angle = random() * TAU;
    const size = river.cell * (.75 + random() * .5);
    state.push({
      river, t: random(), speed: (.7 + random() * .6) * river.speed / river.length,
      radius, angle, size, spin: (random() - .5) * 3, tumble: random() * TAU, wobble: random() * TAU,
    });
    const tint = .82 + random() * .18;
    state[i].color = new THREE.Color(tint, tint * (.86 + random() * .1), tint * (.88 + random() * .1));
  }
  const position = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  return (dt, pulse, visible) => {
    cells.begin();
    for (let i = 0; i < visible; i++) {
      const cell = state[i];
      const { river } = cell;
      cell.t += cell.speed * dt * pulse;
      if (!river.path.closed && cell.t > 1) cell.t -= 1;
      const index = samplePath(river.path, cell.t, position, tangent);
      const normal = river.path.normals[index];
      const binormal = river.path.binormals[index];
      // Turbulent eddies: each cell orbits its stream line and drifts across it.
      const swirl = cell.angle + time.value * (.7 + cell.spin * .2) + Math.sin(time.value * 1.3 + cell.wobble) * .6;
      const r = cell.radius * (1 + .18 * Math.sin(time.value * 2.1 + cell.wobble));
      position.addScaledVector(normal, Math.cos(swirl) * r).addScaledVector(binormal, Math.sin(swirl) * r);
      cell.tumble += cell.spin * dt * (.5 + pulse * .5);
      tempE.set(cell.tumble, cell.wobble + cell.tumble * .4, cell.tumble * .7);
      tempQ.setFromEuler(tempE);
      // Squash slightly along the flow: the cells are deformable.
      const squish = 1 + .12 * Math.sin(time.value * 3 + cell.wobble);
      tempS.set(cell.size * squish, cell.size * 1.05, cell.size / squish);
      tempM.compose(position, tempQ, tempS);
      const stretch = Math.min(STRETCHES - 1, Math.max(0, Math.floor(cell.t * STRETCHES)));
      cells.push(river.patch + stretch, tempM, cell.color);
    }
    cells.end();
  };
}

function plasmaHaze(root, river, glow, color, count, random) {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({
    map: glow, color, size: .5, transparent: true, opacity: .42, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  points.frustumCulled = false;
  root.add(points);
  const motes = Array.from({ length: count }, () => ({ t: random(), r: Math.sqrt(random()) * river.radius * 1.2, a: random() * TAU }));
  const position = new THREE.Vector3();
  return (dt, pulse) => {
    for (let i = 0; i < count; i++) {
      const mote = motes[i];
      mote.t = (mote.t + dt * pulse * river.speed * 1.4 / river.length) % 1;
      const index = samplePath(river.path, mote.t, position);
      position.addScaledVector(river.path.normals[index], Math.cos(mote.a) * mote.r)
        .addScaledVector(river.path.binormals[index], Math.sin(mote.a) * mote.r);
      positions[i * 3] = position.x;
      positions[i * 3 + 1] = position.y;
      positions[i * 3 + 2] = position.z;
    }
    geometry.attributes.position.needsUpdate = true;
  };
}

function pathLength(path) {
  let length = 0;
  for (let i = 0; i < path.samples; i++) length += path.positions[i].distanceTo(path.positions[i + 1]);
  return length;
}

// River courses are written at the authored arena size.
const spread = points => points.map(([x, y, z]) => [x * ARENA_GROWTH, y, z * ARENA_GROWTH]);

function river(points, radius, speed, cell, share, closed = false) {
  const path = sampledPath(points, closed);
  return { path, radius, speed, cell, share, length: pathLength(path) };
}

// Translucent lumen wall so each river reads as a vessel, not floating cells.
function vesselSheath(root, flow, color) {
  const curve = new SplineCurve(flow.path.positions, flow.path.closed);
  const material = bioMaterial('red-cell', [8, 1], {
    // (No wet coat: its glint would run the length of the tube as one white streak at eye level.)
    color, transparent: true, opacity: .26, roughness: .6, clearcoat: 0, side: THREE.DoubleSide, depthWrite: false,
    emissive: 0x5a0a10, emissiveIntensity: .3,
  });
  // It thins to nothing where it turns edge-on: a constant film ends in a ruled line across the sky.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
      'diffuseColor.a *= 1.35 * smoothstep(0., .75, abs(dot(nonPerturbedNormal, normalize(vViewPosition))));\n#include <opaque_fragment>');
  };
  material.customProgramCacheKey = () => 'vessel-sheath';
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, flow.radius * 1.35, 18, flow.path.closed), material);
  mesh.name = 'river-sheath';
  mesh.renderOrder = 2;
  root.add(mesh);
  return mesh;
}

// A tricuspid gate that slams open and shut with the heartbeat and feeds the overhead river.
function valveGate(root, glow, position, radius, facing) {
  const gate = new THREE.Group();
  gate.position.set(...position);
  gate.rotation.y = facing;
  root.add(gate);
  const muscle = bioMaterial('mucosa', [6, 1], { color: 0xb05a5c, roughness: .5, clearcoat: .7, sheen: .5, sheenColor: 0xff9a8c });
  const leafletSkin = bioMaterial('leukocyte', [2, 2], {
    color: 0xf0b8b0, roughness: .36, clearcoat: .9, side: THREE.DoubleSide, transparent: true, opacity: .9,
    sheen: .8, sheenColor: 0xffe0d8, emissive: 0x4a0d10, emissiveIntensity: .2,
  });
  // The two rings it hangs in stand on the floor, where they are solid (solids.mjs).
  for (const ring of ARTERY_VALVE.rings) gate.add(new THREE.Mesh(new THREE.TorusGeometry(ring.radius, ring.tube, 20, 72).translate(0, 0, ring.z), muscle));
  // Three leaflets, held in the ring all along their rims: they fold back from there as the valve
  // opens, least where one meets the next. (Swung whole, they came out through the ring's far side.)
  const rows = 14, columns = 18, uvs = [], indices = [];
  const pose = open => {
    const positions = [];
    for (let k = 0; k < 3; k++) for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
      const u = row / rows, v = column / columns, angle = (k + v - .5) * TAU / 3 + Math.PI / 2;
      const fold = open * 1.35 * (.45 + .55 * Math.sin(Math.PI * v)) * u ** .3, inward = radius * (1 - u * Math.cos(fold));
      const belly = Math.sin(Math.PI * u) * Math.sin(Math.PI * v) * radius * .32 * (1 - open * .6);
      positions.push(Math.cos(angle) * inward, Math.sin(angle) * inward, -belly - u * radius * Math.sin(fold) * .8);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  };
  for (let k = 0; k < 3; k++) for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
    uvs.push(column / columns, row / rows);
    if (row && column) {
      const a = (k * (rows + 1) + row) * (columns + 1) + column;
      indices.push(a - columns - 2, a - columns - 1, a - 1, a - columns - 1, a, a - 1);
    }
  }
  const closed = pose(0), open = pose(1).attributes;
  closed.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  closed.morphAttributes = { position: [open.position], normal: [open.normal] };
  const leaflets = new THREE.Mesh(closed, leafletSkin);
  leaflets.name = 'valve-leaflets';
  gate.add(leaflets);
  const chords = [];
  for (let i = 0; i < 12; i++) {
    const angle = i / 12 * TAU;
    const start = [Math.cos(angle) * radius * .96, Math.sin(angle) * radius * .96, -.2];
    chords.push(tube([start, [start[0] * 1.15, start[1] * 1.15 - 1, -radius * .5], [start[0] * 1.3, -radius * 1.1, -radius * .9]], .07, 16, 5));
  }
  gate.add(new THREE.Mesh(mergeGeometries(chords), muscle));
  const light = new THREE.PointLight(0xff5a48, 0, radius * 6, 2);
  light.position.set(0, 0, -radius * .8);
  gate.add(light);
  const haze = thinUpClose(glowSprite(glow, 0xff6a50, radius * 3.4, 0), 9, 24);
  haze.position.z = -radius * .5;
  gate.add(haze);
  return openness => {
    leaflets.morphTargetInfluences[0] = openness;
    light.intensity = 40 + openness * 260;
    haze.userData.opacity = .08 + openness * .3;
  };
}

// ---------------------------------------------------------------- immune cells

function makeLeukocyte(root, glow, radius, time, key, palette = {}) {
  const group = new THREE.Group();
  root.add(group);
  const reach = { value: new THREE.Vector4(1, 0, 0, .25) };
  const body = new THREE.Mesh(lumpySphere(5, .09, key.length * 97 + radius * 13), addMembrane(bioMaterial('leukocyte', [3, 2], {
    color: palette.body ?? 0xf3ece6, roughness: .36, clearcoat: .55, clearcoatRoughness: .4, sheen: 1, sheenColor: 0xffffff,
    transparent: true, opacity: palette.opacity ?? .74, emissive: palette.emissive ?? 0x2a2440, emissiveIntensity: .25,
  }), time, reach, key));
  body.scale.set(radius, radius * .82, radius);
  body.renderOrder = 3;
  group.add(body);
  // Multi-lobed nucleus and granules show through the translucent membrane.
  const nucleusSkin = bioMaterial('neural', [1, 1], { color: palette.nucleus ?? 0x8a5cb0, roughness: .55, clearcoat: .3,
    emissive: palette.nucleusGlow ?? 0x3a1860, emissiveIntensity: .45 });
  const lobes = palette.lobes ?? 3;
  for (let i = 0; i < lobes; i++) {
    const lobe = new THREE.Mesh(lumpySphere(3, .12, 31 + i * 7), nucleusSkin);
    const angle = i / lobes * TAU;
    lobe.position.set(Math.cos(angle) * radius * .24, radius * .05 * (i - 1), Math.sin(angle) * radius * .2);
    lobe.scale.setScalar(radius * (lobes === 1 ? .42 : .27));
    group.add(lobe);
  }
  const granuleGeometry = new THREE.BufferGeometry();
  const granules = new Float32Array(160 * 3);
  const random = seeded(radius * 1000 + key.length);
  for (let i = 0; i < 160; i++) {
    const direction = new THREE.Vector3(random() - .5, random() - .5, random() - .5).normalize().multiplyScalar(radius * (.3 + random() * .5));
    direction.toArray(granules, i * 3);
  }
  granuleGeometry.setAttribute('position', new THREE.BufferAttribute(granules, 3));
  group.add(new THREE.Points(granuleGeometry, new THREE.PointsMaterial({
    map: glow, color: palette.granules ?? 0xffd2f0, size: radius * .09, transparent: true, opacity: .7,
    depthWrite: false, blending: THREE.AdditiveBlending,
  })));
  const aura = glowSprite(glow, palette.aura ?? 0xcfe0ff, radius * 3.2, .05);
  group.add(aura);
  // Registered on the props root so the world can tell when the suit swims through a cell
  // (cellImmersion), which coats the visor in its cytoplasm.
  (root.userData.leukocytes ??= []).push({ body, colour: new THREE.Color(palette.body ?? 0xf3ece6), nucleus: new THREE.Color(palette.nucleus ?? 0x8a5cb0) });
  return { group, body, reach, aura };
}

// How deep a point sits inside any white blood cell of these props: 0 outside, rising to 1 at a
// cell's centre, with the cell it is in. The membrane is an ellipsoid of the body's own scale.
function cellImmersion(root, point) {
  let best = { depth: 0, cell: null };
  for (const cell of root.userData.leukocytes ?? []) {
    if (!cell.body.visible || !cell.body.parent?.visible) continue;
    cell.body.updateWorldMatrix(true, false);
    const local = tempA.copy(point).applyMatrix4(tempM.copy(cell.body.matrixWorld).invert());
    // lumpySphere has a unit radius; its lumps reach a little past it.
    const reach = local.length() / 1.04;
    const depth = reach < 1 ? 1 - reach : 0;
    if (depth > best.depth) best = { depth, cell };
  }
  return best;
}

function bacteriumMaterial(color) {
  return bioMaterial('biofilm', [2, 2], { color, roughness: .3, clearcoat: .9, emissive: 0x1a2a08, emissiveIntensity: .2 });
}

// What stands in a white cell's way, as circles [x, z, radius]: the arena's solids, its tissue nodes, its
// raised ground, and the artery's vessels up to the height of the cell.
export function patrolSolids(area, { nodes = [], obstacles = [], keepOff = [] }) {
  return [...suitSolids(area, obstacles).map(({ x, z, r }) => [x, z, r]), ...nodes.map(({ x, z }) => [x, z, 2.4]), ...keepOff,
    ...area === 'artery' ? arteryVesselFootprints(6, 0) : []];
}
const free = (solids, x, z, radius) => solids.every(([sx, sz, reach]) => (sx - x) ** 2 + (sz - z) ** 2 >= (reach + radius) ** 2);

// One step of a cell of `radius` after its prey: straight at it, and round whatever is in the way. It is
// never let into one: where it cannot be put clear it stays where it was. Returns how far it got.
export function stalk(patrol, solids, step) {
  const { x, z, radius } = patrol, dx = patrol.preyX - x, dz = patrol.preyZ - z, length = Math.hypot(dx, dz) || 1;
  let nx = x + dx / length * step, nz = z + dz / length * step;
  for (let pass = 0; pass < 4 && !free(solids, nx, nz, radius); pass++) for (const [sx, sz, reach] of solids) {
    const ox = nx - sx, oz = nz - sz, d = Math.hypot(ox, oz), clear = reach + radius + .02;
    if (d >= clear) continue;
    // Out to its edge, and on round it the way that leads to the prey (or, met head on, always the same way).
    const cross = dx * oz - dz * ox, side = patrol.side ??= cross >= 0 ? -1 : 1, slide = pass ? 0 : step * .9;
    nx = sx + (ox / (d || 1)) * clear + side * -oz / (d || 1) * slide;
    nz = sz + (oz / (d || 1)) * clear + side * ox / (d || 1) * slide;
  }
  if (!free(solids, nx, nz, radius)) return 0;
  if (Math.abs(Math.hypot(nx - x, nz - z) - step) < 1e-6 && Math.hypot(patrol.preyX - nx, patrol.preyZ - nz) < length - step * .99) patrol.side = undefined;
  patrol.x = nx; patrol.z = nz;
  return Math.hypot(nx - x, nz - z);
}

// Neutrophils roam the outer ring of the arena, chase stray bacteria and swallow them whole.
function immunePatrol(root, glow, time, count, random, ring, solids) {
  const patrols = [];
  const prey = rodGeometry(.32, 1.3, 6, 12);
  for (let i = 0; i < count; i++) {
    const radius = 3.1 + random() * 1.1;
    const cell = makeLeukocyte(root, glow, radius, time, 'patrol');
    const bug = new THREE.Mesh(prey, bacteriumMaterial([0x9ccf54, 0xd6b24a, 0x7fc0a0][i % 3]));
    root.add(bug);
    const angle = i / count * TAU + random();
    const patrol = { cell, bug, radius, angle, x: 0, z: 0, preyX: 0, preyZ: 0, preyAngle: 0, eating: 0, wander: random() * TAU };
    placeOnRing(patrol, ring, angle, random, solids);
    patrol.x = patrol.preyX; patrol.z = patrol.preyZ;
    placeOnRing(patrol, ring, patrol.angle + .3, random, solids);
    patrols.push(patrol);
  }
  return (dt, floorHeight) => {
    for (const patrol of patrols) {
      const { cell, bug, radius } = patrol;
      const dx = patrol.preyX - patrol.x;
      const dz = patrol.preyZ - patrol.z;
      const distance = Math.hypot(dx, dz);
      if (patrol.eating > 0) {
        patrol.eating -= dt;
        const k = Math.max(0, patrol.eating / 1.8);
        bug.scale.setScalar(k);
        bug.position.lerp(tempA.set(patrol.x, floorHeight(patrol.x, patrol.z) + radius * .8, patrol.z), dt * 2.5);
        if (patrol.eating <= 0) placeOnRing(patrol, ring, patrol.angle + 1.4 + Math.random() * 2, Math.random, solids);
      } else {
        const speed = 2.4;
        if (distance > radius * .7) {
          stalk(patrol, solids, speed * dt);
          // One it gets no nearer to for a while it gives up for another.
          if (distance < (patrol.nearest ?? Infinity) - .5) { patrol.nearest = distance; patrol.lost = 0; }
          else if ((patrol.lost = (patrol.lost ?? 0) + dt) > 14) placeOnRing(patrol, ring, patrol.angle + 1 + Math.random() * 4, Math.random, solids);
        } else patrol.eating = 1.8;
        // The bacterium tries to swim away, over open ground.
        patrol.wander += dt * 1.7;
        const swumX = patrol.preyX + Math.cos(patrol.wander) * dt * .8, swumZ = patrol.preyZ + Math.sin(patrol.wander * .8) * dt * .8;
        if (free(solids, swumX, swumZ, radius)) { patrol.preyX = swumX; patrol.preyZ = swumZ; }
        bug.scale.setScalar(1);
        bug.position.set(patrol.preyX, floorHeight(patrol.preyX, patrol.preyZ) + 1.2 + Math.sin(time.value * 3 + patrol.wander) * .3, patrol.preyZ);
        bug.rotation.set(Math.PI / 2, 0, Math.atan2(dz, dx) + Math.sin(time.value * 6) * .3);
      }
      cell.group.position.set(patrol.x, floorHeight(patrol.x, patrol.z) + radius * .78, patrol.z);
      tempB.set(dx, 0, dz).normalize();
      cell.reach.value.set(tempB.x, -.1, tempB.z, patrol.eating > 0 ? .1 : .32);
    }
  };
}

// The next prey: on the ring near `angle`, on the first ground there with room for the cell.
export function placeOnRing(patrol, ring, angle, random, solids = []) {
  for (let i = 0; i < 48; i++) {
    const at = angle + Math.ceil(i / 2) * (i % 2 ? 1 : -1) * .13, scale = ring[0] + random() * (ring[1] - ring[0]) - Math.max(0, i - 24) * .012;
    const x = Math.cos(at) * FLOOR_X * scale, z = Math.sin(at) * FLOOR_Z * scale;
    if (!free(solids, x, z, patrol.radius + .1)) continue;
    Object.assign(patrol, { angle: at, preyX: x, preyZ: z, nearest: undefined, lost: 0, side: undefined });
    return true;
  }
  patrol.angle = angle;
  return false;
}

// ---------------------------------------------------------------- small intestine

function villusForest(root, time, random, nodes, obstacles, keepOff, { pathDistance }) {
  // Bent onto the coarser finger before it takes its place (ground-growth.mjs).
  const finger = (rows, radial) => turned(fingerGeometry(rows, radial), radial, rows);
  const whole = morphing([[finger(16, 14), 300], [finger(8, 7), 0]]);
  const tall = addSway(bioMaterial('mucosa', [2, 7], {
    color: 0xffd9d0, roughness: .46, clearcoat: .55, sheen: .7, sheenColor: 0xffc2b8, emissive: 0x3a0a10, emissiveIntensity: .18,
  }), time, .022, .8, 'villus-tall');
  const grass = addSway(bioMaterial('mucosa', [1, 2], {
    color: 0xffe0da, roughness: .42, clearcoat: .6, sheen: .9, sheenColor: 0xffd0c8, emissive: 0x401018, emissiveIntensity: .25,
  }), time, .09, 1.3, 'villus-grass');
  const placements = [];
  for (const [x, z, size] of obstacles) {
    const count = Math.round(size * 3.2);
    for (let i = 0; i < count; i++) {
      const angle = random() * TAU;
      const reach = Math.sqrt(random()), width = .7 + random() * .6;
      // None stands out past the wall a suit meets here (its shaft is about .56 of its width).
      const r = Math.min(reach * size * .85, size - width * .56 - .22);
      placements.push([x + Math.cos(angle) * r, z + Math.sin(angle) * r, width, 8 + (1 - r / size) * 9 + random() * 4]);
    }
  }
  for (let i = 0; i < 300; i++) {
    const angle = random() * TAU;
    const scale = 1.0 + random() * .16, width = .8 + random() * .7;
    placements.push([...beyondRim(Math.cos(angle) * FLOOR_X * scale, Math.sin(angle) * FLOOR_Z * scale, width * .6 + .4), width, 7 + random() * 11]);
  }
  const forest = new THREE.InstancedMesh(whole[0][0], tall, placements.length);
  placements.forEach(([x, z, width, height], index) => {
    tempE.set((random() - .5) * .12, random() * TAU, (random() - .5) * .12);
    tempM.compose(tempA.set(x, -.3, z), tempQ.setFromEuler(tempE), tempS.set(width, height, width));
    forest.setMatrixAt(index, tempM);
    const tint = .8 + random() * .2;
    forest.setColorAt(index, new THREE.Color(tint, tint * (.86 + random() * .1), tint * (.88 + random() * .1)));
  });
  root.add(forest);
  chunkInstances(forest, { lod: whole });
  const grassCount = 2600;
  const blades = morphing([[finger(10, 12), 170], [finger(5, 6), LOD_COARSE_PX], [finger(3, 5), 0]]);
  const meadow = new THREE.InstancedMesh(blades[0][0], grass, grassCount);
  for (let i = 0; i < grassCount; i++) {
    let x, z;
    do {
      const angle = random() * TAU;
      const r = Math.sqrt(random()) * .98;
      x = Math.cos(angle) * FLOOR_X * r;
      z = Math.sin(angle) * FLOOR_Z * r;
      // (Nor under a terrace or a ledge: it would grow up through the step.)
    } while (nodes.some(node => Math.hypot(node.x - x, node.z - z) < 4.2) || pathDistance(x, z) < 1.1 ||
      keepOff.some(([ox, oz, radius]) => Math.hypot(ox - x, oz - z) < radius + .2));
    const height = .35 + random() ** 2 * 1.2;
    const width = .16 + random() * .16;
    tempE.set((random() - .5) * .3, random() * TAU, (random() - .5) * .3);
    tempM.compose(tempA.set(x, -.05, z), tempQ.setFromEuler(tempE), tempS.set(width, height, width));
    meadow.setMatrixAt(i, tempM);
    const tint = .8 + random() * .2;
    meadow.setColorAt(i, new THREE.Color(tint, tint * .9, tint * .9));
  }
  root.add(meadow);
  const patches = chunkInstances(meadow, { cell: 21, lod: blades });
  return quality => patches.setFraction(quality ? 1 : 800 / grassCount);
}

// Nutrient motes drift down and are drawn into the nearest villus tips.
function nutrientDrift(root, glow, count, random, color) {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({
    map: glow, color, size: .22, transparent: true, opacity: .75, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  points.frustumCulled = false;
  root.add(points);
  const motes = Array.from({ length: count }, () => ({
    x: (random() - .5) * 2 * FLOOR_X, y: random() * 16, z: (random() - .5) * 2 * FLOOR_Z, vy: -.3 - random() * .6, phase: random() * TAU,
  }));
  return (dt, timeValue, pull = 0) => {
    for (let i = 0; i < count; i++) {
      const mote = motes[i];
      mote.y += mote.vy * dt;
      mote.x += Math.sin(timeValue * .6 + mote.phase) * dt * .5 + Math.sign(mote.x) * pull * dt;
      mote.z += Math.cos(timeValue * .5 + mote.phase) * dt * .5;
      if (mote.y < 0 || Math.abs(mote.x) > FLOOR_X + 6) {
        mote.y = 12 + Math.random() * 6;
        mote.x = (Math.random() - .5) * 2 * FLOOR_X;
        mote.z = (Math.random() - .5) * 2 * FLOOR_Z;
      }
      positions[i * 3] = mote.x;
      positions[i * 3 + 1] = mote.y;
      positions[i * 3 + 2] = mote.z;
    }
    geometry.attributes.position.needsUpdate = true;
  };
}

// ---------------------------------------------------------------- large intestine microbiome

function microbiome(root, time, random, nodes, obstacles, glow, keepOff = []) {
  const palettes = [0x9fd15a, 0xe2b04c, 0xb98ad6, 0x6fc2b0, 0xd9785a];
  const colonies = [];
  for (const [x, z, size] of obstacles) colonies.push([x, z, size * 1.1, true]);
  while (colonies.length < 26) {
    const angle = random() * TAU;
    const r = .25 + random() * .75;
    const x = Math.cos(angle) * (FLOOR_X - 2) * r;
    const z = Math.sin(angle) * (FLOOR_Z - 2) * r;
    if (nodes.some(node => Math.hypot(node.x - x, node.z - z) < 7)) continue;
    const size = 1.4 + random() * 2.2;
    // Colonies grow on the floor, not over raised ground.
    if (keepOff.some(([ox, oz, radius]) => Math.hypot(ox - x, oz - z) < radius + size + .5)) continue;
    colonies.push([x, z, size, false]);
  }
  // Biofilm mounds anchor the obstacle positions.
  const mound = bioMaterial('biofilm', [7, 4], { color: 0xd8c69a, roughness: .26, clearcoat: 1, clearcoatRoughness: .12,
    emissive: 0x1a1404, emissiveIntensity: .2, normalScale: new THREE.Vector2(.45, .45) });
  for (const [x, z, size, solid] of colonies) {
    if (!solid) continue;
    const blob = new THREE.Mesh(lumpySphere(4, .22, Math.round(x * 31 + z)), mound);
    blob.scale.set(size, size * .62, size * .95);
    blob.position.set(x, size * .05, z);
    root.add(blob);
  }
  const rods = rodGeometry(.16, .62, 2, 7);
  rods.translate(0, .47, 0);
  const rodMaterial = addSway(bioMaterial('biofilm', [1, 1], { color: 0xffffff, roughness: .32, clearcoat: 1,
    clearcoatRoughness: .12, sheen: .6, sheenColor: 0xfff4d8, normalScale: new THREE.Vector2(.4, .4) }), time, .5, 4.2, 'rods');
  const rodCount = 3200;
  const bacteria = new THREE.InstancedMesh(rods, rodMaterial, rodCount);
  const color = new THREE.Color();
  for (let i = 0; i < rodCount; i++) {
    const [x, z, size, solid] = colonies[i % colonies.length];
    const angle = random() * TAU;
    const r = Math.sqrt(random()) * size;
    const px = x + Math.cos(angle) * r;
    const pz = z + Math.sin(angle) * r;
    const height = solid ? Math.max(0, size * .58 * Math.sqrt(Math.max(0, 1 - (r / size) ** 2))) : 0;
    tempE.set((random() - .5) * 1.4, random() * TAU, (random() - .5) * 1.4);
    const s = .3 + random() * .35;
    tempM.compose(tempA.set(px, height, pz), tempQ.setFromEuler(tempE), tempS.set(s, s * (.8 + random() * .6), s));
    bacteria.setMatrixAt(i, tempM);
    color.setHex(palettes[(i % colonies.length) % palettes.length]).multiplyScalar(.75 + random() * .35);
    bacteria.setColorAt(i, color);
  }
  root.add(bacteria);
  const farRods = rodGeometry(.16, .62, 1, 4);
  farRods.translate(0, .47, 0);
  chunkInstances(bacteria, { cell: 21, lod: farRods });
  // Streptococcus chains draped over the floor.
  const cocci = new THREE.InstancedMesh(new THREE.SphereGeometry(.13, 9, 6), bioMaterial('leukocyte', [1, 1], {
    color: 0xd9c4e8, roughness: .3, clearcoat: 1, sheen: .5, sheenColor: 0xffffff }), 640);
  for (let chain = 0; chain < 40; chain++) {
    let x = (random() - .5) * 1.8 * FLOOR_X;
    let z = (random() - .5) * 1.76 * FLOOR_Z;
    let heading = random() * TAU;
    for (let link = 0; link < 16; link++) {
      heading += (random() - .5) * .7;
      x += Math.cos(heading) * .23;
      z += Math.sin(heading) * .23;
      tempM.compose(tempA.set(x, .1, z), tempQ.identity(), tempS.set(1, .92, 1));
      cocci.setMatrixAt(chain * 16 + link, tempM);
      cocci.setColorAt(chain * 16 + link, color.setHSL(.72 + random() * .1, .35, .62 + random() * .15));
    }
  }
  root.add(cocci);
  chunkInstances(cocci);
  // Spirilla corkscrew through the air.
  const spiralSkin = new THREE.MeshPhysicalMaterial({ color: 0xc9e08a, roughness: .3, clearcoat: 1,
    emissive: 0x3c5212, emissiveIntensity: .35 });
  const coil = [];
  for (let k = 0; k <= 24; k++) coil.push([Math.cos(k / 24 * TAU * 3) * .35, (k / 24 - .5) * 4, Math.sin(k / 24 * TAU * 3) * .35]);
  // Drawn as one batch, each turning on its own axis.
  const spirilla = new THREE.InstancedMesh(strand(coil, { radius: t => .09 * Math.min(1, .35 + 4 * Math.min(t, 1 - t)), segments: 52, radial: 5, ends: [.1, .1] }), spiralSkin, 26);
  spirilla.name = 'spirilla';
  spirilla.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  spirilla.frustumCulled = false;
  root.add(spirilla);
  const spirals = Array.from({ length: 26 }, () => ({
    at: new THREE.Vector3((random() - .5) * 1.76 * FLOOR_X, 3 + random() * 9, (random() - .5) * 1.7 * FLOOR_Z),
    axis: new THREE.Quaternion().setFromEuler(new THREE.Euler(random() * TAU, random() * TAU, 0)),
    turn: 0, speed: 2 + random() * 3, drift: random() * TAU,
  }));
  // Undigested fibre: tangled cellulose strands.
  const fibres = [];
  for (let i = 0; i < 30; i++) {
    const start = [(random() - .5) * 1.9 * FLOOR_X, .2 + random() * .5, (random() - .5) * 1.86 * FLOOR_Z];
    if (nodes.some(node => Math.hypot(node.x - start[0], node.z - start[2]) < 6)) continue;
    const points = [start];
    for (let k = 0; k < 5; k++) {
      const last = points[points.length - 1];
      points.push([last[0] + (random() - .5) * 5, .2 + random() * 1.4, last[2] + (random() - .5) * 5]);
    }
    fibres.push(tube(points, .12 + random() * .1, 30, 6));
  }
  root.add(new THREE.Mesh(mergeGeometries(fibres), bioMaterial('neural', [6, 1], { color: 0xe8d28a, roughness: .55 })));
  // Fermentation gas and the water being pulled out through the walls.
  const bubbleCount = 160;
  // Clear in the middle and bright round the rim, each with its small window of mirrored light.
  const bubbles = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 18, 10), glassy(time, { core: 0xdfe8b0, rim: 0xf0f6c8, opacity: .035, rimPower: 3.2,
    film: .35, rimAlpha: .62, side: THREE.FrontSide, spot: 1.5 }), bubbleCount);
  bubbles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bubbles.frustumCulled = false;
  bubbles.renderOrder = 4;
  root.add(bubbles);
  const bubbleState = Array.from({ length: bubbleCount }, () => {
    const [x, z, size] = colonies[Math.floor(random() * colonies.length)];
    return { x: x + (random() - .5) * size, z: z + (random() - .5) * size, y: random() * 16, r: .12 + random() ** 2 * .38, speed: .8 + random() * 1.6 };
  });
  const water = new THREE.BufferGeometry();
  const waterCount = 700;
  const waterPositions = new Float32Array(waterCount * 3);
  water.setAttribute('position', new THREE.BufferAttribute(waterPositions, 3).setUsage(THREE.DynamicDrawUsage));
  const waterPoints = new THREE.Points(water, new THREE.PointsMaterial({ map: glow, color: 0x9fd6ff, size: .18,
    transparent: true, opacity: .6, depthWrite: false, blending: THREE.AdditiveBlending }));
  waterPoints.frustumCulled = false;
  root.add(waterPoints);
  const droplets = Array.from({ length: waterCount }, () => ({ a: random() * TAU, r: random(), y: .3 + random() * 10 }));
  return (dt, timeValue, pressure) => {
    spirals.forEach((spiral, i) => {
      spiral.turn = (spiral.turn + spiral.speed * dt) % TAU;
      spiral.at.y += Math.sin(timeValue * .5 + spiral.drift) * dt * .3;
      tempQ.setFromAxisAngle(tempA.set(0, 1, 0), spiral.turn).premultiply(spiral.axis);
      spirilla.setMatrixAt(i, tempM.compose(spiral.at, tempQ, tempS.set(1, 1, 1)));
    });
    spirilla.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < bubbleCount; i++) {
      const bubble = bubbleState[i];
      bubble.y += bubble.speed * dt * (1 + pressure * 2.5);
      if (bubble.y > 18) bubble.y = 0;
      // Each quivers on two axes as it rises, out of step with the rest.
      const wobble = Math.sin(timeValue * 3 + i * 1.7) * .06, quiver = Math.sin(timeValue * 4.3 + i * 2.9) * .06;
      tempM.compose(tempA.set(bubble.x + wobble * 1.6, bubble.y, bubble.z + quiver), tempQ.identity(),
        tempS.set(bubble.r * (1 + wobble), bubble.r * (1 - wobble - quiver), bubble.r * (1 + quiver)));
      bubbles.setMatrixAt(i, tempM);
    }
    bubbles.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < waterCount; i++) {
      const drop = droplets[i];
      drop.r += dt * (.05 + pressure * .12);
      if (drop.r > 1.12) drop.r = Math.random() * .3;
      waterPositions[i * 3] = Math.cos(drop.a) * (FLOOR_X + 4) * drop.r;
      waterPositions[i * 3 + 1] = drop.y + Math.sin(timeValue + i) * .2;
      waterPositions[i * 3 + 2] = Math.sin(drop.a) * (FLOOR_Z + 6) * drop.r;
    }
    water.attributes.position.needsUpdate = true;
  };
}

// ---------------------------------------------------------------- neural cortex

function neuralWeb(root, glow, time, random, nodes, obstacles) {
  const somas = [];
  for (let i = 0; i < 30; i++) {
    const angle = random() * TAU;
    const high = random() < .55;
    const scale = high ? .6 + random() * .35 : .98 + random() * .06;
    somas.push(new THREE.Vector3(Math.cos(angle) * (FLOOR_X + 2) * scale, high ? 9 + random() * 10 : 1.5 + random() * 5, Math.sin(angle) * (FLOOR_Z + 3) * scale));
  }
  const somaSkin = bioMaterial('neural', [2, 2], { color: 0xcdb6c9, roughness: .36, clearcoat: .8, sheen: .8,
    sheenColor: 0xead6f4, emissive: 0x3a1a5a, emissiveIntensity: .22 });
  // Pyramidal neurons stand at the obstacles: a soma on the floor, an apical dendrite climbing into the
  // web and basal dendrites rooting into the cortex. Every body and dendrite is one mesh.
  const neuronParts = [];
  const body = (position, scale, detail, lumps, seed) => {
    const geometry = lumpySphere(detail, lumps, seed);
    geometry.applyMatrix4(tempM.compose(position, tempQ.identity(), scale));
    neuronParts.push(geometry);
  };
  for (const [x, z, size] of obstacles) {
    body(tempA.set(x, size * .75, z), tempS.set(size * .7, size * 1.05, size * .7), 3, .1, Math.round(x * 13 + z));
    const top = new THREE.Vector3(x + (random() - .5) * 3, 19, z + (random() - .5) * 3);
    // The soma draws up into it without a seam: its foot flares, but stays inside the body, or its
    // open rim would stand round the body like a lampshade.
    neuronParts.push(strand([[x, size * 1.1, z], [x + .3, 5.4, z - .3], [x + .6, 8, z - .4], [x - .4, 13, z + .5], top],
      { radius: t => size * (.34 * (1 - t) ** 1.4 + .2 * Math.exp(-t * 11)) + .08, segments: 36, radial: 12, ends: [0, .3], tile: 0 }));
    for (let branch = 0; branch < 5; branch++) {
      const y = 6 + branch * 2.6;
      const angle = random() * TAU;
      const reach = 4 + random() * 6;
      neuronParts.push(taperedTube([[x, y, z], [x + Math.cos(angle) * reach * .5, y + 1.5, z + Math.sin(angle) * reach * .5],
        [x + Math.cos(angle) * reach, y + 2 + random() * 3, z + Math.sin(angle) * reach]], .28, .04, 22, 7));
    }
    for (let root2 = 0; root2 < 6; root2++) {
      const angle = root2 / 6 * TAU + random() * .5;
      const reach = size * 2 + random() * 3;
      neuronParts.push(strand([[x + Math.cos(angle) * size * .3, size * .5, z + Math.sin(angle) * size * .3], [x + Math.cos(angle) * size * 1.1, .3, z + Math.sin(angle) * size * 1.1],
        [x + Math.cos(angle + .15) * reach, .05, z + Math.sin(angle + .15) * reach]],
      { radius: t => size * (.2 * (1 - t) + .16 * Math.exp(-t * 7)) + .03, segments: 16, radial: 12, ends: [0, .2], tile: 0 }));
    }
    somas.push(new THREE.Vector3(x, size * .9, z), top);
  }
  for (let i = 0; i < 30; i++) body(somas[i], tempS.setScalar(.9 + random() * 1.3), 1, .18, 400 + i);
  // A halo round each body that flares when a signal reaches it. It keeps clear of the ceiling, where
  // the trunks end, which would slice it flat.
  const flashes = new Float32Array(somas.length);
  const halos = haloBatch(glow, somas.map(({ x, y, z }) => new THREE.Vector3(x, Math.min(y, roofHeight(x, z, roofScale('brain')) - 4), z)), index => index % 3 ? 0x9fc6ff : 0xd5a6ff);
  root.add(halos);
  const fibres = [];
  const fibreParts = [];
  for (let a = 0; a < somas.length; a++) {
    const nearest = somas.map((point, b) => [point.distanceTo(somas[a]), b]).filter(([, b]) => b !== a)
      .sort((p, q) => p[0] - q[0]).slice(0, 3);
    for (const [, b] of nearest) {
      if (b < a && nearest.length) continue;
      const from = somas[a], to = somas[b];
      const mid = from.clone().lerp(to, .5);
      mid.y += 2 + random() * 4;
      mid.x += (random() - .5) * 6;
      mid.z += (random() - .5) * 6;
      const curve = new THREE.CatmullRomCurve3([from, from.clone().lerp(mid, .5).add(new THREE.Vector3(0, 1, 0)), mid, to]);
      fibres.push({ curve, from: a, to: b, length: curve.getLength() });
      fibreParts.push(taperedTube(curve.getPoints(12), .16 + random() * .08, .06, 36, 6));
    }
  }
  // Ground-level dendrites meander across the floor from the walls.
  for (let i = 0; i < 26; i++) {
    const angle = random() * TAU;
    const points = [new THREE.Vector3(Math.cos(angle) * (FLOOR_X + 4), .02, Math.sin(angle) * (FLOOR_Z + 5))];
    let heading = angle + Math.PI + (random() - .5) * .8;
    for (let k = 0; k < 6; k++) {
      heading += (random() - .5) * 1.1;
      const last = points[points.length - 1];
      points.push(new THREE.Vector3(last.x + Math.cos(heading) * 3.2, .06 + random() * .1, last.z + Math.sin(heading) * 3.2));
    }
    if (points.some(point => nodes.some(node => Math.hypot(node.x - point.x, node.z - point.z) < 4))) continue;
    const curve = new THREE.CatmullRomCurve3(points);
    fibres.push({ curve, from: -1, to: -1, length: curve.getLength() });
    neuronParts.push(taperedTube(points, .16, .03, 48, 6));
  }
  root.add(new THREE.Mesh(mergeGeometries(neuronParts), somaSkin));
  const fibreMaterial = bioMaterial('neural', [20, 1], { color: 0xa892b4, roughness: .34, clearcoat: .9,
    emissive: 0x4a2a8a, emissiveIntensity: .3 });
  root.add(new THREE.Mesh(mergeGeometries(fibreParts), fibreMaterial));
  // Action potentials race along fibres and flash the soma they reach.
  const pulseCount = 180;
  const pulseGeometry = new THREE.BufferGeometry();
  const pulsePositions = new Float32Array(pulseCount * 3);
  const pulseColors = new Float32Array(pulseCount * 3);
  pulseGeometry.setAttribute('position', new THREE.BufferAttribute(pulsePositions, 3).setUsage(THREE.DynamicDrawUsage));
  pulseGeometry.setAttribute('color', new THREE.BufferAttribute(pulseColors, 3));
  const pulseMaterial = new THREE.PointsMaterial({ map: glow, vertexColors: true, size: 1.1, transparent: true,
    opacity: .95, depthWrite: false, blending: THREE.AdditiveBlending });
  const pulsePoints = new THREE.Points(pulseGeometry, pulseMaterial);
  pulsePoints.frustumCulled = false;
  root.add(pulsePoints);
  const pulses = Array.from({ length: pulseCount }, (_, i) => {
    const tint = new THREE.Color(i % 4 === 0 ? 0xfff2a8 : i % 2 ? 0x9fd8ff : 0xe0a8ff);
    tint.toArray(pulseColors, i * 3);
    return { fibre: Math.floor(random() * fibres.length), t: random(), speed: 9 + random() * 10 };
  });
  // Arcs of electrical discharge between neighbouring somas.
  const arcs = Array.from({ length: 8 }, () => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(14 * 3), 3));
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0xcfe6ff, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending }));
    line.frustumCulled = false;
    root.add(line);
    return { line, life: 0 };
  });
  const point = new THREE.Vector3();
  let charge = .3;
  return (dt, active, reduced) => {
    const rate = active ? 2.1 : 1;
    for (let i = 0; i < pulseCount; i++) {
      const pulse = pulses[i];
      const fibre = fibres[pulse.fibre];
      pulse.t += pulse.speed * rate * dt / fibre.length;
      if (pulse.t >= 1) {
        if (fibre.to >= 0) flashes[fibre.to] = 1;
        const next = fibres.map((item, index) => [item, index]).filter(([item]) => item.from === fibre.to && fibre.to >= 0);
        pulse.fibre = next.length ? next[Math.floor(Math.random() * next.length)][1] : Math.floor(Math.random() * fibres.length);
        pulse.t = 0;
      }
      fibres[pulse.fibre].curve.getPoint(pulse.t, point);
      point.toArray(pulsePositions, i * 3);
    }
    pulseGeometry.attributes.position.needsUpdate = true;
    const { halo } = halos.geometry.attributes;
    for (let i = 0; i < flashes.length; i++) {
      flashes[i] = Math.max(0, flashes[i] - dt * 2.4);
      halo.setXY(i, 5 + flashes[i] * 5, .08 + flashes[i] * .5);
    }
    halo.needsUpdate = true;
    charge = reduced ? (active ? .7 : .3) : THREE.MathUtils.damp(charge, active ? .7 : .3, 2.5, dt);
    fibreMaterial.emissiveIntensity = charge + Math.sin(time.value * 7) * .04;
    for (const arc of arcs) {
      arc.life -= dt;
      if (arc.life <= 0 && Math.random() < dt * (active ? 2.2 : .6)) {
        const a = somas[Math.floor(Math.random() * somas.length)];
        const b = somas.reduce((best, item) => item !== a && item.distanceTo(a) < best.distanceTo(a) ? item : best, somas[a === somas[0] ? 1 : 0]);
        const positions = arc.line.geometry.attributes.position;
        for (let k = 0; k < 14; k++) {
          point.lerpVectors(a, b, k / 13);
          const jitter = k === 0 || k === 13 ? 0 : 1.1;
          positions.setXYZ(k, point.x + (Math.random() - .5) * jitter, point.y + (Math.random() - .5) * jitter, point.z + (Math.random() - .5) * jitter);
        }
        positions.needsUpdate = true;
        arc.life = .18;
      }
      arc.line.visible = arc.life > 0;
      arc.line.material.opacity = Math.max(0, arc.life / .18) * .9;
    }
  };
}

// ---------------------------------------------------------------- lymph node macrophage

function macrophage(root, glow, time) {
  const cell = makeLeukocyte(root, glow, 5.2, time, 'macrophage', {
    body: 0xf0e6da, opacity: .8, emissive: 0x3a5a58, nucleus: 0x6b4ea0, lobes: 1, granules: 0xffe2a8, aura: 0xbff7e2,
  });
  // Phagocytic arms: ruffled pseudopods that reach for prey on every side.
  const armSkin = bioMaterial('leukocyte', [2, 1], { color: 0xe4d6c8, roughness: .4, clearcoat: .6, transparent: true,
    opacity: .7, sheen: 1, sheenColor: 0xffffff });
  const arms = new THREE.Mesh(mergeGeometries(Array.from({ length: 9 }, (_, i) => {
    const angle = i / 9 * TAU, long = 1 + .22 * Math.sin(i * 2.7);
    return strand([[0, 0, 0], [Math.cos(angle) * 3, -1.4 - .5 * long, Math.sin(angle) * 3],
      [Math.cos(angle + .2) * 6.4 * long, -3.6, Math.sin(angle + .2) * 6.4 * long]],
    // Broad at the body, pinched, then spread into a pad where it feels for prey.
    { radius: t => .85 - .75 * t + .5 * Math.exp(-(((t - .97) / .12) ** 2)), segments: 16, radial: 9, ends: [0, .5] });
  })), armSkin);
  cell.group.add(arms);
  const light = new THREE.PointLight(0xbff7e2, 0, 18, 2);
  light.position.y = 2;
  cell.group.add(light);
  let x = 0, z = -26, reach = .8, grip = .2, shine = 20, glowing = .07;
  return (dt, organ, floorHeight, reduced) => {
    // With reduced motion the clock stands still: it is simply where, and as, the hazard has it.
    const ease = (from, to, rate = 5) => reduced ? to : THREE.MathUtils.damp(from, to, rate, dt);
    if (organ) {
      x = ease(x, organ.x, organ.phase === 'recovery' ? .5 : 1.8);
      z = ease(z, organ.z, organ.phase === 'recovery' ? .5 : 1.8);
    }
    const active = organ?.phase === 'active';
    const warning = organ?.phase === 'warning';
    cell.group.position.set(x, floorHeight(x, z) + 4.4, z);
    arms.rotation.y += dt * (active ? .9 : .2);
    // It reaches out, tightens and lights up over half a second, never from one frame to the next.
    reach = ease(reach, active ? 1.12 + Math.sin(time.value * 4) * .05 : warning ? 1 : .8);
    grip = ease(grip, active ? .5 : .2);
    shine = ease(shine, active ? 160 : warning ? 60 + Math.sin(time.value * 9) * 56 : 20);
    glowing = ease(glowing, active ? .22 : .07);
    arms.scale.setScalar(reach);
    cell.reach.value.set(Math.sin(time.value * .7), -.4, Math.cos(time.value * .7), grip);
    light.intensity = shine;
    cell.aura.material.opacity = glowing;
  };
}

// ---------------------------------------------------------------- obstacles in other organs

function organPillars(root, area, obstacles, random) {
  if (!obstacles.length) return;
  if (area === 'artery') {
    // Thrombi: dark clots of trapped red cells, bound in pale fibrin strands.
    const clot = bioMaterial('red-cell', [3, 2], { color: 0x8a1a1c, roughness: .3, clearcoat: 1, clearcoatRoughness: .14,
      emissive: 0x2a0406, emissiveIntensity: .3 });
    const cell = bioMaterial('red-cell', [1, 1], { color: 0xc23a36, roughness: .34, clearcoat: .7, sheen: .6, sheenColor: 0xff9c8a,
      emissive: 0x3a0306, emissiveIntensity: .3 });
    const fibrin = bioMaterial('neural', [1, 1], { color: 0xf0d2c0, roughness: .45, clearcoat: .5 });
    const cells = new THREE.InstancedMesh(turned(redCellGeometry(32, CLOT_CELL), 32, 16), cell, obstacles.length * 22), strands = [];
    for (const [index, [x, z, size]] of obstacles.entries()) {
      const mound = new THREE.Mesh(lumpySphere(4, .24, Math.round(x * 5 + z * 3)), clot);
      // Its height is shared with the simulation (solids.mjs), which lets a suit climb onto it.
      random();
      mound.scale.set(size * .96, size * arteryClotHeight(index), size * .96);
      mound.position.set(x, -.3, z);
      mound.rotation.y = random() * TAU;
      root.add(mound);
      const height = mound.scale.y;
      for (let i = 0; i < 22; i++) {
        const angle = random() * TAU;
        const lift = random() ** .7;
        const ring = Math.sqrt(Math.max(0, 1 - lift * lift)) * size * .97;
        const scale = size * (.2 + random() * .14);
        tempE.set(random() * TAU, random() * TAU, random() * TAU);
        tempM.compose(tempA.set(x + Math.cos(angle) * ring, lift * height * .92 - .15, z + Math.sin(angle) * ring),
          tempQ.setFromEuler(tempE), tempS.set(scale, scale, scale));
        cells.setMatrixAt(index * 22 + i, tempM);
      }
      for (let i = 0; i < 8; i++) {
        const tilt = i / 8 * Math.PI + random() * .3;
        const points = [];
        for (let k = 0; k <= 10; k++) {
          const a = k / 10 * Math.PI;
          const along = Math.cos(a) * size * 1.12;
          points.push([x + along * Math.cos(tilt) + Math.sin(k * 2.1 + i) * .2, Math.sin(a) * height * 1.04 - .1,
            z + along * Math.sin(tilt) + Math.cos(k * 1.7 + i) * .2]);
        }
        const thick = .05 + random() * .04, knots = random() * TAU;
        // Thickest where it is stuck to the floor, drawn out thin over the top.
        strands.push({ x, z, points, radius: t => thick * (1.25 - .5 * Math.sin(t * Math.PI) + .12 * Math.sin(t * 40 + knots)) });
      }
    }
    root.add(cells);
    // Fine up close, coarse across the chamber. One patch to a clot: they stand far apart.
    chunkInstances(cells, { cell: 12, pad: .1, lod: morphing([[cells.geometry, 90], [turned(redCellGeometry(16), 16, 8), 30], [turned(redCellGeometry(8), 8, 8), 0]]) });
    chunkParts(root, strands, parts => mergeGeometries(parts.map(({ points, radius }) => strand(points, { radius, segments: 56, radial: 6, ends: [.05, .05], tile: .7 }))), fibrin, { cell: 12, name: 'clot-fibrin' });
  } else if (area === 'lungs') {
    // Alveolar bunches: sacs budding off a bronchiole that climbs through the middle of them. All
    // the sacs are one shape, turned every way, so no two look alike and each bunch is one draw.
    const skin = bioMaterial('leukocyte', [2, 1], { color: 0xffb8c2, roughness: .38, clearcoat: .85, sheen: .9, sheenColor: 0xffe6ec,
      emissive: 0x5a1a2a, emissiveIntensity: .25 });
    const sacs = new THREE.InstancedMesh(lumpySphere(1, .16, 13), skin, obstacles.length * 24);
    const stems = [];
    obstacles.forEach(([x, z, size], bunch) => {
      const turn = random() * TAU;
      const axis = y => tempB.set(x + Math.sin(y * .55 + turn) * size * .16, y, z + Math.cos(y * .47 + turn) * size * .16);
      stems.push(strand([-.8, 2.5, 5.5, 8.5, 11.4].map(y => axis(y).toArray()), { radius: t => size * (.2 - .15 * t + .14 * Math.exp(-t * 12)), segments: 12, radial: 8, ends: [0, .3] }));
      for (let i = 0; i < 24; i++) {
        // Spiralling up the stem, biggest and widest spread at the foot.
        const t = i / 23, y = .5 + t * 10.6 + (random() - .5) * .5, angle = i * 2.39996 + random() * .5;
        const radius = size * (.44 - t * .24) * (.75 + random() * .4), reach = size * (.42 - t * .26) * (.8 + random() * .4);
        axis(y);
        tempM.compose(tempA.set(tempB.x + Math.cos(angle) * reach, y, tempB.z + Math.sin(angle) * reach),
          tempQ.setFromEuler(tempE.set(random() * TAU, random() * TAU, random() * TAU)), tempS.set(radius, radius * (.88 + random() * .2), radius));
        sacs.setMatrixAt(bunch * 24 + i, tempM);
      }
    });
    root.add(sacs, new THREE.Mesh(mergeGeometries(stems), skin));
    // One patch to a bunch: they stand far apart.
    chunkInstances(sacs, { cell: 14, pad: .2, lod: lumpySphere(0, .16, 13) });
  } else if (area === 'stomach') {
    // Gastric mounds: a mucosal swelling wrapped in thick rugal folds and glistening with mucus.
    const skin = bioMaterial('mucosa', [4, 3], { color: 0xe0a080, roughness: .3, clearcoat: 1, clearcoatRoughness: .1 });
    const fold = bioMaterial('mucosa', [6, 1], { color: 0xc87a62, roughness: .36, clearcoat: .9 });
    for (const [x, z, size] of obstacles) {
      const mound = new THREE.Mesh(lumpySphere(4, .2, Math.round(x * 7 + z)), skin);
      mound.scale.set(size, size * .75, size);
      mound.position.set(x, -.2, z);
      root.add(mound);
      // How far the lumpy body reaches in a direction (a unit vector in its own, unscaled space).
      const body = mound.geometry.attributes.position, point = new THREE.Vector3(), out = new THREE.Vector3();
      const reach = towards => {
        let nearest = -1, length = 1;
        for (let v = 0; v < body.count; v++) {
          const r = point.fromBufferAttribute(body, v).length(), facing = point.dot(towards) / r;
          if (facing > nearest) { nearest = facing; length = r; }
        }
        return length;
      };
      const rugae = [];
      for (let i = 0; i < 7; i++) {
        const tilt = (i / 7 - .5) * 1.6, thick = size * (.09 + random() * .04);
        const points = [];
        for (let k = 0; k <= 12; k++) {
          // From under the floor on one side, over the top and under it on the other, each fold lying on the body.
          const a = (k / 12 * 1.14 - .07) * Math.PI, along = Math.cos(a);
          out.set(along * Math.cos(tilt) + Math.sin(k * 1.7) * .05, Math.sin(a) * 1.05, along * Math.sin(tilt) + (i - 3) * .12).normalize();
          out.multiplyScalar(reach(out) * size + thick * .4);
          points.push([x + out.x, out.y * .75 - .2, z + out.z]);
        }
        rugae.push(tube(points, thick, 36, 8));
      }
      root.add(new THREE.Mesh(mergeGeometries(rugae), fold));
    }
  } else if (area === 'ear') {
    // Otoconia: calcite crystals of the vestibular organs, burst from the floor in clusters.
    const shards = [];
    for (const [x, z, size] of obstacles) {
      crystalBurst(random, shards, { x, z, spread: size * .72, height: size * (2.4 + random() * .8), width: size * .3, count: 13 });
    }
    const crystal = new THREE.Mesh(mergeGeometries(shards), crystalStone({ value: 0 }, { color: 0xb8dcf4, glow: 0x3f9ad8, strength: 1.1 }));
    crystal.name = 'otoconia-clusters';
    root.add(crystal);
  } else if (area === 'lymph') {
    // Fibre pillars: collagen cords wound together, splayed into roots at the floor and fanning out
    // over the roof they hold up.
    const fibre = bioMaterial('neural', [2, 6], { color: 0xefe2e6, roughness: .4, clearcoat: .45, clearcoatRoughness: .4, normalScale: new THREE.Vector2(.5, .5) });
    const strands = [];
    for (const [x, z, size] of obstacles) {
      for (let i = 0; i < 9; i++) {
        const angle = i / 9 * TAU, thick = size * (.15 + random() * .06), phase = random() * TAU;
        const points = [], reach = 2.6 + random() * 2.2;
        for (let k = 0; k <= 13; k++) {
          const t = k / 13, twist = angle + t * 3.4, climb = Math.min(1, t * 1.36);
          // Drawn in at the waist, thrown wide at both ends; the last quarter runs out along the roof.
          const r = size * (.5 + .55 * Math.exp(-t * 9) + reach * Math.max(0, t - .55) ** 1.5 * 3.3);
          const px = x + Math.cos(twist) * r, pz = z + Math.sin(twist) * r;
          points.push([px, -.6 + climb ** .92 * (roofHeight(px, pz, roofScale(area)) + .5), pz]);
        }
        strands.push(strand(points, { radius: t => thick * (1 + .1 * Math.sin(t * 24 + phase) + .5 * Math.exp(-t * 14) - 1.6 * Math.max(0, t - .55)), segments: 32, radial: 7, ends: [0, 1.5] }));
      }
      // A cord wound round the waist binds them.
      const wound = [];
      for (let k = 0; k <= 24; k++) {
        const turn = k / 24 * TAU * 2.4;
        wound.push([x + Math.cos(turn) * size * .7, 5.6 + k * .06, z + Math.sin(turn) * size * .7]);
      }
      strands.push(strand(wound, { radius: size * .045, segments: 46, radial: 5, ends: [.4, .4] }));
    }
    root.add(new THREE.Mesh(mergeGeometries(strands), fibre));
  }
}

// The tectorial membrane: gauzy sheets of fibre arching across the inner ear from wall to wall.
// Each hangs from a cord along its crest and frays into threads along its lower edge, where the
// light catches it; seen face on it all but disappears.
export function tectorialMembrane(root, time, random) {
  const sheets = [], across = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), tangent = new THREE.Vector3(), out = new THREE.Vector3();
  const columns = 56, rows = 5;
  for (let i = 0; i < 6; i++) {
    const a = (i + random() * .6) / 6 * Math.PI, width = .62 + random() * .16, peak = 12 + random() * 3.5, lean = (random() - .5) * 1.2;
    // Each passes to one side of the middle, so they do not all cross in a star.
    const aside = (i % 2 ? 1 : -1) * (.12 + random() * .3);
    const points = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12 * 2 - 1;
      points.push(new THREE.Vector3(FLOOR_X * (Math.cos(a) * width * t - Math.sin(a) * aside) - Math.sin(a) * Math.sin(t * 4 + i) * 3, (peak + 1.6) * (1 - t * t) - 1.4,
        FLOOR_Z * (Math.sin(a) * width * t + Math.cos(a) * aside) + Math.cos(a) * Math.sin(t * 4 + i) * 3));
    }
    const curve = new SplineCurve(points), length = curve.getLength(), drop = 2.6 + random() * 1.2;
    const position = [], normal = [], uv = [], index = [];
    for (let column = 0; column <= columns; column++) {
      const t = column / columns;
      curve.getPointAt(t, at);
      curve.getTangentAt(t, tangent);
      across.crossVectors(tangent, up).normalize();
      // It narrows to a cord where it meets the floor, and its fall sways along its length.
      const hang = drop * Math.min(1, Math.min(t, 1 - t) * 5) ** .7 * (.8 + .3 * Math.sin(t * 17 + i)), sway = lean + Math.sin(t * 9 + i * 2) * .8;
      for (let row = 0; row <= rows; row++) {
        const v = row / rows;
        out.copy(at).addScaledVector(across, Math.sin(v * 1.5) * sway * hang * .5);
        out.y -= hang * v;
        position.push(out.x, out.y, out.z);
        normal.push(across.x, .25, across.z);
        uv.push(t * length, v);
        if (!column || !row) continue;
        const k = column * (rows + 1) + row;
        index.push(k - rows - 2, k - 1, k - rows - 1, k - rows - 1, k - 1, k);
      }
    }
    const sheet = new THREE.BufferGeometry();
    sheet.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    sheet.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    sheet.setIndex(index);
    sheet.computeVertexNormals();
    sheets.push(sheet);
  }
  const material = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), time, fibre: { value: bioTexture('neural') } },
    vertexShader: /* glsl */ `
      uniform float time;
      varying vec2 vSheet; varying vec3 vNormal; varying vec3 vEye;
      #include <fog_pars_vertex>
      void main() {
        vSheet = uv;
        vec3 p = position;
        // The loose edge stirs in the fluid.
        p += normal * sin(time * .7 + uv.x * .5) * uv.y * uv.y * .35;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        vNormal = normalMatrix * normal; vEye = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time; uniform sampler2D fibre;
      varying vec2 vSheet; varying vec3 vNormal; varying vec3 vEye;
      #include <fog_pars_fragment>
      void main() {
        // Fibres run the length of the sheet, bundled coarsely and combed out finely.
        float coarse = texture2D(fibre, vec2(vSheet.x * .03, vSheet.y * .34)).g;
        float fine = texture2D(fibre, vec2(vSheet.x * .07, vSheet.y * .95 + .3)).g;
        float strands = smoothstep(.09, .19, coarse) * smoothstep(.08, .17, fine);
        // It thins downward and frays: how far each thread reaches depends on the fibre itself.
        float frayed = 1.0 - smoothstep(.25, .8, vSheet.y + (.13 - fine) * 3.2 + (.13 - coarse) * 2.0);
        float crest = 1.0 - smoothstep(.0, .07, vSheet.y);
        float facing = abs(dot(normalize(vNormal), normalize(vEye)));
        float turned = (1.0 - facing) * (1.0 - facing);
        float alpha = (.03 + .5 * strands * (.45 + .55 * turned) + .22 * turned) * frayed + crest * .35;
        // A shimmer of sound runs along it now and then.
        float along = fract(vSheet.x / 46.0 - time * .22) - .5, wave = exp(-81.0 * along * along);
        vec3 color = mix(vec3(.06, .15, .26), vec3(.42, .66, .86), strands * .75 + crest * .3) + vec3(.12, .42, .6) * wave * (strands + crest);
        float thin = 1.0;
        #ifdef USE_FOG
          thin = exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
        #endif
        gl_FragColor = vec4(color, min(.85, alpha) * thin * smoothstep(1.0, 4.0, length(vEye)));
      }
    `,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
  });
  const mesh = new THREE.Mesh(mergeGeometries(sheets), material);
  mesh.name = 'tectorial-membrane';
  mesh.renderOrder = 2;
  root.add(mesh);
  return mesh;
}

// Light falling through the roof, all of it the same way: from the side the arena's back light
// stands on, only steeper. Each beam is one card that turns about its own axis to face the eye, so
// it has no surface to see: brightest down its middle, softening to nothing on every side, combed
// into drifting rays. It thins away in the fog, close up, and when looked along. One draw for all.
// Returns its clock and where each beam lands, for a glow on the floor there.
// `from`: the way to the arena's key light (tissue-light.mjs).
function lightShafts(root, color, count, random, scale, from) {
  const slope = new THREE.Vector3(-from.x, 0, -from.z).setLength(.6).setY(-1).normalize();
  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1, 1, 6));
  geometry.instanceCount = count;
  const crown = new Float32Array(count * 4), beam = new Float32Array(count * 4), landings = [];
  for (let i = 0; i < count; i++) {
    const angle = random() * TAU, r = .3 + random() * .6;
    const x = Math.cos(angle) * FLOOR_X * r, z = Math.sin(angle) * FLOOR_Z * r;
    const top = roofHeight(x, z, scale), width = 2.2 + random() * 3, strength = .6 + random() * .4, length = top / -slope.y;
    crown.set([x, top, z, length], i * 4);
    beam.set([width, strength, random() * 50, 0], i * 4);
    landings.push({ x: x + slope.x * length, z: z + slope.z * length, radius: width * 1.5, strength });
  }
  geometry.setAttribute('crown', new THREE.InstancedBufferAttribute(crown, 4));
  geometry.setAttribute('beam', new THREE.InstancedBufferAttribute(beam, 4));
  const material = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), tint: { value: new THREE.Color(color) }, time: { value: 0 }, slope: { value: slope } },
    vertexShader: /* glsl */ `
      attribute vec4 crown, beam; uniform vec3 slope;
      varying vec2 vBeam; varying vec3 vRay; varying float vNear;
      #include <fog_pars_vertex>
      void main() {
        float down = .5 - position.y;
        vec3 axis = crown.xyz + slope * crown.w * down, sight = axis - cameraPosition;
        vec3 across = cross(slope, sight);
        // Looked along, the card would fold up: it fades out first.
        float side = length(across) / max(length(sight), .001);
        float wide = beam.x * (.55 + .75 * down);
        vec4 mvPosition = viewMatrix * vec4(axis + across / max(length(across), .001) * position.x * 2.0 * wide, 1.0);
        vBeam = vec2(position.x * 2.0, down);
        vRay = vec3(beam.z, wide, beam.y * smoothstep(.12, .5, side));
        vNear = length(sight);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 tint; uniform float time;
      varying vec2 vBeam; varying vec3 vRay; varying float vNear;
      #include <fog_pars_fragment>
      float shaftHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float shaftNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(shaftHash(i), shaftHash(i + vec2(1, 0)), f.x), mix(shaftHash(i + vec2(0, 1)), shaftHash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        float body = exp(-vBeam.x * vBeam.x * 4.5) - .011;
        // Pale at the roof, fullest halfway, gone before the floor could cut it.
        float fall = smoothstep(.0, .42, vBeam.y) * (1.0 - smoothstep(.45, .97, vBeam.y));
        // Rays, wider apart as the beam spreads, that slide slowly past one another; dust in between.
        float rays = shaftNoise(vec2(vBeam.x * 2.3 + vRay.x, time * .09 + vRay.x)) * .6 + shaftNoise(vec2(vBeam.x * 6.0 - time * .05, vRay.x * 3.0 + time * .06)) * .4;
        float dust = .8 + .4 * shaftNoise(vec2(vBeam.x * vRay.y * .5 + vRay.x, vBeam.y * 9.0 - time * .12));
        float light = max(0.0, body) * fall * smoothstep(.12, .85, rays) * dust * vRay.z * smoothstep(2.0, 11.0, vNear);
        #ifdef USE_FOG
          light *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
        #endif
        gl_FragColor = vec4(tint, light * SHAFT_LIGHT);
      }
    `.replace('SHAFT_LIGHT', '.15'),
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: true,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'light-shafts';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  root.add(mesh);
  return { time: material.uniforms.time, landings };
}

// ---------------------------------------------------------------- per-area assembly

const SHAFT_COLORS = {
  artery: 0xff9a7a, junction: 0xffb08c, heart: 0xff8a7a, lungs: 0xd8ecff, stomach: 0xffd48a, intestines: 0xffc0a0,
  colon: 0xe8d890, lymph: 0xcfe8ff, ear: 0xc8e0ff, brain: 0xc8a8ff,
};

export const createLevelProps = (area, options) => allAtOnce(levelPropSteps(area, options));

// The same, in pieces (background-work.mjs).
export function* levelPropSteps(area, { glow, floorHeight, nodes = [], obstacles = [], keepOff = [] }) {
  const root = new THREE.Group();
  root.name = 'level-props-' + area;
  const random = seeded([...area].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7) >>> 0);
  const time = { value: 0 };
  const updates = [];
  let quality = true;
  const shaftColor = SHAFT_COLORS[area] ?? 0xffffff;
  const shafts = lightShafts(root, shaftColor, area === 'brain' ? 4 : 7, random, roofScale(area), keyDirection(area));
  yield;
  const detailQuality = yield* levelDetailSteps(area, root, { time, nodes, obstacles, keepOff, floorHeight });
  yield;
  const heartbeat = () => {
    const phase = (time.value / 1.15) % 1;
    return phase < .38 ? Math.sin(phase / .38 * Math.PI) : 0;
  };

  if (area === 'artery' || area === 'junction' || area === 'heart') {
    const rivers = [];
    if (area === 'artery') {
      rivers.push(river(spread([[0, 9, -57], [0, 10.5, -44], [-14, 12.5, -22], [-8, 13.5, 4], [12, 12.5, 28], [30, 9.5, 52], [36, 8, 66]]), 3.6, 15, .55, 3));
    } else if (area === 'junction') {
      rivers.push(river(spread([[-48, 9, -40], [-24, 12, -30], [0, 13, -36], [24, 12, -30], [48, 9, -40]]), 3.2, 13, .5, 2));
    } else {
      // The heart's roof is low: its river runs just under it, corner to corner between the valves,
      // out of one wall and into the other.
      rivers.push(river([[-60, 8.2, 63.5], [-44, 9.5, 46], [-20, 10.8, 22], [0, 11.2, 0], [20, 10.8, -22], [44, 9.5, -46], [60, 8.2, -63.5]].map(([x, y, z]) => new THREE.Vector3(x, y, z)), 3, 16, .5, 2));
    }
    yield;
    for (const flow of rivers) vesselSheath(root, flow, 0xffc2bc);
    // Ground-level torrents race along both walls just outside the playable floor. The heart's
    // valve sleeves sit there instead. They have no sheath of their own: the chamber's wall is their
    // bank, and a film round them would cut in and out of it in a hard line.
    if (area !== 'heart') {
      rivers.push(river(spread([[-46, 2, -62], [-49, 2.4, -30], [-50, 2.6, 0], [-49, 2.4, 30], [-44, 2, 62]]), 2.6, 18, .45, 2.2));
      rivers.push(river(spread([[44, 2, 62], [49, 2.4, 30], [50, 2.6, 0], [49, 2.4, -30], [46, 2, -62]]), 2.6, 18, .45, 2.2));
    }
    const total = 820;
    yield;
    const cells = bloodRiver(root, rivers, total, time, random);
    yield;
    const plasma = rivers.map(flow => plasmaHaze(root, flow, glow, 0xff9a8a, 90, random));
    yield;
    const gate = area === 'artery' ? valveGate(root, glow, [ARTERY_VALVE.x, ARTERY_VALVE.y, ARTERY_VALVE.z], ARTERY_VALVE.radius, 0) : null;
    updates.push((dt, sim, reduced) => {
      const beat = reduced ? .3 : heartbeat();
      gate?.(beat);
      const pulse = .35 + beat * 1.6;
      cells(dt, pulse, quality ? total : 320);
      for (const update of plasma) update(dt, pulse);
    });
    yield;
    const patrol = immunePatrol(root, glow, time, area === 'artery' ? 2 : 1, random, [.82, .96], patrolSolids(area, { nodes, obstacles, keepOff }));
    updates.push(dt => patrol(dt, floorHeight));
    yield;
    if (area === 'artery') organPillars(root, area, obstacles, random);
  }

  if (area === 'intestines') {
    yield;
    const setGrass = villusForest(root, time, random, nodes, obstacles, keepOff, floorLayout(area, { nodes, obstacles, keepOff }));
    yield;
    const drift = nutrientDrift(root, glow, 500, random, 0xffe2a0);
    updates.push((dt, sim) => drift(dt, time.value, sim?.organ?.phase === 'active' ? 2 : 0));
    updates.quality = setGrass;
  }

  if (area === 'colon') {
    yield;
    const biome = microbiome(root, time, random, nodes, obstacles, glow, keepOff);
    updates.push((dt, sim) => {
      const phase = sim?.organ?.phase;
      biome(dt, time.value, phase === 'active' ? 1 : phase === 'warning' ? .5 : 0);
    });
    yield;
    const patrol = immunePatrol(root, glow, time, 1, random, [.85, .97], patrolSolids(area, { nodes, obstacles, keepOff }));
    updates.push(dt => patrol(dt, floorHeight));
  }

  if (area === 'lymph') {
    yield;
    const cell = macrophage(root, glow, time);
    updates.push((dt, sim, reduced) => cell(dt, sim?.organ, floorHeight, reduced));
    yield;
    const patrol = immunePatrol(root, glow, time, 3, random, [.8, .96], patrolSolids(area, { nodes, obstacles, keepOff }));
    updates.push(dt => patrol(dt, floorHeight));
    yield;
    organPillars(root, area, obstacles, random);
    yield;
    const drift = nutrientDrift(root, glow, 360, random, 0xcfe8ff);
    updates.push(dt => drift(dt, time.value));
  }

  if (area === 'brain') {
    yield;
    const web = neuralWeb(root, glow, time, random, nodes, obstacles);
    updates.push((dt, sim, reduced) => web(dt, sim?.organ?.phase === 'active' || sim?.boss?.state === 'exposed', reduced));
  }

  if (area === 'lungs' || area === 'stomach' || area === 'ear') {
    yield;
    organPillars(root, area, obstacles, random);
    yield;
    const drift = nutrientDrift(root, glow, 380, random, area === 'stomach' ? 0xe8f08a : area === 'ear' ? 0xb8e8ff : 0xffffff);
    updates.push((dt, sim) => drift(dt, time.value, area === 'lungs' && sim?.organ?.phase === 'active' ? -3 : 0));
  }

  yield;
  const landmarks = yield* landmarkSteps(area, root, {
    random: seeded(landmarkSeed(area)), time,
    place: placement(seeded(91), nodes, obstacles, floorHeight, keepOff), light: { color: shaftColor, landings: shafts.landings },
  });
  updates.push((dt, sim) => landmarks.update(time.value, sim, dt));

  return {
    root,
    setQuality(high, fraction = 1) {
      quality = high;
      landmarks.setQuality(high);
      updates.quality?.(high);
      detailQuality(high, fraction);
    },
    immersion(point) { return cellImmersion(root, point); },
    // A blast in the arena: the landmarks flare and scatter round it.
    react(x, y, z, radius) { if (time.value && Number.isFinite(x) && Number.isFinite(z)) landmarks.react(x, y ?? 0, z, radius, time.value); },
    update(sim, clock, dt, reduced) {
      const step = reduced ? 0 : dt;
      const suit = sim?.player;
      if (suit && Number.isFinite(suit.x)) SWAY_PUSH.value.set(suit.x, suit.z, 2.8, reduced || suit.dead ? 0 : 1.1);
      time.value = reduced ? 0 : clock;
      shafts.time.value = time.value;
      for (const update of updates) update(step, sim, reduced);
    },
  };
}
