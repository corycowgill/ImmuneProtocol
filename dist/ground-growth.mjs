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
import { SWAY_PUSH } from './level-props.mjs';

const TAU = Math.PI * 2;

const VERTEX_HEAD = SHEET_GLSL + /* glsl */ `
  attribute vec2 root;
  varying vec2 vRoot;
  varying vec4 vRootTone;
  uniform float rootSway, rootTime;
  uniform vec4 rootPush;
`;
const vertexBody = sway => /* glsl */ `
  vRoot = root;
  #ifdef USE_INSTANCING
    mat4 rootFrame = modelMatrix * instanceMatrix;
    vec3 rootOrigin = rootFrame[3].xyz;
    // No two alike: each piece is pulled a little out of shape by where it stands.
    vec2 rootSeed = fract(sin(rootOrigin.xz * vec2(12.9898, 78.233)) * 43758.5453);
    transformed.xz *= 1. + .16 * sin(position.zx * 2.6 + rootSeed * 6.2831853);
  #else
    mat4 rootFrame = modelMatrix;
  #endif
  ${sway ? /* glsl */ `
  {
    // Bent by the current, tips most, and pushed aside by the suit wading through (world metres).
    float reach = length(rootFrame[1].xyz) * position.y * position.y;
    float phase = rootOrigin.x * .27 + rootOrigin.z * .19;
    vec3 bend = vec3(sin(rootTime * 1.3 + phase + root.y * 1.2), 0., cos(rootTime + phase * 1.3 + root.y) * .7) * rootSway;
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
// depth and goes before the floor's decals and films (which draw at higher orders).
export function rooted(material, { own = .5, lift = 1.35, sway = 0, time = null } = {}) {
  material.transparent = true;
  const uniforms = { rootOwn: { value: own }, rootLift: { value: lift }, rootSway: { value: sway }, rootTime: time ?? { value: 0 }, rootPush: SWAY_PUSH };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, SHEET, uniforms);
    shader.vertexShader = VERTEX_HEAD + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vertexBody(sway > 0));
    shader.fragmentShader = `varying vec2 vRoot;\nvarying vec4 vRootTone;\nuniform float rootOwn, rootLift;\n` + shader.fragmentShader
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
          vec3 body = mix(fromFloor, diffuseColor.rgb, rootOwn) * mix(.55, 1.12, vRoot.y);
          // A soft shadow in the crease where the body meets the floor.
          diffuseColor.rgb = mix(body, floorHere, rootFoot) * (1. - 1.5 * rootFoot * (1. - rootFoot));
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, mix(.62, .14, vRootTone.a), rootFoot);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(mix(normal, nonPerturbedNormal, rootFoot));`);
  };
  material.customProgramCacheKey = () => 'rooted' + (sway > 0 ? '-sway' : '');
  return material;
}

// Builds a geometry from corner rows. at(...) returns [x, y, z, foot, shade, u, v].
function build(corners, index, flatFoot = null) {
  const geometry = new THREE.BufferGeometry();
  const column = (from, size) => new THREE.Float32BufferAttribute(corners.flatMap(corner => corner.slice(from, from + size)), size);
  geometry.setAttribute('position', column(0, 3));
  geometry.setAttribute('root', column(3, 2));
  geometry.setAttribute('uv', column(5, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  // A skirt's last ring faces straight up, like the floor it runs into.
  if (flatFoot) for (const i of flatFoot) geometry.attributes.normal.setXYZ(i, 0, 1, 0);
  return geometry;
}

// Corners on a hexagonal web: one in the middle and six more on every ring out, so the triangles
// stay even, nothing pinches at the top and no seam runs down a side. visit(t, angle) gives the
// corner at a fraction of the way out. 6 x rings^2 triangles, facing up.
function web(rings, visit, base = 0) {
  const corners = [visit(0, 0)], index = [];
  const start = ring => ring ? base + 1 + 3 * ring * (ring - 1) : base;
  for (let ring = 1; ring <= rings; ring++) {
    for (let i = 0; i < ring * 6; i++) corners.push(visit(ring / rings, i / (ring * 6) * TAU));
    const outer = i => start(ring) + i % (ring * 6), inner = i => ring === 1 ? base : start(ring - 1) + i % ((ring - 1) * 6);
    for (let side = 0; side < 6; side++) {
      for (let j = 0; j < ring; j++) {
        const o = side * ring + j, i = side * (ring - 1) + j;
        index.push(inner(i), outer(o + 1), outer(o));
        if (j < ring - 1) index.push(inner(i), inner(i + 1), outer(o + 1));
      }
    }
  }
  return { corners, index, rim: Array.from({ length: rings * 6 }, (_, i) => start(rings) + i) };
}

// A swelling: a rounded, slightly lumpy body of radius 1 and height 1 whose foot sweeps out into
// the floor. Every number of rings gives the same shape, coarser.
export function swell(rings, { seed = 1, lumps = .15, skirt = .5, dip = .05 } = {}) {
  const body = .66;
  const { corners, index, rim } = web(rings, (t, angle) => {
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
  return build(corners, index, rim);
}

// A crater: a rolled lip of radius 1 round a dark throat, its outside run out into the floor.
export function crater(rings, { seed = 1 } = {}) {
  const { corners, index, rim } = web(rings, (t, angle) => {
    const r = 1.32 * t, wave = 1 + .1 * Math.sin(angle * 2 + seed) + .06 * Math.sin(angle * 5 - seed * 2);
    const lip = Math.exp(-(((r - .7) / .24) ** 2)) * (1 + .22 * Math.sin(angle * 3 + seed * 1.9));
    const y = .03 + .3 * lip - .06 * THREE.MathUtils.smoothstep(r, .95, 1.32);
    // The shade falls below the usual range in the throat, which leaves it almost black.
    return [Math.cos(angle) * r * wave, y, Math.sin(angle) * r * wave, THREE.MathUtils.smoothstep(r, .84, 1.24),
      -.95 + 1.8 * THREE.MathUtils.smoothstep(r, .08, .62), Math.cos(angle) * r * .3 + .5, Math.sin(angle) * r * .3 + .5];
  });
  return build(corners, index, rim);
}

// A tuft of papillae: `count` bent, round-tipped fingers standing in one low swelling. Unit
// height, about .7 across the roots.
export function papillae({ count = 7, sides = 7, rows = 7, mound = 3, thick = 1, seed = 5 } = {}) {
  const corners = [], index = [], rim = [];
  if (mound) {
    const low = web(mound, (t, angle) => {
      const y = .16 * (1 - THREE.MathUtils.smoothstep(t, .15, 1)), r = t * (.72 + .08 * Math.sin(angle * 3 + seed));
      return [Math.cos(angle) * r, y - .02 * t, Math.sin(angle) * r, 1 - y / .16 * .75, .12, Math.cos(angle) * r, Math.sin(angle) * r];
    });
    corners.push(...low.corners); index.push(...low.index); rim.push(...low.rim);
  }
  for (let finger = 0; finger < count; finger++) {
    const spin = finger * 2.399 + Math.sin(finger * 5.1 + seed) * .5, out = Math.sqrt((finger + .35) / count);
    const height = 1.2 - .42 * out - .2 * Math.abs(Math.sin(finger * 3.7 + seed));
    const width = (.082 + .024 * Math.sin(finger * 2.3 + seed)) * thick;
    const [dx, dz] = [Math.cos(spin), Math.sin(spin)], turn = Math.sin(finger * 4.3 + seed) * .22;
    const first = corners.length;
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
        if (!row) continue;
        const at = first + (row - 1) * sides, next = (side + 1) % sides;
        index.push(at + side, at + sides + side, at + next, at + next, at + sides + side, at + sides + next);
      }
    }
    const tip = corners.length, last = tip - sides;
    corners.push([...spine(1), 0, 1, .2, height]);
    for (let side = 0; side < sides; side++) index.push(last + side, tip, last + (side + 1) % sides);
  }
  return build(corners, index, rim);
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
