// Close-up set dressing for every arena, layered on level-props.mjs: the things a suit walks past
// at floor level and sees overhead. Red-cell drifts, platelets and fibrin in the bloodstream;
// grape-bunch alveoli, cilia carpets, mucus strands and surfactant bubbles in the lungs; gastric
// pits, mucus globs, chyme and rising acid bubbles in the stomach; Peyer's patches in the small
// intestine; biofilm mats and gas in the colon; resting lymphocytes and a reticular web in the
// lymph node; hair-cell bundles, otoconia and tectorial arches in the inner ear; astrocytes,
// myelinated axons and drifting vesicles in the brain.
//
// None of it collides or changes gameplay: floor scatter keeps clear of tissue nodes and
// obstacles, and tall pieces stand at the walls or hang overhead. Floor scatter is instanced and
// split into cullable patches (decor-chunks.mjs), and each preset selects a density.
import * as THREE from './vendor/three.module.js';
import { PICTURE_ROWS, TAPER, chunkInstances, chunkParts } from './decor-chunks.mjs';
import { ARENA_GROWTH, beyondRim, grow } from './arena-scale.mjs';
import { wallMargin } from './arena-scene.mjs';
import { BRONCHUS_MOUTHS, BRONCHUS_REACH, behindStands, roofScale, sweepClear } from './landmarks.mjs';
import { SHEET, SHEET_GLSL } from './ground-sheet.mjs';
import { ball, colony, crater, films, joined, morphing, papillae, rooted, ROOTED_ORDER, spreadPlatelet, swell, turned, withRoot } from './ground-growth.mjs';
import { floorLayout } from './floor-layout.mjs';
import { seeded, bioMaterial, tissueSheen, addSway, lumpySphere, redCellGeometry, mergeGeometries, tube, taperedTube, tectorialMembrane, SplineCurve } from './level-props.mjs';
import { leavesCover } from './post-fx.mjs';

const FLOOR_X = 42 * ARENA_GROWTH;
const FLOOR_Z = 59 * ARENA_GROWTH;
const TAU = Math.PI * 2;
const matrix = new THREE.Matrix4();
const rotation = new THREE.Quaternion();
const euler = new THREE.Euler();
const position = new THREE.Vector3();
const size = new THREE.Vector3();
const shade = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const tilt = new THREE.Vector3();
const lean = new THREE.Quaternion();

// keepOff: [x, z, radius] areas decor must stay off without being dressed like obstacles (raised ground).
// Whether Math.hypot(dx, dz) < reach, without calling it for the many discs nowhere near the point
// (this runs for every scattered piece against every node, obstacle and raised patch). hypot is
// never below max(|dx|, |dz|), so the box test only rejects points it would reject; the squared
// distance decides everything not within a hair of the edge, and those few still go to hypot, so
// the answer is always exactly the one Math.hypot gives.
function within(dx, dz, reach) {
  if (dx >= reach || dx <= -reach || dz >= reach || dz <= -reach) return false;
  const distance = dx * dx + dz * dz, limit = reach * reach;
  if (distance < limit * (1 - 1e-9)) return true;
  if (distance > limit * (1 + 1e-9)) return false;
  return Math.hypot(dx, dz) < reach;
}

// The obstacles and raised patches a point must keep `gap` off, as [x, z, reach] discs bucketed on
// a coarse grid by the box each disc's reach covers, so a point is only tested against the few
// discs whose box it can be in. A point in no disc's box is in no disc (see within), so the
// buckets never change an answer.
const CLEAR_CELL = 4;
function clearanceGrid(obstacles, keepOff, gap) {
  const discs = [];
  const spare = Math.max(0, gap);
  for (const [x, z, radius] of obstacles) discs.push([x, z, radius + .6 + gap]);
  for (const [x, z, radius] of keepOff) discs.push([x, z, radius + .4 + spare]);
  const live = discs.filter(([, , reach]) => reach > 0);
  if (!live.length) return null;
  // Boxes are padded a little past the reach, so rounding in `x - reach` can never leave out a
  // point that within() would still test.
  const pad = 1e-6;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z, reach] of live) {
    minX = Math.min(minX, x - reach - pad); maxX = Math.max(maxX, x + reach + pad);
    minZ = Math.min(minZ, z - reach - pad); maxZ = Math.max(maxZ, z + reach + pad);
  }
  const columns = Math.floor((maxX - minX) / CLEAR_CELL) + 1, rows = Math.floor((maxZ - minZ) / CLEAR_CELL) + 1;
  const cells = Array.from({ length: columns * rows }, () => []);
  const column = x => Math.min(columns - 1, Math.max(0, Math.floor((x - minX) / CLEAR_CELL)));
  const row = z => Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / CLEAR_CELL)));
  for (const disc of live) {
    const [x, z, reach] = disc;
    for (let j = row(z - reach - pad), j1 = row(z + reach + pad); j <= j1; j++) {
      for (let i = column(x - reach - pad), i1 = column(x + reach + pad); i <= i1; i++) cells[j * columns + i].push(disc);
    }
  }
  return (x, z) => {
    if (!(x >= minX && x <= maxX && z >= minZ && z <= maxZ)) return [];
    return cells[row(z) * columns + column(x)];
  };
}

export function placement(random, nodes, obstacles, floorHeight, keepOff = []) {
  // One grid per gap in use (a handful), built on first use.
  const grids = new Map();
  const clear = (x, z, gap) => {
    for (let i = 0; i < nodes.length; i++) if (within(nodes[i].x - x, nodes[i].z - z, 4.5 + gap)) return false;
    if (!grids.has(gap)) grids.set(gap, clearanceGrid(obstacles, keepOff, gap));
    const discs = grids.get(gap)?.(x, z) ?? [];
    for (let i = 0; i < discs.length; i++) {
      const [ox, oz, reach] = discs[i];
      if (within(ox - x, oz - z, reach)) return false;
    }
    return true;
  };
  return {
    floorHeight, nodes, obstacles,
    // A floor point clear of nodes and obstacles, or null.
    inside(gap = 0, reach = .96) {
      for (let attempt = 0; attempt < 40; attempt++) {
        const angle = random() * TAU, r = Math.sqrt(random()) * reach;
        const x = Math.cos(angle) * FLOOR_X * r, z = Math.sin(angle) * FLOOR_Z * r;
        if (clear(x, z, gap)) return [x, z];
      }
      return null;
    },
    // A point at or beyond the arena wall.
    rim(min = .98, max = 1.1) {
      const angle = random() * TAU, r = min + random() * (max - min);
      return [Math.cos(angle) * FLOOR_X * r, Math.sin(angle) * FLOOR_Z * r];
    },
    clear,
  };
}

// The arena being dressed, so every floor-level piece can be kept off nodes and obstacles.
let keepClear = () => true;

// Specular anti-aliasing for small scattered pieces. A glossy grain only a few pixels across
// catches the lamp in one frame and misses it in the next, so as the camera moves the floor
// twinkles with single-pixel sparkles. Each instance works out its size on screen: below a few
// pixels its surface is roughened (the highlight spreads into a soft sheen that stays put), and
// below about a pixel it shrinks away instead of popping in and out between pixels (decor-chunks.mjs
// leaves the ones that are gone out of the draw).
const SPARKLE_PATCHED = new WeakSet();
export function steadySpecular(material) {
  if (!material.isMeshStandardMaterial || SPARKLE_PATCHED.has(material)) return material;
  SPARKLE_PATCHED.add(material);
  const previous = material.onBeforeCompile;
  // The stock key is the onBeforeCompile source, which after wrapping is the same for every
  // material; keep the key the material had before, so different shaders never share a program.
  const previousKey = Object.hasOwn(material, 'customProgramCacheKey') ? material.customProgramCacheKey
    : () => String(previous ?? '');
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    shader.vertexShader = 'varying float vSparkle;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vSparkle = 0.;
      #ifdef USE_INSTANCING
        vec3 sparkleOrigin = (modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xyz;
        float sparkleSize = max(length(instanceMatrix[0].xyz), max(length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)));
        // Pixels across at a 1080-line screen: size over distance, through the projection's focal scale.
        float sparklePx = sparkleSize * projectionMatrix[1][1] / max(distance(sparkleOrigin, cameraPosition), .01) * 540.;
        vSparkle = 1. - smoothstep(2.5, 9., sparklePx);
        transformed *= smoothstep(${TAPER.gone.toFixed(2)}, ${TAPER.full.toFixed(2)}, sparklePx);
      #endif`);
    shader.fragmentShader = 'varying float vSparkle;\n' + shader.fragmentShader.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
      material.roughness = max(material.roughness, vSparkle * .7);
      #ifdef USE_CLEARCOAT
        material.clearcoatRoughness = max(material.clearcoatRoughness, vSparkle * .7);
      #endif`);
  };
  material.customProgramCacheKey = function () { return previousKey.call(this) + '|steady-specular'; };
  return material;
}

// items: { x, y, z, rx, ry, rz, sx, sy, sz, slope: [per x, per z], color: [r, g, b] }
// `geometry` is one shape, or its versions finest first as [shape, radius in pixels it is used
// down to]; `lod` is a single coarser one for patches a few pixels across (decor-chunks.mjs).
function instanced(root, geometry, material, items, { chunk = true, cell = 24, pad = 1, name = '', lod = null, far } = {}) {
  // Clusters spread around their centre, so each floor piece is checked again on its own.
  items = items.filter(item => item.y > 1.5 || keepClear(item.x, item.z));
  if (!items.length) return null;
  steadySpecular(material);
  if (Array.isArray(geometry)) [lod, geometry] = [geometry, geometry[0][0]];
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  mesh.name = name;
  items.forEach((item, index) => {
    euler.set(item.rx ?? 0, item.ry ?? 0, item.rz ?? 0);
    rotation.setFromEuler(euler);
    // Leaning with the ground it grows from.
    if (item.slope) rotation.premultiply(lean.setFromUnitVectors(UP, tilt.set(-item.slope[0], 1, -item.slope[1]).normalize()));
    matrix.compose(position.set(item.x, item.y, item.z), rotation, size.set(item.sx, item.sy ?? item.sx, item.sz ?? item.sx));
    mesh.setMatrixAt(index, matrix);
    if (item.color) mesh.setColorAt(index, shade.setRGB(...item.color));
  });
  root.add(mesh);
  return chunk ? chunkInstances(mesh, { cell, pad, lod, far, taper: true }) : mesh;
}

// How a piece with a skirt sits: the height and slope of the ground under its foot, `reach` metres
// round, sunk to the lowest side so no part of the skirt lifts off.
function seat(place, x, z, reach) {
  const h = place.floorHeight;
  const east = h(x + reach, z), west = h(x - reach, z), south = h(x, z + reach), north = h(x, z - reach);
  return { x, z, y: Math.min(h(x, z), (east + west) / 2, (south + north) / 2), slope: [(east - west) / (2 * reach), (south - north) / (2 * reach)] };
}

// Swellings in the detail their size on screen needs. Half the rings make a mesh whose corners are
// all corners of the one before, so a piece bent onto the next level (morphing) lies on it exactly.
const swells = options => morphing([[swell(8, options), 150], [swell(4, options), 40], [swell(2, options), 0]]);

function tint(random, base = 1, spread = .2) {
  const t = base - random() * spread;
  return [t, t * (.92 + random() * .08), t * (.92 + random() * .08)];
}

// Ambient particles animated in the vertex shader: bubbles that rise and pop, or motes and films
// that drift in place. `spawn(i)` returns each particle's base position.
export function particles(root, time, count, spawn, { rise = 0, height = 4, size = .25, speed = .2, color = 0xffffff, style = 'soft', opacity = .8 } = {}) {
  const base = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    base.set(spawn(i), i * 3);
    for (let k = 0; k < 4; k++) seeds[i * 4 + k] = Math.random();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(base, 3));
  geometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 4));
  const material = new THREE.ShaderMaterial({
    uniforms: { time, tint: { value: new THREE.Color(color) }, opacity: { value: opacity } },
    vertexShader: /* glsl */ `
      attribute vec4 seed;
      uniform float time;
      varying float vFade; varying vec4 vSeed;
      void main() {
        vec3 p = position;
        float t = fract(seed.x + time * ${speed.toFixed(3)} * (.6 + seed.y * .8));
        ${rise ? `
        p.y += t * ${height.toFixed(2)};
        p.x += sin(time * (1.3 + seed.z) + seed.w * 20.) * .12 * t;
        p.z += cos(time * (1.1 + seed.w) + seed.z * 20.) * .12 * t;
        vFade = smoothstep(0., .08, t) * (1. - smoothstep(.82, 1., t));` : `
        p += vec3(sin(time * .13 + seed.x * 30.), sin(time * .19 + seed.y * 30.) * .6, cos(time * .11 + seed.z * 30.)) * ${height.toFixed(2)};
        vFade = .6 + .4 * sin(time * .7 + seed.w * 20.);`}
        vSeed = seed;
        vec4 mv = modelViewMatrix * vec4(p, 1.);
        gl_PointSize = min(48., ${size.toFixed(3)} * (.55 + seed.y * .9) * 760. / max(.5, -mv.z));
        vFade *= smoothstep(1., 3., -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 tint; uniform float opacity, time;
      varying float vFade; varying vec4 vSeed;
      void main() {
        vec2 c = gl_PointCoord - .5;
        float d = length(c) * 2.;
        if (d > 1.) discard;
        vec3 col = tint; float alpha;
        ${style === 'bubble' ? `
        float ring = smoothstep(.62, .9, d) * (1. - smoothstep(.9, 1., d));
        float spot = (1. - smoothstep(.0, .22, length(c - vec2(-.17, .17))));
        alpha = (ring * .8 + spot * .9 + .08) * vFade;
        col = mix(tint, vec3(1.), spot);` : style === 'film' ? `
        float ring = smoothstep(.55, .92, d) * (1. - smoothstep(.92, 1., d));
        float hue = atan(c.y, c.x) + time * .6 + vSeed.z * 6.28;
        vec3 sheen = .55 + .45 * cos(hue + vec3(0., 2.1, 4.2));
        float spot = (1. - smoothstep(.0, .2, length(c - vec2(-.18, .2))));
        col = mix(sheen, vec3(1.), spot);
        alpha = (ring * .75 + spot * .8 + .05) * vFade;` : `
        alpha = pow(1. - d, 1.7) * vFade;`}
        gl_FragColor = vec4(col, alpha * opacity);
      }
    `,
    transparent: true, depthWrite: false, blending: style === 'soft' ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 3;
  root.add(points);
  return points;
}

// Drooping strands hung from the canopy.
function hangingStrands(root, random, count, material, { top = [17, 22], drop = [5, 10], radius = [.06, .14] } = {}) {
  const parts = [];
  for (let i = 0; i < count; i++) {
    const angle = random() * TAU, r = Math.sqrt(random()) * .95;
    const x = Math.cos(angle) * FLOOR_X * r, z = Math.sin(angle) * FLOOR_Z * r;
    const y0 = top[0] + random() * (top[1] - top[0]);
    const length = drop[0] + random() * (drop[1] - drop[0]);
    const sway = (random() - .5) * 2, lean = (random() - .5) * 2;
    const points = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      points.push([x + sway * t * t + Math.sin(t * 5 + i) * .15, y0 - length * t, z + lean * t * t]);
    }
    const thick = radius[0] + random() * (radius[1] - radius[0]);
    parts.push(taperedTube(points, thick, thick * .35, 16, 6));
    // A drop gathering at the tip.
    const drip = new THREE.SphereGeometry(thick * 1.6, 8, 6);
    drip.scale(1, 1.4, 1);
    drip.translate(points[6][0], points[6][1] - thick, points[6][2]);
    parts.push(drip);
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), material);
  root.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------- per-area dressing

function bloodstream(root, random, place, time) {
  // Red cells settled in drifts against the walls and the clots.
  const cell = bioMaterial('red-cell', [1, 1], { color: 0xc8362f, roughness: .3, clearcoat: .8, sheen: .5, sheenColor: 0xff9c8a,
    emissive: 0x3a0306, emissiveIntensity: .25 });
  const cells = [];
  for (let drift = 0; drift < 46; drift++) {
    const [cx, cz] = drift < 30 ? place.rim(.94, 1.02) : place.inside(-.3) ?? place.rim();
    const pile = 10 + Math.floor(random() * 14);
    for (let i = 0; i < pile; i++) {
      const a = random() * TAU, r = random() * 2.2;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const stack = random() * (1 - r / 2.4) * 1.1;
      cells.push({ x, y: place.floorHeight(x, z) + .1 + stack, z, rx: random() * TAU, ry: random() * TAU, rz: random() * TAU,
        sx: .45 + random() * .25, color: tint(random, 1, .3) });
    }
  }
  const disc = segments => turned(redCellGeometry(segments), segments, 8);
  instanced(root, morphing([[disc(28), 60], [disc(14), 14], [disc(7), 0]]), cell, cells, { name: 'red-cell-drifts' });
  // Platelets: small pale discs scattered over the floor.
  // Platelets sit wet and amber in the blood rather than reading as pale gravel.
  const platelet = rooted(bioMaterial('leukocyte', [1, 1], { color: 0xb8705a, roughness: .42, clearcoat: .5 }), { own: .55 });
  const platelets = [];
  for (let i = 0; i < 420; i++) {
    const spot = place.inside(-1);
    if (!spot) continue;
    const [x, z] = spot;
    const s = .1 + random() * .16;
    // None right at the insertion points, where one would sit at the bottom of the first view.
    if ([grow(26), grow(20)].some(start => Math.hypot(x, z - start) < 3.5)) continue;
    platelets.push({ ...seat(place, x, z, s), ry: random() * TAU, sx: s, sy: s * .4, sz: s * .8, color: tint(random, 1, .25) });
  }
  instanced(root, swells({ seed: 17, lumps: .22 }), platelet, platelets, { name: 'platelets', pad: 0 });
  // Fibrin threads strung across the floor.
  const fibrin = bioMaterial('neural', [1, 4], { color: 0xf3dccd, roughness: .5, clearcoat: .4 });
  const threads = [];
  for (let i = 0; i < 70; i++) {
    const spot = place.inside(-.5);
    if (!spot) continue;
    const [x, z] = spot;
    const angle = random() * TAU, length = 2 + random() * 4;
    const points = [];
    for (let k = 0; k <= 5; k++) {
      const t = k / 5;
      const px = x + Math.cos(angle) * length * t + Math.sin(t * 7 + i) * .2, pz = z + Math.sin(angle) * length * t + Math.cos(t * 5 + i) * .2;
      points.push([px, place.floorHeight(px, pz) + .04 + Math.sin(t * Math.PI) * .25, pz]);
    }
    threads.push(tube(points, .025 + random() * .02, 14, 4));
  }
  root.add(new THREE.Mesh(mergeGeometries(threads), fibrin));
  // Plasma motes in the air.
  particles(root, time, 260, () => {
    const angle = random() * TAU, r = Math.sqrt(random());
    return [Math.cos(angle) * FLOOR_X * r, .5 + random() * 9, Math.sin(angle) * FLOOR_Z * r];
  }, { height: 1.6, size: .09, color: 0xffb8a8, opacity: .55 });
}

function lungs(root, random, place, time) {
  // Alveoli: grape bunches of air sacs climbing the walls.
  const sac = bioMaterial('leukocyte', [1, 1], { color: 0xffc2cc, roughness: .28, clearcoat: .95, clearcoatRoughness: .12, sheen: 1,
    sheenColor: 0xffeef2, emissive: 0x5a1a28, emissiveIntensity: .32 });
  const bunches = [];
  for (let bunch = 0; bunch < 34; bunch++) {
    const [cx, cz] = place.rim(.96, 1.08);
    const count = 10 + Math.floor(random() * 10), grown = [];
    for (let i = 0; i < count; i++) {
      let angle = random() * TAU;
      const stray = random(), pick = random(), climb = 10 * Math.max(0, i - 2) / count;
      const s = (.7 + random() * 1.1) * (1 - climb / 16);
      let x = 0, y = s * .6, z = 0;
      if (i) {
        // Three sit on the floor. Each buds off one of the last few, sunk a quarter into it, and
        // climbs toward its height in the bunch; one that has strayed from the middle turns back.
        const from = grown[Math.max(0, i - 1 - Math.floor(pick * 3))], reach = (from.sx + s) * .74;
        if (Math.hypot(from.x, from.z) > 1.9 * (1 - climb / 14)) angle = Math.atan2(-from.z, -from.x) + (stray - .5) * 1.6;
        const up = THREE.MathUtils.clamp(climb + s * .6 - from.y, -.2 * reach, .85 * reach), out = Math.sqrt(reach * reach - up * up);
        x = from.x + Math.cos(angle) * out; y = from.y + up; z = from.z + Math.sin(angle) * out;
      }
      grown.push({ x, y, z, ry: random() * TAU, sx: s, sy: s * (.9 + random() * .2), color: tint(random, 1, .22) });
    }
    // Against the wall, all of it past the edge of the floor a suit can reach.
    const wide = Math.max(...grown.map(({ x, z, sx }) => Math.hypot(x, z) + sx * 1.07));
    bunches.push({ grown, wide, angle: Math.atan2(cz / FLOOR_Z, cx / FLOOR_X), at: beyondRim(cx, cz, wide + .4) });
  }
  // Those that would stand in the mouth of a bronchus are moved along the wall to the nearest place
  // that is free of it and of the other bunches.
  const far = ([x, z], [ox, oz]) => Math.hypot(ox - x, oz - z);
  const inMouth = (at, wide) => BRONCHUS_MOUTHS.some(mouth => far(at, mouth) < BRONCHUS_REACH + wide);
  for (const bunch of bunches) {
    if (!inMouth(bunch.at, bunch.wide)) continue;
    for (let step = 1; step < 200; step++) {
      const angle = bunch.angle + (step % 2 ? -1 : 1) * step * .01;
      const at = beyondRim(Math.cos(angle) * FLOOR_X, Math.sin(angle) * FLOOR_Z, bunch.wide + .4);
      if (inMouth(at, bunch.wide) || bunches.some(other => other !== bunch && far(at, other.at) < bunch.wide + other.wide)) continue;
      bunch.at = at;
      break;
    }
  }
  const sacs = bunches.flatMap(({ grown, at: [bx, bz] }) => grown.map(one => ({ ...one, x: bx + one.x, z: bz + one.z })));
  instanced(root, [[lumpySphere(1, .07, 31), 90], [lumpySphere(.5, .07, 31), 40], [lumpySphere(0, .07, 31), 0]], sac, sacs, { name: 'alveoli', cell: 30 });
  // Cilia carpets: patches of fine brushes that beat in waves.
  const hair = rooted(new THREE.MeshPhysicalMaterial({ color: 0xf2c8cc, roughness: .42, clearcoat: .4 }), { own: .55, lift: 1.6, sway: .4, time });
  const brush = (count, sides, rows, mound) => papillae({ count, of: 13, sides, rows, mound, thick: .42, seed: 9 });
  const cilia = [];
  for (let patch = 0; patch < 46; patch++) {
    const spot = place.inside(.5);
    if (!spot) continue;
    const [cx, cz] = spot;
    for (let i = 0; i < 16; i++) {
      const a = random() * TAU, r = Math.sqrt(random()) * 2.4;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const h = .3 + random() * .5 * (1 - r / 3), w = .3 + random() * .2;
      cilia.push({ ...seat(place, x, z, w * .6), ry: random() * TAU, sx: w, sy: h, color: tint(random, 1, .2) });
    }
  }
  const carpet = instanced(root, morphing([[brush(13, 6, 6, 3), 60], [brush(13, 3, 3, 3), 22], [brush(8, 3, 2, 0), 0]]), hair, cilia, { name: 'cilia', cell: 28 });
  // Mucus strands hanging from the bronchial canopy.
  hangingStrands(root, random, 40, new THREE.MeshPhysicalMaterial(tissueSheen({ color: 0xf4e6cc, roughness: .12, clearcoat: 1, clearcoatRoughness: .08,
    emissive: 0x302414, emissiveIntensity: .3, sheen: .6, sheenColor: 0xffffff })));
  // Surfactant bubbles drifting through the airway.
  particles(root, time, 150, () => {
    const angle = random() * TAU, r = Math.sqrt(random());
    return [Math.cos(angle) * FLOOR_X * r, 1 + random() * 10, Math.sin(angle) * FLOOR_Z * r];
  }, { height: 2.2, size: .5, style: 'film', opacity: .55 });
  return high => carpet?.setFraction(high ? 1 : .35);
}

function stomach(root, random, place, time) {
  // Gastric pits: glistening craters that dot the mucosa, darker in the throat. Their lips run
  // out into the floor.
  const pitMaterial = rooted(bioMaterial('mucosa', [1, 1], { color: 0xc07458, roughness: .26, clearcoat: 1, clearcoatRoughness: .12 }), { own: .3, lift: 1.15 });
  const pits = [];
  for (let i = 0; i < 300; i++) {
    const spot = place.inside(-.4);
    if (!spot) continue;
    const [x, z] = spot;
    const s = .26 + random() ** 2 * .5;
    if (pits.some(other => Math.hypot(other.x - x, other.z - z) < (other.sx + s) * 1.2)) continue;
    pits.push({ ...seat(place, x, z, s), y: place.floorHeight(x, z) + .012, ry: random() * TAU, sx: s, sy: s * (.6 + random() * .4), color: tint(random, 1, .25) });
  }
  instanced(root, morphing([[crater(8), 50], [crater(4), 14], [crater(2), 0]]), pitMaterial, pits, { name: 'gastric-pits', cell: 30, pad: 0 });
  // Mucus globs and chyme scattered across the floor.
  const mucus = { color: 0xe6cf90, roughness: .1, clearcoat: 1, clearcoatRoughness: .05, emissive: 0x302808, emissiveIntensity: .3 };
  const glob = rooted(new THREE.MeshPhysicalMaterial(mucus), { own: .6, lift: 1.8 });
  const chyme = rooted(bioMaterial('mucosa', [1, 1], { color: 0xc08a48, roughness: .4, clearcoat: .5 }), { own: .55 });
  const globs = [], bits = [];
  for (let clump = 0; clump < 40; clump++) {
    const spot = place.inside(0);
    if (!spot) continue;
    const [cx, cz] = spot;
    for (let i = 0; i < 9; i++) {
      const a = random() * TAU, r = random() * 1.8;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const s = .15 + random() * .35;
      (i % 3 ? bits : globs).push({ ...seat(place, x, z, s), ry: random() * TAU, sx: s, sy: s * (i % 3 ? .7 : .4), sz: s * (.8 + random() * .4), color: tint(random, 1, .3) });
    }
  }
  instanced(root, swells({ seed: 7, lumps: .12 }), glob, globs, { name: 'mucus-globs', pad: 0 });
  instanced(root, swells({ seed: 9, lumps: .26 }), chyme, bits, { name: 'chyme', pad: 0 });
  // Rugae: thick folds running along the walls.
  const folds = [];
  for (let i = 0; i < 16; i++) {
    const start = random() * TAU, span = .35 + random() * .4, ring = 1 + random() * .06, height = random() * 5, thick = 1 + random() * .9;
    // Just past the edge of the floor a suit can reach, and behind what stands there.
    const points = Array.from({ length: 21 }, (_, step) => {
      const a = start + span * step / 20;
      return [Math.cos(a) * FLOOR_X * ring, height + Math.sin(step * .65 + i) * .8, Math.sin(a) * FLOOR_Z * ring];
    });
    const swept = sweepClear(points, (x, y, z) => behindStands(...beyondRim(x, z, thick + .5), y, thick));
    // Each end runs on into the wall, however far off that is.
    const out = ([x, y, z], further) => {
      const nx = x / FLOOR_X ** 2, nz = z / FLOOR_Z ** 2, length = Math.hypot(nx, nz);
      return [x + nx / length * further, y, z + nz / length * further];
    };
    const reach = [swept[0], swept[20]].map(end => {
      let further = 0;
      while (further < 30 && wallMargin(...out(end, further)) * FLOOR_X > -thick - 1) further += .5;
      return further;
    });
    folds.push(tube(swept.map((point, step) => out(point, reach[step < 10 ? 0 : 1] * Math.max(0, 1 - Math.min(step, 20 - step) / 6) ** 2.2)), thick, 48, 10));
  }
  root.add(new THREE.Mesh(mergeGeometries(folds), bioMaterial('mucosa', [8, 1], { color: 0xd47a60, roughness: .3, clearcoat: .95 })));
  hangingStrands(root, random, 22, new THREE.MeshPhysicalMaterial(mucus), { drop: [4, 9] });
  // Acid bubbles streaming up out of the pits.
  const vents = pits.slice(0, 60);
  particles(root, time, 360, i => {
    const vent = vents[i % vents.length] ?? { x: 0, y: 0, z: 0 };
    return [vent.x + (random() - .5) * .4, vent.y, vent.z + (random() - .5) * .4];
  }, { rise: 1, height: 3.5, size: .1, speed: .25, style: 'bubble', color: 0xe4f28a, opacity: .7 });
}

function ear(root, random, place, time) {
  // Hair-cell bundles: staircases of stereocilia, tipped with mechanosensitive glow.
  const bundle = (sides, tips) => {
    const rods = [];
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 7; i++) {
        const spread = (i - 3) / 3;
        const h = .45 + row * .32 - Math.abs(spread) * .08;
        const rod = turned(new THREE.LatheGeometry([new THREE.Vector2(.04, 0), new THREE.Vector2(.03, h)], sides), sides, 1);
        rods.push(rod.translate(spread * .32, 0, -Math.abs(spread) * .18 + row * .09));
        const end = new THREE.Vector3(spread * .32, h, -Math.abs(spread) * .18 + row * .09);
        rods.push(ball(new THREE.SphereGeometry(.045, ...tips).translate(end.x, end.y, end.z), end));
      }
    }
    return joined(rods);
  };
  const bundleMaterial = addSway(bioMaterial('leukocyte', [1, 2], { color: 0xe6faff, roughness: .25, clearcoat: .8,
    emissive: 0x2a8aa0, emissiveIntensity: .55 }), time, .12, 2.2, 'ear-bundles');
  const bundles = [];
  for (let i = 0; i < 260; i++) {
    const spot = place.inside(.2);
    if (!spot) continue;
    const [x, z] = spot;
    const s = .8 + random() * .9;
    bundles.push({ x, y: place.floorHeight(x, z) - .02, z, ry: random() * TAU, sx: s, color: tint(random, 1, .2) });
  }
  const field = instanced(root, morphing([[bundle(6, [6, 4]), 60], [bundle(4, [4, 2]), 24], [bundle(3, [3, 2]), 0]]), bundleMaterial, bundles, { name: 'hair-bundles', cell: 28 });
  // Otoconia: tiny calcite crystals strewn over the floor.
  const prism = new THREE.CylinderGeometry(.5, .5, 1, 6);
  prism.translate(0, .5, 0);
  const crystal = new THREE.MeshPhysicalMaterial({ color: 0xe6f6ff, roughness: .05, clearcoat: 1, iridescence: .7, emissive: 0x204a66,
    emissiveIntensity: .45, metalness: .1 });
  const shards = [];
  for (let clump = 0; clump < 60; clump++) {
    const spot = place.inside(-.4);
    if (!spot) continue;
    const [cx, cz] = spot;
    for (let i = 0; i < 7; i++) {
      const a = random() * TAU, r = random() * 1.2;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const s = .07 + random() * .15;
      shards.push({ x, y: place.floorHeight(x, z) - .02, z, rx: (random() - .5) * 1.2, ry: random() * TAU, rz: (random() - .5) * 1.2,
        sx: s, sy: s * (2 + random() * 3), color: tint(random, 1, .15) });
    }
  }
  instanced(root, prism, crystal, shards, { name: 'otoconia' });
  tectorialMembrane(root, time, random);
  // Cochlear coils winding up the walls.
  const coils = [];
  for (let i = 0; i < 8; i++) {
    const [cx, cz] = beyondRim(...place.rim(1.0, 1.06), 2.6 + .55 + .3);
    const points = [];
    for (let k = 0; k <= 40; k++) {
      const t = k / 40, a = t * TAU * 2.6, r = 2.6 * (1 - t * .75);
      points.push([cx + Math.cos(a) * r, t * 11, cz + Math.sin(a) * r]);
    }
    coils.push(taperedTube(points, .55, .18, 90, 8));
  }
  root.add(new THREE.Mesh(mergeGeometries(coils), bioMaterial('leukocyte', [6, 1], { color: 0xc8b8d4, roughness: .3, clearcoat: .9,
    emissive: 0x20203a, emissiveIntensity: .3 })));
  particles(root, time, 200, () => {
    const angle = random() * TAU, r = Math.sqrt(random());
    return [Math.cos(angle) * FLOOR_X * r, .4 + random() * 8, Math.sin(angle) * FLOOR_Z * r];
  }, { height: 1.2, size: .08, color: 0xb8f0ff, opacity: .6 });
  return high => field?.setFraction(high ? 1 : .45);
}

function lymph(root, random, place, time) {
  // Lymphocytes resting in clusters along the cortex.
  // Their undersides sit in the shade of the floor they rest on.
  const cell = rooted(bioMaterial('leukocyte', [1, 1], { color: 0xf2eaf4, roughness: .32, clearcoat: .8, sheen: .8, sheenColor: 0xdfe8ff,
    emissive: 0x2a2440, emissiveIntensity: .3 }), { own: .85 });
  const lymphocyte = detail => withRoot(lumpySphere(detail, .12, 23), y => .8 * (1 - THREE.MathUtils.smoothstep(y, -.95, -.45)), y => THREE.MathUtils.smoothstep(y, -1, .3) * .9);
  const cells = [];
  for (let clump = 0; clump < 44; clump++) {
    const spot = clump < 26 ? place.rim(.93, 1.02) : place.inside(.3);
    if (!spot) continue;
    const [cx, cz] = spot;
    for (let i = 0; i < 11; i++) {
      const a = random() * TAU, r = random() * 2.2;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const s = .35 + random() * .45;
      cells.push({ x, y: place.floorHeight(x, z) + s * .75 + (random() < .25 ? s : 0), z, ry: random() * TAU, sx: s,
        color: [.9 + random() * .1, .88 + random() * .1, .95 + random() * .05] });
    }
  }
  instanced(root, [[lymphocyte(1), 80], [lymphocyte(.5), 36], [lymphocyte(0), 14], [lymphocyte(-.25), 0]], cell, cells, { name: 'lymphocytes' });
  // A reticular web of fibres strung overhead.
  const fibres = [];
  for (let i = 0; i < 80; i++) {
    const a = random() * TAU, r = Math.sqrt(random()) * .95, b = a + (random() - .5) * 1.2, rb = Math.sqrt(random()) * .95;
    const from = [Math.cos(a) * FLOOR_X * r, 9 + random() * 9, Math.sin(a) * FLOOR_Z * r];
    const to = [Math.cos(b) * FLOOR_X * rb, 9 + random() * 9, Math.sin(b) * FLOOR_Z * rb];
    const mid = [(from[0] + to[0]) / 2, Math.min(from[1], to[1]) - 1.5 - random() * 2, (from[2] + to[2]) / 2];
    fibres.push(tube([from, mid, to], .04 + random() * .05, 16, 4));
  }
  root.add(new THREE.Mesh(mergeGeometries(fibres), bioMaterial('neural', [1, 6], { color: 0xf2e6ea, roughness: .4, clearcoat: .6,
    emissive: 0x302838, emissiveIntensity: .3 })));
}

function brain(root, random, place, time) {
  // Astrocytes: star-shaped glia with processes reaching over the floor.
  const parts = [lumpySphere(1, .15, 41)];
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * TAU + random() * .4, lift = (random() - .3) * .8;
    const points = [];
    for (let k = 0; k <= 5; k++) {
      const t = k / 5, r = .6 + t * 2.6;
      points.push([Math.cos(a + Math.sin(t * 3) * .3) * r, lift * t * 1.5 - t * t * .9, Math.sin(a + Math.sin(t * 3) * .3) * r]);
    }
    parts.push(taperedTube(points, .32, .04, 16, 6));
  }
  const glia = bioMaterial('neural', [2, 2], { color: 0xdcc8f2, roughness: .3, clearcoat: .85, emissive: 0x40205a, emissiveIntensity: .45 });
  const stars = [];
  for (let i = 0; i < 54; i++) {
    const spot = i < 30 ? place.rim(.93, 1.02) : place.inside(1);
    if (!spot) continue;
    const [x, z] = spot;
    const s = .5 + random() * .7;
    stars.push({ x, y: place.floorHeight(x, z) + s * .5, z, ry: random() * TAU, sx: s, color: tint(random, 1, .2) });
  }
  instanced(root, mergeGeometries(parts), glia, stars, { name: 'astrocytes' });
  // Myelinated axons along the walls: glowing cores sheathed in segments with gaps between.
  const cores = [], sheaths = [];
  for (let i = 0; i < 12; i++) {
    const start = random() * TAU, span = .4 + random() * .5, ring = .99 + random() * .06, height = 1 + random() * 9;
    const path = [];
    for (let k = 0; k <= 16; k++) {
      const a = start + span * k / 16;
      path.push(new THREE.Vector3(Math.cos(a) * FLOOR_X * ring, height + Math.sin(k * .9 + i) * 1.2, Math.sin(a) * FLOOR_Z * ring));
    }
    const curve = new SplineCurve(path);
    cores.push(new THREE.TubeGeometry(curve, 80, .1, 5, false));
    for (let k = 0; k < 14; k++) {
      const pieces = [];
      for (let j = 0; j <= 4; j++) pieces.push(curve.getPointAt(Math.min(1, (k + j / 4 * .78) / 14)).toArray());
      sheaths.push(tube(pieces, .32, 8, 8));
    }
  }
  root.add(new THREE.Mesh(mergeGeometries(cores), new THREE.MeshStandardMaterial({ color: 0xc8a0ff, emissive: 0xa070ff, emissiveIntensity: 1.6, roughness: .4 })));
  root.add(new THREE.Mesh(mergeGeometries(sheaths), bioMaterial('neural', [3, 1], { color: 0xf2e8ee, roughness: .25, clearcoat: 1, sheen: .6, sheenColor: 0xffffff })));
  // Synaptic vesicles drifting in the interstitial fluid.
  particles(root, time, 280, () => {
    const angle = random() * TAU, r = Math.sqrt(random());
    return [Math.cos(angle) * FLOOR_X * r, .5 + random() * 10, Math.sin(angle) * FLOOR_Z * r];
  }, { height: 1.4, size: .1, color: 0xd8b0ff, opacity: .7 });
}

function intestines(root, random, place, time) {
  // Peyer's patches: low lymphoid mounds glowing softly among the villi.
  const mound = rooted(bioMaterial('leukocyte', [2, 2], { color: 0xf0c4ba, roughness: .34, clearcoat: .8, emissive: 0x4a1c18, emissiveIntensity: .3 }), { own: .5 });
  const mounds = [];
  for (let i = 0; i < 22; i++) {
    const spot = place.inside(1.5);
    if (!spot) continue;
    const [x, z] = spot;
    const s = 1.2 + random() * 1.4;
    mounds.push({ ...seat(place, x, z, s), ry: random() * TAU, sx: s, sy: s * (.2 + random() * .12), color: tint(random, 1, .15) });
  }
  instanced(root, morphing([[swell(12, { seed: 51, lumps: .1 }), 170], [swell(6, { seed: 51, lumps: .1 }), 44], [swell(3, { seed: 51, lumps: .1 }), 0]]), mound, mounds, { name: 'peyers-patches', pad: 0 });
  // Clear mucus threads sagging from the canopy, each gathering a drop at its tip.
  hangingStrands(root, random, 26, new THREE.MeshPhysicalMaterial({ color: 0xf6d8cc, roughness: .1, clearcoat: 1, clearcoatRoughness: .06,
    transparent: true, opacity: .6, depthWrite: false }), { top: [13, 16], drop: [3, 7], radius: [.025, .06] });
  particles(root, time, 220, () => {
    const angle = random() * TAU, r = Math.sqrt(random());
    return [Math.cos(angle) * FLOOR_X * r, place.floorHeight(0, 0), Math.sin(angle) * FLOOR_Z * r];
  }, { rise: 1, height: 6, size: .2, speed: .12, style: 'bubble', color: 0xffe0c8, opacity: .55 });
}

function colon(root, random, place, time) {
  // Biofilm mats: slick green-brown sheets spreading over the floor, draped over every rise.
  const mat = rooted(bioMaterial('biofilm', [1, 1], { color: 0xb2ad5c, roughness: .36, clearcoat: .5, clearcoatRoughness: .2, vertexColors: true }), { own: .6, lift: 1.2 });
  const mats = [];
  for (let i = 0; i < 70; i++) {
    const spot = place.inside(.6);
    if (!spot) continue;
    const [x, z] = spot;
    mats.push({ x, z, radius: .8 + random() * 1.7, stretch: .6 + random() * .5, turn: random() * TAU, thick: .05 + random() * .06, color: tint(random, 1, .3) });
  }
  // One mesh per stretch of floor, so the ones behind the suit are not drawn.
  chunkParts(root, mats.map(item => ({ x: item.x, z: item.z, item })), parts => films(parts.map(part => part.item), place.floorHeight, { seed: parts[0].item.turn }), mat,
    { cell: 42, name: 'biofilm-mats' });
  hangingStrands(root, random, 22, new THREE.MeshPhysicalMaterial({ color: 0xd8dca0, roughness: .12, clearcoat: 1, clearcoatRoughness: .08,
    transparent: true, opacity: .6, depthWrite: false }), { top: [13, 16], drop: [3, 7], radius: [.03, .07] });
  // Gas bubbling up from the mats.
  particles(root, time, 300, i => {
    const m = mats[i % mats.length] ?? { x: 0, z: 0, radius: 1 };
    const x = m.x + (random() - .5) * m.radius, z = m.z + (random() - .5) * m.radius;
    return [x, place.floorHeight(x, z) + .05, z];
  }, { rise: 1, height: 5, size: .22, speed: .14, style: 'bubble', color: 0xe8f0b0, opacity: .6 });
}

// ---------------------------------------------------------------- ground decals and edge debris

// Decal colours per arena: vessels, bruises and healed scars. (Wet patches belong to the painted
// floor, ground-fx.mjs: a pale film laid over it only hid the tissue under a cream stain.)
const DECALS = {
  artery: { vein: 0x4a0a10, bruise: 0x5a1820, scar: 0xe8b4a8, debris: ['red-cell', 0xa84844] },
  heart: { vein: 0x520c16, bruise: 0x641a26, scar: 0xeab0a8, debris: ['red-cell', 0xa84844] },
  junction: { vein: 0x4a0a10, bruise: 0x5a1820, scar: 0xe8b4a8, debris: ['red-cell', 0xa84844] },
  lungs: { vein: 0x9a3a52, bruise: 0xb06478, scar: 0xfff0f4, debris: ['leukocyte', 0xe0b0bc] },
  stomach: { vein: 0x6a2a18, bruise: 0x8a5a28, scar: 0xf8e0b8, debris: ['mucosa', 0xb07848] },
  intestines: { vein: 0x7a2228, bruise: 0x9a4a48, scar: 0xffe0d8, debris: ['mucosa', 0xc07870] },
  colon: { vein: 0x4a3014, bruise: 0x5a6028, scar: 0xf0e0b8, debris: ['mucosa', 0xa07c50] },
  lymph: { vein: 0x5a4a8a, bruise: 0x7a7aa8, scar: 0xf4f4ff, debris: ['leukocyte', 0xc8c4dc] },
  ear: { vein: 0x3a5a8a, bruise: 0x6a7aa0, scar: 0xf0f8ff, debris: ['leukocyte', 0xb8c0d8] },
  brain: { vein: 0x4a2a7a, bruise: 0x6a4a90, scar: 0xf0e8ff, debris: ['neural', 0x9a80b8] },
};

// One soft-edged white decal shape on a small canvas; colour comes from the material.
function decalTexture(kind) {
  const size = 256, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  let seed = kind.length * 977;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  ctx.lineCap = ctx.lineJoin = 'round';
  if (kind === 'vein') {
    const branch = (x, y, angle, width, length, depth) => {
      ctx.lineWidth = width;
      ctx.strokeStyle = `rgba(255,255,255,${.5 + depth * .1})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let i = 0; i < 6; i++) {
        angle += (random() - .5) * .6;
        x += Math.cos(angle) * length / 6;
        y += Math.sin(angle) * length / 6;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      if (depth > 0) {
        branch(x, y, angle - .5 - random() * .5, width * .65, length * .7, depth - 1);
        branch(x, y, angle + .5 + random() * .5, width * .65, length * .7, depth - 1);
      }
    };
    for (let i = 0; i < 3; i++) branch(size / 2, size / 2, i / 3 * Math.PI * 2 + random(), 7, 46, 3);
  } else if (kind === 'scar') {
    ctx.strokeStyle = 'rgba(255,255,255,.85)';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(30, size / 2);
    ctx.bezierCurveTo(90, size / 2 - 30, 160, size / 2 + 30, 226, size / 2);
    ctx.stroke();
    ctx.lineWidth = 3;
    for (let x = 46; x < 220; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, size / 2 - 14);
      ctx.lineTo(x + 4, size / 2 + 14);
      ctx.stroke();
    }
  } else {
    for (let i = 0; i < 16; i++) {
      const a = random() * Math.PI * 2, d = random() * size * .22;
      const x = size / 2 + Math.cos(a) * d, y = size / 2 + Math.sin(a) * d, r = size * (.1 + random() * .16);
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
      gradient.addColorStop(0, 'rgba(255,255,255,.5)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, size, size);
    }
  }
  // Fade every shape out before the edge so no decal shows a square border.
  ctx.globalCompositeOperation = 'destination-in';
  const edge = ctx.createRadialGradient(size / 2, size / 2, size * .3, size / 2, size / 2, size * .5);
  edge.addColorStop(0, 'rgba(0,0,0,1)');
  edge.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Flat decals, each a small grid laid onto the uneven floor, merged into one mesh per kind.
function groundDecals(root, random, place, area) {
  if (typeof document === 'undefined') return;
  const palette = DECALS[area] ?? DECALS.artery;
  const spots = { vein: [], bruise: [], scar: [] };
  for (const node of place.nodes) {
    for (let i = 0; i < 26; i++) {
      const a = random() * TAU, r = 4.6 + random() * 7;
      spots.vein.push([node.x + Math.cos(a) * r, node.z + Math.sin(a) * r, 1.6 + random() * 2.6]);
    }
    for (let i = 0; i < 6; i++) {
      const a = random() * TAU, r = 4.6 + random() * 3;
      spots.bruise.push([node.x + Math.cos(a) * r, node.z + Math.sin(a) * r, 2 + random() * 2.5]);
    }
  }
  for (const [x, z, radius] of place.obstacles) {
    for (let i = 0; i < 5; i++) {
      const a = random() * TAU, r = radius + .4 + random() * 2.2;
      spots.bruise.push([x + Math.cos(a) * r, z + Math.sin(a) * r, 1.6 + random() * 2.4]);
    }
  }
  for (let i = 0; i < 200; i++) {
    const spot = place.inside(-1);
    if (spot) spots.vein.push([...spot, 1.2 + random() * 2.4]);
  }
  for (let i = 0; i < 50; i++) {
    const [x, z] = place.rim(.86, .96);
    spots.scar.push([x, z, 1.2 + random() * 2.2]);
  }
  const grid = 6;
  for (const [kind, list] of Object.entries(spots)) {
    if (!list.length) continue;
    const positions = [], uvs = [], normals = [], colors = [], index = [];
    for (const [x, z, size] of list) {
      const angle = random() * TAU, cos = Math.cos(angle), sin = Math.sin(angle);
      const shade = .8 + random() * .4;
      const base = positions.length / 3;
      for (let j = 0; j <= grid; j++) {
        for (let i = 0; i <= grid; i++) {
          const u = i / grid, v = j / grid, lx = (u - .5) * size, lz = (v - .5) * size;
          const wx = x + lx * cos - lz * sin, wz = z + lx * sin + lz * cos;
          positions.push(wx, place.floorHeight(wx, wz) + .028, wz);
          uvs.push(u, v);
          normals.push(0, 1, 0);
          colors.push(shade, shade, shade);
          if (i < grid && j < grid) {
            const k = base + j * (grid + 1) + i;
            index.push(k, k + grid + 1, k + 1, k + 1, k + grid + 1, k + grid + 2);
          }
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(index);
    const material = leavesCover(new THREE.MeshStandardMaterial({
      map: decalTexture(kind), color: palette[kind], vertexColors: true, transparent: true, depthWrite: false,
      opacity: kind === 'scar' ? .55 : .75, roughness: .55,
      metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'ground-decals-' + kind;
    // Straight after the floor: they hover a little over it, so drawn later they would tint the
    // droplets and the feet of whatever grows there.
    mesh.renderOrder = -1;
    root.add(mesh);
  }
}

// Debris drifted against things the way real sediment collects: around obstacle bases, in a
// ring just outside each node's clear zone, and along the foot of the walls.
function edgeDebris(root, random, place, area) {
  const [texture, base] = (DECALS[area] ?? DECALS.artery).debris;
  const material = rooted(bioMaterial(texture, [1, 1], { color: base, roughness: .36, clearcoat: .5, clearcoatRoughness: .2 }), { own: .4 });
  const items = [];
  const add = (x, z, scale) => items.push({ ...seat(place, x, z, scale), ry: random() * TAU,
    sx: scale, sy: scale * (.45 + random() * .5), sz: scale * (.7 + random() * .5), color: tint(random, 1.1, .4) });
  for (const [x, z, radius] of place.obstacles) {
    const count = Math.round(radius * 16);
    for (let i = 0; i < count; i++) {
      const a = random() * TAU, r = radius + .15 + Math.pow(random(), 2) * 1.8;
      add(x + Math.cos(a) * r, z + Math.sin(a) * r, .08 + Math.pow(random(), 2) * .32 * (1 - (r - radius) / 2.2));
    }
  }
  for (const node of place.nodes) {
    for (let i = 0; i < 40; i++) {
      const a = random() * TAU, r = 4.7 + Math.pow(random(), 1.5) * 2.4;
      add(node.x + Math.cos(a) * r, node.z + Math.sin(a) * r, .06 + random() * .16);
    }
  }
  for (let i = 0; i < 520; i++) {
    const [x, z] = place.rim(.88, .99);
    add(x, z, .1 + Math.pow(random(), 2) * .45);
  }
  return instanced(root, swells({ seed: 71, lumps: .24 }), material, items, { name: 'edge-debris', cell: 30, pad: 0 });
}

// ---------------------------------------------------------------- ground cover

// Every arena's floor carpet: low tissue nodules, papilla tufts and a scatter of fine granules.
// These are the pieces' own colours; each also takes on the floor it grows from (ground-growth.mjs).
// `lift` makes up for the brain's dark nerve texture.
const COVER = {
  artery: { nodule: 0xc05050, tuft: 0xb04848, grit: 0xb87464 }, junction: { nodule: 0xb84c50, tuft: 0xa84648, grit: 0xb87464 },
  heart: { nodule: 0xc04854, tuft: 0xb4444c, grit: 0xbc7468 }, lungs: { nodule: 0xe8a8b4, tuft: 0xecb4be, grit: 0xf0ccd2 },
  stomach: { nodule: 0xc87848, tuft: 0xcc8c50, grit: 0xd8b070 }, intestines: { nodule: 0xe08878, tuft: 0xe8a090, grit: 0xf0c8b4 },
  colon: { nodule: 0xa87c4c, tuft: 0xb09458, grit: 0xc8b078 }, lymph: { nodule: 0xb8b0e0, tuft: 0xc8c0ec, grit: 0xdcd8f4 },
  ear: { nodule: 0xa8b8e4, tuft: 0xb8ccf0, grit: 0xd4e2f6 }, brain: { nodule: 0xdcc0ff, tuft: 0xc4a4e8, grit: 0xdcccf4 },
};

// Growth comes in drifts: how thick it stands at a point, 0 (clear tissue) to 1, in slow uneven
// swells across the floor. Two offsets keep the nodule beds and the papilla meadows apart.
function growth(x, z, offset) {
  const wave = Math.sin(x * .19 + offset + Math.sin(z * .11 + offset * 2.3) * 1.4) * Math.cos(z * .16 - offset * 1.7 + Math.sin(x * .09) * 1.6);
  return THREE.MathUtils.smoothstep(wave + .35 * Math.sin(x * .53 - z * .47 + offset * 3.1), -.55, .75);
}

// The larger low forms of each arena, by the tissue it is made of (ground-growth.mjs RELIEFS), and
// how tall they stand for their width. The first is the large one, the second the smaller.
const FORMS = {
  artery: ['cushions', 'cushions'], junction: ['cushions', 'cushions'], heart: ['folds', 'cushions'], lungs: ['sacs', 'sacs'],
  stomach: ['folds', 'cushions'], intestines: ['folds', 'sacs'], colon: ['crypts', 'cushions'], lymph: ['follicle', 'sacs'],
  ear: ['crest', 'cushions'], brain: ['gyri', 'gyri'],
};

// The floor is composed from large to small: the large forms and their buds stand where
// floor-layout.mjs puts them, beside the paths; nodules and tufts crowd round their feet and
// thicken into beds between them; granules lie everywhere. The paths keep to the small things.
function* groundCover(root, random, place, area) {
  const look = COVER[area] ?? COVER.artery, { sites, pathDistance } = place.layout;
  const nodules = [], tufts = [], grit = [];
  const nodule = (x, z, s, tall = 1) => nodules.push({ ...seat(place, x, z, s), ry: random() * TAU,
    sx: s * (1 + random() * .35), sy: Math.min(.34, s * (.5 + random() * .45) * tall), sz: s, color: tint(random, 1.1, .35) });
  const tuft = (x, z, w, h) => tufts.push({ ...seat(place, x, z, w * .6), ry: random() * TAU,
    sx: w, sy: h, sz: w * (.8 + random() * .4), color: tint(random, 1.05, .3) });
  // Round the foot of every form: nodules budding off it on one side, a tuft or two on the other.
  for (const site of sites) {
    const side = random() * TAU, reach = site.r * .92;
    for (let i = 0, n = Math.round((site.big ? 3 : 1) + random() * 3); i < n; i++) {
      const a = side + (random() - .5) * 2.4, s = (site.big ? .16 : .1) + Math.pow(random(), 1.4) * (site.big ? .24 : .14), r = reach + s * (.5 + random() * .9);
      nodule(site.x + Math.cos(a) * r, site.z + Math.sin(a) * r, s);
    }
    if (random() < (site.big ? .8 : .3)) for (let i = 0, n = 1 + Math.floor(random() * 3); i < n; i++) {
      const a = side + Math.PI + (random() - .5) * 1.6, w = .34 + random() * .26, r = reach + .12 + random() * .3;
      tuft(site.x + Math.cos(a) * r, site.z + Math.sin(a) * r, w, .24 + random() * .28);
    }
  }
  const covered = (x, z, spare) => sites.some(site => Math.abs(site.x - x) < site.r + spare && Math.abs(site.z - z) < site.r + spare && Math.hypot(site.x - x, site.z - z) < site.r * .85 + spare);
  // Between them, laid on a jittered grid, so even the clear stretches are never quite bare.
  const step = 1.6;
  let column = 0;
  for (let gx = -FLOOR_X; gx <= FLOOR_X; gx += step) {
    if (++column % 12 === 0) yield;
    for (let gz = -FLOOR_Z; gz <= FLOOR_Z; gz += step) {
      const x = gx + (random() - .5) * step, z = gz + (random() - .5) * step;
      if ((x / FLOOR_X) ** 2 + (z / FLOOR_Z) ** 2 > .94 || !place.clear(x, z, .2)) continue;
      const beds = growth(x, z, 1.3), meadows = growth(x, z, 4.4);
      // On a path only the odd small one is left standing.
      const off = THREE.MathUtils.smoothstep(pathDistance(x, z), .5, 1.7);
      const roll = random();
      if (roll < (.12 + .5 * beds) * (.3 + .7 * off)) {
        // A knot of nodules: one larger, its smaller neighbours budding off it.
        const big = (.14 + Math.pow(random(), 1.6) * (.24 + .28 * beds)) * (.4 + .6 * off);
        if (!covered(x, z, big)) {
          for (let i = 0, n = 1 + Math.floor(random() * (2 + 3 * beds)); i < n; i++) {
            const s = i ? big * (.3 + random() * .45) : big, a = random() * TAU, r = i ? big * (.85 + random() * .8) : 0;
            nodule(x + Math.cos(a) * r, z + Math.sin(a) * r, s);
          }
        }
      } else if (roll > .95 - .34 * meadows * off) {
        // Papilla tufts, two or three together where they grow thickest.
        if (!covered(x, z, .1)) for (let i = 0, n = 1 + Math.floor(random() * (1 + 2 * meadows)); i < n; i++) {
          const a = random() * TAU, r = i ? .35 + random() * .4 : 0;
          tuft(x + Math.cos(a) * r, z + Math.sin(a) * r, .26 + random() * .2, .16 + Math.pow(random(), 1.3) * .32);
        }
      }
      // Fine granules everywhere: the floor seen up close is never clean.
      for (let i = 0, n = 1 + Math.floor(random() * (3 + 3 * beds)); i < n; i++) {
        const px = x + (random() - .5) * step, pz = z + (random() - .5) * step, s = .015 + Math.pow(random(), 2) * .045;
        grit.push({ x: px, y: place.floorHeight(px, pz) - s * .1, z: pz, ry: random() * TAU, sx: s, sy: s * (.5 + random() * .4), sz: s * .8,
          color: tint(random, 1, .4) });
      }
    }
  }
  const [texture] = (DECALS[area] ?? DECALS.artery).debris;
  const skin = { color: look.nodule, roughness: .36, clearcoat: .5, clearcoatRoughness: .2 };
  // Large and small forms are two shapes in one skin.
  const formSkin = rooted(bioMaterial(texture, [1, 1], { ...skin, roughness: .34, clearcoat: .6, normalScale: new THREE.Vector2(.45, .45) }), { own: .2, lift: 1.62, shade: .86, drape: true });
  const [large, small] = FORMS[area] ?? FORMS.artery;
  const form = big => sites.filter(site => site.big === big).map(site => ({ x: site.x, y: place.floorHeight(site.x, site.z), z: site.z, ry: site.turn,
    sx: site.r * 1.08, sy: site.height, sz: site.r * (.86 + random() * .22), color: tint(random, 1.1, .3) }));
  yield;
  const forms = [
    instanced(root, morphing([[colony(large, 14, 1.7), 130], [colony(large, 7, 1.7), 44], [colony(large, 4, 1.7), 18], [colony(large, 2, 1.7), 0]]), formSkin, form(true),
      { name: 'ground-forms', cell: 40, pad: .4 }),
    instanced(root, morphing([[colony(small, 8, 4.1), 56], [colony(small, 4, 4.1), 0]]), formSkin, form(false), { name: 'ground-buds', cell: 34, pad: .4 }),
  ];
  // These static pieces only shrink toward their origin in the vertex shader.
  // The larger patches for sub-decimetre granules and fluid save draw calls.
  yield;
  const noduleMesh = instanced(root, swells({ seed: 3.1 }), rooted(bioMaterial(texture, [1, 1], skin), { own: .24, lift: 1.7, shade: .8 }),
    nodules, { name: 'ground-nodules', pad: 0, cell: 18 });
  yield;
  const tuftMesh = instanced(root, morphing([[papillae({ count: 8, sides: 8, rows: 6 }), 84], [papillae({ count: 8, sides: 4, rows: 3 }), 26], [papillae({ count: 6, of: 8, sides: 3, rows: 2, mound: 0 }), 0]]),
    rooted(new THREE.MeshPhysicalMaterial({ color: look.tuft, roughness: .36, clearcoat: .5, clearcoatRoughness: .22 }), { own: .42, lift: 1.4, sway: .16, time: place.time }),
    tufts, { name: 'papilla-tufts', cell: 20 });
  yield;
  const gritMesh = instanced(root, [[swell(2, { seed: 7.7, lumps: .22 }), 6], [swell(1, { seed: 7.7, lumps: .22, skirt: .2 }), 0]],
    rooted(new THREE.MeshStandardMaterial({ color: look.grit, roughness: .34 }), { own: .35, lift: 1.5 }), grit, { name: 'floor-grit', pad: 0, cell: 28 });
  return { setFraction: f => {
    for (const mesh of [noduleMesh, tuftMesh, gritMesh]) mesh?.setFraction(f);
    // The composition stands on the forms: even the plainest setting keeps most of them.
    for (const mesh of forms) mesh?.setFraction(Math.max(f, .7));
  } };
}

// ---------------------------------------------------------------- wet minutiae

// Each arena's fluid (beaded droplets) and its fine filaments (fibrin, mucus, reticular fibres).
const MINUTIAE = {
  artery: { fluid: 0x5a0d12, strand: 0xe8c0b4 }, junction: { fluid: 0x5a0d12, strand: 0xe8c0b4 },
  heart: { fluid: 0x600e18, strand: 0xf0c8bc }, lungs: { fluid: 0xd8a8b4, strand: 0xfff4f6 },
  stomach: { fluid: 0x9a7a30, strand: 0xf4ecc0 }, intestines: { fluid: 0xa05a50, strand: 0xffe8dc },
  colon: { fluid: 0x5a5020, strand: 0xe8eab8 }, lymph: { fluid: 0x8a88b8, strand: 0xf4f4ff },
  ear: { fluid: 0x7890b8, strand: 0xeef6ff }, brain: { fluid: 0x5a3a88, strand: 0xf0e4ff },
};

// A resting bead: a cap of a sphere, on the same even web as the swellings.
const drop = rings => withRoot(swell(rings, { lumps: 0, skirt: .12, dip: .3 }),
  y => 1 - THREE.MathUtils.smoothstep(y, -.25, .08), y => .35 + .5 * y);

// The small things that read up close under the helmet lamp: beads of fluid clustered on the
// ground (each throws back a hard glint), and hair-fine filaments lying across it in loose loops.
function* minutiae(root, random, place, area, time) {
  const look = MINUTIAE[area] ?? MINUTIAE.artery;
  const drops = [], wetSpots = [];
  for (let cluster = 0; cluster < 520; cluster++) {
    const spot = place.inside(.5);
    if (!spot) continue;
    if (cluster % 3 === 0) wetSpots.push(spot);
    const spread = .4 + random() * 1.6, count = 4 + Math.floor(random() * 14);
    for (let i = 0; i < count; i++) {
      const a = random() * TAU, r = Math.pow(random(), 1.6) * spread;
      const x = spot[0] + Math.cos(a) * r, z = spot[1] + Math.sin(a) * r;
      const radius = .018 + Math.pow(random(), 3) * .085;
      drops.push({ x, y: place.floorHeight(x, z) - radius * .06, z, ry: random() * TAU, sx: radius * (1 + random() * .5), sy: radius * .5, sz: radius, color: tint(random, 1, .3) });
    }
  }
  // Water over tissue: a glass-smooth bead, the floor's colour deepened, all reflection and glint.
  const bead = rooted(new THREE.MeshPhysicalMaterial({ color: look.fluid, roughness: .04, metalness: 0, clearcoat: 1, clearcoatRoughness: .02, ior: 1.36, specularIntensity: 1 }),
    { own: .35, lift: 1.05 });
  bead.userData.noScatter = true;
  yield;
  const dropMesh = instanced(root, morphing([[drop(4), 22], [drop(2), 6], [drop(1), 0]]), bead, drops, { name: 'droplets', pad: 0, cell: 28 });

  yield;
  const parts = [];
  for (let i = 0; i < 400; i++) {
    if (i % 100 === 99) yield;
    const spot = place.inside(.3);
    if (!spot) continue;
    let [x, z] = spot, heading = random() * TAU;
    const length = .6 + random() * 2.4, steps = 7, points = [];
    for (let k = 0; k <= steps; k++) {
      points.push([x, place.floorHeight(x, z) + .012, z]);
      heading += (random() - .5) * 1.1;
      x += Math.cos(heading) * length / steps;
      z += Math.sin(heading) * length / steps;
    }
    if (!points.every(([px, , pz]) => keepClear(px, pz))) continue;
    const radius = .003 + random() * .005, geometry = tube(points, radius, 24, 3);
    geometry.setAttribute('hair', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(radius), 1));
    parts.push({ x: points[0][0], z: points[0][2], geometry });
  }
  const hair = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(look.strand).lerp(new THREE.Color(look.fluid), .35), roughness: .35, clearcoat: .9, clearcoatRoughness: .15,
    transparent: true, opacity: .4, depthWrite: false,
  });
  // A line thinner than a pixel is drawn as a row of dashes that crawl as one walks. From a few
  // metres on these are drawn a pixel wide instead, and that much fainter.
  hair.onBeforeCompile = shader => {
    shader.uniforms.pictureRows = PICTURE_ROWS;
    shader.vertexShader = 'attribute float hair;\nuniform float pictureRows;\nvarying float vHair;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float hairLeast = 2. * distance((modelMatrix * vec4(position, 1.)).xyz, cameraPosition) / (projectionMatrix[1][1] * pictureRows);
      vHair = min(1., hair / hairLeast);
      transformed += normal * max(0., hairLeast - hair);`);
    shader.fragmentShader = 'varying float vHair;\n' + shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vHair;');
  };
  hair.customProgramCacheKey = () => 'floor-hair';
  // Hair-fine, so only the stretches within a few strides are drawn.
  yield;
  const strands = chunkParts(root, parts, near => mergeGeometries(near.map(part => part.geometry)), hair, { cell: 36, far: 24, name: 'filaments' });
  // Tiny bubbles clinging in the fluid along the foot of the walls and around obstacles.
  yield;
  const bubbles = [];
  const bubbleAt = (x, z) => {
    const radius = .008 + Math.pow(random(), 2.5) * .045;
    bubbles.push({ x, y: place.floorHeight(x, z) + radius * .4, z, sx: radius });
  };
  for (let cluster = 0; cluster < 160; cluster++) {
    const [cx, cz] = place.rim(.9, .985);
    for (let i = 0, n = 8 + Math.floor(random() * 22); i < n; i++) bubbleAt(cx + (random() - .5) * 1.4, cz + (random() - .5) * 1.4);
  }
  for (const [ox, oz, radius] of place.obstacles) {
    for (let i = 0, n = Math.round(radius * 30); i < n; i++) {
      const a = random() * TAU, r = radius + .1 + Math.pow(random(), 2) * .6;
      bubbleAt(ox + Math.cos(a) * r, oz + Math.sin(a) * r);
    }
  }
  const bubble = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: .03, clearcoat: 1, clearcoatRoughness: .02,
    transparent: true, opacity: .32, depthWrite: false });
  bubble.userData.noScatter = true;
  const bubbleMesh = instanced(root, [[drop(3), 10], [drop(2), 4], [drop(1), 0]], bubble, bubbles, { name: 'clinging-bubbles', pad: 0, cell: 34 });

  // Rings spreading across the wet patches, as drops from above land in them: small waves, seen
  // only where their slopes catch the light, lying on the floor as it is drawn.
  let ripples = null;
  if (wetSpots.length) {
    const across = 4, around = 30, wave = [], corners = [], index = [];
    for (let i = 0; i <= around; i++) for (let k = 0; k <= across; k++) {
      const a = i / around * TAU;
      corners.push(Math.cos(a), 0, Math.sin(a));
      wave.push(k / across * 2 - 1);
      const at = i * (across + 1) + k;
      if (i < around && k < across) index.push(at, at + 1, at + across + 1, at + 1, at + across + 2, at + across + 1);
    }
    const ring = new THREE.BufferGeometry();
    ring.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
    ring.setAttribute('across', new THREE.Float32BufferAttribute(wave, 1));
    ring.setIndex(index);
    const rings = new THREE.InstancedMesh(ring, leavesCover(new THREE.ShaderMaterial({
      uniforms: { ...SHEET, time, tint: { value: new THREE.Color(look.strand).lerp(new THREE.Color(look.fluid), .3) } },
      vertexShader: SHEET_GLSL + /* glsl */ `
        attribute float across;
        uniform float time;
        varying float vFade, vAcross; varying vec3 vView; varying vec2 vOut;
        void main() {
          vec3 origin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          float seed = fract(sin(dot(origin.xz, vec2(12.9898, 78.233))) * 43758.5453);
          float phase = fract(time * (.22 + seed * .2) + seed * 9.);
          float radius = instanceMatrix[0][0] * mix(.06, 1., sqrt(phase));
          vec3 p = vec3(origin.xz + position.xz * max(0., radius + across * (.045 + .05 * phase)), 0.).xzy;
          p.y = drawnGround(p.xz).a + .012;
          vAcross = across; vOut = position.xz;
          vView = cameraPosition - p;
          // Fading as they spread, and with distance, before they are too thin to draw.
          vFade = (1. - phase) * (1. - phase) * smoothstep(0., .05, phase) * (1. - smoothstep(10., 22., length(vView)));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 tint;
        varying float vFade, vAcross; varying vec3 vView; varying vec2 vOut;
        void main() {
          // One crest between two troughs, dying away at the edges of the band.
          float edge = 1. - vAcross * vAcross;
          float slope = sin(vAcross * 5.2) * edge * .8;
          vec3 normal = normalize(vec3(vOut * slope, 1.).xzy);
          vec3 view = normalize(vView);
          float glint = pow(max(0., dot(reflect(-view, normal), normalize(vec3(.35, 1., .25)))), 18.);
          float rim = pow(1. - clamp(dot(normal, view), 0., 1.), 4.);
          gl_FragColor = vec4(tint, vFade * edge * (glint * .55 + rim * .35 + .05));
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    })), wetSpots.length);
    rings.name = 'ripples';
    wetSpots.forEach(([x, z], i) => {
      const r = .2 + random() * .3;
      rings.setMatrixAt(i, matrix.makeScale(r, 1, r).setPosition(x, place.floorHeight(x, z), z));
    });
    root.add(rings);
    ripples = chunkInstances(rings, { cell: 34, pad: .4, far: 22 });
  }

  // Now and then a drop lets go of the canopy and falls the height of the chamber.
  const scale = roofScale(area);
  const drips = particles(root, time, 80, () => {
    const angle = random() * TAU, r = Math.sqrt(random()) * .85;
    const x = Math.cos(angle) * FLOOR_X * r, z = Math.sin(angle) * FLOOR_Z * r;
    const edge = Math.min(1, Math.hypot(x / 66, z / 92));
    return [x, (18.5 + (1 - edge * edge) * 6.5) * scale - .8, z];
  }, { rise: 1, height: -26, size: .07, speed: .45, style: 'bubble', color: new THREE.Color(look.fluid).lerp(new THREE.Color(0xffffff), .6).getHex(), opacity: .8 });
  return (high, fraction) => {
    drips.visible = high;
    bubbleMesh?.setFraction(high ? fraction : .3);
    if (ripples) ripples.visible = high;
    dropMesh?.setFraction(high ? fraction : .35);
    if (strands) strands.visible = high;
  };
}

// Creeping cells, crawling slow loops over the ground with their membranes rippling.
const CRAWLERS = {
  artery: 0xc89a90, junction: 0xc89a90, heart: 0xcc9c94, lungs: 0xe4c0ca, stomach: 0xc8ac70, intestines: 0xe0b4a4,
  colon: 0xb8b478, lymph: 0xe8ecff, ear: 0xe4f0ff, brain: 0xe8dcff,
};

function crawlers(root, random, place, area, time) {
  const items = [];
  for (let i = 0; i < 180; i++) {
    const spot = place.inside(1);
    if (!spot) continue;
    const s = .07 + random() * .13;
    items.push({ x: spot[0], y: place.floorHeight(...spot) + s * .45, z: spot[1], ry: random() * TAU, sx: s, sy: s * .55, color: tint(random, 1, .2) });
  }
  const material = bioMaterial('leukocyte', [1, 1], { color: CRAWLERS[area] ?? 0xf0e4e0, roughness: .25, clearcoat: .9, clearcoatRoughness: .1 });
  material.onBeforeCompile = shader => {
    shader.uniforms.crawlTime = time;
    Object.assign(shader.uniforms, SHEET);
    shader.vertexShader = SHEET_GLSL + 'uniform float crawlTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 crawlOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float crawlSeed = fract(sin(dot(crawlOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float crawlPhase = crawlTime * (.05 + crawlSeed * .06) + crawlSeed * 6.283;
        // A slow wandering loop (in metres, carried back into the instance's own space).
        vec3 crawlWorld = vec3(cos(crawlPhase) * .7 + sin(crawlPhase * 2.3) * .2, 0.0, sin(crawlPhase * 1.3) * .7);
        // The membrane ripples, pushing out a pseudopod toward where it is heading.
        float ripple = sin(dot(position, vec3(5.1, 3.7, 4.3)) + crawlTime * 2.2 + crawlSeed * 20.) * .1;
        vec3 heading = normalize(vec3(-sin(crawlPhase), 0.0, cos(crawlPhase * 1.3)) + 1e-4);
        vec3 localHeading = normalize(inverse(mat3(instanceMatrix)) * heading);
        transformed *= 1.0 + ripple + .28 * max(0.0, dot(normalize(position), localHeading)) * (.6 + .4 * sin(crawlTime * .9 + crawlSeed * 9.));
        // Keeping to the ground as it goes, and shaded underneath where it presses on it.
        if (sheetOn > .5) crawlWorld.y = drawnGround(crawlOrigin.xz + crawlWorld.xz).a - drawnGround(crawlOrigin.xz).a;
        transformed += inverse(mat3(instanceMatrix)) * crawlWorld;
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb *= mix(vec3(.42, .26, .28), vec3(1.), smoothstep(-.9, .15, position.y));
        #endif
      #endif`);
  };
  material.customProgramCacheKey = () => 'crawler';
  // The loop moves up to 1.15 m and the membrane stretches by another
  // tenth. Include both in the patch bounds so a moving cell never pops out.
  return instanced(root, [[lumpySphere(1, .2, 83), 56], [lumpySphere(.25, .2, 83), 20], [lumpySphere(-.25, .2, 83), 0]], material, items,
    { name: 'crawlers', cell: 36, pad: 1.3 });
}

// Activated platelets: small discs that have thrown out arms and spread on the tissue, gathered at
// clots and walls.
function platelets(root, random, place) {
  const items = [];
  const add = (x, z) => {
    const s = .05 + random() * .07;
    items.push({ ...seat(place, x, z, s), ry: random() * TAU, sx: s, sy: s * (.7 + random() * .6), color: tint(random, 1, .25) });
  };
  for (const [ox, oz, radius] of place.obstacles) {
    for (let i = 0, n = Math.round(radius * 14); i < n; i++) {
      const a = random() * TAU, r = radius + .2 + random() * 1.4;
      add(ox + Math.cos(a) * r, oz + Math.sin(a) * r);
    }
  }
  for (let i = 0; i < 600; i++) add(...place.rim(.86, .97));
  for (let i = 0; i < 500; i++) {
    const spot = place.inside(.2);
    if (spot) add(...spot);
  }
  const material = rooted(new THREE.MeshPhysicalMaterial({ color: 0xd0907c, roughness: .4, clearcoat: .5 }), { own: .5, lift: 1.7 });
  return instanced(root, [[spreadPlatelet(4), 12], [spreadPlatelet(2, { bend: 1 }), 5], [spreadPlatelet(1, { arms: 5, bend: 1 }), 0]], material, items, { name: 'activated-platelets', cell: 30, pad: 0 });
}

// Pollen breathed in: spiked grains resting where the air let them fall.
function pollen(root, random, place) {
  const base = new THREE.IcosahedronGeometry(1, 2);
  const parts = [base];
  const coarse = [new THREE.IcosahedronGeometry(1, 1)];
  const p = base.attributes.position, seen = new Set();
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(2)).join();
    if (seen.has(key) || seen.size > 40) continue;
    seen.add(key);
    const dir = new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)).normalize();
    const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const spike = sides => new THREE.ConeGeometry(.12, .45, sides, 1, sides === 3)
      .translate(0, 1.15, 0).applyQuaternion(rotation);
    parts.push(spike(4));
    if (seen.size % 2) coarse.push(spike(3));
  }
  const geometry = [[mergeGeometries(parts), 18], [mergeGeometries(coarse), 8], [new THREE.IcosahedronGeometry(1.15, 1), 0]];
  const items = [];
  for (let cluster = 0; cluster < 170; cluster++) {
    const spot = place.inside(.3);
    if (!spot) continue;
    for (let i = 0, n = 2 + Math.floor(random() * 7); i < n; i++) {
      const x = spot[0] + (random() - .5) * 1.6, z = spot[1] + (random() - .5) * 1.6, s = .04 + random() * .06;
      items.push({ x, y: place.floorHeight(x, z) + s * .8, z, rx: random() * TAU, ry: random() * TAU, sx: s, color: tint(random, 1, .3) });
    }
  }
  const material = new THREE.MeshPhysicalMaterial({ color: 0xf0c860, roughness: .55, sheen: .6, sheenColor: 0xfff0b0, emissive: 0x3a2400, emissiveIntensity: .35 });
  return instanced(root, geometry, material, items, { name: 'pollen', cell: 30 });
}

// Rod bacteria growing in colonies on the floor, lying every which way.
function rodColonies(root, random, place) {
  const rod = (cap, sides) => new THREE.CapsuleGeometry(.3, 1.2, cap, sides).rotateZ(Math.PI / 2);
  const items = [];
  for (let colony = 0; colony < 230; colony++) {
    const spot = place.inside(.2);
    if (!spot) continue;
    const spread = .3 + random() * .9;
    for (let i = 0, n = 8 + Math.floor(random() * 26); i < n; i++) {
      const a = random() * TAU, r = Math.sqrt(random()) * spread;
      const x = spot[0] + Math.cos(a) * r, z = spot[1] + Math.sin(a) * r, s = .03 + random() * .03;
      items.push({ x, y: place.floorHeight(x, z) + s * .3, z, ry: random() * TAU, rz: (random() - .5) * .3, sx: s, color: tint(random, 1, .35) });
    }
  }
  const material = new THREE.MeshPhysicalMaterial({ color: 0xb8c070, roughness: .3, clearcoat: .9, clearcoatRoughness: .15, emissive: 0x161a04, emissiveIntensity: .4 });
  return instanced(root, [[rod(4, 8), 18], [rod(2, 6), 6], [rod(1, 4), 0]], material, items, { name: 'rod-colonies', cell: 30 });
}

// Floor clusters: `clusters` spots, each scattering up to `per` pieces of size `size` [min, max].
function clustered(random, place, { clusters, per, spread, size, lift = .3, tilt = false }) {
  const items = [];
  for (let c = 0; c < clusters; c++) {
    const spot = place.inside(.3);
    if (!spot) continue;
    const reach = spread * (.4 + random() * .6);
    for (let i = 0, n = 2 + Math.floor(random() * per); i < n; i++) {
      const a = random() * TAU, r = Math.sqrt(random()) * reach;
      const x = spot[0] + Math.cos(a) * r, z = spot[1] + Math.sin(a) * r;
      const sx = size[0] + Math.pow(random(), 2) * (size[1] - size[0]);
      items.push({ x, y: place.floorHeight(x, z) + sx * lift, z, ry: random() * TAU, rx: tilt ? random() * TAU : 0, rz: tilt ? random() * TAU : 0,
        sx, color: tint(random, 1, .3) });
    }
  }
  return items;
}

// Stomach: half-digested starch granules (ringed ovoids) and shreds of plant fibre.
function digesta(root, random, place) {
  const granule = new THREE.SphereGeometry(1, 10, 7).scale(1, .7, .8);
  const coarseGranule = new THREE.SphereGeometry(1, 7, 5).scale(1, .7, .8);
  const ringed = new THREE.MeshPhysicalMaterial({ color: 0xf2e6c4, roughness: .5, clearcoat: .6, sheen: .5, sheenColor: 0xfff8e0 });
  ringed.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vGranule;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vGranule = position;');
    // Growth rings around the hilum, as starch shows under a microscope.
    shader.fragmentShader = 'varying vec3 vGranule;\n' + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      diffuseColor.rgb *= .82 + .18 * sin(length(vGranule - vec3(.35, .2, 0.)) * 26.);`);
  };
  ringed.customProgramCacheKey = () => 'starch';
  const granules = instanced(root, granule, ringed, clustered(random, place, { clusters: 220, per: 10, spread: 1.4, size: [.04, .14], lift: .5 }), { name: 'starch', cell: 30, lod: coarseGranule });
  const shred = new THREE.CylinderGeometry(.18, .12, 4, 5, 1);
  shred.rotateZ(Math.PI / 2);
  const fibre = new THREE.MeshPhysicalMaterial({ color: 0x9a8a3a, roughness: .6, clearcoat: .5 });
  const shreds = instanced(root, shred, fibre, clustered(random, place, { clusters: 130, per: 6, spread: 1.6, size: [.05, .12], lift: .15 }), { name: 'fibre-shreds', cell: 32 });
  return { setFraction: f => { granules?.setFraction(f); shreds?.setFraction(f); } };
}

// Small intestine: emulsified fat, golden droplets in clusters, glossy as oil.
function fatDroplets(root, random, place) {
  const material = new THREE.MeshPhysicalMaterial({ color: 0xf0c048, roughness: .05, clearcoat: 1, clearcoatRoughness: .03, ior: 1.47,
    emissive: 0x3a2000, emissiveIntensity: .3 });
  material.userData.noScatter = true;
  const droplet = (around, up) => ball(new THREE.SphereGeometry(1, around, up));
  return instanced(root, morphing([[droplet(20, 12), 34], [droplet(10, 6), 11], [droplet(5, 3), 0]]), material,
    clustered(random, place, { clusters: 240, per: 16, spread: 1.2, size: [.03, .16], lift: .75 }), { name: 'fat-droplets', cell: 30 });
}

// Lymph node: what is left of cells that died on schedule, blebbed into knots of small spheres.
function apoptoticBodies(root, random, place) {
  const bodies = (around, up) => {
    const parts = [];
    for (let k = 0; k < 7; k++) {
      const bleb = new THREE.SphereGeometry(.45 + Math.sin(k * 3.7) * .15, around, up);
      const middle = new THREE.Vector3(Math.cos(k * 2.4) * .55, .2 + Math.sin(k * 1.9) * .25, Math.sin(k * 2.4) * .55);
      parts.push(ball(bleb.translate(middle.x, middle.y, middle.z), middle));
    }
    parts.push(ball(new THREE.SphereGeometry(.6, around + 1, up + 1)));
    return joined(parts);
  };
  const material = bioMaterial('leukocyte', [1, 1], { color: 0xd4d0f0, roughness: .3, clearcoat: .8, emissive: 0x141838, emissiveIntensity: .4 });
  return instanced(root, morphing([[bodies(12, 8), 20], [bodies(6, 4), 8], [bodies(5, 3), 0]]), material,
    clustered(random, place, { clusters: 150, per: 5, spread: 1.6, size: [.08, .2], lift: .3 }), { name: 'apoptotic-bodies', cell: 24 });
}

// Inner ear: grit of calcite crystal, glinting rhombs scattered under the tectorial arches.
function crystalGrit(root, random, place) {
  const rhomb = new THREE.OctahedronGeometry(1, 0);
  rhomb.scale(.6, 1.2, .6);
  const material = new THREE.MeshPhysicalMaterial({ color: 0xeaf4ff, roughness: .08, clearcoat: 1, clearcoatRoughness: .04, ior: 1.66,
    emissive: 0x10223a, emissiveIntensity: .4 });
  material.userData.noScatter = true;
  return instanced(root, rhomb, material,
    clustered(random, place, { clusters: 260, per: 14, spread: 1.3, size: [.02, .07], lift: .4, tilt: true }), { name: 'crystal-grit', cell: 32 });
}

// Brain: spilled synaptic vesicles, tiny beads that hold a faint glow of their own.
function vesicles(root, random, place) {
  const material = new THREE.MeshStandardMaterial({ color: 0xc8b0ff, roughness: .3, emissive: 0x8a5aff, emissiveIntensity: 1.1 });
  return instanced(root, new THREE.SphereGeometry(1, 8, 6), material,
    clustered(random, place, { clusters: 220, per: 22, spread: .9, size: [.015, .045], lift: .6 }), { name: 'vesicles', cell: 24, lod: new THREE.SphereGeometry(1, 5, 3) });
}

const FLAVOUR = {
  artery: platelets, junction: platelets, heart: platelets, lungs: pollen, colon: rodColonies,
  stomach: digesta, intestines: fatDroplets, lymph: apoptoticBodies, ear: crystalGrit, brain: vesicles,
};

const DETAILS = { artery: bloodstream, junction: bloodstream, lungs, stomach, ear, lymph, brain, intestines, colon };

// Adds an arena's dressing to `root`, in pieces (background-work.mjs). Returns a setQuality(high, fraction) function.
export function* levelDetailSteps(area, root, { time, nodes = [], obstacles = [], keepOff = [], floorHeight = () => 0 }) {
  if (!DECALS[area]) return () => {};
  const group = new THREE.Group();
  group.name = 'level-details-' + area;
  root.add(group);
  // The dressing draws from its own seed: a piece more or less here must not move the props.
  const random = seeded([...area].reduce((sum, char) => sum * 41 + char.charCodeAt(0), 13) >>> 0);
  const place = { ...placement(random, nodes, obstacles, floorHeight, keepOff), time, layout: floorLayout(area, { nodes, obstacles, keepOff }) };
  keepClear = (x, z) => place.clear(x, z, -.5);
  const quality = DETAILS[area]?.(group, random, place, time);
  yield;
  groundDecals(group, random, place, area);
  yield;
  const debris = edgeDebris(group, random, place, area);
  yield;
  const small = yield* minutiae(group, random, place, area, time);
  yield;
  const creeping = crawlers(group, random, place, area, time);
  yield;
  const flavour = FLAVOUR[area]?.(group, random, place);
  yield;
  const cover = yield* groundCover(group, random, place, area);
  yield;
  keepClear = () => true;
  group.traverse(piece => { if (piece.material?.userData.rooted) piece.renderOrder = ROOTED_ORDER; });
  return (high, fraction = 1) => {
    if (typeof quality === 'function') quality(high);
    small(high, fraction);
    if (creeping) {
      creeping.visible = high;
      creeping.setFraction(fraction);
    }
    flavour?.setFraction(high ? fraction : .4);
    cover.setFraction(high ? fraction : .35);
    debris?.setFraction(high ? fraction : .5);
  };
}
