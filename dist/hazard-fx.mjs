// The organ hazards as real effects: the lungs' exhale is a gale of wind streaks and haze, the
// stomach's acid is a rising pool of glowing liquid that fills the low ground first, the gut's
// contractions are fleshy pressure waves that sweep the arena, the lymph node's macrophage zone
// is a wobbling digestive membrane, the inner ear's resonance draws cymatic patterns in the
// floor dust, and the brain's overload crackles with lightning. Every hazard reads its zone
// (centre, size, phase) from the simulation's organ state and draws a warning look first.
//
// Almost everything animates on the GPU from a time uniform: particle fields are instanced
// quads posed in the vertex shader, and the floor surfaces read the height of the floor as it is
// drawn (ground-sheet.mjs), so moving zones cost no per-frame geometry updates and lie on the
// ground without a gap or a hole. Only the brain's lightning is rebuilt on the CPU, a few times a
// second.
import * as THREE from './vendor/three.module.js';
import { SHEET, SHEET_FLOOR, SHEET_GLSL } from './ground-sheet.mjs';
import { ORGAN_MISSIONS } from './organs.mjs';
import { edgeDistance, pieceTop, terrainFor } from './terrain.mjs';
import { leavesCover } from './post-fx.mjs';

const TAU = Math.PI * 2;

// Shared GLSL: hashing, value noise, fbm, a cellular (Voronoi) field, and the arena floor height
// (the same formula as arena-scene.mjs floorHeight).
const COMMON = /* glsl */ `
  float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
    return mix(mix(hash12(i), hash12(i + vec2(1., 0.)), u.x), mix(hash12(i + vec2(0., 1.)), hash12(i + vec2(1., 1.)), u.x), u.y);
  }
  // The same noise with its slope: x is the value, yz how it changes across x and y.
  vec3 noised(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f), du = 6. * f * (1. - f);
    float a = hash12(i), b = hash12(i + vec2(1., 0.)), c = hash12(i + vec2(0., 1.)), d = hash12(i + vec2(1., 1.));
    float k = a - b - c + d;
    return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx));
  }
  float fbm(vec2 p) {
    float v = 0., a = .5;
    for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= .5; }
    return v;
  }
  // x: distance to the nearest cell point, y: gap to the second (0 on cell walls), z: cell id.
  vec3 cells(vec2 p, float t) {
    vec2 n = floor(p), f = fract(p);
    float f1 = 8., f2 = 8., id = 0.;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = vec2(hash12(n + g), hash12(n + g + 19.7));
      o = .5 + .45 * sin(t + TAU_ * o);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < f1) { f2 = f1; f1 = d; id = hash12(n + g + 3.1); } else if (d < f2) f2 = d;
    }
    return vec3(sqrt(f1), sqrt(f2) - sqrt(f1), id);
  }
  float floorH(vec2 p) {
    return .115 * sin(p.x * .67 + p.y * .16) * cos(p.y * .46) + .075 * cos(p.y * .98 - p.x * .24) + .035 * sin(p.x * 2.8 + p.y * 1.7);
  }
  ${SHEET_GLSL}
  // The floor as drawn, raised ground included; the formula alone will do for drifting particles.
  float groundH(vec2 p) { return sheetOn > .5 ? drawnGround(p).a : floorH(p); }
`.replaceAll('TAU_', '6.2831853');

const HEADER = /* glsl */ `
  uniform float time, live, warn, level, swirl, crestHeight, travel;
  uniform vec2 center, halfSize;
  uniform vec3 tint, accent;
  ${COMMON}
`;
const FINISH = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

function sharedUniforms(tint, accent) {
  return {
    time: { value: 0 }, live: { value: 0 }, warn: { value: 0 }, level: { value: 1 }, swirl: { value: 0 }, crestHeight: { value: 0 }, travel: { value: 1 },
    center: { value: new THREE.Vector2() }, halfSize: { value: new THREE.Vector2(1, 1) },
    tint: { value: new THREE.Color(tint) }, accent: { value: new THREE.Color(accent) },
  };
}

function material(uniforms, vertexShader, fragmentShader, { additive = false, side = THREE.DoubleSide, extra = {} } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { ...uniforms, ...SHEET, ...extra }, vertexShader: HEADER + vertexShader, fragmentShader: HEADER + fragmentShader + '',
    transparent: true, depthWrite: false, side,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

function addTo(root, geometry, mat, order = 2) {
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = order;
  root.add(mesh);
  return mesh;
}

// A floor-hugging surface over the zone (local -1..1 on both axes, `reach` times the zone).
// reach: how far past the zone the floor effect extends, either one factor or [across x, across z].
// `chamber`: a zone as wide as the arena is drawn on the arena's own floor mesh, corner for
// corner, since no grid of its own could be fine enough to stay above it.
function zoneFloor(root, uniforms, fragmentBody, { reach = 1, lift = .035, additive = false, segments = 64, order = 2, chamber = false, declare = '', extra = {} } = {}) {
  const [reachX, reachZ] = Array.isArray(reach) ? reach : [reach, reach];
  const [columns, rows] = Array.isArray(segments) ? segments : [segments, segments];
  const geometry = new THREE.PlaneGeometry(2 * reachX, 2 * reachZ, columns, rows);
  geometry.rotateX(-Math.PI / 2);
  const vertex = /* glsl */ `
    varying vec2 vLocal, vWorld; varying float vGround;
    void main() {
      ${chamber ? 'vec2 w = position.xz; vLocal = (w - center) / halfSize; vGround = position.y;'
    : 'vLocal = position.xz; vec2 w = center + position.xz * halfSize; vGround = groundH(w);'}
      vWorld = w;
      gl_Position = projectionMatrix * viewMatrix * vec4(w.x, vGround + ${lift.toFixed(3)}, w.y, 1.);
    }
  `;
  const fragment = /* glsl */ `
    ${declare}
    varying vec2 vLocal, vWorld; varying float vGround;
    void main() {
      vec3 col = vec3(0.); float alpha = 0.;
      ${fragmentBody}
      gl_FragColor = vec4(col, alpha);
      ${FINISH}
    }
  `;
  const mat = material(uniforms, vertex, fragment, { additive, extra });
  Object.assign(leavesCover(mat), { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const mesh = addTo(root, geometry, mat, order);
  if (chamber) root.userData.chamber = [...root.userData.chamber ?? [], mesh];
  return mesh;
}

// Instanced quads posed in the vertex shader. The body sets P (world position), and either a
// streak (direction D, length L) or a billboard (L = 0), plus width W, alpha A and colour C.
function quadField(root, uniforms, count, vertexBody, { additive = true, fragmentBody = null, order = 3 } = {}) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = count;
  const vertex = /* glsl */ `
    attribute vec4 seed;
    varying vec2 vUv; varying float vAlpha, vStreak; varying vec3 vColor; varying vec4 vSeed;
    void main() {
      vec3 P = vec3(0.); vec3 D = vec3(0., 0., 1.); float L = 0., W = .1, A = 1.; vec3 C = tint;
      ${vertexBody}
      // Particles right in front of the lens would smear across the screen.
      A *= smoothstep(1.2, 3.5, distance(P, cameraPosition));
      vUv = position.xy; vAlpha = A; vColor = C; vSeed = seed; vStreak = L > 0. ? 1. : 0.;
      vec3 world;
      if (L > 0.) {
        vec3 view = normalize(cameraPosition - P);
        vec3 side = normalize(cross(D, view) + vec3(1e-5));
        world = P - D * L * (1. - position.x) + side * W * (position.y - .5);
      } else {
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        world = P + (right * (position.x - .5) + up * (position.y - .5)) * W;
      }
      gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
    }
  `;
  const fragment = /* glsl */ `
    varying vec2 vUv; varying float vAlpha, vStreak; varying vec3 vColor; varying vec4 vSeed;
    void main() {
      float shape;
      if (vStreak > .5) shape = smoothstep(0., .25, vUv.x) * (1. - smoothstep(.82, 1., vUv.x)) * (1. - abs(vUv.y - .5) * 2.);
      else shape = pow(max(0., 1. - length(vUv - .5) * 2.), 1.6);
      vec3 col = vColor; float alpha = shape * vAlpha;
      ${fragmentBody ?? ''}
      if (alpha < .003) discard;
      gl_FragColor = vec4(col, alpha);
      ${FINISH}
    }
  `;
  const mesh = addTo(root, geometry, material(uniforms, vertex, fragment, { additive }), order);
  return mesh;
}

// A vertical band around the zone boundary (circle or rectangle), `height` metres tall.
function boundaryWall(root, uniforms, circle, height, fragmentBody, { additive = true, segments = 128, wobble = '0.', scale = '(1. + bend)', declare = '', extra = {} } = {}) {
  const positions = [];
  const index = [];
  const point = t => {
    if (circle) return [Math.cos(t * TAU), Math.sin(t * TAU)];
    const s = (t * 4) % 4, f = s % 1;
    return s < 1 ? [-1 + 2 * f, -1] : s < 2 ? [1, -1 + 2 * f] : s < 3 ? [1 - 2 * f, 1] : [-1, 1 - 2 * f];
  };
  for (let i = 0; i <= segments; i++) {
    const [x, z] = point(i / segments);
    positions.push(x, 0, z, x, 1, z);
    if (i < segments) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  const vertex = /* glsl */ `
    ${declare}
    varying vec2 vLocal, vWorld; varying float vV, vAngle;
    void main() {
      vLocal = position.xz; vV = position.y; vAngle = atan(position.z, position.x);
      float bend = ${wobble};
      vec2 w = center + position.xz * halfSize * ${scale};
      vWorld = w;
      gl_Position = projectionMatrix * viewMatrix * vec4(w.x, floorH(w) - .05 + position.y * ${height.toFixed(2)}, w.y, 1.);
    }
  `;
  const fragment = /* glsl */ `
    ${declare}
    varying vec2 vLocal, vWorld; varying float vV, vAngle;
    void main() {
      vec3 col = tint; float alpha = 0.;
      ${fragmentBody}
      ${circle ? /* glsl */ `// Seen edge on, at its left and right, a round wall ends in a hard line: it thins out there.
      alpha *= smoothstep(.05, .85, abs(dot(normalize(vLocal), normalize(cameraPosition.xz - vWorld))));` : /* glsl */ `// A straight one would end in a hard line at each corner of the zone: it thins out toward them.
      vec2 toCorner = (1. - abs(vLocal)) * halfSize;
      alpha *= smoothstep(0., 4., max(toCorner.x, toCorner.y));`}
      gl_FragColor = vec4(col, alpha);
      ${FINISH}
    }
  `;
  return addTo(root, geometry, material(uniforms, vertex, fragment, { additive, extra }), 3);
}

// The wave of a contraction: a long roll of muscle lying across the zone (`along` is the axis it
// lies on) and travelling over it. Its back climbs slowly, its lip leans over its own front, and
// it swells and slackens along its length. vRoll: x how far over the roll from tail (-1) to toe
// (1), y metres along it, z height (0..1).
function pressureCrest(root, uniforms, along, fragmentBody) {
  const geometry = new THREE.PlaneGeometry(2, 2, 168, 30);
  const place = along === 'x' ? 'vec2(l.x * halfSize.x, forward * halfSize.y)' : 'vec2(forward * halfSize.x, l.x * halfSize.y)';
  const vertex = /* glsl */ `
    varying vec3 vRoll, vNormal, vWorld3;
    vec3 roll(vec2 l, out float height) {
      float metres = l.x * ${along === 'x' ? 'halfSize.x' : 'halfSize.y'};
      float swellings = vnoise(vec2(metres * .3, time * .5)) * .6 + vnoise(vec2(metres * .12 + 7., time * .3)) * .4;
      height = smoothstep(-1., .22, l.y) * (1. - smoothstep(.3, .88, l.y)) * (1. - smoothstep(.9, 1., abs(l.x))) * (.66 + .34 * smoothstep(.2, .75, swellings));
      float forward = travel * (l.y * .84 + .4 * height * height + .05 * height * sin(time * 2.2 + metres * .5));
      vec2 w = ${place};
      return vec3(center.x + w.x, height * crestHeight, center.y + w.y);
    }
    void main() {
      vec2 l = position.xy;
      float height, unused;
      vec3 here = roll(l, height);
      vec3 beside = roll(l + vec2(.004, 0.), unused) - here, over = roll(l + vec2(0., .03), unused) - here;
      // (Which way round the two lie depends on the axis the roll lies along and the way it travels.)
      vNormal = normalize(cross(over, beside)) * ${along === 'x' ? 'travel' : '-travel'};
      if (vNormal.y < 0. && height < .2) vNormal = -vNormal;
      vRoll = vec3(l.y, l.x * ${along === 'x' ? 'halfSize.x' : 'halfSize.y'}, height);
      here.y += groundH(here.xz) - .03;
      vWorld3 = here;
      gl_Position = projectionMatrix * viewMatrix * vec4(here, 1.);
    }
  `;
  const fragment = /* glsl */ `
    varying vec3 vRoll, vNormal, vWorld3;
    void main() {
      vec3 col = tint; float alpha = 0.;
      vec3 view = normalize(cameraPosition - vWorld3);
      ${fragmentBody}
      gl_FragColor = vec4(col, alpha);
      ${FINISH}
    }
  `;
  // It writes depth: a roll that leans over itself must hide its own far side.
  const mat = leavesCover(material(uniforms, vertex, fragment));
  mat.depthWrite = true;
  return addTo(root, geometry, mat, 1);
}

// ---------------------------------------------------------------------------------------------
// The hazards

function exhale(root, u) {
  // Floor: wind-combed streaks racing along the airway, and chevrons on both edges pointing the
  // way the air will throw you.
  zoneFloor(root, u, /* glsl */ `
    float edge = abs(vLocal.x);
    float inside = 1. - smoothstep(.94, 1., edge);
    float speed = mix(-.6, 5.5, live);
    float streak = fbm(vec2(vWorld.x * .9, vWorld.y * .07 - time * speed * .35));
    streak = smoothstep(.45, .85, streak) * (.35 + .65 * fbm(vec2(vWorld.x * 3., vWorld.y * .2 - time * speed)));
    float lane = mod(vWorld.y * .22 - abs(vLocal.x) * halfSize.x * .22 - time * mix(.4, 1.6, live), 1.);
    float chevron = smoothstep(.0, .06, lane) * (1. - smoothstep(.12, .22, lane)) * smoothstep(.74, .9, edge) * inside;
    float rim = smoothstep(.9, .97, edge) * inside;
    float pulse = .6 + .4 * sin(time * 6.);
    // Kept soft: over the airway's pale floor, additive chevrons and a bright rim read as a white dashed line.
    col = tint * (streak + chevron * .8 + rim * .5);
    alpha = inside * (streak * .28 * live + chevron * (.22 * warn * pulse + .16 * live) + rim * (.08 + .2 * warn * pulse) * max(warn, live));
  `, { additive: true, segments: [24, 128] });
  // Wind streaks: long thin ribbons flying down the corridor at different heights.
  // Before the exhale only a few faint streaks stir; the gale itself stays strong.
  quadField(root, u, 220, /* glsl */ `
    float speed = mix(-2.2, 24., live) * (.7 + seed.y * .6);
    float span = halfSize.y * 2.;
    float t = fract(seed.z + time * speed / span);
    vec2 lane = vec2(seed.x * 2. - 1., t * 2. - 1.);
    float h = .25 + pow(seed.w, 1.6) * 8.;
    P = vec3(center.x + lane.x * halfSize.x * .95 + sin(time * 1.7 + seed.w * 30.) * .4, 0., center.y + lane.y * halfSize.y);
    P.y = floorH(P.xz) + h + sin(time * 2.3 + seed.x * 20.) * .3;
    D = normalize(vec3(sin(time + seed.w * 9.) * .05, .02, sign(speed)));
    L = mix(.6, 4.5, live) * (.5 + seed.y);
    W = .035 + seed.w * .04;
    A = (live * .24 + warn * .04) * smoothstep(0., .08, t) * (1. - smoothstep(.9, 1., t)) * (1. - smoothstep(.85, 1., abs(lane.x)));
    // The air's own colour (a whitened streak bloomed into a hard white line).
    C = tint;
  `);
  // Haze gusts: large soft puffs drifting with the air, giving it body.
  quadField(root, u, 48, /* glsl */ `
    float speed = mix(-1., 11., live) * (.8 + seed.y * .4);
    float t = fract(seed.z + time * speed / (halfSize.y * 2.));
    P = vec3(center.x + (seed.x * 2. - 1.) * halfSize.x * .8, 0., center.y + (t * 2. - 1.) * halfSize.y);
    P.y = floorH(P.xz) + 1. + seed.w * 5.;
    W = 4. + seed.y * 5.;
    A = .11 * max(live, warn * .5) * smoothstep(0., .15, t) * (1. - smoothstep(.8, 1., t));
    C = mix(tint, vec3(1.), .08);
  `, { additive: false, fragmentBody: /* glsl */ `
    float n = fbm(vUv * 3. + vSeed.xy * 10. + time * .2);
    alpha *= smoothstep(.3, .75, n) * 1.6;
  ` });
  // Motes of mucus and dust tumbling through the gale.
  quadField(root, u, 220, /* glsl */ `
    float speed = mix(-1.4, 13., live) * (.6 + seed.y * .8);
    float t = fract(seed.z + time * speed / (halfSize.y * 2.));
    P = vec3(center.x + (seed.x * 2. - 1.) * halfSize.x, 0., center.y + (t * 2. - 1.) * halfSize.y);
    P.y = floorH(P.xz) + .2 + seed.w * 6. + sin(time * 4. + seed.x * 40.) * .35 * live;
    W = .07 + seed.y * .12;
    A = (live * .8 + warn * .45) * smoothstep(0., .05, t) * (1. - smoothstep(.93, 1., t));
    C = mix(tint, vec3(1., .96, .9), seed.x * .15);
  `);
  return { light: [0xcfe6ff, 0], height: 5 };
}

// How far each point of the stomach's floor is from the nearest thing standing in the acid (its
// islands and obstacles), out to ISLAND_REACH metres: one small texture, read with the depth of
// the liquid to draw its shoreline.
const ISLAND_REACH = 3, ISLAND_HALF = [70, 96];
function islandMap() {
  const [columns, rows] = [256, 352], data = new Uint8Array(columns * rows).fill(255);
  const discs = [...terrainFor('stomach').filter(piece => piece.kind === 'shelf').map(({ x, z, radius }) => [x, z, radius + .2]),
    ...ORGAN_MISSIONS.stomach.obstacles];
  const cellX = 2 * ISLAND_HALF[0] / columns, cellZ = 2 * ISLAND_HALF[1] / rows;
  for (const [x, z, radius] of discs) {
    const reach = radius + ISLAND_REACH;
    for (let j = Math.max(0, Math.floor((z - reach + ISLAND_HALF[1]) / cellZ)); j < rows && (j + .5) * cellZ - ISLAND_HALF[1] < z + reach; j++) {
      for (let i = Math.max(0, Math.floor((x - reach + ISLAND_HALF[0]) / cellX)); i < columns && (i + .5) * cellX - ISLAND_HALF[0] < x + reach; i++) {
        const away = Math.hypot((i + .5) * cellX - ISLAND_HALF[0] - x, (j + .5) * cellZ - ISLAND_HALF[1] - z) - radius;
        data[j * columns + i] = Math.min(data[j * columns + i], Math.max(0, away / ISLAND_REACH * 255));
      }
    }
  }
  const map = new THREE.DataTexture(data, columns, rows, THREE.RedFormat);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}
const ISLANDS = /* glsl */ `
  uniform sampler2D islands;
  float offIsland(vec2 p) { return textureLod(islands, p / vec2(${ISLAND_HALF.map(v => (2 * v).toFixed(1)).join(', ')}) + .5, 0.).r * ${ISLAND_REACH.toFixed(1)}; }
`;

function acid(root, u) {
  const extra = { islands: { value: islandMap() } };
  // The pool: a flat liquid level that floods the lowest ground first. It is clear in the
  // shallows and thick and glowing where it is deep, it laps up the floor and round the islands
  // under a lip of froth, and it is worked per pixel against the floor as drawn, so the waterline
  // follows every fold.
  const pool = new THREE.PlaneGeometry(2, 2, 64, 64);
  pool.rotateX(-Math.PI / 2);
  const surface = material(u, /* glsl */ `
    varying vec2 vLocal; varying vec3 vWorld3;
    void main() {
      vLocal = position.xz;
      vec2 w = center + position.xz * halfSize;
      vWorld3 = vec3(w.x, level, w.y);
      gl_Position = projectionMatrix * viewMatrix * vec4(vWorld3, 1.);
    }
  `, ISLANDS + /* glsl */ `
    varying vec2 vLocal; varying vec3 vWorld3;
    void main() {
      vec2 at = vWorld3.xz;
      float r = length(vLocal);
      float inside = 1. - smoothstep(.95, 1., r);
      if (inside <= 0.) discard;
      // Draining swirls the acid into the drain.
      vec2 rel = at - center;
      float ang = swirl * (2.5 / (.6 + length(rel) * .25)) * time * .6;
      vec2 sw = center + mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * rel;
      vec3 toEye = cameraPosition - vWorld3;
      float range = length(toEye);
      vec3 view = toEye / range;
      // Slow swells, a cross-chop bent by them, and a fine shiver that fades with distance.
      vec3 swell = noised(sw * .42 + vec2(time * .16, -time * .1));
      vec3 chop = noised(sw * 1.25 + swell.yz * .35 + vec2(-time * .22, time * .3));
      float close = (1. - smoothstep(6., 26., range));
      vec3 shiver = noised(sw * 4.6 + chop.yz * .3 + time * vec2(.5, -.4));
      // The level breathes, so the waterline creeps up the floor and slides back.
      float lap = .018 * sin(time * 1.5 + swell.x * 9.) + (chop.x - .5) * .03;
      float depth = vWorld3.y + lap - groundH(at);
      if (depth <= 0.) discard;
      float off = offIsland(at);
      // Rings running out from whatever stands in it.
      float ring = sin(off * 8. - time * 2.6 + swell.x * 4.) * exp(-off * 1.1);
      vec2 slope = swell.yz * .5 + chop.yz * .5 + shiver.yz * .22 * close + ring * .35;
      vec3 normal = normalize(vec3(-slope.x * .2, 1., -slope.y * .2));

      float thick = 1. - exp(-depth * 7.);
      // Light carried up through the body in slow billows, and drawn into bright threads on top.
      float billow = smoothstep(.25, .85, swell.x * .55 + chop.x * .45);
      vec3 cell = cells(sw * .75 + chop.yz * .18, time * .9);
      float thread = (1. - smoothstep(0., .16, cell.y)) * (.35 + .65 * billow);
      vec3 shallow = tint * vec3(1.05, .82, .5), deep = accent * vec3(.55, .85, .6);
      vec3 col = mix(shallow * .42, mix(deep, tint * .5, billow * .75), thick);
      col += tint * thread * .24 * thick;
      col *= .5 + .55 * live;

      // Froth: a lip right at the waterline, a broken line behind it, and rafts adrift.
      float edge = min(depth * 9., off * 1.25);
      float torn = chop.x * .6 + shiver.x * .4;
      float froth = (1. - smoothstep(.0, .62, edge + torn * .45 - .12))
        + (1. - smoothstep(.0, .16, abs(off - .75 - torn * .8 - .1 * sin(time * 1.5)))) * .7 * smoothstep(.35, .6, swell.x);
      froth = max(froth, smoothstep(.72, .92, swell.x) * smoothstep(.4, .7, torn) * .5);
      if (froth > .01) {
        // It is made of bubbles: bright rims, darker middles.
        vec3 bubble = cells(sw * 5.5, time * .7);
        float rims = mix(.7, .45 + .75 * smoothstep(.02, .3, bubble.x) * smoothstep(.0, .12, bubble.y + .04), close);
        froth = min(1., froth) * rims;
      }
      // Domes of film that swell up through the skin, catch the light and burst into a thin ring.
      vec2 spot = sw * 1.35, block = floor(spot);
      vec2 chance = vec2(hash12(block), hash12(block + 57.));
      vec2 rel2 = fract(spot) - .5 - (vec2(hash12(block + 13.), hash12(block + 31.)) - .5) * .5;
      float life = fract(time * (.2 + chance.x * .3) + chance.x * 7.), size = .06 + .17 * smoothstep(0., .75, life) * chance.x;
      float q = length(rel2) / size, some = step(.5, chance.y);
      float dome = some * step(life, .82) * (1. - smoothstep(.93, 1., q));
      float burst = some * step(.82, life) * (1. - smoothstep(0., .03, abs(length(rel2) - size * .9 - (life - .82) * .5))) * (1. - (life - .82) / .18);
      col += tint * burst * .55;

      // Wet: the dark canopy and its lamps mirrored in the skin, sharp glints off the chop.
      vec3 mirror = reflect(-view, normal);
      float fres = .03 + .97 * pow(1. - clamp(dot(view, normal), 0., 1.), 5.);
      vec3 canopy = mix(vec3(.05, .03, .012), vec3(.42, .3, .12), smoothstep(.15, .95, mirror.y + slope.x * .05));
      float lamp = pow(max(0., dot(mirror, normalize(vec3(.32, 1., .24)))), 260.) + .25 * pow(max(0., dot(mirror, normalize(vec3(-.5, .62, -.42)))), 90.);
      col = mix(col, canopy, min(.75, fres));
      col += mix(tint, vec3(1.), .55) * lamp * 1.6;
      if (dome > 0.) {
        vec3 film = normalize(vec3(rel2.x / size, sqrt(max(.02, 1. - q * q)), rel2.y / size));
        float skin = pow(1. - clamp(dot(view, film), 0., 1.), 2.5), shine = pow(max(0., dot(reflect(-view, film), normalize(vec3(.32, 1., .24)))), 60.);
        col = mix(col, col * .8 + tint * skin * .55 + shine * vec3(1.1, 1.1, .85), dome);
      }
      vec3 foamy = mix(tint, vec3(1., 1., .82), .42) * (.5 + .45 * live);
      col = mix(col, foamy, froth * .85);

      float alpha = smoothstep(0., .012, depth) * max(mix(.5, .94, thick), max(froth, fres * .8));
      gl_FragColor = vec4(col, clamp(inside * alpha, 0., .97));
      ${FINISH}
    }
  `, { side: THREE.FrontSide, extra });
  addTo(root, pool, surface, 2);
  // The floor round it: while it warns, seeping stains that fizz and a rim that climbs the foot
  // of every island; then the acid's own light spilled on the ground just above the waterline.
  zoneFloor(root, u, /* glsl */ `
    float r = length(vLocal);
    float inside = 1. - smoothstep(.97, 1., r);
    if (inside <= 0.) discard;
    float ring = smoothstep(.86, .95, r) * inside * step(halfSize.x, 40.);
    float dash = step(.5, fract(atan(vLocal.y, vLocal.x) * 6. / 3.14159 + time * .35));
    float above = vGround - level;
    float pulse = .55 + .45 * sin(time * 7.);
    // Seeping where the ground is lowest, spreading upward as the level nears.
    float low = (1. - smoothstep(.0, .3, above));
    float stain = smoothstep(.45, .75, fbm(vWorld * .55 + 3.) + low * .3 - .1) * (.35 + .65 * low);
    // Bubbles seething in the wet patches, until the acid itself is over them.
    vec3 seethe = cells(vWorld * 5.5, time * 1.6);
    float big = .06 + .15 * fract(seethe.z * 9.7);
    float fizz = (1. - smoothstep(big * .7, big, seethe.x)) * (.35 + .65 * smoothstep(big * .35, big * .75, seethe.x)) * step(.5, seethe.z) * smoothstep(.1, .5, stain) * step(0., above);
    // Light from the pool on the ground just out of its reach, brightest at the waterline.
    float spill = exp(-max(above, 0.) * 16.) * step(-.03, above);
    float off = offIsland(vWorld);
    float foot = exp(-off * 3.2) * (.6 + .4 * sin(off * 11. - time * 5.));
    col = tint * (ring * (1. + dash) + stain * .3 + fizz * 1.1 + spill * .55 + foot * .9);
    alpha = ring * (.45 + .45 * dash) * (warn * pulse * 1.8 + live * .25) + (stain * .4 + fizz * .8) * warn + spill * (.5 * live + .35 * warn)
      + foot * warn * pulse * .8 + fizz * .25 * live * low;
    alpha *= inside;
  `, { additive: true, chamber: true, lift: .012, declare: ISLANDS, extra });
  // Bubbles bursting up through the surface.
  quadField(root, u, 140, /* glsl */ `
    float life = fract(seed.z + time * (.5 + seed.y * .6));
    float a = seed.x * 6.2831853, rr = sqrt(seed.w) * .95;
    // Gathered round the eye where the pool is as wide as the chamber, or most would never be seen.
    vec2 span = min(halfSize, vec2(26.));
    vec2 about = center + clamp(cameraPosition.xz - center, span - halfSize, halfSize - span);
    vec2 xz = about + vec2(cos(a), sin(a)) * rr * span;
    float bed = floorH(xz);
    P = vec3(xz.x, max(level, bed) + life * life * (.3 + seed.y * .7), xz.y);
    W = (.05 + seed.y * .12) * (1. - life * .5);
    A = (live * .9 + warn * .5) * (1. - life) * smoothstep(-.02, .04, level - bed);
    C = mix(tint, vec3(1., 1., .7), .4);
  `, { fragmentBody: /* glsl */ `
    // Each a little sphere of film: a bright rim and one glint.
    float d = length(vUv - .5) * 2.;
    alpha = vAlpha * (smoothstep(.55, .92, d) * (1. - smoothstep(.92, 1., d)) * .8 + (1. - smoothstep(0., .3, length(vUv - vec2(.36, .64)) * 2.)) + .06 * step(d, 1.));
  ` });
  // Toxic vapour boiling off the surface.
  quadField(root, u, 60, /* glsl */ `
    float life = fract(seed.z + time * (.08 + seed.y * .06));
    float a = seed.x * 6.2831853, rr = sqrt(seed.w) * .85;
    vec2 span = min(halfSize, vec2(40.));
    vec2 about = center + clamp(cameraPosition.xz - center, span - halfSize, halfSize - span);
    vec2 xz = about + vec2(cos(a), sin(a)) * rr * span + vec2(sin(time * .3 + seed.w * 9.), cos(time * .4 + seed.x * 7.)) * life * 1.5;
    P = vec3(xz.x, level + .2 + life * 3.2, xz.y);
    W = 1.6 + life * 4. + seed.y * 2.;
    A = .15 * (live + warn * .35) * smoothstep(0., .2, life) * (1. - life) * smoothstep(2.5, 7., distance(P, cameraPosition));
    C = mix(tint, accent, .5);
  `, { additive: false, fragmentBody: /* glsl */ `
    alpha *= smoothstep(.35, .8, fbm(vUv * 2.6 + vSeed.zw * 9. + time * .15)) * 1.8;
  ` });
  return { light: [0xb8f05a, 1.2], height: 1.4, pool: true };
}

function contraction(root, u, along) {
  const ahead = along === 'x' ? 'vec2(0., travel)' : 'vec2(travel, 0.)';
  // A wet roll of ring muscle coming on across the gut, its lip thin enough to glow.
  const crest = pressureCrest(root, u, along, /* glsl */ `
    float over = vRoll.x, tall = vRoll.z;
    if (tall < .015) discard;
    vec3 n = normalize(vNormal);
    float close = (1. - smoothstep(6., 30., distance(cameraPosition, vWorld3)));
    // Bundles of fibres run the length of the roll, with finer strands in each.
    vec3 bundle = noised(vec2(vRoll.y * .22 + sin(over * 4.) * .3, over * 7. + time * .25));
    vec3 strand = noised(vec2(vRoll.y * .8, over * 26. + bundle.x * 3.));
    vec3 pore = noised(vWorld3.xz * 7. + vWorld3.y * 5.);
    vec3 forward = vec3(${along === 'x' ? '0., 0., travel' : 'travel, 0., 0.'});
    vec3 uphill = normalize(forward - n * dot(forward, n) + vec3(0., 1e-4, 0.));
    n = normalize(n - uphill * (bundle.z * .5 + strand.z * .34 * close) - vec3(pore.y, 0., pore.z) * .16 * close);
    float groove = smoothstep(.2, .55, bundle.x) * (.75 + .25 * strand.x);
    float lip = smoothstep(.55, .95, tall) * smoothstep(-.1, .3, over);
    float front = smoothstep(.3, .5, over);
    // Dark where the roll leans over its own foot, lit from above everywhere else.
    float shade = mix(1., .22 + .78 * smoothstep(.1, .8, tall), front);
    float key = max(0., dot(n, normalize(vec3(.32, 1., .24)))), fill = .5 + .5 * n.y;
    vec3 flesh = mix(accent * 1.2, tint * vec3(1.1, .8, .8), groove);
    float vessel = (1. - smoothstep(.0, .05, abs(vnoise(vec2(vRoll.y * .55, over * 3.2) + bundle.yz * .2) - .5))) * (1. - front * .6);
    flesh = mix(flesh, accent * vec3(1.1, .7, 1.4), vessel * .6);
    // Up close, the skin is a mosaic of domed glands with dark mouths.
    vec3 gland = cells(vec2(vRoll.y, over * 4.5) * 5.5 + pore.yz * .12, 0.);
    float skin = mix(1., (.62 + .48 * smoothstep(.0, .22, gland.y)) * (.6 + .4 * smoothstep(.06, .24, gland.x)) * (.85 + .3 * gland.z), (1. - smoothstep(4., 16., distance(cameraPosition, vWorld3))));
    flesh *= skin;
    col = flesh * (key * .6 + fill * .22) * shade * (.7 + .5 * strand.x);
    // Light carried through the thin lip, and the glow of the squeeze in the grooves of its face.
    col += tint * vec3(1.35, .5, .34) * lip * skin * (.35 + .7 * strand.x) * (.8 + .2 * sin(time * 5. + vRoll.y * .6));
    col += tint * (1. - groove) * front * live * .3;
    // Slick with mucus: one broad sheen, sharp glints on the fibres, a pale film along the lip.
    float rim = pow(1. - clamp(dot(n, view), 0., 1.), 4.);
    vec3 mirror = reflect(-view, n);
    float glint = pow(max(0., dot(mirror, normalize(vec3(.32, 1., .24)))), 70.) + .35 * pow(max(0., dot(mirror, normalize(vec3(-.5, .62, -.42)))), 24.);
    col += mix(tint, vec3(1., .88, .8), .45) * (glint * .85 * (1. - .85 * front) + rim * .16) * shade;
    float film = smoothstep(.55, .8, pore.x * .4 + strand.x * .3 + bundle.x * .25 + lip * .12) * lip;
    col = mix(col, mix(tint, vec3(1., .85, .72), .4) * (.2 + .4 * key), film * .5);
    alpha = smoothstep(.015, .2, tall) * max(live, warn * .75);
  `);
  // The floor: the skin bunches into ridges that race out ahead of the roll, darkens under it,
  // and the ground it is about to cross glows in time with the warning.
  zoneFloor(root, u, /* glsl */ `
    float half1 = ${along === 'x' ? 'halfSize.y' : 'halfSize.x'};
    float run = dot(vWorld - center, ${ahead}), side = ${along === 'x' ? 'vLocal.x' : 'vLocal.y'};
    float inside = (1. - smoothstep(.92, 1., abs(side)));
    float wander = vnoise(vWorld * .5) * 1.4 + vnoise(vWorld * 1.7) * .35;
    float past = run - half1 * .72 + wander - .8;
    float ridge = past * 2.6 - time * 9.;
    float reachOut = smoothstep(-.4, .5, past) * exp(-max(past, 0.) * .34) * (1. - smoothstep(half1 * 2.2, half1 * 3., run));
    // Each ridge is lit on the side that faces the roll and shaded on the other.
    float lit = pow(max(0., sin(ridge)), 5.), dark = pow(max(0., -sin(ridge + .5)), 2.);
    float under = 1. - smoothstep(half1 * .55, half1 * 1.05, abs(run + half1 * .05));
    float stripe = (1. - smoothstep(half1 - .5, half1, abs(run))) * smoothstep(half1 - 1.3, half1 - .5, abs(run));
    float pulse = .5 + .5 * sin(time * 8.);
    float glow = 1.7 * lit * reachOut * live + under * warn * (.25 + .5 * pulse) + stripe * warn * (.4 + .6 * pulse);
    float shadow = min(1., dark * reachOut + under * .9) * live + under * warn * .2;
    col = tint * vec3(1.2, .85, .75) * glow / max(glow + shadow * .8, .001);
    alpha = inside * min(.85, glow * .75 + shadow * .62);
  `, { reach: along === 'x' ? [1, 3] : [3, 1], segments: along === 'x' ? [180, 40] : [40, 180], order: 1, lift: .02 });
  // Chyme thrown forward off the lip.
  quadField(root, u, 260, /* glsl */ `
    float life = fract(seed.z + time * (.6 + seed.y * .5));
    // Gathered along the stretch of the wave nearest the eye.
    float length1 = ${along === 'x' ? 'halfSize.x' : 'halfSize.y'}, eye = ${along === 'x' ? 'cameraPosition.x - center.x' : 'cameraPosition.z - center.y'};
    float stretch = min(length1, 24.), at = clamp(eye, stretch - length1, length1 - stretch) + (seed.x * 2. - 1.) * stretch;
    vec2 dir = ${ahead};
    vec2 base = center + ${along === 'x' ? 'vec2(at, 0.)' : 'vec2(0., at)'} + dir * ${along === 'x' ? 'halfSize.y' : 'halfSize.x'} * .55;
    vec3 v = vec3(dir.x, 0., dir.y) * (2.5 + seed.y * 5.) + vec3(seed.w - .5, 2.2 + seed.w * 3.4, seed.w * 2. - 1.) * vec3(1.);
    float t = life * 1.1;
    vec3 start = vec3(base.x, floorH(base) + crestHeight * .8, base.y);
    P = start + v * t + vec3(0., -9.8, 0.) * t * t * .5;
    float bed = floorH(P.xz) + .03;
    A = live * (1. - life) * smoothstep(0., .05, life) * smoothstep(-.25, .0, P.y - bed);
    P.y = max(P.y, bed);
    D = normalize(v + vec3(0., -9.8 * t, 0.));
    L = .1 + seed.y * seed.y * .34;
    W = .045 + seed.y * .06;
    C = mix(accent * 1.6, tint * vec3(1.2, 1., .8), seed.y);
  `, { order: 5, additive: false, fragmentBody: /* glsl */ `
    // Round-ended gobs with a wet glint, not dashes.
    vec2 q = (vUv - .5) * 2.;
    float gob = 1. - dot(q, q);
    alpha = vAlpha * smoothstep(0., .3, gob);
    col = vColor * (.45 + .5 * gob) + vec3(1., .9, .8) * (1. - smoothstep(.0, .35, length(q - vec2(-.3, .3)))) * .5;
  ` });
  return { light: [0xffa060, 1.6], height: 2.5, crest };
}

function macrophageZone(root, u) {
  // Floor: digestive cytoplasm, lysosome granules and a pseudopod-edged membrane.
  zoneFloor(root, u, /* glsl */ `
    float a = atan(vLocal.y, vLocal.x);
    float edgeR = 1. - .06 * (sin(a * 5. + time * 1.3) * .6 + sin(a * 9. - time * 2.) * .4);
    float r = length(vLocal) / edgeR;
    float inside = 1. - smoothstep(.95, 1., r);
    float rim = smoothstep(.84, .97, r) * inside;
    vec3 cl = cells(vWorld * .9, time * .8);
    float wall = (1. - smoothstep(.0, .12, cl.y));
    float granule = (1. - smoothstep(.05, .22, cl.x)) * step(.45, cl.z);
    float digest = fbm(vWorld * .35 + time * .25);
    float pulse = .6 + .4 * sin(time * 5.);
    col = mix(tint * .7, accent, granule) * (.8 + digest * .5) + tint * rim * .4;
    alpha = inside * ((wall * .45 + digest * .2 + granule * .7) * live + rim * (.55 * live + .6 * warn * pulse));
  `, { additive: false });
  // The cell membrane, rising around the zone and wobbling as it reaches.
  boundaryWall(root, u, true, 3.4, /* glsl */ `
    float n = fbm(vec2(vAngle * 3., vV * 2. - time * .6));
    float fade = smoothstep(0., .12, vV) * (1. - vV);
    alpha = fade * (.18 + .35 * n) * (live + warn * .4);
    col = mix(tint * .7, accent, n * .4) * (.8 + .3 * sin(vAngle * 12. + time * 2.));
  `, { additive: false, wobble: '.06 * (sin(atan(position.z, position.x) * 5. + time * 1.3) * .6 + sin(atan(position.z, position.x) * 9. - time * 2.) * .4) * (1. - position.y * .4)' });
  // Granules swirling inward to be digested.
  quadField(root, u, 160, /* glsl */ `
    float life = fract(seed.z + time * (.18 + seed.y * .2));
    float a = seed.x * 6.2831853 + life * 4. * (seed.w > .5 ? 1. : -1.);
    float rr = (1. - life) * .95;
    vec2 xz = center + vec2(cos(a), sin(a)) * rr * halfSize;
    P = vec3(xz.x, floorH(xz) + .3 + seed.w * 2.4 * (1. - life), xz.y);
    W = .08 + seed.y * .14;
    A = (live * .85 + warn * .25) * smoothstep(0., .1, life) * (1. - smoothstep(.85, 1., life));
    C = mix(tint, accent, seed.y);
  `);
  return { light: [0xbff7e2, 1.2], height: 2 };
}

function resonance(root, u) {
  // Floor: cymatic standing-wave patterns (Chladni figures) that reshape as the tone shifts, with
  // radial pressure rings travelling out from the node.
  zoneFloor(root, u, /* glsl */ `
    float r = length(vLocal);
    float inside = 1. - smoothstep(.96, 1., r);
    float mode = floor(time * .35);
    float blend = smoothstep(.75, 1., fract(time * .35));
    vec2 nm1 = vec2(2. + mod(mode, 4.), 5. + mod(mode * 3., 3.));
    vec2 nm2 = vec2(2. + mod(mode + 1., 4.), 5. + mod((mode + 1.) * 3., 3.));
    vec2 p = vLocal * 1.5707963;
    float c1 = cos(nm1.x * p.x) * cos(nm1.y * p.y) - cos(nm1.y * p.x) * cos(nm1.x * p.y);
    float c2 = cos(nm2.x * p.x) * cos(nm2.y * p.y) - cos(nm2.y * p.x) * cos(nm2.x * p.y);
    float f = mix(c1, c2, blend);
    float lines = (1. - smoothstep(.0, .12, abs(f)));
    float waves = pow(.5 + .5 * cos(r * 26. - time * 11.), 8.) * (1. - r);
    float rim = smoothstep(.88, .97, r) * inside;
    float pulse = .55 + .45 * sin(time * 12.);
    col = mix(tint * .85, accent, waves * .6);
    alpha = inside * ((lines * .75 + waves * .35) * live + rim * (.55 * live + .6 * warn * pulse) + lines * .25 * warn);
  `, { additive: false });
  // Sound rings expanding from the node, drawn as short glowing walls.
  const rings = [];
  for (let i = 0; i < 4; i++) {
    const ring = boundaryWall(root, u, true, 1.1, /* glsl */ `
      float band = smoothstep(0., .25, vV) * (1. - smoothstep(.45, 1., vV));
      alpha = band * ringFade * .8;
      col = tint * 1.3;
    `, { scale: 'ringScale', declare: 'uniform float ringScale, ringFade;', extra: { ringScale: { value: 0 }, ringFade: { value: 0 } } });
    rings.push(ring);
  }
  // Floor dust that dances off the antinodes and settles on the nodal lines.
  quadField(root, u, 420, /* glsl */ `
    vec2 l = vec2(seed.x, seed.y) * 2. - 1.;
    if (length(l) > 1.) l = normalize(l) * fract(seed.z * 7.);
    vec2 p = l * 1.5707963;
    float mode = floor(time * .35);
    vec2 nm = vec2(2. + mod(mode, 4.), 5. + mod(mode * 3., 3.));
    float f = cos(nm.x * p.x) * cos(nm.y * p.y) - cos(nm.y * p.x) * cos(nm.x * p.y);
    float hop = abs(f) * abs(sin(time * 28. + seed.w * 40.)) * .45 * live;
    vec2 xz = center + l * halfSize;
    P = vec3(xz.x, floorH(xz) + .07 + hop, xz.y);
    W = .06 + seed.w * .06;
    A = (live * .8 + warn * .2) * (.35 + .65 * (1. - smoothstep(.0, .4, abs(f))));
    C = mix(tint, accent, seed.z);
  `);
  return { light: [0x28c8f0, .7], height: 2.6, rings };
}

function overload(root, u) {
  // Floor: a neural mesh of dendrites lit by signals racing outward, flaring white when overloaded.
  zoneFloor(root, u, /* glsl */ `
    float r = length(vLocal);
    float inside = 1. - smoothstep(.95, 1., r);
    vec2 warp = vWorld + (vec2(fbm(vWorld * .35), fbm(vWorld * .35 + 9.)) - .5) * 3.;
    vec3 net = cells(warp * .8, time * .4);
    float dendrite = (1. - smoothstep(.0, .07, net.y)) * (.55 + .45 * fbm(warp * 2.));
    float fine = (1. - smoothstep(.0, .05, cells(warp * 2.3 + 11., time * .7).y)) * .4 * step(.4, fbm(warp * 1.3 + 4.));
    float signal = (1. - smoothstep(0., .12, abs(fract(r * 1.4 - time * 1.6 + net.z * .3) - .5) - .38));
    float flicker = step(.55, vnoise(vec2(time * 18., net.z * 50.)));
    float rim = smoothstep(.86, .96, r) * inside;
    float pulse = .55 + .45 * sin(time * 9.);
    col = mix(tint, accent, signal * .5) * ((dendrite + fine) * (.8 + signal * 1.4 + flicker * .4) + rim);
    alpha = inside * ((dendrite + fine) * (.35 + .5 * signal + .3 * flicker) * live + (dendrite * .25 + rim * .6 * pulse) * warn + rim * .5 * live);
  `, { additive: true });
  // Sparks spat out where the arcs ground.
  quadField(root, u, 200, /* glsl */ `
    float life = fract(seed.z + time * (1.1 + seed.y));
    float a = seed.x * 6.2831853;
    vec2 base = center + vec2(cos(a), sin(a)) * sqrt(seed.w) * halfSize * .9;
    vec3 v = vec3(cos(a + seed.y) * 2.5, 3. + seed.y * 4., sin(a + seed.y) * 2.5);
    float t = life * .7;
    P = vec3(base.x, floorH(base) + .05, base.y) + v * t + vec3(0., -9.8, 0.) * t * t * .5;
    P.y = max(P.y, floorH(P.xz) + .03);
    D = normalize(v + vec3(0., -9.8 * t, 0.));
    L = .18 + seed.y * .2;
    W = .03 + seed.w * .03;
    A = live * (1. - life) * step(.35, fract(seed.z * 13. + floor(time * 3.) * .37));
    C = mix(tint, accent, seed.y);
  `);
  // Lightning: jagged ribbons rebuilt a few times a second.
  const arcs = 7, points = 14;
  const positions = new Float32Array(arcs * points * 2 * 3);
  const alphas = new Float32Array(arcs * points * 2);
  const index = [];
  for (let a = 0; a < arcs; a++) {
    for (let i = 0; i < points - 1; i++) {
      const o = (a * points + i) * 2;
      index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('fade', new THREE.BufferAttribute(alphas, 1).setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(index);
  const bolt = new THREE.ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `attribute float fade; varying float vFade; void main() { vFade = fade; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`,
    fragmentShader: HEADER + /* glsl */ `varying float vFade; void main() { gl_FragColor = vec4(mix(tint, vec3(1.), .3) * 1.6, vFade); ${FINISH} }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  const lightning = addTo(root, geometry, bolt, 6);
  const point = new THREE.Vector3(), next = new THREE.Vector3(), side = new THREE.Vector3();
  let rebuild = 0;
  const strike = (center, radius, floorHeight, strength, camera) => {
    for (let a = 0; a < arcs; a++) {
      const live = Math.random() < strength;
      const angle = Math.random() * TAU, reach = radius * (.3 + Math.random() * .65);
      const ex = center.x + Math.cos(angle) * reach, ez = center.y + Math.sin(angle) * reach;
      const sx = center.x + (Math.random() - .5), sz = center.y + (Math.random() - .5), sy = floorHeight(sx, sz) + 2 + Math.random() * 1.6;
      const ey = floorHeight(ex, ez) + .05;
      const width = .05 + Math.random() * .07;
      for (let i = 0; i < points; i++) {
        const t = i / (points - 1);
        const jitter = Math.sin(t * Math.PI) * (.25 + reach * .06);
        point.set(sx + (ex - sx) * t + (Math.random() - .5) * jitter, sy + (ey - sy) * Math.pow(t, .8) + (Math.random() - .5) * jitter, sz + (ez - sz) * t + (Math.random() - .5) * jitter);
        next.set(ex - sx, ey - sy, ez - sz).normalize();
        side.subVectors(camera.position, point).cross(next).normalize().multiplyScalar(width * (1 - t * .6));
        const o = (a * points + i) * 2;
        positions.set([point.x - side.x, point.y - side.y, point.z - side.z, point.x + side.x, point.y + side.y, point.z + side.z], o * 3);
        alphas[o] = alphas[o + 1] = live ? .95 * (1 - t * .3) : 0;
      }
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.fade.needsUpdate = true;
  };
  return {
    light: [0xdcadff, 2.2], height: 2.6, flicker: true,
    update(dt, state, intensity, floorHeight, camera, reduced) {
      lightning.visible = intensity > .05 && !reduced;
      if (!lightning.visible || !camera) return;
      rebuild -= dt;
      if (rebuild > 0) return;
      rebuild = .06 + Math.random() * .08;
      strike(u.center.value, state.radius ?? 6, floorHeight, intensity, camera);
    },
  };
}

// ---------------------------------------------------------------------------------------------

const HAZARDS = {
  // A clear sky blue, not a near-white: additive streaks of a pale tint piled up into white lines.
  lungs: { build: exhale, tint: 0x7fb8e8, accent: 0xa8cdee },
  stomach: { build: acid, tint: 0xb4e83a, accent: 0x4a6a0a, lightFloor: true },
  // The crests stop short of the raised ground that rides them out (terrain.mjs HAZARD_CLEARANCE).
  intestines: { build: (root, u) => contraction(root, u, 'x'), tint: 0xd85a50, accent: 0x5a1418, crest: 1.7 },
  colon: { build: (root, u) => contraction(root, u, 'z'), tint: 0xc46a58, accent: 0x40160e, crest: .9 },
  lymph: { build: macrophageZone, tint: 0x3fd8a0, accent: 0xffb84a, lightFloor: true },
  ear: { build: resonance, tint: 0x28c8f0, accent: 0x7a8cff, lightFloor: true },
  brain: { build: overload, tint: 0xa458ff, accent: 0xff7ad8 },
};

export const HAZARD_AREAS = Object.freeze(Object.keys(HAZARDS));
const CIRCLES = new Set(['stomach', 'ear', 'brain', 'lymph']);

export function createHazardFX(area, root, floorHeight) {
  const spec = HAZARDS[area];
  if (!spec) return () => {};
  const group = new THREE.Group();
  group.name = 'hazard-fx-' + area;
  root.add(group);
  const u = sharedUniforms(spec.tint, spec.accent);
  const fx = spec.build(group, u) ?? {};
  // Every hazard raises a pulsing curtain around its zone while it warns, fading to a faint
  // boundary once it strikes, so the danger area always reads at a glance.
  boundaryWall(group, u, CIRCLES.has(area), 3.4, /* glsl */ `
    float fade = smoothstep(0., .08, vV) * pow(1. - vV, 1.6);
    float scan = .5 + .5 * sin(vV * 26. - time * 7.);
    float pulse = .55 + .45 * sin(time * 6.5);
    float n = fbm(vec2(vAngle * 4. + vWorld.x * .05, vV * 3. - time * .8));
    alpha = fade * (warn * (.5 + .4 * scan) * pulse + live * .1) * (.65 + .55 * n);
    col = tint * (1.1 + scan * .4);
  `, { additive: !spec.lightFloor });
  const light = new THREE.PointLight(fx.light?.[0] ?? spec.tint, 0, 26, 2);
  group.add(light);
  // What stands on the floor for a suit to climb: the light rises over it as it comes near, or it
  // would pass a hand's breadth above and burn the top white.
  const raised = terrainFor(area).filter(piece => piece.kind !== 'mound');
  const lightRise = (x, z, time) => raised.reduce((rise, piece) =>
    Math.max(rise, pieceTop(piece, time) * (1 - THREE.MathUtils.smoothstep(edgeDistance(piece, x, z), .3, 5))), 0);
  const circle = CIRCLES.has(area);
  let lastTime = 0, held = false, visibleBefore = false, warned = 0, seep = 0;
  group.visible = false;
  return (state, time, reduced, gastric, camera) => {
    const dt = Math.max(0, Math.min(.1, time - lastTime));
    lastTime = time;
    const draining = gastric?.stage === 'draining';
    const shown = !!state && gastric?.stage !== 'drained' && (state.phase !== 'recovery' || draining);
    const targetActive = shown && (state.phase === 'active' || draining) ? 1 : 0;
    const targetWarn = shown && state.phase === 'warning' ? 1 : 0;
    const blend = reduced || !visibleBefore ? 1 : 1 - Math.exp(-dt * 5);
    u.live.value += (targetActive - u.live.value) * blend;
    u.warn.value += (targetWarn - u.warn.value) * blend;
    const intensity = Math.max(u.live.value, u.warn.value);
    visibleBefore = true;
    group.visible = intensity > .004;
    if (!group.visible) { light.intensity = 0; return; }
    // Hold the zone in place while it fades out, so it does not jump to the next spot.
    if (shown && state) {
      const width = circle ? state.radius : state.width / 2;
      const depth = circle ? state.radius : state.depth / 2;
      if ([state.x, state.z, width, depth].every(Number.isFinite) && width > 0 && depth > 0) {
        // Which way a sweeping zone is going: by its last step, or toward the far side before it sets off.
        const step = (state.x - u.center.value.x) + (state.z - u.center.value.y);
        if (state.phase === 'warning') u.travel.value = -Math.sign(depth > width ? state.x : state.z) || 1;
        else if (held && step && Math.abs(step) < 4) u.travel.value = Math.sign(step);
        u.center.value.set(state.x, state.z);
        u.halfSize.value.set(width, depth);
        held = true;
      }
    }
    if (!held) { group.visible = false; return; }
    u.time.value = reduced ? 0 : time;
    u.swirl.value = draining ? 1 : 0;
    // A zone as wide as the arena lies on the floor's own mesh.
    if (SHEET_FLOOR.geometry) for (const mesh of group.userData.chamber ?? []) mesh.geometry = SHEET_FLOOR.geometry;
    if (fx.pool) {
      // The acid wells up from below the floor. While it warns it seeps into the deepest hollows,
      // then it surges to cover the basin; draining lowers it.
      if (state?.phase === 'warning' && Number.isFinite(state.remaining)) {
        warned = Math.max(warned, state.remaining);
        seep = 1 - state.remaining / Math.max(warned, .01);
      } else if (u.warn.value < .01) seep = warned = 0;
      const fill = draining ? Math.min(1, (gastric.level ?? 0) / .68) : u.live.value * .92 + u.warn.value * (.08 + .26 * seep);
      u.level.value = -.32 + .66 * fill;
    }
    u.crestHeight.value = (spec.crest ?? 4.4) * u.live.value + .6 * u.warn.value;
    if (fx.rings) {
      fx.rings.forEach((ring, index) => {
        const t = reduced ? (index + .5) / fx.rings.length : (time * .55 + index / fx.rings.length) % 1;
        ring.material.uniforms.ringScale.value = .08 + t * .95;
        ring.material.uniforms.ringFade.value = (1 - t) * (u.live.value * .8 + u.warn.value * .25);
      });
    }
    fx.update?.(dt, state ?? {}, u.live.value, floorHeight, camera, reduced);
    const flicker = fx.flicker && !reduced ? .55 + Math.random() * .9 : 1;
    const { x: lightX, y: lightZ } = u.center.value;
    light.position.set(lightX, floorHeight(lightX, lightZ) + lightRise(lightX, lightZ, time) + (fx.height ?? 2), lightZ);
    // A chamber-wide hazard still only lights its surroundings: the reach is capped.
    light.distance = Math.min(40, Math.max(u.halfSize.value.x, u.halfSize.value.y) * 2.4 + 6);
    light.intensity = (fx.light?.[1] ?? 1) * 40 * (u.live.value + u.warn.value * .3) * flicker;
  };
}
