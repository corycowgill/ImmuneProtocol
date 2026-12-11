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
import { ARENA_GROWTH, grow } from './arena-scale.mjs';
import { ORGAN_MISSIONS } from './organs.mjs';
import { bioMaterial, lumpySphere, taperedTube, seeded, SplineCurve } from './level-props.mjs';
import { particles } from './level-details.mjs';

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
export function roofHeight(x, z) {
  const edge = Math.min(1, Math.hypot(x / ROOF_X, z / ROOF_Z));
  return (18.5 + (1 - edge ** 2) * 6.5 + Math.cos(x * .41 + z * .25) * .9) * squash;
}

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

// Emissive pulses running along a mesh's `along` attribute (metres from its root): bright heads
// with fading tails, `spacing` metres apart, moving at `speed` m/s.
// With `sweep`, a wave also rolls across the world from sweep.origin every sweep.period seconds,
// lighting whatever it passes (a neural storm).
function pulsing(material, time, { color, speed = 6, spacing = 14, tail = 8, strength = 2.5, sweep = null }, key) {
  const uniforms = {
    pulseColor: { value: new THREE.Color(color) },
    pulseShape: { value: new THREE.Vector4(speed, spacing, tail, strength) },
  };
  material.onBeforeCompile = shader => {
    shader.uniforms.pulseTime = time;
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'attribute float along;\nvarying float vAlong;\nvarying vec3 vSweepWorld;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vAlong = along;\n  vSweepWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.uniforms.impacts = IMPACTS;
    shader.fragmentShader = 'uniform float pulseTime;\nuniform vec3 pulseColor;\nuniform vec4 pulseShape;\nvarying float vAlong;\nvarying vec3 vSweepWorld;\n' + IMPACT_GLSL +
      shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float pulseX = fract((pulseTime * pulseShape.x - vAlong) / pulseShape.y);
  totalEmissiveRadiance += pulseColor * (exp(-pulseX * pulseShape.y / max(pulseShape.z, .01) * 4.0) * pulseShape.w);
  totalEmissiveRadiance += pulseColor * impactFlare(vSweepWorld, pulseTime) * pulseShape.w * 1.2;
  ${sweep ? `totalEmissiveRadiance += ${glslColor(sweep.color)} * ${waveGlsl(sweep, 'vSweepWorld.xz', 'pulseTime')} * ${sweep.strength.toFixed(2)};` : ''}`);
  };
  material.customProgramCacheKey = () => 'landmark-pulse-' + key;
  material.userData.pulse = uniforms;
  return material;
}

// Glowing glass: a soft core and a bright rim (a jelly, a bubble, a germinal centre). `film`
// shifts the rim's hue round the rainbow like a soap film.
function glassy(time, { core, rim, opacity = .3, rimPower = 2.2, film = 0, additive = false, rimAlpha = 1 }) {
  return new THREE.ShaderMaterial({
    uniforms: { time, core: { value: new THREE.Color(core) }, rim: { value: new THREE.Color(rim) }, opacity: { value: opacity } },
    vertexShader: /* glsl */ `
      varying vec3 vNormal; varying vec3 vView; varying vec3 vLocal;
      void main() {
        vLocal = position;
        #ifdef USE_INSTANCING
          vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vNormal = normalize(mat3(modelMatrix * instanceMatrix) * normal);
        #else
          vec4 world = modelMatrix * vec4(position, 1.0);
          vNormal = normalize(mat3(modelMatrix) * normal);
        #endif
        vView = normalize(cameraPosition - world.xyz);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time, opacity; uniform vec3 core, rim;
      varying vec3 vNormal; varying vec3 vView; varying vec3 vLocal;
      void main() {
        float facing = abs(dot(normalize(vNormal), normalize(vView)));
        float edge = pow(1.0 - facing, ${rimPower.toFixed(2)});
        vec3 edgeColor = rim;
        ${film ? `edgeColor = mix(rim, .55 + .45 * cos(edge * 7.0 + time * .5 + vLocal.y * 2.0 + vec3(0., 2.1, 4.2)), ${film.toFixed(2)});` : ''}
        vec3 color = mix(core, edgeColor, edge);
        gl_FragColor = vec4(color, opacity + edge * (${rimAlpha.toFixed(2)} - opacity));
      }
    `,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

// Merges geometries (indexed), keeping every attribute any of them has (missing ones are zero).
function merge(parts) {
  const merged = new THREE.BufferGeometry();
  const names = new Set(parts.flatMap(geometry => Object.keys(geometry.attributes)));
  const vertices = parts.reduce((sum, geometry) => sum + geometry.attributes.position.count, 0);
  for (const name of names) {
    const size = parts.find(geometry => geometry.attributes[name]).attributes[name].itemSize;
    const data = new Float32Array(vertices * size);
    let offset = 0;
    for (const geometry of parts) {
      const attribute = geometry.attributes[name];
      if (attribute) data.set(attribute.array, offset);
      offset += geometry.attributes.position.count * size;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(data, size));
  }
  const index = [];
  let base = 0;
  for (const geometry of parts) {
    const count = geometry.attributes.position.count;
    if (geometry.index) for (const value of geometry.index.array) index.push(value + base);
    else for (let i = 0; i < count; i++) index.push(i + base);
    base += count;
    geometry.dispose();
  }
  merged.setIndex(vertices > 65535 ? new THREE.Uint32BufferAttribute(index, 1) : new THREE.Uint16BufferAttribute(index, 1));
  return merged;
}

// Stamps a geometry with a constant `along` value (or a range from its local y).
function stamp(geometry, along, alongPerY = 0) {
  const position = geometry.attributes.position;
  const values = new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) values[i] = along + position.getY(i) * alongPerY;
  geometry.setAttribute('along', new THREE.BufferAttribute(values, 1));
  return geometry;
}

// A tapered limb whose `along` runs from a0 to a1 metres.
function limb(points, r0, r1, a0, a1, segments, radial) {
  const geometry = taperedTube(points, r0, r1, segments, radial);
  const uv = geometry.attributes.uv;
  const along = new Float32Array(uv.count);
  for (let i = 0; i < uv.count; i++) {
    along[i] = a0 + (a1 - a0) * uv.getX(i);
    // Texture tiles every 2.5 m along the limb, however long it is.
    uv.setX(i, along[i] / 2.5);
  }
  geometry.setAttribute('along', new THREE.BufferAttribute(along, 1));
  return geometry;
}

// A branching tree of limbs (a dendrite, a bronchiole, a fibre network). `surface(point)` can pin
// each joint to a surface (the roof) instead of letting it wander freely.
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
    points.push(at.clone());
  }
  const end = Math.max(options.minRadius ?? .03, radius * options.taper);
  parts.push(limb(points, radius, end, along, along + length, depth > 1 ? 10 : 6, depth > 2 ? 7 : 5));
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
  return merge(parts);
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

// Crystal clusters: hexagonal prisms with pointed tips, glowing from within.
function crystals(root, random, spots, { color, glow, size = [2, 6], strength = .9, perCluster = [5, 9], opacity = .82 }) {
  const crystalTime = sharedTime;
  for (const spot of spots) contact(spot.x + spot.inward.x * 1.5, spot.z + spot.inward.z * 1.5, 4.2, .5);
  const parts = [];
  for (const spot of spots) {
    const count = perCluster[0] + Math.floor(random() * (perCluster[1] - perCluster[0]));
    for (let i = 0; i < count; i++) {
      const height = size[0] + random() * (size[1] - size[0]) * (i ? .7 : 1);
      const width = height * (.12 + random() * .06);
      const shaft = new THREE.CylinderGeometry(width, width * 1.1, height, 6, 1);
      shaft.translate(0, height / 2, 0);
      const tip = new THREE.ConeGeometry(width, width * 2.2, 6, 1);
      tip.translate(0, height + width * 1.1, 0);
      for (const geometry of [shaft, tip]) {
        stamp(geometry, random() * 10, .4);
        // Leaning out from the cluster's foot, fanned into the arena.
        geometry.rotateZ((random() - .5) * 1.1);
        geometry.rotateX((random() - .5) * 1.1);
        geometry.rotateY(random() * TAU);
        geometry.translate(spot.x + (random() - .5) * 2.4 + spot.inward.x * 1.5, (spot.y ?? 0) - .3, spot.z + (random() - .5) * 2.4 + spot.inward.z * 1.5);
        parts.push(geometry);
      }
    }
  }
  const material = new THREE.MeshPhysicalMaterial({
    color, emissive: glow, emissiveIntensity: strength, roughness: .12, metalness: 0, clearcoat: 1, clearcoatRoughness: .05,
    transparent: true, opacity, flatShading: true,
  });
  reactive(material, crystalTime, 'crystal');
  const mesh = new THREE.Mesh(merge(parts), material);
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

function cholesterolPlaques(root, random, spots, time) {
  const plates = [], mounds = [];
  const up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), spin = new THREE.Quaternion(), tilt = new THREE.Quaternion();
  for (const [index, spot] of spots.entries()) {
    const cx = spot.x + spot.inward.x * 1.5, cz = spot.z + spot.inward.z * 1.5, floor = spot.y ?? 0;
    contact(cx, cz, 4.8, .6);
    // The plaque: a few swollen, glistening lobes of fatty tissue heaped against the wall.
    const radius = 2.4 + random() * 1;
    for (let lobe = 0; lobe < 4; lobe++) {
      const size = radius * (lobe ? .45 + random() * .3 : 1), angle = random() * TAU, off = lobe ? radius * (.45 + random() * .4) : 0;
      const mound = lumpySphere(lobe ? 1 : 2, .28, 4100 + index * 7 + lobe);
      mound.scale(size, size * (.3 + random() * .16), size * (.75 + random() * .3));
      mound.rotateY(random() * TAU);
      mound.translate(cx + Math.cos(angle) * off, floor - size * .12, cz + Math.sin(angle) * off);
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
      const bx = cx + Math.cos(azimuth) * reach, bz = cz + Math.sin(azimuth) * reach, by = floor - .3 - random() * .5;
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
  }
  const plaque = new THREE.Mesh(merge(mounds), bioMaterial('leukocyte', [3, 2], {
    color: 0xf6dea2, roughness: .4, clearcoat: .9, clearcoatRoughness: .12, sheen: .4, sheenColor: 0xc8903e,
  }));
  plaque.material.normalScale.set(1.6, 1.6);
  plaque.name = 'cholesterol-plaques';
  const crystalMesh = new THREE.Mesh(merge(plates), cholesterolGlass(time));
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
  return `(exp(-pow((length(${at} - vec2(${ox.toFixed(2)}, ${oz.toFixed(2)})) - mod(${time} + ${(wave.offset ?? 0).toFixed(3)}, ${wave.period.toFixed(3)}) * ${wave.speed.toFixed(2)}) / ${wave.width.toFixed(2)}, 2.0))
    * (1.0 - smoothstep(0.0, ${reach}, mod(${time} + ${(wave.offset ?? 0).toFixed(3)}, ${wave.period.toFixed(3)}) * ${wave.speed.toFixed(2)})))`;
}

// Rings of light rolling out across the whole floor (a sound wave, a heartbeat, a neural storm).
function ripples(root, time, place, wave) {
  const geometry = new THREE.PlaneGeometry(FLOOR_X * 2.1, FLOOR_Z * 2.1, 56, 76);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i);
    position.setY(i, floorAt(place, x, z) + .09);
  }
  const material = new THREE.ShaderMaterial({
    uniforms: { time },
    vertexShader: /* glsl */ `
      varying vec2 vXZ; varying float vDistance;
      void main() {
        vXZ = position.xz;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vDistance = -view.z;
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float time;
      varying vec2 vXZ; varying float vDistance;
      void main() {
        float inside = 1.0 - smoothstep(.92, 1.02, length(vXZ / vec2(${FLOOR_X.toFixed(1)}, ${FLOOR_Z.toFixed(1)})));
        float ring = ${waveGlsl(wave, 'vXZ', 'time')};
        ${wave.echo ? `ring += .5 * ${waveGlsl({ ...wave, offset: (wave.offset ?? 0) - wave.echo }, 'vXZ', 'time')};` : ''}
        gl_FragColor = vec4(${glslColor(wave.color)} * ring * inside * ${wave.strength.toFixed(2)} * (1.0 - smoothstep(50.0, 90.0, vDistance)), 1.0);
      }
    `,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'floor-ripples';
  mesh.renderOrder = 2;
  root.add(mesh);
  return mesh;
}

// Low mist: soft sheets drifting just over the floor, fading where they are seen edge-on or are
// too close to the eye, so walking through them never shows a hard edge.
function mist(root, random, time, place, { color, opacity = .18, count = 46, height = [.5, 2.6], size = [14, 26] }) {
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

// Soft dark blobs laid over the floor, grounding what stands on it.
function contactShadows(root, place, items) {
  if (!items.length) return null;
  const parts = items.map(item => {
    const geometry = new THREE.PlaneGeometry(item.radius * 2, item.radius * 2, 8, 8);
    geometry.rotateX(-Math.PI / 2);
    const position = geometry.attributes.position;
    const strength = new Float32Array(position.count).fill(item.strength);
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i) + item.x, z = position.getZ(i) + item.z;
      position.setXYZ(i, x, floorAt(place, x, z) + .05, z);
    }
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
  const mesh = new THREE.Mesh(merge(parts), material);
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
    const geometry = new THREE.PlaneGeometry(item.radius * 2, item.radius * 2, 10, 10);
    geometry.rotateX(-Math.PI / 2);
    const position = geometry.attributes.position;
    const tint = new Float32Array(position.count * 4);
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i) + item.x, z = position.getZ(i) + item.z;
      position.setXYZ(i, x, floorAt(place, x, z) + .07, z);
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
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(merge(parts), material);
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
  return merge(parts);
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
function stentArch(root, time, z, place) {
  const half = FLOOR_X * Math.sqrt(Math.max(0, 1 - (z / FLOOR_Z) ** 2)) * 1.01;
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
  const metal = new THREE.MeshStandardMaterial({ color: 0xc8d4dc, metalness: .55, roughness: .3, emissive: 0x2a5a6a, emissiveIntensity: .6 });
  root.add(new THREE.Mesh(merge([...rails, ...struts].map(part => { part.deleteAttribute('uv'); return part; })), metal));
  root.add(new THREE.Mesh(merge(lights), pulsing(new THREE.MeshStandardMaterial({ color: 0x1a3a44, emissive: 0x2ab8d8, emissiveIntensity: .8, roughness: .3, fog: false }),
    time, { color: 0x9af4ff, speed: 22, spacing: 14, tail: 4, strength: 5 }, 'stent')));
  // Its feet throw light on the floor.
  for (const side of [-1, 1]) { pool(side * half * .97, z, 5, 0x5ae0ff, .8); contact(side * half * .99, z, 3.2, .5); }
}

// ------------------------------------------------------------------ per area

// The brain's neural storm: every 12 s a wave rolls out from the Mega Virus's wall.
const STORM = { origin: [0, -20], period: 12, speed: 13, width: 3.2, reach: 110, color: 0xb08aff, strength: 2.6 };

// The heart's pacemaker hangs from the roof off to one side of the blood river that crosses it.
const PACEMAKER = [16, 20];

function bloodstream(root, random, time, place, area) {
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
  }
  const network = new THREE.Mesh(merge(parts), pulsing(bioMaterial('neural', [1, 1], {
    color: heart ? 0xe8c8b8 : 0xd84048, emissive: heart ? 0x603018 : 0x701018, emissiveIntensity: 1, roughness: .38, clearcoat: .7,
  }), time, heart
    ? { color: 0xfff0b0, speed: 26, spacing: 26 * 1.15, tail: 5, strength: 4.5 }
    : { color: 0xff6a3a, speed: 11, spacing: 13.5, tail: 5, strength: 4 }, heart ? 'purkinje' : 'capillary'));
  root.add(network);
  // Cholesterol crystals erupting from fatty plaques at the walls (the heart's walls hold its valves).
  if (!heart) {
    const avoid = area === 'artery' ? [[0, grow(-57), 18]] : [];
    const spots = wallSpots(random, area, 7, { min: .97, max: 1.02, avoid });
    for (const spot of spots) spot.y = floorAt(place, spot.x, spot.z);
    cholesterolPlaques(root, random, spots, time);
  }
  if (area === 'junction') for (const z of [-grow(17), grow(17)]) stentArch(root, time, z, place);
  if (heart) {
    // The pacemaker: a knot of tissue at the top of the roof that flashes with every beat.
    const node = lumpySphere(1, .2, 7);
    node.scale(3.6, 2, 3.6);
    node.translate(PACEMAKER[0], roofHeight(...PACEMAKER) - 1.4, PACEMAKER[1]);
    // It shines through the haze like the light it is.
    const material = new THREE.MeshStandardMaterial({ color: 0xffd8b0, emissive: 0xffa040, emissiveIntensity: 1, roughness: .4, fog: false });
    material.onBeforeCompile = shader => {
      shader.uniforms.beatTime = time;
      shader.fragmentShader = 'uniform float beatTime;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float beatPhase = fract(beatTime / 1.15);
  totalEmissiveRadiance *= .7 + 4.0 * (beatPhase < .38 ? sin(beatPhase / .38 * 3.14159) : 0.0);`);
    };
    material.customProgramCacheKey = () => 'landmark-pacemaker';
    root.add(new THREE.Mesh(node, material));
    ripples(root, time, place, { origin: PACEMAKER, period: 1.15, speed: 30, width: 2, reach: 34, color: 0xff6a3a, strength: .2 });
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

// Each vertex's distance from the centre of its ring: a tube's radius where it stands.
function tubeRadii(geometry) {
  const { tubularSegments: rings, radialSegments: around } = geometry.parameters;
  const position = geometry.attributes.position, radii = new Float32Array(position.count);
  const center = new THREE.Vector3(), at = new THREE.Vector3();
  for (let ring = 0; ring <= rings; ring++) {
    const first = ring * (around + 1);
    center.set(0, 0, 0);
    for (let k = 0; k < around; k++) center.add(at.fromBufferAttribute(position, first + k));
    center.divideScalar(around);
    for (let k = 0; k <= around; k++) radii[first + k] = at.fromBufferAttribute(position, first + k).distanceTo(center);
  }
  return radii;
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
      depth: 4, length: 3.6, radius: .75, taper: .66, shrink: .76, spread: .75, wander: .3, lift: .05, extra: .2, along: random() * 20,
    }, parts, tips);
    for (const part of parts.slice(firstPart)) {
      const radii = tubeRadii(part);
      breatheFrom(part, start, index => radii[index] * .5);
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
      const sac = new THREE.SphereGeometry(radius, 9, 7);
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
  root.add(new THREE.Mesh(merge([...parts, ...sacs]), material));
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

function stomach(root, random, time, place) {
  const updates = [];
  const spots = wallSpots(random, 'stomach', 6, { min: .88, max: .93 });
  focus.push(...spots.map(spot => [spot.x, 5, spot.z]));
  // Gastric vents: rough chimneys venting glowing acid plumes.
  const vents = [], mouths = [];
  for (const spot of spots) {
    const height = 6 + random() * 5, base = 2.2 + random() * 1;
    const profile = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      const radius = THREE.MathUtils.lerp(base, base * .45, t ** .7) * (1 + .08 * Math.sin(t * 17 + spot.angle * 5)) + (t > .9 ? (t - .9) * 4 : 0);
      profile.push(new THREE.Vector2(radius, t * height));
    }
    // Turned down into the throat so the mouth reads as hollow.
    profile.push(new THREE.Vector2(base * .3, height - .6));
    const chimney = new THREE.LatheGeometry(profile, 14);
    const lean = (random() - .5) * .25;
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
  root.add(new THREE.Mesh(merge(vents), bioMaterial('mucosa', [2, 3], { color: 0x9a6a48, roughness: .55, clearcoat: .5,
    emissive: 0x1a1404, emissiveIntensity: .4 })));
  root.add(new THREE.Mesh(merge(mouths), new THREE.MeshBasicMaterial({ color: 0xd8ff6a })));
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
  const geodes = wallSpots(random, 'stomach', 7, { min: .97, max: 1.02, avoid: spots.map(spot => [spot.x, spot.z, 8]) });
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
    group.add(new THREE.Mesh(merge(parts), tentacleMaterial));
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

function phageGeometry(random) {
  const parts = [];
  // Head: an icosahedral capsid on a collar.
  const head = new THREE.IcosahedronGeometry(1.5, 0);
  head.scale(1, 1.25, 1);
  head.translate(0, 6.9, 0);
  parts.push(stamp(head, 1));
  const collar = new THREE.CylinderGeometry(.5, .5, .35, 10);
  collar.translate(0, 5.05, 0);
  parts.push(stamp(collar, 0));
  // Tail sheath, ringed.
  const profile = [];
  for (let i = 0; i <= 24; i++) profile.push(new THREE.Vector2(.36 + (i % 2 ? .07 : 0), 1.6 + i * .135));
  parts.push(stamp(new THREE.LatheGeometry(profile, 10), 0));
  // Baseplate and six bent legs.
  const plate = new THREE.CylinderGeometry(.75, .75, .25, 6);
  plate.translate(0, 1.5, 0);
  parts.push(stamp(plate, 0));
  for (let k = 0; k < 6; k++) {
    const angle = k / 6 * TAU + .3;
    const reach = 2.6 + random() * .4;
    const points = [[Math.cos(angle) * .6, 1.5, Math.sin(angle) * .6], [Math.cos(angle) * reach * .7, 2.5, Math.sin(angle) * reach * .7],
      [Math.cos(angle) * reach, .05, Math.sin(angle) * reach]];
    parts.push(stamp(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), false, 'catmullrom', .1), 10, .09, 5), 0));
  }
  for (const part of parts) if (part.attributes.uv) part.deleteAttribute('uv');
  return merge(parts);
}

function colon(root, random, time, place) {
  const updates = [];
  // Bacteriophages landed against the walls, heads glowing with their payload.
  const spots = wallSpots(random, 'colon', 5, { min: .87, max: .92 });
  focus.push(...spots.map(spot => [spot.x, 5, spot.z]));
  const parts = [];
  for (const spot of spots) {
    const geometry = phageGeometry(random);
    const size = 1.5 + random() * .5;
    geometry.scale(size, size, size);
    geometry.rotateZ((random() - .5) * .2);
    geometry.rotateY(random() * TAU);
    geometry.translate(spot.x, floorAt(place, spot.x, spot.z) - .1, spot.z);
    parts.push(geometry);
    contact(spot.x, spot.z, 4.6 * size, .55);
  }
  // along is 1 on the heads: they glow, the rest stays dark metal.
  const material = new THREE.MeshStandardMaterial({ color: 0x8aa0a8, metalness: .75, roughness: .28, emissive: 0x000000, flatShading: true });
  material.onBeforeCompile = shader => {
    shader.uniforms.pulseTime = time;
    shader.vertexShader = 'attribute float along;\nvarying float vAlong;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vAlong = along;');
    shader.fragmentShader = 'uniform float pulseTime;\nvarying float vAlong;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance += vec3(.35, 1.0, .55) * vAlong * (.55 + .35 * sin(pulseTime * 2.2 + vViewPosition.x * .3));`);
  };
  material.customProgramCacheKey = () => 'landmark-phage';
  reactive(material, time, 'phage', 0x6aff9a);
  root.add(new THREE.Mesh(merge(parts), material));
  // Glowing fungal colonies: stalks with caps whose undersides glow.
  const colonies = wallSpots(random, 'colon', 9, { min: .96, max: 1.02, avoid: spots.map(spot => [spot.x, spot.z, 9]) });
  const stalks = [], caps = [];
  for (const spot of colonies) {
    contact(spot.x + spot.inward.x, spot.z + spot.inward.z, 3.4, .45);
    const count = 4 + Math.floor(random() * 5);
    for (let i = 0; i < count; i++) {
      const height = 1 + random() * 3.2, width = .25 + height * .08;
      const x = spot.x + (random() - .5) * 3 + spot.inward.x, z = spot.z + (random() - .5) * 3 + spot.inward.z;
      const y = floorAt(place, x, z);
      const stalk = new THREE.CylinderGeometry(width * .7, width, height, 7);
      stalk.translate(x, y + height / 2, z);
      stalks.push(stalk);
      const cap = new THREE.SphereGeometry(width * 2.6 + random() * .4, 14, 6, 0, TAU, 0, Math.PI * .5);
      cap.scale(1, .55, 1);
      cap.translate(x, y + height - .05, z);
      caps.push(cap);
    }
  }
  root.add(new THREE.Mesh(merge(stalks), new THREE.MeshStandardMaterial({ color: 0xc8d8a0, emissive: 0x2a4a10, emissiveIntensity: .7, roughness: .6 })));
  root.add(new THREE.Mesh(merge(caps), reactive(new THREE.MeshStandardMaterial({
    color: 0x4ab89a, emissive: 0x30ffb0, emissiveIntensity: .9, roughness: .4, side: THREE.DoubleSide,
  }), time, 'caps')));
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
  const coil = limb(points, 1.25, .4, 0, spiralLength, 260, 12);
  const material = pulsing(bioMaterial('leukocyte', [1, 1], {
    color: 0x6a8ab8, emissive: 0x0a1a30, emissiveIntensity: 1, roughness: .45, clearcoat: .6, clearcoatRoughness: .35,
  }), time, { color: 0x8ad8ff, speed: 16, spacing: 11, tail: 3.5, strength: 3.5 }, 'cochlea');
  root.add(new THREE.Mesh(coil, material));
  ripples(root, time, place, { origin: [cx, cz], period: 2.4, speed: 11, width: 1, reach: 40, echo: .35, color: 0x7ad8ff, strength: .32 });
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
  root.add(new THREE.Mesh(merge(strings), pulsing(new THREE.MeshStandardMaterial({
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
  for (const spot of spots) {
    const radius = 1.8 + random() * .8;
    const y = floorAt(place, spot.x, spot.z) + 2.5 + random() * 2.5;
    const center = new THREE.Vector3(spot.x, y, spot.z);
    focus.push([spot.x, y + 3, spot.z]);
    pool(spot.x + spot.inward.x * 2, spot.z + spot.inward.z * 2, 8, 0x8a7aff, .9);
    const soma = lumpySphere(1, .16, Math.floor(random() * 1e5));
    soma.scale(radius, radius * .85, radius);
    soma.translate(center.x, center.y, center.z);
    stamp(soma, 0);
    somas.push(soma);
    const offset = random() * 40;
    // Up the wall and over the roof.
    branching(random, center, new THREE.Vector3(spot.inward.x * .5, 1, spot.inward.z * .5), {
      depth: 4, length: 5.5, radius: radius * .42, taper: .66, shrink: .82, spread: .7, wander: .4, lift: .08, extra: .3, along: offset,
    }, parts, []);
    // Along the wall on both sides, and down into the floor.
    for (const side of [-1, 1]) {
      const along = new THREE.Vector3(-spot.inward.z * side, .25, spot.inward.x * side);
      branching(random, center, along, { depth: 3, length: 4.5, radius: radius * .3, taper: .64, shrink: .8, spread: .8, wander: .5, extra: .3, along: offset }, parts, []);
    }
    branching(random, center, new THREE.Vector3(spot.inward.x * .6, -1, spot.inward.z * .6), {
      depth: 2, length: 2.6, radius: radius * .32, taper: .6, shrink: .8, spread: .9, wander: .4, along: offset,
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
  const material = pulsing(bioMaterial('neural', [1, 1], {
    color: 0xb08ae0, emissive: 0x2a1052, emissiveIntensity: 1, roughness: .35, clearcoat: .7, clearcoatRoughness: .2,
  }), time, { color: 0x7ad0ff, speed: 10, spacing: 18, tail: 2.5, strength: 3, sweep: STORM }, 'neuron');
  root.add(new THREE.Mesh(merge([...parts, ...somas]), material));
  // Nuclei glowing inside the somas.
  const nuclei = [];
  for (const soma of somas) {
    soma.computeBoundingSphere();
    const sphere = new THREE.SphereGeometry(soma.boundingSphere.radius * .55, 16, 12);
    sphere.translate(soma.boundingSphere.center.x, soma.boundingSphere.center.y, soma.boundingSphere.center.z);
    nuclei.push(sphere);
  }
  const glowCore = glassy(time, { core: 0x3a80d0, rim: 0x9ad8ff, opacity: .18, rimPower: 1.6, additive: true });
  const cores = new THREE.Mesh(merge(nuclei), glowCore);
  cores.renderOrder = 4;
  root.add(cores);
  // The storm's wave across the floor, ahead of it lighting the neurons.
  ripples(root, time, place, { ...STORM, strength: .5 });
  return updates;
}

// Where an area's headline pieces stand (for review shots).
const focus = [];

const MIST = {
  artery: { color: 0xa83a3a, opacity: .16 }, junction: { color: 0xa03a40, opacity: .16 }, heart: { color: 0xb04030, opacity: .14 },
  lungs: { color: 0xffd0dc, opacity: .2 }, stomach: { color: 0xd8c060, opacity: .2 }, intestines: { color: 0xffb08a, opacity: .14 },
  colon: { color: 0x9aa858, opacity: .2 }, lymph: { color: 0xb8c4ff, opacity: .18 }, ear: { color: 0x8ac8ff, opacity: .15 },
  brain: { color: 0x8a64e8, opacity: .16 },
};

const AREAS = { artery: bloodstream, junction: bloodstream, heart: bloodstream, lungs, stomach, intestines, colon, lymph, ear, brain };

// Adds an arena's landmarks to `root`. Returns { update(time, sim, dt), setQuality(high) }.
let sharedTime = { value: 0 };

export function addLandmarks(area, root, { random, time, place }) {
  sharedTime = time;
  const group = new THREE.Group();
  group.name = 'landmarks-' + area;
  root.add(group);
  focus.length = 0;
  pools.length = 0;
  shadows.length = 0;
  squash = roofScale(area);
  const updates = AREAS[area]?.(group, random, time, place, area) ?? [];
  group.userData.focus = focus.splice(0);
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
