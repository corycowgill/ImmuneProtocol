// Shapes and the material treatment for the small things that grow out of an arena's floor:
// nodules, papillae, platelets, films (level-details.mjs lays them out).
//
// Every shape is open underneath and ends in a skirt that runs out flat, and carries a `root`
// attribute: x is 1 where it is floor and 0 on its body, y runs from its base (0) to its tip (1).
// rooted() reads it to give the skirt the floor's own colour and wetness at that spot and to fade
// its edge into the floor drawn below, so a piece rises out of the tissue instead of lying on it,
// whatever the arena has painted there.
import * as THREE from './vendor/three.module.js';
import { SHEET, SHEET_GLSL } from './ground-sheet.mjs';
import { mergeGeometries, SWAY_PUSH } from './level-props.mjs';
import { leavesCover } from './post-fx.mjs';

const TAU = Math.PI * 2;

const VERTEX_HEAD = SHEET_GLSL + /* glsl */ `
  attribute vec2 root;
  #ifdef USE_MORPHTARGETS
    attribute vec4 rootNext;
  #endif
  varying vec2 vRoot;
  varying vec4 vRootTone;
  uniform float rootSway, rootTime;
  uniform vec4 rootPush;
`;
const vertexBody = (sway, drape) => /* glsl */ `
  vRoot = root;
  #ifdef USE_MORPHTARGETS
    // Nearly small enough on screen for its next, coarser mesh: it is drawn on the way to that shape.
    if (morphTargetInfluences[0] > 0.) {
      transformed += getMorph(gl_VertexID, 0, 0).xyz * morphTargetInfluences[0];
      vRoot = mix(root, rootNext.xy, morphTargetInfluences[0]);
      #ifdef USE_MAP
        vMapUv = (mapTransform * vec3(mix(uv, rootNext.zw, morphTargetInfluences[0]), 1.)).xy;
      #endif
      #ifdef USE_NORMALMAP
        vNormalMapUv = (normalMapTransform * vec3(mix(uv, rootNext.zw, morphTargetInfluences[0]), 1.)).xy;
      #endif
    }
  #endif
  #ifdef USE_INSTANCING
    mat4 rootFrame = modelMatrix * instanceMatrix;
    vec3 rootOrigin = rootFrame[3].xyz;
    // No two alike: each piece is pulled a little out of shape by where it stands.
    vec2 rootSeed = fract(sin(rootOrigin.xz * vec2(12.9898, 78.233)) * 43758.5453);
    transformed.xz *= 1. + .16 * sin(transformed.zx * 2.6 + rootSeed * 6.2831853);
  #else
    mat4 rootFrame = modelMatrix;
  #endif
  ${drape ? /* glsl */ `
  // A form wider than the floor's swells lies over them: every corner stands on the ground below it.
  if (sheetOn > .5) transformed.y += (drawnGround((rootFrame * vec4(transformed, 1.)).xz).a - rootFrame[3].y) / length(rootFrame[1].xyz);` : ''}
  ${sway ? /* glsl */ `
  {
    // Bent by the current, tips most, and pushed aside by the suit wading through (world metres).
    float reach = length(rootFrame[1].xyz) * transformed.y * transformed.y;
    float phase = rootOrigin.x * .27 + rootOrigin.z * .19;
    vec3 bend = vec3(sin(rootTime * 1.3 + phase + vRoot.y * 1.2), 0., cos(rootTime + phase * 1.3 + vRoot.y) * .7) * rootSway;
    vec2 away = rootOrigin.xz - rootPush.xy;
    float range = length(away);
    float shove = rootPush.w * .4 * (1. - smoothstep(rootPush.z * .3, rootPush.z * .8, range));
    bend += vec3(away.x / max(range, .001), -.45, away.y / max(range, .001)) * shove;
    transformed += inverse(mat3(rootFrame)) * (bend * reach);
  }` : ''}
  vRootTone = floorTone((rootFrame * vec4(transformed, 1.)).xz);`;

// Gives a standard or physical material its roots. `own` is how much of the body's colour is the
// material's own; the rest is the floor's, lifted. The pieces must carry the `root` attribute.
// Drawn with the see-through things so the skirt can fade, but solid everywhere else: it writes
// depth and goes before all of them (ROOTED_ORDER), or a piece behind a crystal, which writes none,
// would be painted over it. Only the floor's own decals, which it stands on, come first.
// `shade`: how bright the body is at its foot (it is full at the top).
// `drape`: for forms metres across, which follow the ground under every corner (they are placed
// upright, at the floor's height at their middle).
export const ROOTED_ORDER = -.5;
export function rooted(material, { own = .5, lift = 1.35, shade = .55, sway = 0, time = null, drape = false } = {}) {
  material.transparent = true;
  material.userData.rooted = true;
  leavesCover(material);
  const uniforms = { rootOwn: { value: own }, rootLift: { value: lift }, rootShade: { value: shade }, rootSway: { value: sway }, rootTime: time ?? { value: 0 }, rootPush: SWAY_PUSH };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, SHEET, uniforms);
    shader.vertexShader = VERTEX_HEAD + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vertexBody(sway > 0, drape))
      .replace('#include <morphtarget_vertex>', '');
    shader.fragmentShader = `varying vec2 vRoot;\nvarying vec4 vRootTone;\nuniform float rootOwn, rootLift, rootShade;\n` + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        float rootFoot = vRoot.x;
        {
          vec3 floorHere = vRootTone.rgb;
          vec3 fromFloor = floorHere * rootLift;
          #ifdef USE_MAP
            // The piece's own grain shows on its body and frays the line where it turns to floor.
            float grain = dot(sampledDiffuseColor.rgb, vec3(.45));
            fromFloor *= .55 + .7 * grain;
            rootFoot = clamp(rootFoot + (grain - .55) * 1.6 * rootFoot * (1. - rootFoot), 0., 1.);
          #endif
          diffuseColor.a *= 1. - smoothstep(.62, .97, rootFoot);
          if (diffuseColor.a < .02) discard;
          rootFoot = smoothstep(.1, .8, rootFoot);
          vec3 body = mix(fromFloor, diffuseColor.rgb, rootOwn) * mix(rootShade, 1.12, vRoot.y);
          // A soft shadow in the crease where the body meets the floor.
          diffuseColor.rgb = mix(body, floorHere, rootFoot) * (1. - rootFoot * (1. - rootFoot));
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, mix(.62, .14, vRootTone.a), rootFoot);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(mix(normal, nonPerturbedNormal, rootFoot));`);
  };
  material.customProgramCacheKey = () => 'rooted' + (sway > 0 ? '-sway' : '') + (drape ? '-drape' : '');
  return material;
}

// Builds a geometry from corner rows [x, y, z, foot, shade, u, v].
// `spots` say where on its shape each corner is, and `find` which corners of this mesh are round
// such a spot: what morphing() needs.
function build(corners, index, flatFoot = null, spots = null, find = null) {
  const geometry = new THREE.BufferGeometry();
  const column = (from, size) => new THREE.Float32BufferAttribute(corners.flatMap(corner => corner.slice(from, from + size)), size);
  geometry.setAttribute('position', column(0, 3));
  geometry.setAttribute('root', column(3, 2));
  geometry.setAttribute('uv', column(5, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  // A skirt's last ring faces straight up, like the floor it runs into.
  if (flatFoot) for (const i of flatFoot) geometry.attributes.normal.setXYZ(i, 0, 1, 0);
  if (find) LAYOUTS.set(geometry, { spots, find });
  return geometry;
}
const LAYOUTS = new WeakMap();

// Two levels of detail of one shape, however alike, are different meshes, and a switch between them
// shows on anything more than a few pixels tall. So each level but the last also knows, corner for
// corner, where its place is on the next one's surface, and is bent onto it before the switch
// (decor-chunks.mjs cullDecor): the switch itself then changes nothing.
// `levels`: [[geometry, px], ...], finest first, all made by the same function: one of the shapes
// below, or a mesh whose places turned(), ball() or joined() has worked out.
export function morphing(levels) {
  levels.forEach(([geometry], level) => {
    const { spots } = LAYOUTS.get(geometry), next = levels[level + 1]?.[0], { find } = LAYOUTS.get(next ?? geometry);
    const { position, normal, root } = geometry.attributes, count = position.count;
    const moved = new Float32Array(count * 3), leaned = new Float32Array(count * 3);
    // [foot, shade, u, v] there: what a rooted() material asks of a corner.
    const grain = geometry.attributes.uv, foot = root && Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 < 2 ? root : grain).array[(i >> 2) * 2 + i % 2]);
    if (next) for (let i = 0; i < count; i++) {
      const at = [0, 0, 0], up = [0, 0, 0], ground = [0, 0, 0, 0], corners = find(spots[i]);
      // What the next level leaves out sinks into the floor.
      if (!corners) {
        moved[i * 3 + 1] = Math.min(0, -.05 - position.array[i * 3 + 1]);
        foot[i * 4] = 1;
        continue;
      }
      for (const [corner, weight] of corners) {
        for (let k = 0; k < 3; k++) {
          at[k] += next.attributes.position.array[corner * 3 + k] * weight;
          up[k] += next.attributes.normal.array[corner * 3 + k] * weight;
        }
        if (foot) for (let k = 0; k < 4; k++) ground[k] += next.attributes[k < 2 ? 'root' : 'uv'].array[corner * 2 + k % 2] * weight;
      }
      const length = Math.hypot(...up) || 1;
      for (let k = 0; k < 3; k++) {
        moved[i * 3 + k] = at[k] - position.array[i * 3 + k];
        leaned[i * 3 + k] = up[k] / length - normal.array[i * 3 + k];
      }
      foot?.set(ground, i * 4);
    }
    if (foot) geometry.setAttribute('rootNext', new THREE.BufferAttribute(foot, 4));
    geometry.morphAttributes = { position: [new THREE.BufferAttribute(moved, 3)], normal: [new THREE.BufferAttribute(leaned, 3)] };
    geometry.morphTargetsRelative = true;
  });
  return levels;
}

// The places of a shape turned on a lathe (THREE.LatheGeometry): how far round, and which of its `rows`.
export function turned(geometry, segments, rows) {
  const column = geometry.attributes.position.count / (segments + 1);
  const spots = Array.from({ length: geometry.attributes.position.count }, (_, i) => [Math.floor(i / column) / segments, Math.min(1, i % column / rows)]);
  const find = ([round, along]) => {
    const i = Math.min(segments - 1, Math.floor(round * segments + 1e-6)), j = Math.min(rows - 1, Math.floor(along * rows + 1e-6));
    const u = Math.max(0, round * segments - i), v = Math.max(0, along * rows - j);
    const three = u + v <= 1 ? [[0, 0, 1 - u - v], [1, 0, u], [0, 1, v]] : [[1, 1, u + v - 1], [1, 0, 1 - v], [0, 1, 1 - u]];
    return three.filter(([, , weight]) => weight > 1e-5).map(([p, q, weight]) => [(i + p) * column + j + q, weight]);
  };
  LAYOUTS.set(geometry, { spots, find });
  return geometry;
}

// The places of a closed, roughly round body: which way from its middle.
export function ball(geometry, middle = new THREE.Vector3()) {
  const { position } = geometry.attributes, index = geometry.index.array;
  const from = (i, out = new THREE.Vector3()) => out.fromBufferAttribute(position, i).sub(middle);
  const spots = Array.from({ length: position.count }, (_, i) => from(i)), faces = [], sum = new THREE.Vector3();
  for (let i = 0; i < index.length; i += 3) {
    // The inverse of a face's three corners gives a direction as a sum of them.
    const corners = [...index.slice(i, i + 3)], face = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeBasis(...corners.map(corner => from(corner))));
    if (Math.abs(face.determinant()) > 1e-9) faces.push([face.invert(), corners]);
  }
  const find = way => {
    let best = null, least = -Infinity;
    for (const [face, corners] of faces) {
      const { x, y, z } = sum.copy(way).applyMatrix3(face), low = Math.min(x, y, z) / Math.abs(x + y + z);
      if (x + y + z <= 0 || low <= least) continue;
      least = low;
      best = [x, y, z].map((weight, k) => [corners[k], Math.max(0, weight)]);
    }
    const whole = best.reduce((total, [, weight]) => total + weight, 0);
    return best.map(([corner, weight]) => [corner, weight / whole]);
  };
  LAYOUTS.set(geometry, { spots, find });
  return geometry;
}

// Several such shapes merged into one mesh: which of them, and where on it.
export function joined(parts) {
  const geometry = mergeGeometries(parts), firsts = [];
  let count = 0;
  for (const part of parts) { firsts.push(count); count += part.attributes.position.count; }
  LAYOUTS.set(geometry, {
    spots: parts.flatMap((part, number) => LAYOUTS.get(part).spots.map(spot => [number, spot])),
    find: ([number, spot]) => LAYOUTS.get(parts[number]).find(spot).map(([corner, weight]) => [firsts[number] + corner, weight]),
  });
  return geometry;
}

// Corners on a hexagonal web: one in the middle and six more on every ring out, so the triangles
// stay even, nothing pinches at the top and no seam runs down a side. visit(t, angle) gives the
// corner at a fraction of the way out. 6 x rings^2 triangles, facing up.
function web(rings, visit, base = 0) {
  const corners = [visit(0, 0)], index = [], spots = [[0, 0, 0]];
  const start = ring => ring ? base + 1 + 3 * ring * (ring - 1) : base;
  for (let ring = 1; ring <= rings; ring++) {
    for (let i = 0; i < ring * 6; i++) {
      corners.push(visit(ring / rings, i / (ring * 6) * TAU));
      spots.push([ring / rings, Math.floor(i / ring), i % ring / ring]);
    }
    const outer = i => start(ring) + i % (ring * 6), inner = i => ring === 1 ? base : start(ring - 1) + i % ((ring - 1) * 6);
    for (let side = 0; side < 6; side++) {
      for (let j = 0; j < ring; j++) {
        const o = side * ring + j, i = side * (ring - 1) + j;
        index.push(inner(i), outer(o + 1), outer(o));
        if (j < ring - 1) index.push(inner(i), inner(i + 1), outer(o + 1));
      }
    }
  }
  // A spot is [how far out, which of the six sides, how far along it]. Each side is a sheet of even
  // triangles, so the one round a spot is read off its place along the sheet's two edges.
  const find = ([t, side, along]) => {
    const a = t * rings * (1 - along), b = t * rings * along;
    const i = Math.floor(a + 1e-6), j = Math.floor(b + 1e-6), u = Math.max(0, a - i), v = Math.max(0, b - j);
    const corner = (p, q) => p + q ? start(p + q) + (side * (p + q) + q) % ((p + q) * 6) : base;
    const three = u + v <= 1 ? [[i, j, 1 - u - v], [i + 1, j, u], [i, j + 1, v]] : [[i + 1, j + 1, u + v - 1], [i + 1, j, 1 - v], [i, j + 1, 1 - u]];
    return three.filter(([, , weight]) => weight > 1e-5).map(([p, q, weight]) => [corner(p, q), weight]);
  };
  return { corners, index, spots, find, rim: Array.from({ length: rings * 6 }, (_, i) => start(rings) + i) };
}

// A swelling: a rounded, slightly lumpy body of radius 1 and height 1 whose foot sweeps out into
// the floor. Every number of rings gives the same shape, coarser.
export function swell(rings, { seed = 1, lumps = .15, skirt = .5, dip = .05 } = {}) {
  const body = .66;
  const { corners, index, rim, spots, find } = web(rings, (t, angle) => {
    let r, y;
    if (t <= body) {
      const slope = t / body * 1.13;
      r = Math.sin(slope); y = Math.cos(slope);
    } else {
      const s = (t - body) / (1 - body);
      r = .904 + skirt * s; y = .427 * (1 - s) ** 2;
    }
    const x = Math.cos(angle), z = Math.sin(angle), out = Math.min(1, t / body);
    const lump = Math.sin(angle * 2 + seed) * .5 + Math.sin(angle * 3 + seed * 2.3 + y * 1.5) * .35 + Math.sin(angle * 5 - seed * 1.7) * .15;
    r *= 1 + lump * lumps * out;
    y *= 1 + lumps * .7 * (Math.sin(r * x * 3.1 + seed) * Math.cos(r * z * 2.7 + seed * 1.3));
    // The texture is laid from the top down along the surface, so it neither pinches nor stretches.
    const along = (t <= body ? t / body * 1.13 : 1.13 + (t - body) / (1 - body) * .75) * .42;
    return [r * x, y - dip * Math.max(0, (t - body) / (1 - body)), r * z,
      1 - THREE.MathUtils.smoothstep(y, .02, .5), THREE.MathUtils.smoothstep(y, 0, .85), x * along + .5, z * along + .5];
  });
  return build(corners, index, rim, spots, find);
}

// A crater: a rolled lip of radius 1 round a dark throat, its outside run out into the floor.
export function crater(rings, { seed = 1 } = {}) {
  const { corners, index, rim, spots, find } = web(rings, (t, angle) => {
    const r = 1.32 * t, wave = 1 + .1 * Math.sin(angle * 2 + seed) + .06 * Math.sin(angle * 5 - seed * 2);
    const lip = Math.exp(-(((r - .7) / .24) ** 2)) * (1 + .22 * Math.sin(angle * 3 + seed * 1.9));
    const y = .03 + .3 * lip - .06 * THREE.MathUtils.smoothstep(r, .95, 1.32);
    // The shade falls below the usual range in the throat, which leaves it almost black.
    return [Math.cos(angle) * r * wave, y, Math.sin(angle) * r * wave, THREE.MathUtils.smoothstep(r, .84, 1.24),
      -.95 + 1.8 * THREE.MathUtils.smoothstep(r, .08, .62), Math.cos(angle) * r * .3 + .5, Math.sin(angle) * r * .3 + .5];
  });
  return build(corners, index, rim, spots, find);
}

// A tuft of papillae: `count` bent, round-tipped fingers standing in one low swelling. Unit
// height, about .7 across the roots. A plainer tuft for further off may leave some out: `of` is how
// many the whole one has, so that those that stay keep their places.
export function papillae({ count = 7, of = count, sides = 7, rows = 7, mound = 3, thick = 1, seed = 5 } = {}) {
  const corners = [], index = [], rim = [], spots = [], fingers = [];
  // With fewer sides a finger is made that much thicker, so its outline stays as wide.
  thick *= Math.sin(Math.PI / 7) * 7 / (Math.sin(Math.PI / sides) * sides);
  let bed = null;
  if (mound) {
    const low = web(mound, (t, angle) => {
      const y = .16 * (1 - THREE.MathUtils.smoothstep(t, .15, 1)), r = t * (.72 + .08 * Math.sin(angle * 3 + seed));
      return [Math.cos(angle) * r, y - .02 * t, Math.sin(angle) * r, 1 - y / .16 * .75, .12, Math.cos(angle) * r, Math.sin(angle) * r];
    });
    corners.push(...low.corners); index.push(...low.index); rim.push(...low.rim); spots.push(...low.spots.map(at => ({ at })));
    bed = low.find;
  }
  for (let finger = 0; finger < count; finger++) {
    const spin = finger * 2.399 + Math.sin(finger * 5.1 + seed) * .5, out = Math.sqrt((finger + .35) / of);
    const height = 1.2 - .42 * out - .2 * Math.abs(Math.sin(finger * 3.7 + seed));
    const width = (.082 + .024 * Math.sin(finger * 2.3 + seed)) * thick;
    const [dx, dz] = [Math.cos(spin), Math.sin(spin)], turn = Math.sin(finger * 4.3 + seed) * .22;
    const first = corners.length;
    fingers.push(first);
    const spine = t => {
      const away = out * (.4 + .1 * t) + .2 * out * t * t + .04 * t;
      return [dx * away - dz * turn * t * t, height * t * (1 - .08 * out * t), dz * away + dx * turn * t * t];
    };
    for (let row = 0; row < rows; row++) {
      // Rows gather toward the tip, which swells a little and closes in a round cap.
      const t = 1 - (1 - row / rows) ** 1.7, [cx, cy, cz] = spine(t);
      const cap = t > .82 ? Math.sqrt(Math.max(.05, 1 - ((t - .82) / .18) ** 2)) : 1;
      const radius = width * (.72 + .95 * Math.exp(-t * 8) + .42 * t * t) * cap;
      for (let side = 0; side < sides; side++) {
        const a = side / sides * TAU;
        corners.push([cx + Math.cos(a) * radius, cy - (row ? 0 : .04), cz + Math.sin(a) * radius,
          1 - THREE.MathUtils.smoothstep(cy, .04, .34), .1 + .9 * t, side / sides * .4, t * height]);
        spots.push({ finger, up: row / rows, round: side / sides });
        if (!row) continue;
        const at = first + (row - 1) * sides, next = (side + 1) % sides;
        index.push(at + side, at + sides + side, at + next, at + next, at + sides + side, at + sides + next);
      }
    }
    const tip = corners.length, last = tip - sides;
    corners.push([...spine(1), 0, 1, .2, height]);
    spots.push({ finger, up: 1, round: 0 });
    for (let side = 0; side < sides; side++) index.push(last + side, tip, last + (side + 1) % sides);
  }
  // The triangle of a finger's grid (rows up, sides round) a spot falls in; null for what this tuft leaves out.
  const find = ({ at, finger, up, round }) => {
    if (at) return bed?.(at) ?? null;
    if (finger >= count) return null;
    const row = Math.min(rows - 1, Math.floor(up * rows + 1e-6)), side = Math.floor(round * sides + 1e-6), u = Math.max(0, up * rows - row), v = Math.max(0, round * sides - side);
    const corner = (r, s) => fingers[finger] + r * sides + (r === rows ? 0 : s % sides);
    const three = row === rows - 1 ? [[row, side, (1 - u) * (1 - v)], [row, side + 1, (1 - u) * v], [rows, 0, u]]
      : u + v <= 1 ? [[row, side, 1 - u - v], [row + 1, side, u], [row, side + 1, v]] : [[row + 1, side + 1, u + v - 1], [row + 1, side, 1 - v], [row, side + 1, 1 - u]];
    return three.filter(([, , weight]) => weight > 1e-5).map(([r, s, weight]) => [corner(r, s), weight]);
  };
  return build(corners, index, rim, spots, find);
}

// An activated platelet: a low body that has thrown out arms, flat to the floor.
export function spreadPlatelet(rings, { arms = 9, bend = 3 } = {}) {
  const { corners, index, rim } = web(rings, (t, angle) => {
    const y = .42 * Math.cos(t * Math.PI / 2) ** .8;
    return [Math.cos(angle) * t, y - .03 * t, Math.sin(angle) * t, 1 - THREE.MathUtils.smoothstep(y, 0, .3), THREE.MathUtils.smoothstep(y, 0, .42), Math.cos(angle) * t * .3 + .5, Math.sin(angle) * t * .3 + .5];
  });
  for (let arm = 0; arm < arms; arm++) {
    const a = arm / arms * TAU + Math.sin(arm * 7.1) * .3, length = .75 + .45 * Math.abs(Math.sin(arm * 3.3)), curl = Math.sin(arm * 5.7) * .5;
    const first = corners.length;
    for (let k = 0; k < bend; k++) {
      const t = k / bend, r = .6 + (length + .12) * t, turn = a + curl * t * t, w = .17 * (1 - t) ** .8, y = .2 * (1 - t) ** 1.4;
      for (const [across, up] of [[-1, 0], [0, 1], [1, 0]]) {
        corners.push([Math.cos(turn) * r - Math.sin(turn) * w * across, up ? y + .02 : -.03, Math.sin(turn) * r + Math.cos(turn) * w * across,
          up ? .35 + .5 * t : 1, up ? .6 : .1, .5 + Math.cos(turn) * r * .3, .5 + Math.sin(turn) * r * .3]);
      }
      if (!k) continue;
      const at = first + (k - 1) * 3;
      for (const j of [0, 1]) index.push(at + j, at + j + 1, at + j + 3, at + j + 1, at + j + 4, at + j + 3);
    }
    const tip = corners.length, turn = a + curl, r = .72 + length;
    corners.push([Math.cos(turn) * r, -.02, Math.sin(turn) * r, 1, .2, .5 + Math.cos(turn) * r * .3, .5 + Math.sin(turn) * r * .3]);
    index.push(tip - 3, tip - 2, tip, tip - 2, tip - 1, tip);
  }
  return build(corners, index, rim);
}

// ---- Colonies: the larger low forms, each one relief over a unit disc.
// A relief gives the height (0..1) at a point; `seed` tells its versions apart.
const dome = (x, z, cx, cz, r, h = 1) => {
  const d = ((x - cx) ** 2 + (z - cz) ** 2) / (r * r);
  return d < 1 ? h * (1 - d * d) ** .6 : 0;
};
// Two heights run into each other over `k`, with a soft crease between.
const join = (a, b, k = .1) => {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.max(a, b) + h * h * k * .25;
};
const domes = list => (x, z) => list.reduce((height, one) => join(height, dome(x, z, ...one)), 0);
const RELIEFS = {
  // Cushions of the vessel lining, swollen together: one large, the rest crowding its side.
  cushions: seed => domes([[-.12, .05, .5, 1], ...Array.from({ length: 6 }, (_, i) => {
    const a = i * 1.05 + seed, r = .3 - i * .022;
    return [Math.cos(a) * (.46 + .06 * Math.sin(i * 3 + seed)), Math.sin(a) * (.46 + .06 * Math.cos(i * 2 + seed)), r, .78 - i * .09];
  })]),
  // Air sacs: a rosette of near-equal round chambers.
  sacs: seed => domes([[0, 0, .3, 1], ...Array.from({ length: 6 }, (_, i) => {
    const a = i / 6 * TAU + seed;
    return [Math.cos(a) * .44, Math.sin(a) * .44, .25 + .03 * Math.sin(i * 2.7 + seed), .74 + .14 * Math.sin(i * 1.9 + seed)];
  })]),
  // Folds of a lining: three ridges side by side, wandering, each dying away at its ends.
  folds: seed => (x, z) => {
    const wander = x + .13 * Math.sin(z * 4.2 + seed) + .05 * Math.sin(z * 9 - seed);
    return [[-.46, .62, .6], [0, 1, .84], [.46, .74, .66]].reduce((height, [at, h, reach]) => {
      const across = Math.abs(wander - at) / .235, along = Math.abs(z + .12 * Math.sin(seed + at * 5)) / reach;
      return across < 1 && along < 1 ? join(height, h * (1 - across ** 2.4) ** .7 * (1 - along ** 3)) : height;
    }, 0);
  },
  // A low mound pierced by the mouths of crypts, each with a rolled lip.
  crypts: seed => (x, z) => {
    let height = .62 * (1 - THREE.MathUtils.smoothstep(Math.hypot(x, z), .3, .92)) + .08;
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4 + seed, away = i ? .3 + .055 * i : 0;
      const d = Math.hypot(x - Math.cos(a) * away, z - Math.sin(a) * away) / (.13 + .02 * Math.sin(i * 5 + seed));
      height += .3 * Math.exp(-(((d - 1) / .42) ** 2)) - .5 * Math.exp(-((d / .62) ** 2));
    }
    return Math.max(.02, height);
  },
  // A lymph follicle: a broad pale centre inside a ring of crowded cells.
  follicle: seed => domes([[0, 0, .42, .86], ...Array.from({ length: 11 }, (_, i) => {
    const a = i / 11 * TAU + seed, r = .55 + .03 * Math.sin(i * 2.3 + seed);
    return [Math.cos(a) * r, Math.sin(a) * r, .17 + .03 * Math.sin(i * 3.7 + seed), .62 + .3 * Math.sin(i * 1.7 + seed) ** 2];
  })]),
  // A sensory crest: a curved ridge with two lower ones in its lee.
  crest: seed => (x, z) => {
    const out = Math.hypot(x + .75, z), angle = Math.abs(Math.atan2(z, x + .75));
    return [[.42, .5, .13], [.75, 1, .17], [1.08, .66, .14]].reduce((height, [r, h, w]) => {
      const across = Math.abs(out - r - .04 * Math.sin(z * 6 + seed)) / w, along = angle * r / .72;
      return across < 1 && along < 1 ? join(height, h * (1 - across ** 2) ** .7 * (1 - along ** 3)) : height;
    }, 0);
  },
  // Cortex: one ridge folded back on itself again and again, as thick as the furrows between.
  gyri: seed => (x, z) => {
    const a = x + .2 * Math.sin(z * 4.6 + seed) + .1 * Math.sin(x * 7 - z * 3 + seed * 2), b = z + .2 * Math.cos(x * 4.2 - seed);
    const ridge = Math.abs(Math.sin(a * 6.2 + 1.3 * Math.sin(b * 4.4 + seed)));
    return (.34 + .66 * ridge ** .7) * (1 - .35 * Math.hypot(x, z) ** 2);
  },
};

// `rings` sets the detail; every number of rings samples the same relief. Its skirt runs out into
// the floor like a swelling's, and the creases between its parts are dark.
export function colony(relief, rings, seed = 1) {
  const height = RELIEFS[relief](seed);
  const { corners, index, rim, spots, find } = web(rings, (t, angle) => {
    const edge = 1 + .08 * Math.sin(angle * 2 + seed) + .05 * Math.sin(angle * 3 - seed * 1.7), r = t * edge;
    const x = Math.cos(angle) * r, z = Math.sin(angle) * r;
    const here = height(Math.cos(angle) * t, Math.sin(angle) * t), body = 1 - THREE.MathUtils.smoothstep(t, .68, .97);
    const y = (.1 + .9 * here) * body;
    return [x, y - .05 * THREE.MathUtils.smoothstep(t, .85, 1), z,
      THREE.MathUtils.smoothstep(t, .52, .9) * (1 - THREE.MathUtils.smoothstep(y, .06, .4)),
      THREE.MathUtils.smoothstep(y, .05, .8) * 1.15 - .25 * body * (1 - THREE.MathUtils.smoothstep(here, .05, .35)), x * 1.15 + .5, z * 1.15 + .5];
  });
  return build(corners, index, rim, spots, find);
}

// Gives any other geometry a root: foot(y) is how much of it is floor at a height.
export function withRoot(geometry, foot = () => 0, shade = () => 1) {
  const { position } = geometry.attributes;
  const root = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    root[i * 2] = foot(position.getY(i));
    root[i * 2 + 1] = shade(position.getY(i));
  }
  geometry.setAttribute('root', new THREE.BufferAttribute(root, 2));
  return geometry;
}

// Films lying on the floor, all in one mesh: every corner sits on the ground below it. `items`:
// { x, z, radius, stretch, turn, thick, color }. The outline wanders and the edge thins to nothing.
export function films(items, height, { rings = 7, seed = 3 } = {}) {
  const corners = [], index = [], colors = [], rim = [];
  items.forEach((item, number) => {
    const cos = Math.cos(item.turn), sin = Math.sin(item.turn), own = seed + number * 2.7;
    const sheet = web(rings, (t, angle) => {
      const edge = 1 + .16 * Math.sin(angle * 2 + own) + .13 * Math.sin(angle * 3 - own * 1.7) + .09 * Math.sin(angle * 5 + own * 2.3) + .06 * Math.sin(angle * 9 - own);
      const r = t * item.radius * edge, lx = Math.cos(angle) * r, lz = Math.sin(angle) * r * item.stretch;
      const x = item.x + lx * cos - lz * sin, z = item.z + lx * sin + lz * cos;
      // Thick in the middle with a rolled shoulder near the edge, wrinkled in slow folds.
      const body = 1 - THREE.MathUtils.smoothstep(t, .7, 1);
      const fold = .72 + .28 * Math.sin(lx * 2.1 + own) * Math.cos(lz * 1.7 - own) + .3 * THREE.MathUtils.smoothstep(t, .5, .74) * body;
      return [x, height(x, z) + (item.thick * fold + .03) * body - .012, z, 1 - body, .55 + .45 * fold * body, x * .5, z * .5];
    }, corners.length);
    corners.push(...sheet.corners); index.push(...sheet.index); rim.push(...sheet.rim);
    for (let i = 0; i < sheet.corners.length; i++) colors.push(...item.color);
  });
  const geometry = build(corners, index);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}
