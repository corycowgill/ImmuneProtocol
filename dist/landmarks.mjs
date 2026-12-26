// Landmark set pieces: the big, strange, glowing things that make each arena memorable, layered
// over the props (level-props.mjs) and the close-up dressing (level-details.mjs):
//   artery, junction  capillary networks creeping over the roof with heartbeat pulses, clear
//                     cholesterol crystals erupting from fatty plaques at the walls, antibodies
//                     drifting in the plasma;
//   heart             Purkinje fibres across the roof, flickering with each beat, and antibodies;
//   lungs             bronchiole trees hanging from the roof, breathing in step with the exhale:
//                     airways widen and alveolar sacs balloon, then all collapse; and great
//                     iridescent surfactant bubbles drifting overhead;
//   stomach           gastric vents at the walls venting glowing bubble plumes, and acid crystals;
//   intestines        bioluminescent jelly protists drifting overhead, trailing glowing tentacles;
//   colon             bacteriophages landed against the walls, and glowing fungal colonies;
//   lymph             a swarm of antibodies, and germinal centres glowing at the walls;
//   ear               a giant cochlear spiral overhead with sound running round it, and glowing
//                     resonance strings at the walls;
//   brain             giant neurons at the walls, action potentials racing along their dendrites
//                     and over the roof.
// None of it collides: it stands at the walls (clear of the enemy inlets), hangs from the roof or
// floats above head height. Pulses run in the shaders; the floaters move on the CPU, a few dozen
// matrices a frame. Low quality hides the costliest pieces.
import * as THREE from './vendor/three.module.js';
import { ARENA_GROWTH, RIM, beyondRim, grow } from './arena-scale.mjs';
import { ARTERY_MOUTH, arteryVesselFeet, arteryVesselFootprints } from './artery-vessels.mjs';
import { ORGAN_MISSIONS } from './organs.mjs';
import { JUNCTION_INLETS } from './simulation.mjs';
import { bioMaterial, lumpySphere, mergeGeometries, strand, seeded, SplineCurve } from './level-props.mjs';
import { particles } from './level-details.mjs';
import { edgeDistance, terrainFor } from './terrain.mjs';
import { leavesCover } from './post-fx.mjs';

const TAU = Math.PI * 2;
const FLOOR_X = 42 * ARENA_GROWTH;
const FLOOR_Z = 59 * ARENA_GROWTH;
const ROOF_X = Math.round(51 * ARENA_GROWTH);
const ROOF_Z = Math.round(71 * ARENA_GROWTH);
const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();
const euler = new THREE.Euler();
const scale = new THREE.Vector3();
const point = new THREE.Vector3();

// How far each arena squashes the shared roof down (world.mjs sets canopy.scale.y to match).
export function roofScale(area) {
  return area === 'heart' ? .62 : area === 'junction' ? .63 : area === 'artery' ? 1 : .85;
}
let squash = 1;

// The underside of the arena roof (arena-scene.mjs), in the arena being built.
export function roofHeight(x, z, scale = squash) {
  const edge = Math.min(1, Math.hypot(x / ROOF_X, z / ROOF_Z));
  return (18.5 + (1 - edge ** 2) * 6.5 + Math.cos(x * .41 + z * .25) * .9) * scale;
}
// The same for a shader (`p` is x and z), for what follows the roof's own swells.
export const ROOF_GLSL = /* glsl */ `
  float roofHeight(vec2 p, float scale) {
    float edge = min(1., length(p / vec2(${ROOF_X}., ${ROOF_Z}.)));
    return (18.5 + (1. - edge * edge) * 6.5 + cos(p.x * .41 + p.y * .25) * .9) * scale;
  }
`;

// ------------------------------------------------------------------ shared pieces

// The last few blasts (x, z, time, reach): glowing pieces flare and swarms scatter around them.
const IMPACTS = { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, -1e4, 0)) };
const blasts = Array.from({ length: 4 }, () => ({ x: 0, y: 0, z: 0, t: -1e4, reach: 0 }));
let nextBlast = 0;
const IMPACT_GLSL = /* glsl */ `
uniform vec4 impacts[4];
float impactFlare(vec3 p, float now) {
  float flare = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 blast = impacts[i];
    float age = now - blast.z;
    if (age < 0.0 || blast.w <= 0.0) continue;
    vec2 off = p.xz - blast.xy;
    flare += exp(-dot(off, off) / (blast.w * blast.w)) * exp(-age * 2.6);
  }
  return flare;
}
`;

// Lets a material's glow flare when a blast goes off near it.
function reactive(material, time, key, color = null) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    shader.uniforms.impacts = IMPACTS;
    shader.uniforms.reactTime = time;
    if (!shader.vertexShader.includes('vSweepWorld')) {
      shader.vertexShader = 'varying vec3 vReactWorld;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        `#include <begin_vertex>
  #ifdef USE_INSTANCING
    vReactWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
  #else
    vReactWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
  #endif`);
      shader.fragmentShader = 'varying vec3 vReactWorld;\n' + shader.fragmentShader;
    } else shader.fragmentShader = '#define vReactWorld vSweepWorld\n' + shader.fragmentShader;
    shader.fragmentShader = 'uniform float reactTime;\n' + IMPACT_GLSL + shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance += ${color ? glslColor(color) : 'emissive'} * impactFlare(vReactWorld, reactTime) * 3.0;`);
  };
  const base = material.customProgramCacheKey?.call(material) ?? '';
  material.customProgramCacheKey = () => base + '-react-' + key;
  return material;
}

// Pushes a point (in place) away from recent blasts: swarms scatter, then drift back.
function scatter(at, now) {
  for (const blast of blasts) {
    const age = now - blast.t;
    if (age < 0 || age > 4 || !blast.reach) continue;
    const dx = at.x - blast.x, dy = at.y - blast.y, dz = at.z - blast.z;
    const distance = Math.hypot(dx, dy, dz) || 1;
    const reach = blast.reach * 2.2;
    if (distance > reach) continue;
    // Thrown out fast, easing back over a few seconds.
    const push = (1 - distance / reach) * blast.reach * .9 * Math.sin(Math.min(1, age * 2.5) * Math.PI / 2) * Math.exp(-age * .8);
    at.x += dx / distance * push; at.y += dy / distance * push * .6; at.z += dz / distance * push;
  }
  return at;
}

// Pulses of light running along a mesh's `along` attribute (x: metres from its root, y: the
// strand's radius there), `spacing` metres apart at `speed` m/s. Each has a soft front that builds
// over about a metre, white-hot where it peaks, and a tail that sinks back through the pulse's own
// colour over `tail` metres; the strand swells a little as it passes. The light is brightest down
// the middle of a strand and falls off round its sides, so a lit limb still looks round.
// With `sweep`, a wave also rolls across the world from sweep.origin every sweep.period seconds,
// lighting whatever it passes (a neural storm).
const PULSE_GLSL = /* glsl */ `
uniform float pulseTime;
uniform vec4 pulseShape;
float pulseAt(float metre) {
  float spacing = pulseShape.y;
  // Metres behind the last front to pass here; just ahead of the next one it is nearly spacing.
  float behind = fract((pulseTime * pulseShape.x - metre) / spacing) * spacing;
  float rise = min(1.1, spacing * .18);
  float body = mix(.16, 1.0, smoothstep(0.0, rise, behind)) * exp(-max(0.0, behind - rise) * 1.6 / pulseShape.z);
  return max(body, .16 * exp((behind - spacing) * 2.2));
}
`;
function pulsing(material, time, { color, speed = 6, spacing = 14, tail = 8, strength = 2.5, sweep = null }, key) {
  const uniforms = {
    pulseColor: { value: new THREE.Color(color) },
    pulseShape: { value: new THREE.Vector4(speed, spacing, tail, strength) },
  };
  material.onBeforeCompile = shader => {
    shader.uniforms.pulseTime = time;
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'attribute vec2 along;\nvarying float vAlong;\nvarying vec3 vSweepWorld;\n' + PULSE_GLSL +
      shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  vAlong = along.x;
  transformed += objectNormal * along.y * .14 * pulseAt(along.x);
  vSweepWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.uniforms.impacts = IMPACTS;
    shader.fragmentShader = 'uniform vec3 pulseColor;\nvarying float vAlong;\nvarying vec3 vSweepWorld;\n' + PULSE_GLSL + IMPACT_GLSL +
      shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float pulse = pulseAt(vAlong);
  float pulseRound = .3 + .8 * pow(saturate(dot(normal, normalize(vViewPosition))), 1.5);
  vec3 pulseHue = mix(pulseColor * pulseColor, mix(pulseColor, vec3(1.0), .35 * smoothstep(.7, 1.0, pulse)), smoothstep(.0, .6, pulse));
  totalEmissiveRadiance += pulseHue * (pulse * pulseShape.w * pulseRound);
  totalEmissiveRadiance += pulseColor * impactFlare(vSweepWorld, pulseTime) * pulseShape.w * 1.2;
  ${sweep ? `totalEmissiveRadiance += ${glslColor(sweep.color)} * ${waveGlsl(sweep, 'vSweepWorld.xz', 'pulseTime')} * ${sweep.strength.toFixed(2)} * pulseRound;` : ''}`);
  };
  material.customProgramCacheKey = () => 'landmark-pulse-' + key;
  material.userData.pulse = uniforms;
  return material;
}

// Glowing glass: a soft core and a bright rim (a jelly, a bubble, a germinal centre). `film`
// shifts the rim's hue round the rainbow like a soap film; `spot` adds the small sharp window of
// light a wet bubble mirrors, in the direction the arena's back light comes from; `cells` fills the
// inside with drifting cells (a texture of them, read at two depths beneath the surface, so they
// slide past each other as the eye moves). Bubbles need only their front: `side`.
const LIGHT_FROM = new THREE.Vector3(-12, 10, -16).normalize();
export function glassy(time, { core, rim, opacity = .3, rimPower = 2.2, film = 0, additive = false, rimAlpha = 1, side = THREE.DoubleSide, spot = 0, cells = null }) {
  return new THREE.ShaderMaterial({
    uniforms: { time, core: { value: new THREE.Color(core) }, rim: { value: new THREE.Color(rim) }, opacity: { value: opacity },
      ...(cells ? { cellMap: { value: cells } } : {}) },
    vertexShader: /* glsl */ `
      varying vec3 vNormal; varying vec3 vView; varying vec3 vLocal;
      ${cells ? 'varying vec2 vShift; varying vec3 vEye;' : ''}
      void main() {
        vLocal = position;
        #ifdef USE_INSTANCING
          mat4 placed = modelMatrix * instanceMatrix;
        #else
          mat4 placed = modelMatrix;
        #endif
        vec4 world = placed * vec4(position, 1.0);
        vNormal = normalize(mat3(placed) * normal);
        vView = normalize(cameraPosition - world.xyz);
        ${cells ? 'vShift = placed[3].xz * .37; vEye = transpose(mat3(placed)) * (cameraPosition - world.xyz);' : ''}
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time, opacity; uniform vec3 core, rim;
      varying vec3 vNormal; varying vec3 vView; varying vec3 vLocal;
      ${cells ? `uniform sampler2D cellMap; varying vec2 vShift; varying vec3 vEye;
      // The cells at a point in a ball of radius 1, from whichever sides it faces, so no seam shows.
      float cellsAt(vec3 at, vec3 facing, float tiles, vec2 shift) {
        vec3 side = pow(abs(facing), vec3(8.0));
        return dot(vec3(texture2D(cellMap, at.zy * tiles + shift).g, texture2D(cellMap, at.xz * tiles + shift).g,
          texture2D(cellMap, at.xy * tiles + shift).g), side / (side.x + side.y + side.z));
      }` : ''}
      void main() {
        vec3 normal = normalize(vNormal), view = normalize(vView);
        float facing = min(1.0, abs(dot(normal, view)));
        float edge = pow(1.0 - facing, ${rimPower.toFixed(2)});
        vec3 edgeColor = rim;
        ${film ? `edgeColor = mix(rim, .55 + .45 * cos(edge * 7.0 + time * .5 + vLocal.y * 2.0 + vec3(0., 2.1, 4.2)), ${film.toFixed(2)});` : ''}
        vec3 color = mix(core, edgeColor, edge);
        float alpha = opacity + edge * (${rimAlpha.toFixed(2)} - opacity);
        ${cells ? `
        // Two shells inside the ball, where the line of sight passes them.
        vec3 around = normalize(vLocal), inward = normalize(vEye) / -(.35 + facing);
        float near = cellsAt(around + inward * .34, around, .175, vShift + time * vec2(.004, .002));
        float deep = cellsAt(around + inward * .53, around, .27, vShift - time * vec2(.003, .004) + .4);
        float crowd = smoothstep(.10, .25, near) * .75 + smoothstep(.10, .25, deep) * .45;
        color = mix(core * (.25 + 1.5 * crowd * crowd), edgeColor, edge);
        // Deepest in the middle, where the line of sight crosses the most of it.
        alpha = mix(alpha, 1.0, .5 * facing * facing);` : ''}
        ${spot ? `
        vec3 mirrored = reflect(-view, normal);
        float toLight = dot(mirrored, vec3(${LIGHT_FROM.toArray().map(v => v.toFixed(4)).join(', ')}));
        // The light itself, and its fainter image off the far wall of the bubble.
        float glint = smoothstep(.965, .985, toLight) + .35 * smoothstep(.95, .99, -toLight);
        color = mix(color, rim * ${spot.toFixed(2)}, min(1.0, glint)); alpha = max(alpha, min(1.0, glint));` : ''}
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true, depthWrite: false, side,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

// Stamps a geometry with a constant `along` value (or a range from its local y): metres along,
// and how thick it is there for a passing pulse to swell.
function stamp(geometry, along, alongPerY = 0, radius = 0) {
  const position = geometry.attributes.position;
  const values = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    values[i * 2] = along + position.getY(i) * alongPerY;
    values[i * 2 + 1] = radius;
  }
  geometry.setAttribute('along', new THREE.BufferAttribute(values, 2));
  return geometry;
}

// A tapered limb whose `along` runs from a0 to a1 metres. Its end is rounded off just past its last
// point, so a limb of the same thickness starting there, at any angle, joins it without a gap.
// `flare` spreads its root by that much of its thickness where it grows out of a wall; `start` rounds
// off the near end too, over that many metres.
const beyond = new THREE.Vector3();
function limb(points, r0, r1, a0, a1, segments, radial, { flare = 0, start = 0 } = {}) {
  const path = points.map(p => Array.isArray(p) ? new THREE.Vector3(...p) : p.clone());
  const last = path[path.length - 1];
  last.add(beyond.subVectors(last, path[path.length - 2]).setLength(r1));
  return strand(path, { radius: t => THREE.MathUtils.lerp(r0, r1, t ** .8) + r0 * flare * Math.exp(-t * 7),
    segments, radial, ends: [start, r1], tile: 2.5, along: [a0, a1] });
}

// A branching tree of limbs (a dendrite, a bronchiole, a fibre network). `surface(point)` can pin
// each joint to a surface (the roof) instead of letting it wander freely; `clear(point)` only moves it
// out of the way.
function branching(random, start, direction, options, parts, tips, depth = options.depth, length = options.length,
  radius = options.radius, along = options.along ?? 0) {
  const points = [start.clone()];
  const heading = direction.clone().normalize();
  const at = start.clone();
  const steps = depth > 1 ? 4 : 3;
  for (let k = 0; k < steps; k++) {
    heading.x += (random() - .5) * options.wander;
    heading.y += (random() - .5) * options.wander + (options.lift ?? 0);
    heading.z += (random() - .5) * options.wander;
    heading.normalize();
    at.addScaledVector(heading, length / steps);
    options.surface?.(at);
    options.clear?.(at);
    points.push(at.clone());
  }
  const end = Math.max(options.minRadius ?? .03, radius * options.taper);
  parts.push(limb(points, radius, end, along, along + length, depth > 1 ? 7 : 4, depth > 2 ? 7 : 5,
    { flare: depth === options.depth ? options.flare ?? 0 : 0 }));
  if (depth <= 0) {
    tips.push({ at: at.clone(), heading: heading.clone(), radius: end, along: along + length });
    return;
  }
  const count = 2 + (random() < (options.extra ?? .3) ? 1 : 0);
  const side = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    side.set(random() - .5, random() - .5, random() - .5).cross(heading).normalize();
    const child = heading.clone().applyAxisAngle(side, options.spread * (.45 + random() * .7));
    if (options.surface) child.y = 0;
    branching(random, at, child, options, parts, tips, depth - 1, length * options.shrink, end, along + length);
  }
}

// Spots at the arena wall, spread round it and clear of the enemy inlets and the given angles.
function wallSpots(random, area, count, { min = 1, max = 1.06, avoid = [], gap = 13 } = {}) {
  const inlets = (ORGAN_MISSIONS[area]?.inlets ?? []).flat().map(([x, z]) => [grow(x), grow(z)]);
  const spots = [];
  const offset = random() * TAU;
  for (let i = 0; i < count; i++) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const angle = offset + (i + random() * .8) / count * TAU + (attempt ? (random() - .5) * .5 : 0);
      const r = min + random() * (max - min);
      const x = Math.cos(angle) * FLOOR_X * r, z = Math.sin(angle) * FLOOR_Z * r;
      const bad = inlets.some(([ix, iz]) => Math.hypot(ix - x, iz - z) < gap) ||
        avoid.some(([ax, az, radius]) => Math.hypot(ax - x, az - z) < radius) ||
        spots.some(spot => Math.hypot(spot.x - x, spot.z - z) < 9);
      if (bad && attempt < 29) continue;
      // Pointing into the arena, across the wall.
      const inward = new THREE.Vector3(-x / FLOOR_X ** 2, 0, -z / FLOOR_Z ** 2).normalize();
      spots.push({ x, z, angle, inward });
      break;
    }
  }
  return spots;
}

// A drifting flock of instanced things: each item {x, y, z, s, phase, spin, rx, ry} bobs and tumbles.
// attract(time) may return { x, y, z, pull } to draw the flock together round a point.
function drifters(root, geometry, material, items, { bob = .6, roam = 1.5, tumble = .25, attract = null } = {}) {
  const goal = new THREE.Vector3();
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  mesh.frustumCulled = false;
  root.add(mesh);
  return {
    mesh,
    update(time, visibleCount = items.length) {
      mesh.count = Math.min(items.length, visibleCount);
      for (let i = 0; i < mesh.count; i++) {
        const item = items[i], t = time * item.speed + item.phase;
        point.set(item.x + Math.sin(t * .7) * roam, item.y + Math.sin(t * 1.3) * bob, item.z + Math.cos(t * .5) * roam);
        const gather = attract?.(time);
        if (gather?.pull > 0) {
          // A shell of the flock round the point, each in its own place on it, circling.
          const around = item.rx + time * .4, rise = Math.sin(item.ry) * .9, radius = 2.5 + (i % 6) * .7;
          goal.set(gather.x + Math.cos(around) * radius * Math.cos(rise), gather.y + Math.sin(rise) * radius, gather.z + Math.sin(around) * radius * Math.cos(rise));
          point.lerp(goal, gather.pull * gather.pull * (3 - 2 * gather.pull));
        }
        scatter(point, time);
        euler.set(item.rx + t * tumble, item.ry + t * tumble * .7, Math.sin(t) * .4);
        matrix.compose(point, quaternion.setFromEuler(euler), scale.setScalar(item.s));
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

// ------------------------------------------------------------------ pieces

// A Y-shaped antibody: a stem and two arms.
function antibodyGeometry() {
  const parts = [];
  const stem = new THREE.CapsuleGeometry(.13, .75, 3, 8);
  stem.translate(0, -.45, 0);
  parts.push(stem);
  for (const side of [-1, 1]) {
    const arm = new THREE.CapsuleGeometry(.12, .7, 3, 8);
    arm.translate(0, .42, 0);
    arm.rotateZ(side * .7);
    parts.push(arm);
    // The binding tips.
    const tip = new THREE.SphereGeometry(.16, 8, 6);
    tip.translate(-side * Math.sin(.7) * .85, Math.cos(.7) * .85, 0);
    parts.push(tip);
  }
  const hinge = new THREE.SphereGeometry(.19, 10, 8);
  parts.push(hinge);
  for (const part of parts) part.deleteAttribute('uv');
  return mergeGeometries(parts);
}

function antibodies(root, random, count, { color = 0xffd890, glow = 0xffb040, high = [3.5, 15], strength = .9, attract = null } = {}) {
  const material = new THREE.MeshPhysicalMaterial({ color, emissive: glow, emissiveIntensity: strength, roughness: .45, clearcoat: .8,
    clearcoatRoughness: .3, sheen: .4, sheenColor: glow });
  const items = [];
  for (let i = 0; i < count; i++) {
    const angle = random() * TAU, r = Math.sqrt(random()) * .9;
    items.push({
      x: Math.cos(angle) * FLOOR_X * r, z: Math.sin(angle) * FLOOR_Z * r, y: high[0] + random() * (high[1] - high[0]),
      s: .45 + random() * .4, phase: random() * TAU, speed: .25 + random() * .35, rx: random() * TAU, ry: random() * TAU,
    });
  }
  return drifters(root, antibodyGeometry(), material, items, { bob: .8, roam: 2.4, tumble: .35, attract });
}

// One crystal growing up +y from the origin: a six-sided prism whose sides are not quite equal,
// ending in a lopsided point. Per vertex: `edge` is how far it lies from the facet's own edges
// (metres, so a fragment knows how near it is to one), `bevel` the way the rounded-off edge there
// faces, and `grow` how far up the crystal it is (0 root, 1 tip) and a number of the crystal's own.
export function crystalShard(random, height, width) {
  const corners = [], shoulder = height - width * (1.4 + random() * 1.3), taper = .1 + random() * .16;
  const apex = new THREE.Vector3((random() - .5) * width * .9, height, (random() - .5) * width * .9);
  for (let i = 0; i < 6; i++) {
    const angle = (i + (random() - .5) * .34) / 6 * TAU, reach = width * (.76 + random() * .34);
    const top = shoulder + (random() - .5) * width * 1.3;
    const at = y => new THREE.Vector3(Math.cos(angle) * reach * (1 - taper * y / height), y, Math.sin(angle) * reach * (1 - taper * y / height));
    corners.push({ foot: at(0), top: at(top), out: new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)) });
  }
  const position = [], normal = [], edge = [], bevel = [], grow = [], own = random() * 40;
  const ab = new THREE.Vector3(), ap = new THREE.Vector3(), facing = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const gap = (p, a, b) => ab.subVectors(b, a).normalize().cross(ap.subVectors(p, a)).length();
  const facet = (points, edges, outs) => {
    facing.subVectors(points[1], points[0]).cross(ap.subVectors(points[2], points[0])).normalize();
    for (const i of points.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) {
      const p = points[i];
      position.push(p.x, p.y, p.z); normal.push(facing.x, facing.y, facing.z);
      edge.push(...edges.map(([a, b]) => gap(p, points[a], points[b])));
      bevel.push(outs[i].x, outs[i].y, outs[i].z); grow.push(Math.max(0, p.y / height), own);
    }
  };
  for (let i = 0; i < 6; i++) {
    const a = corners[i], b = corners[(i + 1) % 6];
    const outs = [a, b].map(corner => corner.out.clone().addScaledVector(up, .55).normalize());
    facet([a.foot, a.top, b.top, b.foot], [[0, 1], [2, 3], [1, 2]], [a.out, outs[0], outs[1], b.out]);
    facet([a.top, apex, b.top], [[0, 1], [1, 2], [0, 2]], [outs[0], up, outs[1]]);
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, data, size] of [['position', position, 3], ['normal', normal, 3], ['edge', edge, 3], ['bevel', bevel, 3], ['grow', grow, 2]]) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
  }
  return geometry;
}

// Crystals burst from a common root: the tallest stand upright in the middle, the rest lean out
// round them (`tilt`: how far), shorter the further out, with a skirt of small ones breaking the line
// of the floor.
export function crystalBurst(random, parts, { x, y = 0, z, spread, height, width, count, tilt = 1 }) {
  for (let i = 0; i < count; i++) {
    const out = i ? Math.min(1, (i + random()) / count * 1.15) : .12, angle = i * 2.39996 + random() * .7;
    const tall = height * (1 - out * .72) * (.75 + random() * .4);
    const shard = crystalShard(random, tall, width * (1 - out * .55) * (.7 + random() * .5));
    const lean = out * (.35 + random() * .3) * tilt;
    matrix.makeRotationFromEuler(euler.set(Math.sin(angle) * lean, random() * TAU, -Math.cos(angle) * lean, 'XZY'));
    euler.order = 'XYZ';
    matrix.setPosition(x + Math.cos(angle) * out * spread, y - .35, z + Math.sin(angle) * out * spread);
    shard.applyMatrix4(matrix);
    shard.attributes.bevel.transformDirection(matrix);
    parts.push(shard);
  }
}

// Clear mineral, drawn solid: what is seen through it is the arena's own reflection capture, bent
// the way the crystal bends it, behind clouds and fracture planes that lie inside the stone (they
// are looked up a little way along the refracted sight line, so they shift as the eye moves).
// Its edges are worn round and catch the light, and it glows at the root where it grows. Solid
// crystals need no sorting and hide what is behind them, so a cluster costs one layer of pixels.
const CRYSTAL_GLSL = /* glsl */ `
varying vec3 vEdge; varying vec3 vBevel; varying vec2 vGrow; varying vec3 vStone;
float stoneHash(vec3 p) { p = fract(p * .3183099 + .1) * 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float stoneNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(stoneHash(i), stoneHash(i + vec3(1, 0, 0)), f.x), mix(stoneHash(i + vec3(0, 1, 0)), stoneHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(stoneHash(i + vec3(0, 0, 1)), stoneHash(i + vec3(1, 0, 1)), f.x), mix(stoneHash(i + vec3(0, 1, 1)), stoneHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;
export function crystalStone(time, { color, glow, strength = 1, milk = .5 }) {
  const stone = new THREE.MeshPhysicalMaterial({ color, emissive: glow, emissiveIntensity: strength, roughness: .09, metalness: 0, ior: 1.6 });
  // Not tissue: no light scatters through it the way it does through flesh (tissue-light.mjs).
  stone.userData.noScatter = true;
  stone.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec3 edge, bevel; attribute vec2 grow;\nvarying vec3 vEdge; varying vec3 vBevel; varying vec2 vGrow; varying vec3 vStone;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  vEdge = edge; vBevel = normalMatrix * bevel; vGrow = grow; vStone = (modelMatrix * vec4(position, 1.0)).xyz;`);
    shader.fragmentShader = CRYSTAL_GLSL + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
  float gap = min(vEdge.x, min(vEdge.y, vEdge.z)), gapStep = fwidth(gap) * 1.5;
  // The worn edge: a few centimetres wide, never thinner than a pixel, fainter as that spreads it.
  float worn = (1.0 - smoothstep(.01, .01 + max(.035, gapStep), gap)) * min(1.0, .045 / max(gapStep, .001));
  vec3 sight = normalize(vStone - cameraPosition);
  vec3 facetNormal = normalize(cross(dFdx(vStone), dFdy(vStone)));
  facetNormal *= -sign(dot(facetNormal, sight));
  vec3 bent = refract(sight, facetNormal, .625);
  vec3 within = vStone + bent * .5 + vGrow.y;
  float cloud = stoneNoise(within * vec3(1.1, .45, 1.1)) * .65 + stoneNoise(within * vec3(3.1, 1.3, 3.1)) * .35;
  float fracture = (1.0 - smoothstep(.0, .11, abs(stoneNoise(within * vec3(.7, 1.1, .7) + 9.0) - .5))) * smoothstep(.45, .7, cloud);
  // Chipped here and polished there, so no edge is one even line.
  worn *= .35 + .9 * smoothstep(.3, .7, stoneNoise(vStone * 1.7 + vGrow.y));
  // Milky at the root, clearing toward the tip.
  float frost = clamp(${milk.toFixed(2)} * (smoothstep(.35, .75, cloud) * .8 + pow(1.0 - vGrow.x, 2.0) * .9) + fracture * .35 + worn * .3, .04, .92);
  vec3 stoneTint = diffuse;
  diffuseColor.rgb = mix(stoneTint * stoneTint, vec3(1.0), .3) * frost * .8;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = mix(roughnessFactor, .34, worn);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  normal = normalize(mix(normal, normalize(vBevel), worn * .75));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance *= .9 * pow(1.0 - vGrow.x, 3.0) * (.3 + 1.2 * cloud * cloud) + worn * .2 + fracture * .3 * cloud + .03;`)
      .replace('#include <opaque_fragment>', `
  #ifdef ENVMAP_TYPE_CUBE_UV
    outgoingLight += textureCubeUV(envMap, envMapRotation * bent, .15).rgb * envMapIntensity * mix(stoneTint * stoneTint, stoneTint, cloud) * (1.0 - frost);
  #endif
  #include <opaque_fragment>`);
  };
  stone.customProgramCacheKey = () => 'crystal-stone-' + milk;
  return reactive(stone, time, 'crystal');
}

// Crystal geodes at the walls, glowing from their roots.
function crystals(root, random, spots, { color, glow, size = [2, 6], strength = .9 }) {
  const parts = [];
  for (const spot of spots) {
    const x = spot.x + spot.inward.x * 1.5, z = spot.z + spot.inward.z * 1.5;
    contact(x, z, 4.2, .5);
    crystalBurst(random, parts, { x, y: spot.y ?? 0, z, spread: 1.7, height: size[0] + (.6 + random() * .4) * (size[1] - size[0]), width: .62, count: 9 + Math.floor(random() * 5) });
  }
  const mesh = new THREE.Mesh(mergeGeometries(parts), crystalStone(sharedTime, { color, glow, strength }));
  mesh.name = 'crystals';
  root.add(mesh);
  return mesh;
}

// Cholesterol crystals erupting from fatty plaques at the artery wall, as they do in an atheroma.
// Cholesterol monohydrate grows as thin, clear plates shaped like parallelograms (corners of about
// 79° and 101°), often with a notch bitten out of one corner and stacked in stepped layers; the
// anhydrous form as slender laths. Each cluster fans out of a waxy plaque of lipid-laden foam
// cells. The crystals are clear: the wall shows through them undistorted (a thin plate shifts
// light without bending it), they mirror the arena at grazing angles, their chamfered edges catch
// the light, a thin-film sheen hints at their birefringence, faint veils cloud their insides and
// the plaque's lipid coats their roots.
const PLATE_ACUTE = 79.25 * Math.PI / 180;

// One plate standing on its bottom edge at the origin, rising up +y, its broad faces facing ±z.
function cholesterolPlate(width, height, thickness, notch) {
  const lean = height / Math.tan(PLATE_ACUTE);
  const a = [-width / 2 - lean / 2, 0], b = [width / 2 - lean / 2, 0], c = [width / 2 + lean / 2, height], d = [-width / 2 + lean / 2, height];
  const shape = new THREE.Shape();
  shape.moveTo(...a);
  shape.lineTo(...b);
  if (notch) {
    // A re-entrant notch at the top corner, its sides parallel to the plate's.
    const p1 = [c[0] + (b[0] - c[0]) * notch, c[1] + (b[1] - c[1]) * notch];
    const p2 = [c[0] + (d[0] - c[0]) * notch * .8, c[1]];
    shape.lineTo(...p1);
    shape.lineTo(p1[0] + p2[0] - c[0], p1[1]);
    shape.lineTo(...p2);
  } else shape.lineTo(...c);
  shape.lineTo(...d);
  shape.closePath();
  const bevel = thickness * .3, depth = thickness - bevel * 2;
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, curveSegments: 1,
  });
  geometry.translate(0, 0, -depth / 2);
  geometry.deleteAttribute('uv');
  return geometry;
}

const CHOLESTEROL_GLSL = `
varying vec4 vPlate;
varying vec3 vCrystal;
float cholesterolHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1) * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float cholesterolVeil(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(cholesterolHash(i), cholesterolHash(i + vec3(1, 0, 0)), f.x), mix(cholesterolHash(i + vec3(0, 1, 0)), cholesterolHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(cholesterolHash(i + vec3(0, 0, 1)), cholesterolHash(i + vec3(1, 0, 1)), f.x), mix(cholesterolHash(i + vec3(0, 1, 1)), cholesterolHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;

// Per vertex `plate`: x how far up its plate (0 root, 1 the tallest tip), y 1 on the plate's rim
// (sides and chamfers) and 0 on its broad faces, zw where it lies across and along the plate.
function cholesterolGlass(time) {
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x000000, roughness: .07, metalness: 0, ior: 1.53, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: .02,
    iridescence: .35, iridescenceIOR: 1.4, iridescenceThicknessRange: [200, 480],
    transparent: true, side: THREE.DoubleSide, depthWrite: false,
    // Premultiplied: what it reflects adds to the picture behind it, which only its body dims.
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  glass.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec4 plate;\nvarying vec4 vPlate;\nvarying vec3 vCrystal;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vPlate = plate;\n  vCrystal = position;');
    shader.fragmentShader = CHOLESTEROL_GLSL + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
  float rise = vPlate.x, rim = vPlate.y;
  // The plaque's lipid coats each crystal's root, with a ragged edge.
  float coat = 1.0 - smoothstep(0.03, 0.15, rise + (cholesterolVeil(vCrystal * 2.3) - 0.5) * 0.09);
  // Milky like selenite: veils of growth streaks run along each plate, frosted toward the root and
  // clearing to glassy tips, and denser at the rim, where light crosses more crystal.
  float streak = cholesterolVeil(vec3(vPlate.z * 6.0, vPlate.w * 0.3, vPlate.z * 0.7));
  float fine = cholesterolVeil(vec3(vPlate.z * 23.0, vPlate.w * 1.2, 5.0));
  float frost = 1.0 - smoothstep(0.0, 0.62, rise);
  float milk = clamp(0.04 + 0.45 * smoothstep(0.45, 0.85, streak) * (0.6 + 0.4 * fine) + 0.5 * pow(frost, 1.5), 0.04, 0.88);
  milk = mix(milk, 0.72, rim * 0.7);
  diffuseColor.rgb = mix(vec3(0.95, 0.92, 0.86) * milk * 0.85, vec3(0.84, 0.64, 0.33), coat);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = mix(roughnessFactor, 0.38, coat);`)
      .replace('#include <opaque_fragment>', `
  float fresnel = pow(1.0 - saturate(dot(normal, geometryViewDir)), 5.0);
  vec3 tint = vec3(1.0, 0.94, 0.86);
  // Light carried through the crystal and scattered out of its milky streaks.
  vec3 scatter = (irradiance + iblIrradiance) * RECIPROCAL_PI * tint;
  // What is seen through its clear parts, displaced as the crystal bends it (from the arena's
  // reflection capture).
  vec3 through = vec3(0.0);
  #ifdef ENVMAP_TYPE_CUBE_UV
    vec3 bent = inverseTransformDirection(refract(-geometryViewDir, normal, 1.0 / 1.53), viewMatrix);
    through = textureCubeUV(envMap, envMapRotation * bent, 0.08).rgb * envMapIntensity * tint;
  #endif
  float shift = (1.0 - milk) * 0.45 * (1.0 - fresnel);
  float cover = clamp(milk + shift + 0.35 * fresnel, 0.0, 1.0);
  vec3 crystal = outgoingLight + through * shift + scatter * milk * 0.3;
  gl_FragColor = vec4(mix(crystal, outgoingLight, coat), mix(cover, 1.0, coat));`)
      .replace('#include <fog_fragment>', `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #else
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  // What shows through already has its own fog: only the crystal's own cover takes more.
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * gl_FragColor.a, fogFactor);
#endif`);
  };
  glass.customProgramCacheKey = () => 'cholesterol-glass';
  // A blast nearby glints in them.
  return reactive(glass, time, 'cholesterol', 0xffe2b8);
}

// Where the sides of a plate's triangles start and end between the floor and `top`, as [x, z].
function withinReach({ attributes: { position } }, top) {
  const ends = [];
  for (let i = 0; i < position.count; i++) {
    const j = i % 3 < 2 ? i + 1 : i - 2, from = position.getY(i), rise = position.getY(j) - from;
    const [enter, leave] = Math.abs(rise) < 1e-6 ? [0, from > 0 && from < top ? 1 : -1] : [-from / rise, (top - from) / rise].sort((a, b) => a - b);
    if (Math.max(enter, 0) > Math.min(leave, 1)) continue;
    for (const t of [Math.max(enter, 0), Math.min(leave, 1)]) {
      ends.push([position.getX(i) + (position.getX(j) - position.getX(i)) * t, position.getZ(i) + (position.getZ(j) - position.getZ(i)) * t]);
    }
  }
  return ends;
}

function cholesterolPlaques(root, random, spots, time, place) {
  const plates = [], mounds = [];
  const up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), spin = new THREE.Quaternion(), tilt = new THREE.Quaternion();
  for (const [index, spot] of spots.entries()) {
    // Built round the spot, then put down as one.
    const firstPlate = plates.length, firstMound = mounds.length;
    // The plaque: a few swollen, glistening lobes of fatty tissue heaped against the wall.
    const radius = 2.4 + random() * 1;
    for (let lobe = 0; lobe < 4; lobe++) {
      const size = radius * (lobe ? .45 + random() * .3 : 1), angle = random() * TAU, off = lobe ? radius * (.45 + random() * .4) : 0;
      const mound = lumpySphere(lobe ? 1 : 2, .28, 4100 + index * 7 + lobe);
      mound.scale(size, size * (.3 + random() * .16), size * (.75 + random() * .3));
      mound.rotateY(random() * TAU);
      mound.translate(Math.cos(angle) * off, -size * .12, Math.sin(angle) * off);
      mounds.push(mound);
    }
    const count = 10 + Math.floor(random() * 6);
    for (let i = 0; i < count; i++) {
      const lath = i > 0 && random() < .4;
      const height = i ? 1.6 + random() * 2.8 : 5 + random() * 2;
      const width = height * (lath ? .08 + random() * .06 : .22 + random() * .24);
      const thickness = Math.min(.34, Math.max(.08, width * (lath ? .6 : .14)));
      const layers = !lath && random() < .4 ? 2 + (random() < .3 ? 1 : 0) : 1;
      // Fanned out of the plaque, leaning into the arena.
      const azimuth = random() * TAU, spread = .2 + random() * .75;
      dir.set(Math.cos(azimuth) * spread + spot.inward.x * .35, 1, Math.sin(azimuth) * spread + spot.inward.z * .35).normalize();
      tilt.setFromUnitVectors(up, dir);
      spin.setFromAxisAngle(up, random() * TAU);
      const reach = random() * radius * .55;
      const bx = Math.cos(azimuth) * reach, bz = Math.sin(azimuth) * reach, by = -.3 - random() * .5;
      for (let layer = 0; layer < layers; layer++) {
        const scale = layer ? .5 + random() * .3 : 1;
        const plate = cholesterolPlate(width * scale, height * scale, thickness, !lath && random() < .45 ? .15 + random() * .2 : 0);
        // Each layer steps off the plate below it.
        if (layer) plate.translate((random() - .5) * width * .3, random() * height * .2, layer * thickness * 1.02);
        const position = plate.attributes.position, normal = plate.attributes.normal;
        const values = new Float32Array(position.count * 4), offset = plates.length * 7.31;
        for (let k = 0; k < position.count; k++) {
          values.set([Math.min(1, Math.max(0, position.getY(k) / height)), Math.abs(normal.getZ(k)) < .98 ? 1 : 0,
            position.getX(k) + offset, position.getY(k)], k * 4);
        }
        plate.setAttribute('plate', new THREE.BufferAttribute(values, 4));
        plate.applyQuaternion(spin).applyQuaternion(tilt).translate(bx, by, bz);
        plates.push(plate);
      }
    }
    // Nothing here is solid, so it stands just so far out that no plate comes over the floor a suit
    // can walk low enough to meet its eye, even in a jump.
    const own = plates.slice(firstPlate), low = own.flatMap(plate => withinReach(plate, 3.4));
    const [bx, bz] = beyondRim(spot.x, spot.z, 0);
    let out = -1.5;
    while (low.some(([x, z]) => Math.hypot((bx + x - spot.inward.x * out) / (RIM.x + .3), (bz + z - spot.inward.z * out) / (RIM.z + .3)) < 1)) out += .25;
    const cx = bx - spot.inward.x * out, cz = bz - spot.inward.z * out, floor = floorAt(place, cx, cz);
    contact(cx, cz, 4.8, .6);
    for (const piece of [...own, ...mounds.slice(firstMound)]) piece.translate(cx, floor, cz);
  }
  const plaque = new THREE.Mesh(mergeGeometries(mounds), bioMaterial('leukocyte', [3, 2], {
    color: 0xf6dea2, roughness: .4, clearcoat: .9, clearcoatRoughness: .12, sheen: .4, sheenColor: 0xc8903e,
  }));
  plaque.material.normalScale.set(1.6, 1.6);
  plaque.name = 'cholesterol-plaques';
  const crystalMesh = new THREE.Mesh(mergeGeometries(plates), cholesterolGlass(time));
  crystalMesh.name = 'cholesterol-crystals';
  crystalMesh.userData.cholesterol = true;
  root.add(plaque, crystalMesh);
  return crystalMesh;
}

// A fibre network creeping over the roof from a point, pulsing outward.
function roofNetwork(random, x, z, options, parts, tips = []) {
  const start = new THREE.Vector3(x, roofHeight(x, z) - .5, z);
  const surface = at => { at.y = roofHeight(at.x, at.z) - .45 - (options.sag ?? 0) * random(); };
  const roots = options.roots ?? 3;
  for (let i = 0; i < roots; i++) {
    const angle = random() * TAU;
    branching(random, start, new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)),
      { ...options, surface, along: options.along ?? 0 }, parts, tips);
  }
  return tips;
}

// Floor height is not needed for the roof and the walls, but the wall pieces sit on the floor.
function floorAt(place, x, z) {
  return place?.floorHeight?.(x, z) ?? 0;
}

function glslColor(hex) {
  const color = new THREE.Color(hex);
  return `vec3(${color.r.toFixed(3)}, ${color.g.toFixed(3)}, ${color.b.toFixed(3)})`;
}

// GLSL for a ring wave rolling out from wave.origin: radius grows at wave.speed through each
// wave.period, the ring wave.width wide, fading as it spreads to wave.reach.
function waveGlsl(wave, at, time) {
  const [ox, oz] = wave.origin;
  const reach = (wave.reach ?? wave.period * wave.speed).toFixed(2);
  // (pow() of a negative number is undefined in GLSL, abs() keeps its base positive.)
  return `(exp(-pow(abs(length(${at} - vec2(${ox.toFixed(2)}, ${oz.toFixed(2)})) - mod(${time} + ${(wave.offset ?? 0).toFixed(3)}, ${wave.period.toFixed(3)}) * ${wave.speed.toFixed(2)}) / ${wave.width.toFixed(2)}, 2.0))
    * (1.0 - smoothstep(0.0, ${reach}, mod(${time} + ${(wave.offset ?? 0).toFixed(3)}, ${wave.period.toFixed(3)}) * ${wave.speed.toFixed(2)})))`;
}

// Rings of light rolling out across the whole floor (a sound wave, a heartbeat, a neural storm).
function ripples(root, time, place, area, wave) {
  // Every square of the floor's grid: with fewer, the floor's bumps rise through the sheet and cut
  // dark, straight-edged holes in a passing ring.
  const geometry = floorPatch(place, 0, 0, FLOOR_X * 1.02, FLOOR_Z * 1.02);
  // The sheet lies on the floor and not on the raised ground that stands on it, so a ring dies away
  // before it gets there: it would stop dead at the foot and draw it as a dark, many-sided plate.
  const { position } = geometry.attributes, clear = new Float32Array(position.count).fill(1);
  for (const piece of terrainFor(area)) {
    if (piece.kind === 'mound') continue;
    for (let i = 0; i < clear.length; i++) clear[i] = Math.min(clear[i], THREE.MathUtils.smoothstep(edgeDistance(piece, position.getX(i), position.getZ(i)), .5, 2.1));
  }
  geometry.setAttribute('clear', new THREE.BufferAttribute(clear, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { time },
    vertexShader: /* glsl */ `
      attribute float clear;
      varying vec2 vXZ; varying float vDistance, vClear;
      void main() {
        vXZ = position.xz; vClear = clear;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vDistance = -view.z;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time;
      varying vec2 vXZ; varying float vDistance, vClear;
      void main() {
        float inside = 1.0 - smoothstep(.92, 1.02, length(vXZ / vec2(${FLOOR_X.toFixed(1)}, ${FLOOR_Z.toFixed(1)})));
        float ring = ${waveGlsl(wave, 'vXZ', 'time')};
        ${wave.echo ? `ring += .5 * ${waveGlsl({ ...wave, offset: (wave.offset ?? 0) - wave.echo }, 'vXZ', 'time')};` : ''}
        gl_FragColor = vec4(${glslColor(wave.color)} * ring * inside * vClear * ${wave.strength.toFixed(2)} * (1.0 - smoothstep(50.0, 90.0, vDistance)), 1.0);
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3,
  });
  leavesCover(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'floor-ripples';
  mesh.renderOrder = 2;
  root.add(mesh);
  return mesh;
}

// Low mist: soft sheets drifting just over the floor, fading where they are seen edge-on or are
// too close to the eye, so walking through them never shows a hard edge.
function mist(root, random, time, place, { color, opacity = .18, count = 24, height = [.5, 2.6], size = [14, 26] }) {
  const items = [];
  for (let i = 0; i < count; i++) {
    const angle = random() * TAU, r = Math.sqrt(random()) * .92;
    const x = Math.cos(angle) * FLOOR_X * r, z = Math.sin(angle) * FLOOR_Z * r;
    items.push({ x, y: floorAt(place, x, z) + height[0] + random() * (height[1] - height[0]), z, s: size[0] + random() * (size[1] - size[0]), spin: random() * TAU });
  }
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    uniforms: { time, tint: { value: new THREE.Color(color) }, opacity: { value: opacity } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vWorld; varying float vSeed;
      void main() {
        vUv = uv;
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vSeed = instanceMatrix[3][0] * .13 + instanceMatrix[3][2] * .07;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time, opacity; uniform vec3 tint;
      varying vec2 vUv; varying vec3 vWorld; varying float vSeed;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec2 drift = vWorld.xz * .09 + vec2(time * .05, time * .03) + vSeed;
        float cloud = noise(drift) * .6 + noise(drift * 2.3 - time * .04) * .3 + noise(drift * 5.1) * .1;
        float edge = 1.0 - smoothstep(.25, .5, length(vUv - .5));
        vec3 toEye = cameraPosition - vWorld;
        float eye = length(toEye);
        float facing = smoothstep(.04, .3, abs(toEye.y) / eye);
        float near = smoothstep(2.5, 7.0, eye), far = 1.0 - smoothstep(55.0, 85.0, eye);
        float alpha = smoothstep(.35, .85, cloud) * edge * facing * near * far * opacity;
        gl_FragColor = vec4(tint, alpha);
      }
    `,
    transparent: true, depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  items.forEach((item, index) => {
    matrix.compose(point.set(item.x, item.y, item.z), quaternion.setFromEuler(euler.set(0, item.spin, 0)), scale.set(item.s, 1, item.s * .7));
    mesh.setMatrixAt(index, matrix);
  });
  mesh.name = 'ground-mist';
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  root.add(mesh);
  return mesh;
}

// Contact shadows under the pieces standing on the floor (collected while an area is built).
const shadows = [];
function contact(x, z, radius, strength = .55) { shadows.push({ x, z, radius, strength }); }

// A round piece of the arena floor to lay light or shade on, uv 0..1 across it. It is cut along the
// floor mesh's own grid (arena-scene.mjs floorGeometry), so it lies in the floor and not over it:
// a sheet hung even a few centimetres above would show as a pale band round the foot of everything
// that stands in it.
const GRID_X = (2 * ROOF_X + 8) / 190, GRID_Z = (2 * ROOF_Z + 8) / 240;
function floorPatch(place, x, z, radiusX, radiusZ = radiusX) {
  const dx = GRID_X, dz = GRID_Z, half = 95, deep = 120;
  const position = [], uv = [], index = [], seen = new Map();
  const vertex = (i, j) => {
    const key = i * 4096 + j;
    if (!seen.has(key)) {
      const px = (i - half) * dx, pz = (j - deep) * dz;
      seen.set(key, position.length / 3);
      position.push(px, floorAt(place, px, pz) + .012, pz);
      uv.push((px - x) / radiusX * .5 + .5, (pz - z) / radiusZ * .5 + .5);
    }
    return seen.get(key);
  };
  for (let i = Math.floor((x - radiusX) / dx + half); i * dx - half * dx < x + radiusX; i++) {
    for (let j = Math.floor((z - radiusZ) / dz + deep); j * dz - deep * dz < z + radiusZ; j++) {
      // Squares wholly outside the circle would only cost pixels.
      const nearX = Math.max(0, Math.abs((i + .5 - half) * dx - x) - dx / 2) / radiusX, nearZ = Math.max(0, Math.abs((j + .5 - deep) * dz - z) - dz / 2) / radiusZ;
      if (nearX * nearX + nearZ * nearZ > 1) continue;
      const a = vertex(i, j), b = vertex(i, j + 1), c = vertex(i + 1, j + 1), d = vertex(i + 1, j);
      index.push(a, b, d, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

// Soft dark blobs laid over the floor, grounding what stands on it.
function contactShadows(root, place, items) {
  if (!items.length) return null;
  const parts = items.map(item => {
    const geometry = floorPatch(place, item.x, item.z, item.radius);
    const strength = new Float32Array(geometry.attributes.position.count).fill(item.strength);
    geometry.setAttribute('shade', new THREE.BufferAttribute(strength, 1));
    return geometry;
  });
  const material = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute float shade; varying vec2 vUv; varying float vShade;
      void main() { vUv = uv; vShade = shade; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vShade;
      void main() {
        float d = length(vUv - .5) * 2.0;
        gl_FragColor = vec4(0.0, 0.0, 0.0, pow(max(0.0, 1.0 - d), 1.6) * vShade);
      }
    `,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  leavesCover(material);
  const mesh = new THREE.Mesh(mergeGeometries(parts), material);
  mesh.name = 'contact-shadows';
  mesh.renderOrder = 1;
  root.add(mesh);
  return mesh;
}

// Pools of light thrown on the floor by the glowing pieces (collected while an area is built).
const pools = [];
function pool(x, z, radius, color, strength = 1) {
  pools.push({ x, z, radius, color: new THREE.Color(color).multiplyScalar(strength) });
}

// Soft additive glows laid over the floor (following its relief), flickering gently.
function glowPools(root, time, place, items) {
  if (!items.length) return null;
  const parts = [];
  items.forEach((item, index) => {
    const geometry = floorPatch(place, item.x, item.z, item.radius);
    const tint = new Float32Array(geometry.attributes.position.count * 4);
    for (let i = 0; i < tint.length / 4; i++) {
      tint.set([item.color.r, item.color.g, item.color.b, index * .618], i * 4);
    }
    geometry.setAttribute('poolTint', new THREE.BufferAttribute(tint, 4));
    parts.push(geometry);
  });
  const material = new THREE.ShaderMaterial({
    uniforms: { time, impacts: IMPACTS },
    vertexShader: /* glsl */ `
      attribute vec4 poolTint;
      varying vec2 vUv; varying vec4 vTint; varying float vDistance; varying vec3 vWorld;
      void main() {
        vUv = uv; vTint = poolTint; vWorld = position;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vDistance = -view.z;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time;
      varying vec2 vUv; varying vec4 vTint; varying float vDistance; varying vec3 vWorld;
      ${IMPACT_GLSL}
      void main() {
        float d = length(vUv - .5) * 2.0;
        float glow = pow(max(0.0, 1.0 - d), 2.4) * (.82 + .18 * sin(time * 1.7 + vTint.a * 6.28) + 2.5 * impactFlare(vWorld, time));
        glow *= 1.0 - smoothstep(45.0, 80.0, vDistance);
        gl_FragColor = vec4(vTint.rgb * glow * .55, 1.0);
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
  leavesCover(material);
  const mesh = new THREE.Mesh(mergeGeometries(parts), material);
  mesh.name = 'glow-pools';
  mesh.renderOrder = 2;
  root.add(mesh);
  return mesh;
}

// A rod bacterium with a whipping flagellum, pointing down +z.
function bacteriumGeometry(spiral = false) {
  const parts = [];
  if (spiral) {
    const points = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      points.push(new THREE.Vector3(Math.cos(t * TAU * 2) * .09, Math.sin(t * TAU * 2) * .09, (t - .5) * .8));
    }
    parts.push(new THREE.TubeGeometry(new SplineCurve(points), 40, .07, 6));
  } else {
    const body = new THREE.CapsuleGeometry(.12, .42, 3, 8);
    body.rotateX(Math.PI / 2);
    parts.push(body);
  }
  const tail = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    tail.push(new THREE.Vector3(Math.sin(t * TAU * 1.5) * .07 * t, 0, -.32 - t * .7));
  }
  parts.push(new THREE.TubeGeometry(new SplineCurve(tail), 14, .018, 4));
  for (const part of parts) part.deleteAttribute('uv');
  return mergeGeometries(parts);
}

// Schools of microbes swimming loops through the air, each fish-like member weaving in place.
function schools(root, random, { geometry, color, glow, strength = .6, schoolCount = 4, members = 18, height = [4, 12], size = [.8, 1.3] }) {
  const material = new THREE.MeshStandardMaterial({ color, emissive: glow, emissiveIntensity: strength, roughness: .4 });
  const groups = [];
  for (let k = 0; k < schoolCount; k++) {
    const angle = random() * TAU, r = Math.sqrt(random()) * .6;
    groups.push({
      x: Math.cos(angle) * FLOOR_X * r, z: Math.sin(angle) * FLOOR_Z * r, y: height[0] + random() * (height[1] - height[0]),
      radius: 7 + random() * 9, squash: .6 + random() * .6, speed: (2.2 + random() * 1.6) * (random() < .5 ? -1 : 1), phase: random() * TAU,
      members: Array.from({ length: members }, () => ({
        forward: (random() - .5) * 4, side: (random() - .5) * 2.6, up: (random() - .5) * 1.4,
        phase: random() * TAU, s: size[0] + random() * (size[1] - size[0]),
      })),
    });
  }
  const mesh = new THREE.InstancedMesh(geometry, material, schoolCount * members);
  mesh.frustumCulled = false;
  root.add(mesh);
  const center = new THREE.Vector3(), ahead = new THREE.Vector3(), forward = new THREE.Vector3(), side = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), target = new THREE.Vector3();
  const pathAt = (group, a, out) => out.set(group.x + Math.cos(a) * group.radius, group.y + Math.sin(a * 2) * 1.2,
    group.z + Math.sin(a) * group.radius * group.squash);
  return {
    mesh,
    update(t, visible = 1) {
      let index = 0;
      for (const group of groups) {
        const a = group.phase + t * group.speed / group.radius;
        pathAt(group, a, center);
        pathAt(group, a + .05 * Math.sign(group.speed), ahead);
        forward.subVectors(ahead, center).normalize();
        side.crossVectors(up, forward).normalize();
        for (const member of group.members) {
          if (index >= mesh.instanceMatrix.count * visible) break;
          const weave = Math.sin(t * 3 + member.phase);
          point.copy(center).addScaledVector(forward, member.forward).addScaledVector(side, member.side + weave * .25)
            .addScaledVector(up, member.up + Math.cos(t * 2.3 + member.phase) * .2);
          scatter(point, t);
          target.copy(point).add(forward).addScaledVector(side, weave * .35);
          matrix.lookAt(target, point, up);
          matrix.setPosition(point);
          matrix.scale(scale.setScalar(member.s));
          mesh.setMatrixAt(index++, matrix);
        }
      }
      mesh.count = index;
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

// An arch of a giant medical stent spanning the arena from wall to wall at `z`: two rails braced
// by a zigzag lattice, with a chase of running lights.
const STENT_ARCHES = [-grow(17), grow(17)];
// (Wide enough that both rails come down past the edge a suit can walk to.)
const stentHalf = z => FLOOR_X * Math.sqrt(Math.max(0, 1 - (z / FLOOR_Z) ** 2)) * 1.06;
function stentArch(root, time, z, place) {
  const half = stentHalf(z);
  const height = Math.min(roofHeight(0, z) - 2, 21);
  const at = (theta, offset) => new THREE.Vector3(Math.cos(theta) * half, Math.sin(theta) * height - .6, z + offset);
  const rails = [], struts = [], lights = [];
  const width = 1.7, steps = 44;
  for (const offset of [-width, width]) {
    const points = Array.from({ length: 61 }, (_, i) => at(i / 60 * Math.PI, offset));
    rails.push(new THREE.TubeGeometry(new SplineCurve(points), 120, .2, 7));
  }
  let length = 0;
  for (let i = 0; i < steps; i++) {
    const a = at(i / steps * Math.PI, i % 2 ? width : -width), b = at((i + 1) / steps * Math.PI, i % 2 ? -width : width);
    struts.push(new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 1, .1, 5));
    const light = new THREE.SphereGeometry(.26, 8, 6);
    light.translate(b.x, b.y, b.z);
    length += a.distanceTo(b);
    stamp(light, length);
    lights.push(light);
  }
  const metal = new THREE.MeshStandardMaterial({ color: 0xc8d4dc, metalness: .55, roughness: .3, emissive: 0x1a9aa6, emissiveIntensity: .8 });
  root.add(new THREE.Mesh(mergeGeometries([...rails, ...struts].map(part => { part.deleteAttribute('uv'); return part; })), metal));
  root.add(new THREE.Mesh(mergeGeometries(lights), pulsing(new THREE.MeshStandardMaterial({ color: 0x1a3a44, emissive: 0x2ab8d8, emissiveIntensity: .8, roughness: .3, fog: false }),
    time, { color: 0x9af4ff, speed: 22, spacing: 14, tail: 5, strength: 3.6 }, 'stent')));
  // Its feet throw light on the floor.
  for (const side of [-1, 1]) { pool(side * half * .97, z, 5, 0x5ae0ff, .8); contact(side * half * .99, z, 3.2, .5); }
}

// ------------------------------------------------------------------ per area

// The brain's neural storm: every 12 s a wave rolls out from the Mega Virus's wall.
const STORM = { origin: [0, -20], period: 12, speed: 13, width: 3.2, reach: 110, color: 0xb08aff, strength: 2.6 };

// The heart's pacemaker hangs from the roof off to one side of the blood river that crosses it.
const PACEMAKER = [16, 20];

function* bloodstream(root, random, time, place, area) {
  const updates = [];
  // Capillary networks across the roof, carrying the heartbeat out from their hubs.
  const parts = [];
  const heart = area === 'heart';
  for (let i = 0; i < (heart ? 7 : 6); i++) {
    // The heart's networks all fan out from its pacemaker at the top of the roof, firing together.
    const angle = random() * TAU, r = heart ? .2 + random() * .55 : .15 + random() * .65;
    const [hx, hz] = heart && !i ? PACEMAKER : [Math.cos(angle) * ROOF_X * r, Math.sin(angle) * ROOF_Z * r];
    roofNetwork(random, hx, hz, {
      depth: 3, length: 7.5, radius: heart ? .22 : .3, taper: .68, shrink: .8, spread: .8, wander: .5, roots: heart && !i ? 6 : 3, extra: .35,
      along: heart ? 0 : random() * 30,
    }, parts);
    yield;
  }
  // (In the artery they leave the light to the great mouth.)
  const network = new THREE.Mesh(mergeGeometries(parts), pulsing(bioMaterial('neural', [1, 1], {
    color: heart ? 0xe8c8b8 : 0xd84048, emissive: heart ? 0x603018 : 0x701018, emissiveIntensity: 1, roughness: .38, clearcoat: .7,
  }), time, heart
    ? { color: 0xfff0b0, speed: 26, spacing: 26 * 1.15, tail: 6, strength: 3.2 }
    : { color: 0xff6a3a, speed: 11, spacing: 13.5, tail: 6, strength: area === 'artery' ? 1.1 : 3 }, heart ? 'purkinje' : 'capillary'));
  root.add(network);
  yield;
  // Cholesterol crystals erupting from fatty plaques at the walls (the heart's walls hold its valves).
  if (!heart) {
    // They keep clear of the great mouth and of every vessel low enough to meet one in the artery, of
    // the two tunnels, the feet of the veins over them and those of the stent's arches in the junction.
    const avoid = area === 'artery' ? [[ARTERY_MOUTH.x, ARTERY_MOUTH.z, 24], ...arteryVesselFootprints(7, 4.6)]
      : [...Object.values(JUNCTION_INLETS).flatMap(({ x, z }) => [[4, -1, 10.5], [14, -11, 10], [11, 26.6, 6]].map(([dx, dz, r]) => [x + Math.sign(x) * dx, z + dz, r])),
        ...STENT_ARCHES.flatMap(z => [-1, 1].map(side => [side * stentHalf(z), z, 9]))];
    const spots = wallSpots(random, area, 7, { min: .97, max: 1.02, avoid });
    cholesterolPlaques(root, random, spots, time, place);
  }
  yield;
  // The great vessels stand in their own shade where they come up out of the floor.
  if (area === 'artery') for (const [x, z, r] of arteryVesselFeet()) contact(x, z, r * 2.1, .85);
  if (area === 'junction') for (const z of STENT_ARCHES) stentArch(root, time, z, place);
  if (heart) {
    // The pacemaker: a knot of wound fibres at the top of the roof that lights up with every beat,
    // hottest in the middle and along its strands, dark again in between.
    const node = lumpySphere(2, .24, 7);
    // Turned so its texture's mirrored pole looks along the roof and not down at the player.
    node.rotateX(Math.PI / 2);
    node.scale(3.6, 2, 3.6);
    node.translate(PACEMAKER[0], roofHeight(...PACEMAKER) - 1.4, PACEMAKER[1]);
    // It shines through the haze like the light it is.
    const material = bioMaterial('neural', [3, 2], { color: 0xa85a48, emissive: 0xff7a30, emissiveIntensity: 1, roughness: .4, clearcoat: .6, fog: false });
    material.normalScale.set(1.6, 1.6);
    material.onBeforeCompile = shader => {
      shader.uniforms.beatTime = time;
      shader.fragmentShader = 'uniform float beatTime;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float beatPhase = fract(beatTime / 1.15);
  float beat = beatPhase < .38 ? sin(beatPhase / .38 * 3.14159) : 0.0;
  float wound = smoothstep(.08, .2, texture2D(map, vMapUv).g), heart = saturate(dot(normal, normalize(vViewPosition)));
  totalEmissiveRadiance = (emissive * (.2 + 1.3 * wound) * (.25 + .75 * heart * heart) * (.8 + 3.0 * beat)
    + vec3(1.0, .72, .34) * beat * wound * heart * heart * heart * 2.5);`);
    };
    material.customProgramCacheKey = () => 'landmark-pacemaker';
    root.add(new THREE.Mesh(node, material));
    ripples(root, time, place, area, { origin: PACEMAKER, period: 1.15, speed: 30, width: 2, reach: 34, color: 0xff6a3a, strength: .2 });
    focus.push([PACEMAKER[0], roofHeight(...PACEMAKER) - 2, PACEMAKER[1]]);
  }
  const swarm = antibodies(root, random, heart ? 22 : 28, { color: 0xc89a70, glow: 0x803a10, strength: .35, high: [4, 14] });
  updates.push((t, high) => swarm.update(t, high ? Infinity : 14));
  return updates;
}

// Bronchiole trees that breathe. Each vertex carries `breathe`: xyz is how far it moves at full
// inhale (the tree stretching away from its root in the roof), w how far it swells along its normal
// (an airway by its radius, an alveolar sac by more), from a little collapsed at the end of the
// exhale to wide open at the top of the inhale. The inflation reaches the tips a moment after the
// root, as the air would. `inhale` is the share of each breath spent breathing in.
const BREATH_STRETCH = .06, BREATH_LAG = .006 / BREATH_STRETCH;

function breathCurve(phase, inhale) {
  const s = phase < inhale ? phase / inhale : (1 - phase) / (1 - inhale);
  return s * s * (3 - 2 * s);
}

function breathing(material, inhale, key) {
  const breath = { value: 0 };
  material.onBeforeCompile = shader => {
    shader.uniforms.breathPhase = breath;
    shader.vertexShader = `uniform float breathPhase;
attribute vec4 breathe;
float breathCurve(float phase) {
  float s = phase < ${inhale.toFixed(4)} ? phase / ${inhale.toFixed(4)} : (1.0 - phase) / ${(1 - inhale).toFixed(4)};
  return s * s * (3.0 - 2.0 * s);
}
` + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  float breath = breathCurve(fract(breathPhase - length(breathe.xyz) * ${BREATH_LAG.toFixed(4)}));
  transformed += breathe.xyz * breath + objectNormal * (breathe.w * (breath - 0.3));`);
  };
  material.customProgramCacheKey = () => 'landmark-breath-' + key;
  material.userData.breath = breath;
  return material;
}

// Sets `breathe` on a geometry already in place: it stretches from `root` and swells by swell(i).
function breatheFrom(geometry, root, swell) {
  const position = geometry.attributes.position;
  const values = new Float32Array(position.count * 4);
  for (let i = 0; i < position.count; i++) {
    values[i * 4] = (position.getX(i) - root.x) * BREATH_STRETCH;
    values[i * 4 + 1] = (position.getY(i) - root.y) * BREATH_STRETCH;
    values[i * 4 + 2] = (position.getZ(i) - root.z) * BREATH_STRETCH;
    values[i * 4 + 3] = swell(i);
  }
  geometry.setAttribute('breathe', new THREE.BufferAttribute(values, 4));
  geometry.deleteAttribute('along');
  return geometry;
}

function lungs(root, random, time) {
  const updates = [];
  // Bronchiole trees hanging from the roof, alveolar clusters at their tips, breathing.
  const parts = [], tips = [];
  for (let i = 0; i < 7; i++) {
    const angle = i / 7 * TAU + random() * .5, r = .35 + random() * .5;
    const x = Math.cos(angle) * FLOOR_X * r, z = Math.sin(angle) * FLOOR_Z * r;
    const start = new THREE.Vector3(x, roofHeight(x, z) + .5, z);
    const firstPart = parts.length, firstTip = tips.length;
    branching(random, start, new THREE.Vector3(0, -1, 0), {
      depth: 4, length: 3.6, radius: .75, taper: .66, shrink: .76, spread: .75, wander: .3, lift: .05, extra: .2, along: random() * 20, flare: 1.6,
    }, parts, tips);
    for (const part of parts.slice(firstPart)) {
      const { along } = part.attributes;
      breatheFrom(part, start, index => along.getY(index) * .5);
    }
    for (const tip of tips.slice(firstTip)) tip.root = start;
  }
  // Keep every tip above head height.
  const sacs = [];
  for (const tip of tips) {
    if (tip.at.y < 9) tip.at.y = 9 + random();
    const count = 2 + Math.floor(random() * 3);
    for (let i = 0; i < count; i++) {
      const radius = .38 + random() * .3;
      const sac = lumpySphere(-1 / 3, .14, sacs.length % 5);
      sac.scale(radius, radius, radius);
      sac.translate(tip.at.x + (random() - .5) * .9, tip.at.y + (random() - .5) * .9, tip.at.z + (random() - .5) * .9);
      sacs.push(breatheFrom(sac, tip.root, () => radius));
    }
  }
  // One breath per exhale cycle: a slow inhale through the lull and the warning, then the trees
  // collapse as the exhale blasts out. A gentle pull keeps the breathing in step with the hazard
  // without ever jumping: after a restart a breath or two just quickens or slows.
  const { recovery, warning, active } = ORGAN_MISSIONS.lungs.hazard;
  const cycle = recovery + warning + active, inhale = (recovery + warning) / cycle;
  const material = reactive(breathing(bioMaterial('mucosa', [1, 1], {
    color: 0xf8c8d2, emissive: 0x4a1424, emissiveIntensity: 1, roughness: .32, clearcoat: .9, clearcoatRoughness: .15,
  }), inhale, 'bronchiole'), time, 'bronchiole');
  root.add(new THREE.Mesh(mergeGeometries([...parts, ...sacs]), material));
  let phase = 0;
  updates.push((t, high, sim, dt = 0) => {
    const organ = sim?.organ;
    let rate = 1 / cycle;
    if (organ) {
      const into = organ.phase === 'recovery' ? recovery - organ.remaining
        : organ.phase === 'warning' ? recovery + warning - organ.remaining : cycle - organ.remaining;
      let error = into / cycle - phase;
      error -= Math.round(error);
      rate *= 1 + Math.max(-.7, Math.min(.7, error * 3));
    }
    phase = (phase + dt * rate) % 1;
    material.userData.breath.value = phase;
    // The tissue flushes a little as it fills.
    material.emissiveIntensity = .55 + .5 * breathCurve(phase, inhale);
  });
  // Great surfactant bubbles drifting overhead, their films shifting through the rainbow.
  const bubble = glassy(time, { core: 0xffffff, rim: 0xd8f0ff, opacity: .01, rimPower: 3.2, film: 1, rimAlpha: .5 });
  const items = [];
  for (let i = 0; i < 12; i++) {
    const angle = random() * TAU, r = Math.sqrt(random()) * .8;
    items.push({ x: Math.cos(angle) * FLOOR_X * r, z: Math.sin(angle) * FLOOR_Z * r, y: 10 + random() * 7,
      s: 1.2 + random() * 2.2, phase: random() * TAU, speed: .12 + random() * .1, rx: 0, ry: 0 });
  }
  const bubbles = drifters(root, new THREE.SphereGeometry(1, 28, 18), bubble, items, { bob: 1.4, roam: 4, tumble: .1 });
  bubbles.mesh.renderOrder = 4;
  updates.push((t, high) => bubbles.update(t, high ? Infinity : 6));
  return updates;
}

// Where the two bronchi open in the wall of the lungs (organ-world.mjs), and how far out of the
// middle of a mouth its widest ring of cartilage stands.
export const BRONCHUS_MOUTHS = [-1, 1].map(side => beyondRim(side * grow(21.75), grow(-50.025), 1.63));
export const BRONCHUS_REACH = 9.3;

// Where the stomach's landmarks stand, past the edge of the floor a suit can reach: its vents,
// and the geodes of acid crystal between them.
function gastricStands(random) {
  const vents = wallSpots(random, 'stomach', 6, { min: .88, max: .93 });
  for (const vent of vents) {
    vent.height = 6 + random() * 5; vent.base = 2.2 + random(); vent.lean = (random() - .5) * .25;
    [vent.x, vent.z] = beyondRim(vent.x, vent.z, vent.base * 1.08 + .5);
  }
  const geodes = wallSpots(random, 'stomach', 7, { min: .97, max: 1.02, avoid: [...vents.map(vent => [vent.x, vent.z, 10]), [0, -FLOOR_Z, 16]] });
  // (A burst stands 1.5 m out from its spot, and its outer crystals lean 2.6 m further.)
  for (const geode of geodes) [geode.x, geode.z] = beyondRim(geode.x, geode.z, 4.4);
  return { vents, geodes };
}

// The folds of the stomach's lining part round them, and round the pylorus in its far wall: a point
// (metres) on a fold of that thickness at height y, moved back to pass behind whatever stands there.
export const PYLORUS_Z = -(RIM.z + 1.9);
let stands;
export function behindStands(x, z, y, thick) {
  if (!stands) {
    const { vents, geodes } = standsOf('stomach');
    stands = [...vents.map(({ x, z, inward, base }) => ({ x, z, inward, wide: base, deep: base * .5, top: 99 })),
      ...geodes.map(({ x, z, inward }) => ({ x: x + inward.x * 1.5, z: z + inward.z * 1.5, inward, wide: 1.8, deep: .9, top: 5 })),
      { x: 0, z: PYLORUS_Z, inward: { x: 0, z: 1 }, wide: 7, deep: 10, top: 9 }];
  }
  let push = 0, away;
  for (const { x: standX, z: standZ, inward, wide, deep, top } of stands) {
    const dx = x - standX, dz = z - standZ, behind = -dx * inward.x - dz * inward.z, aside = Math.abs(dx * inward.z - dz * inward.x);
    if (behind < -15) continue;
    const near = (1 - THREE.MathUtils.smoothstep(aside, wide, wide + thick + 4.5)) * (1 - THREE.MathUtils.smoothstep(y - thick, top, top + 2));
    if (near * (deep + thick - behind) > push) { push = near * (deep + thick - behind); away = inward; }
  }
  return push ? [x - away.x * push, z - away.z * push] : [x, z];
}
// A fold on its way round what it must keep clear of. `points` are its own from end to end, `clear`
// moves one of them out of the way: each is moved as far as any within SWEEP metres of it must be,
// eased over as many metres again. So the fold starts out of line well before what stands there and
// comes back as slowly, and never bends on the spot.
const SWEEP = 12;
export function sweepClear(points, clear) {
  const pushes = points.map(point => clear(...point).map((to, axis) => to - point[axis * 2]));
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(...points[i].map((value, axis) => value - points[i - 1][axis])));
  const near = (i, each) => { for (let k = 0; k < points.length; k++) if (Math.abs(along[k] - along[i]) < SWEEP) each(k, (along[k] - along[i]) / SWEEP); };
  const furthest = pushes.map((push, i) => {
    let most = push;
    near(i, k => { if (Math.hypot(...pushes[k]) > Math.hypot(...most)) most = pushes[k]; });
    return most;
  });
  return points.map(([x, y, z], i) => {
    let moveX = 0, moveZ = 0, total = 0;
    near(i, (k, off) => {
      const weight = (1 - off * off) ** 2;
      moveX += furthest[k][0] * weight; moveZ += furthest[k][1] * weight; total += weight;
    });
    return [x + moveX / total, y, z + moveZ / total];
  });
}

function stomach(root, random, time, place) {
  const updates = [];
  const { vents: spots, geodes } = gastricStands(random);
  // Gastric vents: rough chimneys venting glowing acid plumes.
  const vents = [], mouths = [];
  for (const spot of spots) {
    const { height, base, lean } = spot;
    focus.push([spot.x, 5, spot.z]);
    const profile = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      const radius = THREE.MathUtils.lerp(base, base * .45, t ** .7) * (1 + .08 * Math.sin(t * 17 + spot.angle * 5)) + (t > .9 ? (t - .9) * 4 : 0);
      profile.push(new THREE.Vector2(radius, t * height));
    }
    // Turned down into the throat so the mouth reads as hollow.
    profile.push(new THREE.Vector2(base * .3, height - .6));
    const chimney = new THREE.LatheGeometry(profile, 14);
    const y = floorAt(place, spot.x, spot.z) - .4;
    chimney.rotateZ(lean);
    chimney.translate(spot.x, y, spot.z);
    vents.push(chimney);
    const mouth = new THREE.CircleGeometry(base * .5, 16);
    mouth.rotateX(-Math.PI / 2);
    mouth.rotateZ(lean);
    mouth.translate(spot.x - Math.sin(lean) * (height - .7), y + height - .5, spot.z);
    mouths.push(mouth);
    spot.top = [spot.x - Math.sin(lean) * height, y + height, spot.z];
    contact(spot.x, spot.z, base * 2.2, .6);
  }
  root.add(new THREE.Mesh(mergeGeometries(vents), bioMaterial('mucosa', [2, 3], { color: 0x9a6a48, roughness: .55, clearcoat: .5,
    emissive: 0x1a1404, emissiveIntensity: .4 })));
  root.add(new THREE.Mesh(mergeGeometries(mouths), new THREE.MeshBasicMaterial({ color: 0xd8ff6a })));
  // Their plumes: glowing bubbles rising from each mouth.
  particles(root, time, 420, i => {
    const [x, y, z] = spots[i % spots.length].top;
    return [x + (random() - .5) * 1.2, y - .3, z + (random() - .5) * 1.2];
  }, { rise: 1, height: 11, size: .34, speed: .16, color: 0xd8ff7a, style: 'soft', opacity: .9 });
  particles(root, time, 160, i => {
    const [x, y, z] = spots[i % spots.length].top;
    return [x + (random() - .5) * 1.6, y, z + (random() - .5) * 1.6];
  }, { rise: 1, height: 9, size: .5, speed: .1, color: 0xeaff9a, style: 'bubble', opacity: .8 });
  // Acid crystal geodes between the vents.
  for (const spot of geodes) spot.y = floorAt(place, spot.x, spot.z);
  crystals(root, random, geodes, { color: 0xc8ff8a, glow: 0x7ad62a, size: [1.6, 4.8], strength: .75 });
  for (const spot of spots) pool(spot.x + spot.inward.x * 3, spot.z + spot.inward.z * 3, 8, 0xb8ff4a, 1);
  for (const spot of geodes) pool(spot.x + spot.inward.x * 2, spot.z + spot.inward.z * 2, 5, 0x8aff3a, .8);
  // Spiral bacteria corkscrewing through the acid haze.
  const swim = schools(root, random, { geometry: bacteriumGeometry(true), color: 0xd8c890, glow: 0x5a4a10, strength: .5, schoolCount: 4, members: 16 });
  updates.push((t, high) => swim.update(t, high ? 1 : .5));
  return updates;
}

function intestines(root, random, time) {
  const updates = [];
  // Jelly protists drifting overhead, their bells pulsing, glowing tentacles trailing beneath.
  const bellProfile = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14, angle = t * Math.PI * .55;
    bellProfile.push(new THREE.Vector2(Math.sin(angle) * (1 + .1 * Math.sin(t * 20) * t), Math.cos(angle) * .8));
  }
  const bellGeometry = new THREE.LatheGeometry(bellProfile, 24);
  const innerGeometry = new THREE.SphereGeometry(.45, 14, 10);
  innerGeometry.translate(0, .35, 0);
  const bellMaterial = glassy(time, { core: 0xffb070, rim: 0xffe8b0, opacity: .16, rimPower: 1.6 });
  const coreMaterial = new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, opacity: .65, blending: THREE.AdditiveBlending, depthWrite: false });
  const tentacleMaterial = pulsing(new THREE.MeshStandardMaterial({
    color: 0xffd8b0, emissive: 0x803810, emissiveIntensity: .6, transparent: true, opacity: .8, roughness: .5,
  }), time, { color: 0xffb050, speed: 2.4, spacing: 3.2, tail: 1.2, strength: 2.2 }, 'tentacle');
  const jellies = [];
  for (let i = 0; i < 9; i++) {
    const group = new THREE.Group();
    const bell = new THREE.Mesh(bellGeometry, bellMaterial);
    bell.renderOrder = 4;
    const core = new THREE.Mesh(innerGeometry, coreMaterial.clone());
    group.add(bell, core);
    const parts = [];
    const arms = 7 + Math.floor(random() * 4);
    for (let k = 0; k < arms; k++) {
      const angle = k / arms * TAU, r = .55 + random() * .3, length = 2.5 + random() * 3;
      const points = [];
      for (let s = 0; s <= 6; s++) {
        const t = s / 6;
        points.push([Math.cos(angle) * r * (1 - t * .3) + Math.sin(t * 6 + k) * .2 * t, -length * t, Math.sin(angle) * r * (1 - t * .3) + Math.cos(t * 5 + k) * .2 * t]);
      }
      parts.push(limb(points, .07, .02, random() * 3, random() * 3 + length, 12, 4));
    }
    group.add(new THREE.Mesh(mergeGeometries(parts), tentacleMaterial));
    const angle = random() * TAU, r = Math.sqrt(random()) * .78;
    const size = 1.3 + random() * 1.2;
    group.scale.setScalar(size);
    root.add(group);
    jellies.push({ group, bell, core, x: Math.cos(angle) * FLOOR_X * r, z: Math.sin(angle) * FLOOR_Z * r, y: 12 + random() * 5,
      phase: random() * TAU, rate: .55 + random() * .3, size });
  }
  // Every 9 s a flash runs from jelly to jelly across the bend.
  jellies.sort((a, b) => a.x - b.x);
  updates.push(t => {
    const cascade = t % 9;
    jellies.forEach((jelly, order) => {
      const flash = Math.exp(-((cascade - order * .3) ** 2) * 18);
      jelly.core.material.color.setHex(0xffc070).multiplyScalar(1 + flash * 3);
    });
    for (const jelly of jellies) {
      const beat = t * jelly.rate + jelly.phase;
      // Each contraction pushes it up a little; it sinks back between.
      const squeeze = Math.max(0, Math.sin(beat * TAU)) ** 2;
      jelly.bell.scale.set(1 - .16 * squeeze, 1 + .12 * squeeze, 1 - .16 * squeeze);
      jelly.group.position.set(jelly.x + Math.sin(t * .05 + jelly.phase) * 6, jelly.y + Math.sin(beat * TAU - 1) * .35 + Math.sin(t * .1 + jelly.phase) * 1.5,
        jelly.z + Math.cos(t * .04 + jelly.phase) * 6);
      jelly.group.rotation.set(Math.sin(t * .3 + jelly.phase) * .12, t * .05, Math.cos(t * .25 + jelly.phase) * .12);
    }
  });
  const swim = schools(root, random, { geometry: bacteriumGeometry(), color: 0xffd890, glow: 0x804010, strength: .6, schoolCount: 5, members: 18 });
  updates.push((t, high) => swim.update(t, high ? 1 : .5));
  return updates;
}

// A bacteriophage, 8 m tall before scaling. Per vertex `capsid` is where it lies on its facet of the
// head (barycentric, zero off the head) and its height on it, and `along` (x) what it is: 1 the
// head, 2 the knobs at the head's corners, 0 the rest.
function phageGeometry(random) {
  const parts = [], point3 = (r, angle, y) => new THREE.Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r);
  // The head: a stretched icosahedron, its facets flat and its corners capped with a knob.
  const head = new THREE.IcosahedronGeometry(1.5, 0);
  head.scale(1, 1.3, 1);
  head.computeVertexNormals();
  const capsid = new Float32Array(60 * 4), knobs = new Map();
  const at = head.attributes.position;
  for (let i = 0; i < 60; i++) {
    capsid[i * 4 + i % 3] = 1;
    capsid[i * 4 + 3] = at.getY(i);
    knobs.set([at.getX(i), at.getY(i), at.getZ(i)].map(v => v.toFixed(2)).join(), new THREE.Vector3().fromBufferAttribute(at, i));
  }
  head.setAttribute('capsid', new THREE.BufferAttribute(capsid, 4));
  head.translate(0, 6.95, 0);
  parts.push(stamp(head, 1));
  for (const corner of knobs.values()) {
    const knob = lumpySphere(-2 / 3, 0, 1);
    knob.scale(.17, .17, .17);
    knob.translate(corner.x * 1.01, corner.y * 1.01 + 6.95, corner.z * 1.01);
    parts.push(stamp(knob, 2));
  }
  // The collar and its whiskers.
  const collar = [[.3, 4.78], [.62, 4.84], [.66, 4.96], [.44, 5.02], [.5, 5.12], [.42, 5.3]];
  parts.push(stamp(new THREE.LatheGeometry(collar.map(([r, y]) => new THREE.Vector2(r, y)), 12), 0));
  for (let k = 0; k < 6; k++) {
    const angle = k / 6 * TAU;
    parts.push(stamp(strand([point3(.55, angle, 4.9), point3(1.05, angle + .1, 4.6), point3(1.3, angle + .25, 4.0)],
      { radius: t => .045 - .03 * t, segments: 5, radial: 4, ends: [0, .1] }), 0));
  }
  // The contractile sheath: rings of six protein lobes, each turned a little on the last, so the
  // lobes wind down it in six threads.
  const rows = 23, around = 24, sheath = new THREE.CylinderGeometry(1, 1, 1, around, rows * 2, true);
  const p = sheath.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = .5 - p.getY(i), angle = Math.atan2(p.getZ(i), p.getX(i)), ring = Math.round(t * rows * 2);
    const r = .39 + (ring % 2 ? .065 * (.55 + .45 * Math.cos(6 * angle + ring * .28)) : -.02);
    p.setXYZ(i, Math.cos(angle) * r, 4.82 - t * 3.2, Math.sin(angle) * r);
  }
  sheath.computeVertexNormals();
  parts.push(stamp(sheath, 0));
  // The baseplate, its short pins biting into the wall of the gut, and the long jointed legs.
  const plate = [[.38, 1.78], [.7, 1.72], [.86, 1.55], [.82, 1.38], [.5, 1.3], [.16, 1.12], [0, .95]];
  parts.push(stamp(new THREE.LatheGeometry(plate.map(([r, y]) => new THREE.Vector2(r, y)), 6), 0));
  const shins = [];
  for (let k = 0; k < 6; k++) {
    const angle = k / 6 * TAU + .3, reach = 2.7 + random() * .5, turn = (random() - .5) * .3;
    parts.push(stamp(strand([point3(.66, angle + .5, 1.45), point3(.95, angle + .5, .9), point3(1.05, angle + .5, .1)],
      { radius: t => .1 - .06 * t, segments: 3, radial: 5, ends: [0, .2] }), 0));
    const hip = point3(.74, angle, 1.55), knee = point3(reach * .62, angle + turn, 3.1 + random() * .5), foot = point3(reach, angle + turn * .5, -.1);
    // Thigh and shin, thick at the hip and drawn out to a claw, either side of a knuckle.
    parts.push(stamp(strand([hip, hip.clone().lerp(knee, .5).add(point3(.06, angle, -.08)), knee], { radius: t => .15 - .05 * t + .06 * Math.exp(-t * 9), segments: 5, radial: 6 }), 0));
    const start = parts.reduce((sum, part) => sum + part.attributes.position.count, 0);
    parts.push(stamp(strand([knee, knee.clone().lerp(foot, .5).add(point3(.1, angle, .06)), foot], { radius: t => .1 - .05 * t, segments: 6, radial: 6, ends: [0, .45] }), 0));
    shins.push({ knee, foot, start, end: start + parts.at(-1).attributes.position.count });
    const knuckle = lumpySphere(-2 / 3, 0, 1);
    knuckle.scale(.16, .16, .16);
    knuckle.translate(knee.x, knee.y, knee.z);
    parts.push(stamp(knuckle, 0));
  }
  for (const part of parts) part.deleteAttribute('uv');
  const phage = mergeGeometries(parts);
  phage.userData.shins = shins;
  return phage;
}

// Bends the shins of a phage, so that every foot that would come down where a suit can walk stands
// just past the edge of that instead; the knees stay out over the room.
function drawInFeet({ attributes: { position, normal } }, shins) {
  for (const { knee, foot, start, end } of shins) {
    const [toX, toZ] = beyondRim(foot.x, foot.z, .45), stepX = toX - foot.x, stepZ = toZ - foot.z, height = knee.y - foot.y;
    for (let i = start; i < end; i++) {
      const up = THREE.MathUtils.clamp((position.getY(i) - foot.y) / height, 0, 1), share = 1 - up ** 4;
      position.setXYZ(i, position.getX(i) + stepX * share, position.getY(i), position.getZ(i) + stepZ * share);
      const nx = normal.getX(i), nz = normal.getZ(i), ny = normal.getY(i) + (stepX * nx + stepZ * nz) * 4 * up ** 3 / height, length = Math.hypot(nx, ny, nz);
      normal.setXYZ(i, nx / length, ny / length, nz / length);
    }
  }
}

// The phages' shells. The head is dark glass over the coiled genome that glows inside it: a lattice
// of capsomere bumps covers each facet, and the light escapes along the seams between facets and at
// the corner knobs. Everything below the head is bare, dull metal.
function phageShell(time) {
  const material = new THREE.MeshStandardMaterial({ color: 0x8aa0a8, metalness: .75, roughness: .34, emissive: 0x000000 });
  material.onBeforeCompile = shader => {
    shader.uniforms.pulseTime = time;
    shader.vertexShader = 'attribute vec2 along; attribute vec4 capsid;\nvarying float vPart; varying vec4 vCapsid;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vPart = along.x; vCapsid = capsid;');
    shader.fragmentShader = 'uniform float pulseTime;\nvarying float vPart; varying vec4 vCapsid;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
  float onHead = step(.5, vPart) * step(vPart, 1.5), knob = step(1.5, vPart);
  // The nearest capsomere of the facet's triangular lattice, eight to an edge.
  vec3 lattice = vCapsid.xyz * 8.0, cellAt = floor(lattice + .5), off = abs(lattice - cellAt);
  if (off.x > off.y && off.x > off.z) cellAt.x = 8.0 - cellAt.y - cellAt.z;
  else if (off.y > off.z) cellAt.y = 8.0 - cellAt.x - cellAt.z;
  else cellAt.z = 8.0 - cellAt.x - cellAt.y;
  float capsomere = 1.0 - smoothstep(.22, .5, length(lattice - cellAt) * .7071);
  float seam = min(vCapsid.x, min(vCapsid.y, vCapsid.z)), seamStep = fwidth(seam) * 1.5;
  float seamLight = 1.0 - smoothstep(.006, .016 + max(.018, seamStep), seam);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.02, .07, .06) + .06 * capsomere, onHead);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, .16 + .2 * capsomere, onHead);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor *= 1.0 - onHead * .85;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    // The bumps' slope across the screen, turned into a tilt of the normal; gone once they are finer than a few pixels.
    vec3 across = dFdx(-vViewPosition), down = dFdy(-vViewPosition);
    vec2 slope = vec2(dFdx(capsomere), dFdy(capsomere)) * .055 * onHead * (1.0 - smoothstep(.15, .5, fwidth(lattice.x) + fwidth(lattice.y)));
    vec3 r1 = cross(down, normal), r2 = cross(normal, across);
    float area = dot(across, r1);
    normal = normalize(abs(area) * normal - sign(area) * (slope.x * r1 + slope.y * r2));
  }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float phageBeat = .75 + .25 * sin(pulseTime * 2.2 + vViewPosition.x * .3);
  float phageFacing = saturate(dot(normal, normalize(vViewPosition)));
  // The packed genome, turn upon turn behind the glass, seen best looking straight in.
  float coil = smoothstep(-.2, 1.0, sin(vCapsid.w * 17.0 - pulseTime * .6)) * phageFacing * phageFacing;
  totalEmissiveRadiance += vec3(.12, 1.0, .42) * onHead * phageBeat * (seamLight * 1.35 + coil * .6 * (1.0 - .75 * capsomere) + .03);
  totalEmissiveRadiance += vec3(.3, 1.0, .55) * knob * phageBeat * 1.6;`);
  };
  material.customProgramCacheKey = () => 'landmark-phage';
  return reactive(material, time, 'phage', 0x6aff9a);
}

// A toadstool of the gut's fungal flora, grown from (x, y, z). Per vertex `fungus` is how much it
// glows, the angle round the cap, and how much of the gills shows there.
const CAP_PROFILE = [[0, .5, 0], [.24, .485, 0], [.48, .42, 0], [.7, .31, 0], [.86, .17, .02], [.96, .04, .12], [1, -.05, .6],
  [.975, -.115, 1], [.92, -.12, .95], [.84, -.06, .85], [.62, .06, .8], [.38, .11, .7], [.17, .08, .4]];
function toadstool(random, parts, x, y, z, height, width) {
  const lean = random() * TAU, drift = height * (.08 + random() * .16);
  const top = new THREE.Vector3(x + Math.cos(lean) * drift, y + height, z + Math.sin(lean) * drift);
  const stalk = strand([[x, y - .25, z], [x - Math.cos(lean) * drift * .25, y + height * .35, z - Math.sin(lean) * drift * .25],
    [x + Math.cos(lean) * drift * .45, y + height * .75, z + Math.sin(lean) * drift * .45], top],
  { radius: t => width * (.62 + .1 * Math.sin(t * 7 + lean) + .75 * Math.exp(-t * 9) + .25 * t ** 6), segments: 9, radial: 10, tile: .9, along: [0, 1] });
  const { along } = stalk.attributes;
  const fungus = new Float32Array(along.count * 3), color = new Float32Array(along.count * 3);
  for (let i = 0; i < along.count; i++) {
    const t = along.getX(i);
    fungus[i * 3] = .3 * t ** 3;
    color.set([.5 + .3 * t, .47 + .38 * t, .3 + .22 * t], i * 3);
  }
  stalk.deleteAttribute('along');
  stalk.setAttribute('fungus', new THREE.BufferAttribute(fungus, 3));
  stalk.setAttribute('color', new THREE.BufferAttribute(color, 3));
  parts.push(stalk);
  const radius = width * 2.6 + random() * .4, around = radius > 1.1 ? 26 : 18, phase = random() * TAU;
  const cap = new THREE.LatheGeometry(CAP_PROFILE.map(([r, h]) => new THREE.Vector2(r, h)), around);
  const position = cap.attributes.position, uv = cap.attributes.uv, rings = CAP_PROFILE.length;
  const capFungus = new Float32Array(position.count * 3), capColor = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const [r, h, glow] = CAP_PROFILE[i % rings], angle = Math.floor(i / rings) / around * TAU;
    const wave = r * r * (.05 * Math.sin(angle * 5 + phase) + .035 * Math.sin(angle * 8 - phase * 2));
    position.setXYZ(i, position.getX(i) * (1 + wave), h * 1.05 + wave * .9 * Math.sin(angle * 2 + phase), position.getZ(i) * (1 + wave));
    // Laid flat over the cap, so the skin does not pinch at its middle.
    uv.setXY(i, position.getX(i) * radius * .55 + phase, position.getZ(i) * radius * .55);
    capFungus.set([glow, angle, i % rings > 7 ? 1 : 0], i * 3);
    const under = i % rings > 6 ? 1 : 0, pale = r ** 3;
    capColor.set(under ? [.5, .85, .68] : [.035 + .1 * pale, .15 + .3 * pale, .15 + .2 * pale], i * 3);
  }
  cap.setAttribute('fungus', new THREE.BufferAttribute(capFungus, 3));
  cap.setAttribute('color', new THREE.BufferAttribute(capColor, 3));
  cap.scale(radius, radius, radius);
  cap.rotateZ(-Math.cos(lean) * .22 + (random() - .5) * .16);
  cap.rotateX(Math.sin(lean) * .22 + (random() - .5) * .16);
  cap.translate(top.x, top.y - .1 * radius, top.z);
  parts.push(cap);
}

// The toadstools' skin: dark, wet and freckled on top, lit from beneath by gills that glow.
function toadstoolSkin(time) {
  const material = bioMaterial('biofilm', [1, 1], { color: 0xffffff, vertexColors: true, roughness: .34, clearcoat: .7, clearcoatRoughness: .18, side: THREE.DoubleSide,
    emissive: 0x30ffb0, emissiveIntensity: 1.35 });
  material.normalScale.set(.6, .6);
  // One pass is enough: the caps are closed but for the hole their stalks fill.
  material.forceSinglePass = true;
  material.onBeforeCompile = shader => {
    shader.uniforms.fungusTime = time;
    shader.vertexShader = 'attribute vec3 fungus;\nvarying vec3 vFungus; varying vec3 vFungusAt;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vFungus = fungus; vFungusAt = position;');
    shader.fragmentShader = 'uniform float fungusTime;\nvarying vec3 vFungus; varying vec3 vFungusAt;\n' + shader.fragmentShader
      // The skin's own green would swamp the colours painted on: keep its light and dark.
      .replace('#include <map_fragment>', `float freckle = texture2D(map, vMapUv).g;
  diffuseColor.rgb *= .45 + 1.6 * freckle;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  // Pale freckles on the crown of the cap.
  float crown = (1.0 - vFungus.z) * (1.0 - smoothstep(.0, .3, vFungus.x));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.55, .95, .72), smoothstep(.36, .5, freckle) * .55 * crown * step(vColor.r, .3));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float gillPhase = vFungus.y * 44.0;
  // Blades of light, melting into an even glow where they get finer than the screen can draw.
  float gills = mix(.55, .25 + .75 * pow(.5 + .5 * cos(gillPhase), 1.6), vFungus.z * (1.0 - smoothstep(.8, 2.4, fwidth(gillPhase))));
  float skinFacing = saturate(dot(normal, normalize(vViewPosition)));
  float breath = .82 + .18 * sin(fungusTime * .9 + vFungusAt.x * .35 + vFungusAt.z * .21);
  // Light from the gills soaks through the thin edge of the cap.
  totalEmissiveRadiance *= breath * (vFungus.x * mix(1.0, gills, vFungus.z) + .1 * pow(1.0 - skinFacing, 2.0) * step(vFungus.x, .5));`);
  };
  material.customProgramCacheKey = () => 'landmark-toadstool';
  return reactive(material, time, 'caps');
}

// Where the colon's landmarks stand: its bacteriophages, and colonies of toadstools between them.
function colonStands(random) {
  const phages = wallSpots(random, 'colon', 5, { min: .87, max: .92 });
  for (const phage of phages) {
    phage.size = 1.5 + random() * .5;
    // A suit can walk under the arch of the legs, not into the baseplate and its pins.
    [phage.x, phage.z] = beyondRim(phage.x, phage.z, phage.size * 1.2 + .5);
  }
  return { phages, colonies: wallSpots(random, 'colon', 9, { min: 1, max: 1.05, avoid: phages.map(({ x, z }) => [x, z, 9]) }) };
}

function colon(root, random, time, place) {
  const updates = [];
  const { phages: spots, colonies } = colonStands(random);
  // Bacteriophages landed against the walls, heads glowing with their payload.
  const parts = [];
  for (const spot of spots) {
    const geometry = phageGeometry(random), { size } = spot, { shins } = geometry.userData, floor = floorAt(place, spot.x, spot.z) - .1;
    focus.push([spot.x, 5, spot.z]);
    const put = new THREE.Matrix4().makeScale(size, size, size);
    put.premultiply(matrix.makeRotationZ((random() - .5) * .2)).premultiply(matrix.makeRotationY(random() * TAU));
    // Its feet flat on the floor, the rest leaning out over the room, clear of the wall as that arches in.
    put.premultiply(matrix.set(1, spot.inward.x * .42, 0, spot.x, 0, 1, 0, floor, 0, spot.inward.z * .42, 1, spot.z, 0, 0, 0, 1));
    geometry.applyMatrix4(put);
    for (const { knee, foot } of shins) { knee.applyMatrix4(put); foot.applyMatrix4(put); }
    drawInFeet(geometry, shins);
    parts.push(geometry);
    contact(spot.x, spot.z, 4.6 * size, .55);
  }
  const phages = new THREE.Mesh(mergeGeometries(parts), phageShell(time));
  phages.name = 'phages';
  root.add(phages);
  // Colonies of glowing toadstools.
  const fungi = [];
  for (const spot of colonies) {
    contact(spot.x + spot.inward.x, spot.z + spot.inward.z, 3.4, .45);
    // The tallest grows in the middle; the rest crowd round it, each lower than the last, so the
    // caps shelve over one another without passing through their neighbours' stalks.
    const count = 5 + Math.floor(random() * 4), grown = [];
    for (let i = 0; i < count; i++) {
      const height = i ? 3.6 * (1 - i / count) * (.75 + random() * .3) + .7 : 3.6 + random() * .8, width = .16 + height * .062;
      for (let tries = 0; tries < 12; tries++) {
        const angle = random() * TAU, reach = i ? .9 + random() * 2.1 : 0;
        // Out of a suit's way: the stalk, and the cap too of one no higher than its head.
        const [x, z] = beyondRim(spot.x - spot.inward.x * .4 + Math.cos(angle) * reach, spot.z - spot.inward.z * .4 + Math.sin(angle) * reach,
          width * (height < 3.7 ? 3 : 1.4) + .5);
        if (grown.some(other => Math.hypot(x - other.x, z - other.z) < other.width * 1.4 + width * 2.8)) continue;
        grown.push({ x, z, width });
        toadstool(random, fungi, x, floorAt(place, x, z), z, height, width);
        break;
      }
    }
  }
  const flora = new THREE.Mesh(mergeGeometries(fungi), toadstoolSkin(time));
  flora.name = 'toadstools';
  root.add(flora);
  // Spores rising from them.
  particles(root, time, 220, i => {
    const spot = colonies[i % colonies.length];
    return [spot.x + (random() - .5) * 4, floorAt(place, spot.x, spot.z) + 1 + random() * 2, spot.z + (random() - .5) * 4];
  }, { rise: 1, height: 7, size: .16, speed: .06, color: 0x7affc8, opacity: .8 });
  for (const spot of spots) pool(spot.x, spot.z, 7, 0x6aff9a, .8);
  for (const spot of colonies) pool(spot.x + spot.inward.x, spot.z + spot.inward.z, 5, 0x3affc0, .9);
  const swim = schools(root, random, { geometry: bacteriumGeometry(), color: 0xb8e870, glow: 0x2a6010, strength: .7, schoolCount: 5, members: 20, height: [3, 10] });
  updates.push((t, high) => swim.update(t, high ? 1 : .5));
  return updates;
}

function lymph(root, random, time, place) {
  const updates = [];
  // Every 20 s the swarm closes on a point, as if on an invader, then scatters again.
  const gathering = { x: 0, y: 0, z: 0, pull: 0 };
  const attract = t => {
    const round = Math.floor(t / 20), phase = t / 20 - round;
    gathering.pull = THREE.MathUtils.smoothstep(phase, .45, .6) * (1 - THREE.MathUtils.smoothstep(phase, .78, .9));
    gathering.x = Math.sin(round * 12.9898) * 24;
    gathering.z = Math.cos(round * 7.233) * 34;
    gathering.y = 8 + Math.sin(round * 3.1) * 2;
    return gathering;
  };
  const swarm = antibodies(root, random, 70, { color: 0x9aa8d8, glow: 0x2a4aa0, strength: .45, high: [3, 16], attract });
  updates.push((t, high) => swarm.update(t, high ? Infinity : 30));
  // Germinal centres: big glowing orbs at the walls, churning with lymphocytes.
  const spots = wallSpots(random, 'lymph', 5, { min: .96, max: 1.01 });
  const orb = glassy(time, { core: 0x8ab0ff, rim: 0xe8f0ff, opacity: .12, rimPower: 1.8 });
  for (const spot of spots) {
    const radius = 4.8 + random() * 2;
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 20), orb);
    mesh.position.set(spot.x, floorAt(place, spot.x, spot.z) + radius * .75, spot.z);
    mesh.renderOrder = 4;
    root.add(mesh);
    spot.center = mesh.position.clone();
    contact(spot.x, spot.z, radius * 1.1, .4);
    focus.push([spot.x, mesh.position.y, spot.z]);
    spot.radius = radius;
  }
  particles(root, time, 360, i => {
    const spot = spots[i % spots.length];
    const a = random() * TAU, b = Math.acos(random() * 2 - 1), r = spot.radius * Math.cbrt(random()) * .75;
    return [spot.center.x + Math.sin(b) * Math.cos(a) * r, spot.center.y + Math.cos(b) * r, spot.center.z + Math.sin(b) * Math.sin(a) * r];
  }, { height: .6, size: .3, color: 0xa8c8ff, opacity: .9 });
  for (const spot of spots) pool(spot.center.x + spot.inward.x * 2, spot.center.z + spot.inward.z * 2, spot.radius * 2, 0x6a9aff, .9);
  return updates;
}

function ear(root, random, time, place) {
  const updates = [];
  // The cochlea: a spiral coiled under the roof, sound waves running round it.
  const points = [];
  const turns = 2.6, cx = 0, cz = -grow(8);
  for (let i = 0; i <= 120; i++) {
    const t = i / 120, angle = t * turns * TAU;
    const r = THREE.MathUtils.lerp(26, 4, t);
    const x = cx + Math.cos(angle) * r, z = cz + Math.sin(angle) * r * 1.2;
    points.push(new THREE.Vector3(x, Math.min(roofHeight(x, z) - 2.2, 16 + t * 6), z));
  }
  const spiralLength = new SplineCurve(points).getLength();
  const coil = limb(points, 1.25, .4, 0, spiralLength, 230, 12, { start: 2 });
  const material = pulsing(bioMaterial('leukocyte', [1, 1], {
    color: 0x6a8ab8, emissive: 0x0a1a30, emissiveIntensity: 1, roughness: .45, clearcoat: .6, clearcoatRoughness: .35,
  }), time, { color: 0x8ad8ff, speed: 16, spacing: 11, tail: 4.5, strength: 1.9 }, 'cochlea');
  root.add(new THREE.Mesh(coil, material));
  ripples(root, time, place, 'ear', { origin: [cx, cz], period: 2.4, speed: 11, width: 1, reach: 40, echo: .35, color: 0x7ad8ff, strength: .32 });
  // Resonance strings at the walls: taut glowing fibres from floor to roof, waves running up them.
  const strings = [];
  for (const spot of wallSpots(random, 'ear', 14, { min: .96, max: 1.02 })) {
    pool(spot.x + spot.inward.x * 1.5, spot.z + spot.inward.z * 1.5, 4, 0x7ad8ff, .7);
    for (let k = 0; k < 3; k++) {
      const x = spot.x + (random() - .5) * 2.5, z = spot.z + (random() - .5) * 2.5;
      const bottom = floorAt(place, x, z), top = roofHeight(x, z) - .2;
      const string = new THREE.CylinderGeometry(.05, .05, top - bottom, 5, 24);
      stamp(string, random() * 8, 1);
      string.translate(x, (top + bottom) / 2, z);
      strings.push(string);
    }
  }
  root.add(new THREE.Mesh(mergeGeometries(strings), pulsing(new THREE.MeshStandardMaterial({
    color: 0xd8f0ff, emissive: 0x3a7aaa, emissiveIntensity: 1, roughness: .3,
  }), time, { color: 0xc8f0ff, speed: 7, spacing: 5, tail: 1.6, strength: 2.8 }, 'resonance')));
  return updates;
}

function brain(root, random, time, place) {
  const updates = [];
  // Giant neurons at the walls (clear of the Mega Virus), their dendrites climbing the walls and
  // spreading over the roof, action potentials racing out along them.
  const spots = wallSpots(random, 'brain', 6, { min: .93, max: .98, avoid: [[0, grow(-16), 26]] });
  const parts = [], somas = [];
  // No limb reaches in over the floor a suit walks below the height of its head in a jump.
  const clear = at => {
    const [x, z] = beyondRim(at.x, at.z, 1.1), low = 1 - THREE.MathUtils.smoothstep(at.y, 3.6, 5.4);
    at.set(THREE.MathUtils.lerp(at.x, x, low), at.y, THREE.MathUtils.lerp(at.z, z, low));
  };
  for (const spot of spots) {
    const radius = 1.8 + random() * .8;
    // (Their bodies stand past the edge a suit can walk to.)
    [spot.x, spot.z] = beyondRim(spot.x, spot.z, radius * 1.16 + .5);
    const y = floorAt(place, spot.x, spot.z) + 2.5 + random() * 2.5;
    const center = new THREE.Vector3(spot.x, y, spot.z);
    focus.push([spot.x, y + 3, spot.z]);
    pool(spot.x + spot.inward.x * 2, spot.z + spot.inward.z * 2, 8, 0xffa060, .9);
    const soma = lumpySphere(1, .16, Math.floor(random() * 1e5));
    soma.scale(radius, radius * .85, radius);
    soma.translate(center.x, center.y, center.z);
    stamp(soma, 0);
    somas.push(soma);
    const offset = random() * 40;
    // Up the wall and over the roof.
    branching(random, center, new THREE.Vector3(spot.inward.x * .5, 1, spot.inward.z * .5), {
      depth: 4, length: 5.5, radius: radius * .42, taper: .66, shrink: .82, spread: .7, wander: .4, lift: .08, extra: .3, along: offset, clear,
    }, parts, []);
    // Along the wall on both sides, and down into the floor behind it.
    for (const side of [-1, 1]) {
      const along = new THREE.Vector3(-spot.inward.z * side, .25, spot.inward.x * side);
      branching(random, center, along, { depth: 3, length: 4.5, radius: radius * .3, taper: .64, shrink: .8, spread: .8, wander: .5, extra: .3, along: offset, clear }, parts, []);
    }
    branching(random, center, new THREE.Vector3(spot.inward.x * -.4, -1, spot.inward.z * -.4), {
      depth: 2, length: 2.6, radius: radius * .32, taper: .6, shrink: .8, spread: .9, wander: .4, along: offset, clear,
    }, parts, []);
  }
  // Long axons crossing the roof between neighbouring neurons.
  for (let i = 0; i < spots.length; i++) {
    const a = spots[i], b = spots[(i + 1) % spots.length];
    const points = [];
    for (let k = 0; k <= 16; k++) {
      const t = k / 16;
      const x = THREE.MathUtils.lerp(a.x, b.x, t) * (1 - Math.sin(t * Math.PI) * .45), z = THREE.MathUtils.lerp(a.z, b.z, t) * (1 - Math.sin(t * Math.PI) * .45);
      points.push(new THREE.Vector3(x, roofHeight(x, z) - .6 - Math.sin(t * Math.PI) * 1.5, z));
    }
    parts.push(limb(points, .32, .32, 0, 90, 60, 7));
  }
  const nerve = (color, emissive, pulse, strength) => pulsing(bioMaterial('neural', [1, 1], {
    color, emissive, emissiveIntensity: 1, roughness: .35, clearcoat: .7, clearcoatRoughness: .2,
  }), time, { color: pulse, speed: 10, spacing: 18, tail: 4, strength, sweep: STORM }, 'neuron');
  root.add(new THREE.Mesh(mergeGeometries(parts), nerve(0xb08ae0, 0x2a1052, 0x7ad0ff, 2.4)));
  // The cell bodies glow amber and flare as they fire: the warm lights of a violet and blue chamber.
  root.add(new THREE.Mesh(mergeGeometries(somas), nerve(0xe88850, 0x7a2606, 0xff7828, .8)));
  // The storm's wave across the floor, ahead of it lighting the neurons.
  ripples(root, time, place, 'brain', { ...STORM, strength: .5 });
  return updates;
}

// Where an area's headline pieces stand (for review shots).
const focus = [];

const MIST = {
  artery: { color: 0xa83a3a, opacity: .16 }, junction: { color: 0xa03a40, opacity: .16 }, heart: { color: 0xb04030, opacity: .14 },
  lungs: { color: 0x8098d0, opacity: .07 }, stomach: { color: 0x8a8030, opacity: .07 }, intestines: { color: 0xb070b0, opacity: .05 },
  colon: { color: 0x708848, opacity: .07 }, lymph: { color: 0x8aa8ff, opacity: .1 }, ear: { color: 0x8ac8ff, opacity: .15 },
  brain: { color: 0x6a5ae8, opacity: .1 },
};

const AREAS = { artery: bloodstream, junction: bloodstream, heart: bloodstream, lungs, stomach, intestines, colon, lymph, ear, brain };

// The landmarks draw from their own seed, whatever else an arena is dressed in.
export function landmarkSeed(area) {
  return [...area].reduce((sum, char) => sum * 37 + char.charCodeAt(0), 11) >>> 0;
}
// So an arena's other builders can tell where they stand and leave them room.
export function standsOf(area) {
  return (area === 'colon' ? colonStands : gastricStands)(seeded(landmarkSeed(area)));
}

// Adds an arena's landmarks to `root`. Returns { update(time, sim, dt), setQuality(high) }.
let sharedTime = { value: 0 };

export function* landmarkSteps(area, root, { random, time, place, light = null }) {
  sharedTime = time;
  const group = new THREE.Group();
  group.name = 'landmarks-' + area;
  root.add(group);
  focus.length = 0;
  pools.length = 0;
  shadows.length = 0;
  squash = roofScale(area);
  const made = AREAS[area]?.(group, random, time, place, area) ?? [];
  // (The larger ones are generators.)
  const updates = made.next ? yield* made : made;
  yield;
  group.userData.focus = focus.splice(0);
  // Where the light from the roof comes down, in arenas that have pools of light to add it to.
  for (const { x, z, radius, strength } of pools.length && light ? light.landings : []) {
    if (Math.hypot(x / FLOOR_X, z / FLOOR_Z) < .97) pool(x, z, radius, light.color, strength * .22);
  }
  contactShadows(group, place, shadows.splice(0));
  glowPools(group, time, place, pools.splice(0));
  if (MIST[area]) mist(group, seeded(1234), time, place, MIST[area]);
  let high = true;
  return {
    group,
    update(t, sim, dt) { for (const update of updates) update(t, high, sim, dt); },
    // A blast at (x, y, z) reaching `radius`: nearby glows flare, swarms scatter.
    react(x, y, z, radius, now) {
      const blast = blasts[nextBlast];
      Object.assign(blast, { x, y, z, t: now, reach: Math.max(4, radius * 2.2) });
      IMPACTS.value[nextBlast].set(x, z, now, blast.reach);
      nextBlast = (nextBlast + 1) % blasts.length;
    },
    setQuality(value) { high = value; },
  };
}
