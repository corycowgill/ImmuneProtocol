import * as THREE from './vendor/three.module.js';
import { chunkInstances } from './decor-chunks.mjs';
import { ARENA_GROWTH, RIM, beyondRim } from './arena-scale.mjs';
import { GASTRIC_PASSAGE, GASTRIC_VALVES } from './gastric.mjs';
import { createHazardFX } from './hazard-fx.mjs';
import { patchShell } from './ground-fx.mjs';
import { SplineCurve, bioSurface, lumpySphere, mergeGeometries, quiltedBall, strand } from './level-props.mjs';
import { glassy } from './landmarks.mjs';
import { bioTexture } from './bio-textures.mjs';
import { BRONCHUS_MOUTHS, PYLORUS_Z, behindStands, standsOf, sweepClear } from './landmarks.mjs';
import { terrainFor } from './terrain.mjs';
import { LUNG_BRONCHUS } from './artery-vessels.mjs';

const TAU = 2 * Math.PI;
const UP = new THREE.Vector3(0, 1, 0);

// light, where given, is an organ's own balance of light instead of the shared one (world.mjs
// setArea): the colour of the sky and of the key light where they differ from `back`, each light's
// strength, and what is left of the anatomy's own colours (`anatomy`), so that what stands
// at the far side can sink into shadow while the floor stays lit.
const PROFILES = {
  lungs: {
    surfaces: ['leukocyte', 'mucosa', 'mucosa'],
    seed: 78121, floor: 0xf6bcae, wall: 0xb890a8, ceiling: 0x98708c,
    background: 0x0c1624, fog: 0x1c3552, density: .031, back: 0xffdcd4, key: 0x8cb8ff,
    low: 0x2a2648, accent: 0xffd8c4, atmosphere: 0xfad8e3, hazard: 0xbeeafa,
    light: { sky: 0xa8b0e0, ambient: .42, backlight: 1.8, fill: .9, warm: 360, side: 160, anatomy: 0xf9e5f1 },
  },
  stomach: {
    surfaces: ['mucosa', 'mucosa', 'mucosa'],
    seed: 12579, floor: 0xe0e068, wall: 0xb87858, ceiling: 0x74583a,
    background: 0x14150a, fog: 0x3a4012, density: .034, back: 0xffc070, key: 0xb8d45c,
    low: 0x2c2c0c, accent: 0xffc060, atmosphere: 0xdab77b, hazard: 0xd9e982,
    light: { sky: 0xe8b868, ambient: .45, backlight: 2.4, fill: .7, warm: 270, side: 110, anatomy: 0xdacbb3 },
  },
  intestines: {
    surfaces: ['mucosa', 'mucosa', 'mucosa'],
    seed: 15387, floor: 0xffe0b4, wall: 0xa86c98, ceiling: 0x8c5a88,
    background: 0x1a0c24, fog: 0x472256, density: .037, back: 0xffcca4, key: 0xb084f4,
    low: 0x301234, accent: 0xffb48c, atmosphere: 0xf3ad9b, hazard: 0xffba79,
    light: { sky: 0xd890c0, ambient: .35, backlight: 2.4, fill: .9, warm: 265, side: 140, anatomy: 0xffedf3 },
  },
  colon: {
    surfaces: ['biofilm', 'mucosa', 'mucosa'],
    seed: 33719, floor: 0xe0b088, wall: 0xa09058, ceiling: 0x707048,
    background: 0x10180c, fog: 0x2a3c1c, density: .032, back: 0xf0d0a8, key: 0x60e8a8,
    low: 0x24341a, accent: 0xffa870, atmosphere: 0xd9c78f, hazard: 0xffa45c,
    light: { sky: 0xa8c890, ambient: .5, backlight: 3, fill: 1.5, warm: 270, side: 260, anatomy: 0xc0dcae },
  },
  lymph: {
    surfaces: ['leukocyte', 'leukocyte', 'neural'],
    seed: 64151, floor: 0xc8c0ae, wall: 0x5470b0, ceiling: 0x3c5298,
    background: 0x080c1a, fog: 0x141c36, density: .024, back: 0xffe8cc, key: 0x6fa8ff,
    low: 0x16204a, accent: 0xffdcae, atmosphere: 0xcfe6ff, hazard: 0xbff7e2,
    light: { sky: 0x6c94ff, ambient: .75, backlight: 1.15, fill: 1.4, warm: 170, side: 60, anatomy: 0xe0fae0 },
  },
  ear: {
    surfaces: ['leukocyte', 'leukocyte', 'leukocyte'],
    seed: 57839, floor: 0x8a98a4, wall: 0x4c7080, ceiling: 0x3e6478,
    background: 0x061016, fog: 0x0e2430, density: .024, back: 0xfff2dc, key: 0x58c8e0,
    low: 0x0c2430, accent: 0xffe0b8, atmosphere: 0xadcce5, hazard: 0x8fe9ea,
    light: { sky: 0x60b0c8, ambient: .64, backlight: 1.6, fill: 1.1, warm: 240, anatomy: 0xaaceda },
  },
  brain: {
    surfaces: ['neural', 'neural', 'neural'],
    seed: 90119, floor: 0x9490c8, wall: 0x7a68b0, ceiling: 0x5a50a8,
    background: 0x0c0a1c, fog: 0x1a1b3c, density: .024, back: 0xd8b4f4, key: 0x6ab0ff,
    low: 0x241a48, accent: 0xffa468, atmosphere: 0xb69fef, hazard: 0xdcadff,
    light: { sky: 0x8c88ff, sun: 0xffb8a8, ambient: .75, backlight: 1.75, fill: 1.5, warm: 390, anatomy: 0xc0bcee },
  },
};

export function organProfile(area) {
  return PROFILES[area];
}

function seedRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function place(group, geometry, material, x, y, z) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  group.add(object);
  return object;
}

function centerGlow(group, map, x, y, z, color, strength, radius) {
  const light = new THREE.PointLight(color, strength, radius, 2);
  light.position.set(x, y, z);
  group.add(light);
  const scatter = new THREE.Sprite(new THREE.SpriteMaterial({
    map, color, transparent: true, opacity: .11, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  scatter.scale.set(radius * .40, radius * .32, 1);
  scatter.position.copy(light.position);
  group.add(scatter);
  // The organ breathes, and the light deep in it with it: wave runs from -1 to 1.
  return (depth, wave) => { light.intensity = strength * (1 + depth * wave); };
}

function shapeCurve(coords) {
  return new SplineCurve(coords.map(point => new THREE.Vector3(...point)));
}

// A strand (level-props.mjs) in the anatomy's own units, which are stretched to the arena when it
// is placed: closed at both ends unless told otherwise, its texture laid at one density everywhere.
function tube(shape, radius, segments, radial = 9, options = {}) {
  const r = typeof radius === 'function' ? radius(.5) : radius;
  return strand(Array.isArray(shape) ? shapeCurve(shape) : shape, { radius, segments, radial, ends: [r, r], tile: 1.9, ...options });
}

function tubes(group, parts, material) {
  return place(group, mergeGeometries(parts), material, 0, 0, 0);
}

// Puts a copy of a geometry in place, for merging with others that never move.
const posed = new THREE.Object3D();
function at(geometry, [x, y, z], [sx, sy, sz] = [1, 1, 1], [rx, ry, rz] = [0, 0, 0]) {
  posed.position.set(x, y, z);
  posed.scale.set(sx, sy, sz);
  posed.rotation.set(rx, ry, rz);
  posed.updateMatrix();
  return geometry.clone().applyMatrix4(posed.matrix);
}

// A ball of living tissue, a little lumpy. `n` squares along each of its six patches.
function tissueLobe(n) {
  return quiltedBall(n, (x, y, z, gradient) => {
    const a = 10 * x + 4 * y, b = 8 * z - 5 * y, c = 13 * y + 5 * z;
    const sa = .065 * Math.sin(a), ca = .065 * Math.cos(a), sb = Math.sin(b), cb = Math.cos(b), sc = .028 * Math.sin(c);
    gradient[0] = 10 * ca * cb;
    gradient[1] = 4 * ca * cb + 5 * sa * sb - 13 * sc;
    gradient[2] = -8 * sa * sb - 5 * sc;
    return 1 + sa * cb + .028 * Math.cos(c);
  });
}

function instances(group, geometry, material, count, layout) {
  const batch = new THREE.InstancedMesh(geometry, material, count);
  const frame = new THREE.Object3D();
  const tint = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const { position, scale, angles, brightness } = layout(i);
    frame.position.set(...position);
    frame.scale.set(...scale);
    frame.rotation.set(...angles);
    frame.updateMatrix();
    batch.setMatrixAt(i, frame.matrix);
    batch.setColorAt(i, tint.setRGB(brightness, brightness * .94, brightness * .96));
  }
  group.add(batch);
  return batch;
}

// A ring of cartilage, its texture laid at the strands' density.
function ringGeometry(radius, thickness, around, along) {
  const ring = new THREE.TorusGeometry(radius, thickness, around, along);
  const { uv } = ring.attributes, repeats = Math.round(TAU * radius / 1.9);
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * repeats);
  return ring;
}

// Anatomy was authored for the original 29 x 41 m arenas; stretch it to the enlarged chambers.
const ANATOMY_SCALE = [1.45 * ARENA_GROWTH, 1.22 * (1 + (ARENA_GROWTH - 1) / 2), 1.45 * ARENA_GROWTH];
const [WIDE, HIGH] = ANATOMY_SCALE;

// How high a suit's eye can be round a place in the arena, in metres: up in a jump off the highest
// ground within `reach` of it.
function eyeOver(area, x, z, reach) {
  let top = 0;
  for (const piece of terrainFor(area)) {
    if (piece.kind !== 'ridge' && Math.hypot(piece.x - x, piece.z - z) < reach + piece.radius) top = Math.max(top, piece.top + (piece.breathe?.amp ?? 0));
  }
  return top + 3;
}

// Nothing here is solid, so whatever comes down within a suit's reach stands past the edge of the
// floor it can walk. In the anatomy's units, for a form `thick` across: its middle moved straight
// out from that edge, or (`across`) sideways only, so an arch keeps its place along the chamber.
function outside(x, z, thick) {
  return beyondRim(x * WIDE, z * WIDE, thick * WIDE + .5).map(value => value / WIDE);
}
function across(x, z, thick) {
  for (let i = 0; i < 200 && Math.abs(outside(x, z, thick)[0] - x) > 1e-6; i++) x += Math.sign(x) * .1;
  return x;
}

function makeLungs(root, skin, lobe, random, glow, membraneMaps) {
  const branches = [];
  const capillaries = [];
  const lungs = [];
  const glows = [];
  const ringSkin = skin(0xd6a0a2);
  // Alveoli: taut, thin-walled sacs, each wrapped in its net of capillaries (four tiles of the net
  // round the waist, so every patch of the ball holds whole ones).
  const net = membraneMaps(78121, [255, 214, 208]);
  for (const map of Object.values(net)) if (map?.isTexture) map.repeat.set(4, 2);
  const sacSkins = [0xf6b0b2, 0xf0bcbc].map(color => skin(color, { ...net, roughness: .3, clearcoat: .8,
    emissive: 0x5a0c18, emissiveIntensity: .3 }));
  const sac = lumpySphere(4 / 3, .1, 5);
  const deep = new THREE.MeshBasicMaterial({ color: 0x150e1a, transparent: true, opacity: .4, depthWrite: false });
  for (const side of [-1, 1]) {
    // The mouth of a bronchus: it opens in the wall, square to it, and runs back through it.
    const airway = new THREE.Group();
    const [mouthX, mouthZ] = BRONCHUS_MOUTHS[side < 0 ? 0 : 1].map(value => value / WIDE);
    airway.position.set(mouthX, 1.1, mouthZ);
    airway.rotation.y = -Math.atan2(mouthX * RIM.z ** 2, -mouthZ * RIM.x ** 2);
    root.add(airway);
    const rings = [];
    for (let i = 0; i < 8; i++) {
      rings.push(at(ringGeometry(4.6 - i * .24, .31, 9, 45), [0, .8 + i * .10, -i * .64], [1 + i * .045, .68 + i * .025, .8]));
    }
    tubes(airway, rings, ringSkin);
    const throat = place(airway, new THREE.CylinderGeometry(3.6, 4.65, 5.6, 40, 2, true), skin(0x71545a, { side: THREE.DoubleSide, roughness: .58 }), 0, .95, -2.8);
    throat.rotation.x = -Math.PI / 2;
    throat.scale.z = .70;
    // It goes on into the dark, which thickens with every veil across it.
    place(airway, mergeGeometries(Array.from({ length: 6 }, (_, i) => new THREE.CircleGeometry(4.2 - i * .12, 32).translate(0, 0, -2.2 - i * .67))),
      deep, 0, .95, 0).scale.y = .70;
    glows.push(centerGlow(root, glow, side * 15, 3.8, -23, side < 0 ? 0xffb0a0 : 0x90c0ff, side < 0 ? 230 : 360, 28));
    for (let cluster = 0; cluster < 5; cluster++) {
      let x = side * (22 + Math.cos(cluster * 1.4) * 3);
      let z = -31 + cluster * 12;
      let y = 1.3 + random() * 4.7, low = 0;
      const bunch = new THREE.Group();
      root.add(bunch);
      instances(bunch, sac, sacSkins[cluster % 2], 18, index => {
        const phi = index * 2.39996;
        const height = (index / 17 - .5) * 2;
        const radius = Math.sqrt(1 - height ** 2);
        const cell = .69 + random() * .88;
        low = Math.min(low, height * 2.5 - cell * .95);
        return { position: [Math.cos(phi) * radius * 2.5, height * 2.5, Math.sin(phi) * radius * 3.2],
          scale: [cell, cell * .85, cell * 1.04], angles: [phi * .1, phi, height * .36], brightness: .65 + random() * .36 };
      });
      // Bunches near the wall bud from it; the ones over the floor hang clear of a suit beneath them
      // (each swells by a tenth as it breathes).
      if (Math.hypot(x * WIDE / RIM.x, z * WIDE / RIM.z) > .8) [x, z] = outside(x, z, 4.6);
      else y = Math.max(y, eyeOver('lungs', x * WIDE, z * WIDE, 4.6 * WIDE) / HIGH + .4 - low * 1.09 + (y - 1.3) * .2);
      bunch.position.set(x, y, z);
      lungs.push({ bunch, phase: cluster * .53 + side * .6 });
      branches.push(tube([[x, y, z], [x + side * 1.7, y + 2, z - 1], [side * 20, 10 + cluster * .33, z - 4],
        [side * 15, 13, z - 7], [side * 8, 14, z - 10]], .29 + cluster * .039, 18, 9, { ends: [0, 2.4] }));
      for (let limb = 0; limb < 4; limb++) {
        capillaries.push(tube([[x, y + 1, z], [x + (limb - 1.5) * 1.25, y + 2, z + 1.8],
          [x + (limb - 1.5) * 1.7, y + .24, z + (limb % 2 ? 3 : -1.2)]], .055 + random() * .044, 10, 6, { ends: [0, .8] }));
      }
    }
    // The main bronchi come out of the wall over its mouths, meet at the middle of the chamber and
    // go on up through the roof as one.
    branches.push(tube(LUNG_BRONCHUS.points.map(([x, y, z]) => [side * x, y, z]), t => LUNG_BRONCHUS.radius + LUNG_BRONCHUS.widens * t, 46, 14, { ends: [1.2, 0] }));
  }
  tubes(root, branches, skin(0xbf8490));
  tubes(root, capillaries, skin(0xa15e72));
  // Faster while the exhale blows; counted up, so the breath never skips when its pace changes.
  let breath = 0, last = 0;
  return (time, active) => {
    breath += (time - last) * (.83 + .97 * active);
    last = time;
    for (const swell of glows) swell(.3, time && Math.sin(breath));
    for (const { bunch, phase } of lungs) {
      const pulse = Math.sin(breath + phase);
      bunch.scale.set(1 + pulse * .065, 1 + pulse * .088, 1 + pulse * .06);
    }
  };
}

function airwaySurface(rows, columns, sample) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      positions.push(...sample(row / rows, column / columns * TAU));
      uvs.push(column / columns, row / rows);
      if (!row || !column) continue;
      const corner = row * (columns + 1) + column;
      const before = corner - columns - 1;
      indices.push(before - 1, before, corner - 1, before, corner, corner - 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function portPoint(radius, angle, z) {
  const ripple = 1 + .051 * Math.cos(angle * 5 + z * 2) + .029 * Math.sin(angle * 9 - z * 3);
  return [radius * ripple * Math.cos(angle), radius * ripple * Math.sin(angle) * .85, z];
}

function makeBronchialPorts(root, skin, lobe, glow, floorHeight, nodes) {
  const vents = new THREE.Group();
  root.add(vents);
  vents.visible = false;
  const cartilage = skin(0xcd8f8b, { roughness: .48 });
  const lining = skin(0x643642, { side: THREE.DoubleSide, roughness: .49 });
  const clots = skin(0x602335, { side: THREE.DoubleSide, roughness: .55, emissive: 0x8b1c27, emissiveIntensity: .18 });
  const mucosa = skin(0xa45555, { roughness: .44, clearcoat: .77 });
  const shade = new THREE.MeshBasicMaterial({ color: 0x150e1a, side: THREE.DoubleSide });

  const ports = nodes.map((node, index) => {
    const valve = new THREE.Group();
    valve.position.set(node.x, floorHeight(node.x, node.z), node.z);
    valve.rotation.y = index === 0 ? .19 : -.19;
    vents.add(valve);
    const mouth = new THREE.Group();
    mouth.position.set(0, 1.38, .80);
    valve.add(mouth);
    const chamber = airwaySurface(15, 48, (t, angle) => portPoint(1.18 - t * .53, angle, -t * 2.05));
    place(mouth, chamber, lining, 0, 0, 0);
    place(mouth, new THREE.CircleGeometry(.69, 42), shade, 0, 0, -2.07).scale.y = .85;
    for (let ring = 0; ring < 4; ring++) {
      const z = .045 - ring * .48;
      const radius = 1.23 - ring * .126;
      const rim = airwaySurface(10, 48, (t, angle) => {
        const round = t * TAU;
        return portPoint(radius + .105 * Math.cos(round), angle, z + .14 * Math.sin(round));
      });
      place(mouth, rim, cartilage, 0, 0, 0);
    }
    const base = place(valve, lobe, mucosa, 0, .24, -.86);
    base.scale.set(1.52, .43, 1.8);
    for (const side of [-1, 1]) {
      const roots = [
        tube([[side * .89, 1.63, .23], [side * 1.33, 1.0, -.57], [side * 1.76, .38, -1.62], [side * 2.68, .13, -2.63]], .15, 16),
        tube([[side * 1.1, 1.18, -.20], [side * 1.49, .49, .56], [side * 1.81, .28, 1.10], [side * 2.65, .11, 1.64]], .075, 12),
      ];
      tubes(valve, roots, mucosa);
    }

    const membrane = airwaySurface(8, 48, (t, angle) => portPoint(.035 + t * 1.125, angle, .08));
    const membraneMesh = place(mouth, membrane, clots, 0, 0, .09);
    membraneMesh.frustumCulled = false;
    const folds = membrane.attributes.position;
    const air = new THREE.BufferGeometry();
    const airMotes = new THREE.BufferAttribute(new Float32Array(48), 3);
    air.setAttribute('position', airMotes);
    const airflow = new THREE.Points(air, new THREE.PointsMaterial({
      color: 0xa9edee, map: glow, transparent: true, opacity: .52, alphaTest: .03, depthWrite: false,
      blending: THREE.AdditiveBlending, size: .24,
    }));
    airflow.frustumCulled = false;
    mouth.add(airflow);
    const light = new THREE.PointLight(0x94e0e9, 0, 5, 2);
    light.position.set(0, 0, .34);
    mouth.add(light);
    return { node, folds, membrane, airflow, airMotes, light, openness: 0, lastOpening: -1 };
  });

  let blown = 0;
  return (sim, clock, dt, reduced) => {
    vents.visible = !!sim?.airway;
    blown += dt * (sim?.organ?.phase === 'active' ? .85 : .48);
    if (!vents.visible) {
      for (const port of ports) port.openness = 0;
      return;
    }
    for (const [index, port] of ports.entries()) {
      const { node, folds, membrane, airflow, airMotes, light } = port;
      const state = sim.airway.ports[index];
      const patching = !state.open && sim.repairing && sim.repairTarget?.id === node.id;
      const pulse = patching ? sim.repairProgress * sim.repairAmount / sim.airway.sealPoints : 0;
      const target = state.open ? 1 : Math.min(.98, state.progress + pulse);
      port.openness = reduced ? target : THREE.MathUtils.damp(port.openness, target, 10, dt);
      const open = port.openness;
      if (Math.abs(open - port.lastOpening) > .002) {
        for (let vertex = 0; vertex < folds.count; vertex++) {
          const row = Math.floor(vertex / 49) / 8;
          const angle = vertex % 49 / 48 * TAU;
          const lip = .025 + open * (.94 + .075 * Math.cos(angle * 5));
          const radius = THREE.MathUtils.lerp(lip, 1.16, row);
          const billow = (1 - row) * (.23 * (1 - open) + .09 * Math.sin(angle * 5 + row * 7) + .036 * Math.cos(angle * 12));
          folds.setXYZ(vertex, ...portPoint(radius, angle, billow));
        }
        folds.needsUpdate = true;
        membrane.computeVertexNormals();
        port.lastOpening = open;
      }
      airflow.visible = state.open && open > .78;
      light.intensity = state.open ? 10 * open : 1.8 * open;
      if (!airflow.visible) continue;
      for (let mote = 0; mote < airMotes.count; mote++) {
        const age = ((reduced ? .3 : blown) + mote * .618) % 1;
        const angle = mote * 2.39996;
        const radius = .35 + .065 * mote;
        airMotes.setXYZ(mote, Math.cos(angle) * radius * age, Math.sin(angle) * radius * age + age * .40, -.8 + age * 3.35);
      }
      airMotes.needsUpdate = true;
    }
  };
}

function makeStomach(root, skin, lobe, random, glow) {
  // Rugae: the lining gathered into thick folds that wander along the wall, swell and pinch, close
  // up against their neighbours and part again. Each sinks into the wall at both ends, no two at
  // the same place.
  const rugae = [];
  const { lerp, smoothstep } = THREE.MathUtils;
  for (let i = 0; i < 15; i++) {
    const y = -.1 + i * .93, wander = random() * TAU, roam = random() * TAU;
    const from = 1.03 + (random() - .5) * .08, sweep = 1.97 + (random() - .5) * .08 - from;
    const thick = .72 + random() * .4, swell = random() * TAU;
    const points = [];
    for (let sample = 0; sample <= 34; sample += .5) {
      const t = sample / 34, angle = Math.PI * (from + sweep * t);
      const falloff = 1 - y * .012;
      const ripple = 1 + Math.sin(sample * .44 + i * .52) * .055 + Math.sin(sample * .83 + roam) * .02;
      // The last eighth of each end runs out through the wall.
      const into = Math.max(0, 1 - Math.min(t, 1 - t) * 8) ** 1.3 * .32;
      const x = Math.cos(angle) * 33 * (ripple * falloff + into), z = Math.sin(angle) * 41 * (ripple * falloff + into);
      points.push([x * WIDE, (y + Math.cos(sample * .53 + i * .64) * .42 + Math.sin(sample * .29 + wander) * .38) * HIGH, z * WIDE]);
    }
    const swept = sweepClear(points, (x, y, z) => {
      // The low ones keep off the floor a suit walks; the higher they are, the further they lean in.
      const [clearX, clearZ] = beyondRim(x, z, thick * 1.34 * WIDE + .5), low = 1 - smoothstep(y / HIGH - thick, 2.6, 6);
      // They part round the pylorus, the vents and the crystals.
      return behindStands(lerp(x, clearX, low), lerp(z, clearZ, low), y, thick * WIDE);
    }).map(([x, y, z]) => [x / WIDE, y / HIGH, z / WIDE]);
    rugae.push(tube(swept, t => thick * (1 + .2 * Math.sin(t * 31 + swell) + .14 * Math.sin(t * 53 + roam)), 96, 9, { ends: [1, 1] }));
  }
  tubes(root, rugae, skin(0xd08a70));
  // The pylorus, puckered shut: folds radiating from the tight ring at its middle, set in rolls of
  // muscle that tighten one behind another.
  const throat = airwaySurface(34, 84, (t, angle) => {
    const pucker = Math.cos(angle * 11 + Math.sin(t * 6) * .8) * .5 + Math.cos(angle * 23 - t * 5) * .2;
    const roll = Math.sin(t * Math.PI * 4.5 - .6);
    const radius = THREE.MathUtils.lerp(6.4, .3, t ** .85) * (1 + .1 * pucker * t);
    return [Math.cos(angle) * radius, Math.sin(angle) * radius * .7, roll * .5 * (1 - t * .55) + pucker * .3 * t - t * t * 4.2 - Math.max(0, .12 - t) * 14];
  });
  place(root, throat, skin(0xc06a52, { side: THREE.DoubleSide, roughness: .4, clearcoat: .8 }), 0, 2.8, PYLORUS_Z / WIDE);
  const simmer = [centerGlow(root, glow, -9, 3.5, -25, 0xffb858, 380, 37), centerGlow(root, glow, 9, 2.9, -25, 0xc8d850, 300, 31)];
  const droplets = instances(root, lobe.small, new THREE.MeshPhysicalMaterial({
    color: 0x89834d, roughness: .21, clearcoat: .95, transparent: true, opacity: .63,
  }), 87, index => {
    const angle = index * 2.39996;
    const radial = .4 + random() * .59;
    const size = .07 + random() ** 2 * .24;
    return { position: [Math.cos(angle) * 31 * radial, .13 + random() ** 2 * 1.8, Math.sin(angle) * 34 * radial],
      scale: [size, size * 1.3, size], angles: [0, angle, .1], brightness: .6 + random() * .4 };
  });
  return (time, active, gastric) => {
    droplets.visible = gastric?.stage !== 'drained';
    droplets.position.y = Math.sin(time * 1.6) * (.1 + .15 * active);
    simmer[0](.16, Math.sin(time * .9));
    simmer[1](.22, Math.sin(time * 1.6));
  };
}

function sphincterPoint(radius, angle, depth, flatten) {
  const fold = 1 + .067 * Math.cos(angle * 7 - depth * 1.7) + .031 * Math.sin(angle * 13 + depth * 3);
  return [Math.cos(angle) * radius * fold, Math.sin(angle) * radius * fold * flatten, depth];
}

function buildSphincter(parent, skin, size, length, flatten, shade) {
  const lining = skin(0x9a4a4a, { side: THREE.DoubleSide, roughness: .53, clearcoat: .61 });
  const rimSkin = skin(0xd08b6c, { side: THREE.DoubleSide, roughness: .42, clearcoat: .78 });
  const tissue = skin(0x8a3144, { side: THREE.DoubleSide, roughness: .41, clearcoat: .74 });
  const wall = airwaySurface(20, 48, (t, angle) => sphincterPoint(size * (1 - t * .32), angle, -t * length, flatten));
  place(parent, wall, lining, 0, 0, 0);
  place(parent, airwaySurface(4, 48, (t, angle) =>
    sphincterPoint(size * (.67 * t), angle, -length - .015, flatten)), shade, 0, 0, 0);

  for (let ring = 0; ring < 5; ring++) {
    const depth = -ring * length / 6.7;
    const radius = size * (1 - ring * .045);
    const fold = size * (.15 - .013 * ring);
    const geometry = airwaySurface(10, 48, (ratio, angle) => {
      const step = ratio * TAU;
      return sphincterPoint(radius + fold * Math.cos(step), angle, depth + fold * Math.sin(step), flatten);
    });
    place(parent, geometry, ring % 2 ? lining : rimSkin, 0, 0, .055);
  }

  const segments = 48;
  const rows = 7;
  const membrane = airwaySurface(rows, segments, () => [0, 0, 0]);
  const opening = place(parent, membrane, tissue, 0, 0, 0);
  membrane.boundingSphere = new THREE.Sphere(new THREE.Vector3(), size * 1.3);
  // Its idle quiver rebuilds the whole membrane, so it runs only where it can be seen: when the
  // last frame drew it, within 40 m. Opening and closing always show.
  let watched = false;
  const centre = new THREE.Vector3();
  opening.onBeforeRender = (renderer, scene, camera) => {
    watched ||= centre.setFromMatrixPosition(opening.matrixWorld).distanceTo(camera.position) < 40;
  };
  const vertices = membrane.attributes.position;
  let previous = Infinity;
  return (openness, time) => {
    opening.visible = openness < .972;
    if (!opening.visible) return;
    const flex = Math.sin(time * 2.8) * .014 * (1 - openness);
    const shape = openness + flex;
    if (Math.abs(previous - shape) < (watched ? .003 : .03)) return;
    watched = false;
    for (let index = 0; index < vertices.count; index++) {
      const ratio = Math.floor(index / (segments + 1)) / rows;
      const angle = index % (segments + 1) / segments * TAU;
      const hole = size * Math.max(.005, shape * (.90 + .045 * Math.sin(angle * 7)));
      const ripple = Math.cos(angle * 7 + ratio * 4.5) * .09 + Math.sin(angle * 12) * .025;
      const depth = size * (.12 + (ripple + .14) * (1 - ratio) * (1 - openness));
      vertices.setXYZ(index, ...sphincterPoint(THREE.MathUtils.lerp(hole, size * .96, ratio), angle, depth, flatten));
    }
    vertices.needsUpdate = true;
    membrane.computeVertexNormals();
    previous = shape;
  };
}

function makeGastricValves(root, skin, lobe, glow, floorHeight) {
  const tissue = skin(0xa85b55, { roughness: .46, clearcoat: .83 });
  const membrane = skin(0xb47055, { roughness: .49, clearcoat: .66 });
  const shade = new THREE.MeshBasicMaterial({ color: 0x1e0c14, side: THREE.DoubleSide });
  const valves = GASTRIC_VALVES.map((valve, index) => {
    const base = new THREE.Group();
    base.position.set(valve.x, floorHeight(valve.x, valve.z), valve.z);
    base.rotation.y = index === 0 ? .45 : -.45;
    root.add(base);
    const chamber = new THREE.Group();
    chamber.position.set(0, valve.y, .45);
    base.add(chamber);
    const reshape = buildSphincter(chamber, skin, 1.52, 1.9, .78, shade);
    const body = place(base, lobe, tissue, 0, .31, -1.1);
    body.scale.set(1.83, .49, 1.63);
    tubes(base, [-1, 1].flatMap(side => [
      tube([[side * 1.28, 1.26, .15], [side * 1.76, .62, -.10], [side * 2.45, .25, -1.3], [side * 3.45, .09, -2.52]], .21, 21, 8),
      tube([[side * .98, 1.74, -.27], [side * 1.55, 1.22, -.88], [side * 1.96, .51, -1.84], [side * 1.75, .12, -2.57]], .11, 17, 7),
      tube([[side * 1.45, .72, -.12], [side * 1.98, .2, .51], [side * 2.55, .08, 1.48]], .12, 16, 7),
    ]), membrane);
    const indicator = new THREE.PointLight(index === 0 ? 0xcbd978 : 0xffb16d, 0, 6.2, 2);
    indicator.position.set(0, .25, 1.1);
    chamber.add(indicator);
    return { reshape, indicator, openness: index === 0 ? 1 : 0 };
  });

  const passage = new THREE.Group();
  const { x, y, z } = GASTRIC_PASSAGE;
  passage.position.set(x, y + floorHeight(x, z), z);
  passage.rotation.y = Math.PI;
  root.add(passage);
  const reshapePassage = buildSphincter(passage, skin, 2.85, 5.1, .62, shade);
  const mound = place(passage, lobe, tissue, 0, -1.61, -2.8);
  mound.scale.set(3.45, .47, 4.12);
  tubes(passage, [-1, 1].flatMap(side => [
    tube([[side * 2.3, .04, .29], [side * 2.97, -.22, -1.12], [side * 4.3, -.8, -1.79], [side * 5.28, -1.39, -4.46]], .31, 25, 9),
    tube([[side * 2.65, -.31, -.58], [side * 3.35, -.79, -.15], [side * 4.72, -1.36, .97]], .17, 23, 8),
  ]), tissue);
  const seam = new THREE.PointLight(0xf9af6e, 0, 10.8, 2);
  seam.position.set(0, .40, -.7);
  passage.add(seam);
  const mist = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glow, color: 0xeb7553, opacity: 0, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  mist.position.set(0, -.24, -.2);
  mist.scale.set(5.8, 3, 1);
  passage.add(mist);
  let exposure = 0;
  let previousState;

  return (sim, time, dt, reduced) => {
    const state = sim?.gastric;
    const reset = state !== previousState;
    previousState = state;
    const stage = state?.stage;
    const clock = reduced ? 0 : time;
    const stationValues = [state?.intake, state?.drain];
    for (const [index, valve] of valves.entries()) {
      const station = stationValues[index];
      const repairing = sim?.repairing && sim.repairTarget?.id === station?.id;
      const pulse = repairing ? sim.repairProgress * sim.repairAmount / state.sealPoints : 0;
      const completion = Math.min(1, (station?.progress ?? 0) + pulse);
      const target = index === 0 ? 1 - completion : completion;
      valve.openness = reset || reduced ? target : THREE.MathUtils.damp(valve.openness, target, 10, dt);
      valve.reshape(valve.openness, clock);
      const ready = stage === (index === 0 ? 'intake' : 'drain');
      const finished = station?.progress === 1;
      valve.indicator.intensity = ready ? 15 + 3.4 * Math.sin(clock * 4.4) : finished ? 6.5 : 0;
    }
    const drained = stage === 'drained';
    const clearing = stage === 'draining';
    const target = drained ? 1 : clearing ? Math.max(0, 1 - (state.level ?? 0) / .68) : 0;
    exposure = reset || reduced ? target : THREE.MathUtils.damp(exposure, target, 5.8, dt);
    reshapePassage(exposure, clock);
    seam.intensity = (27 + 4 * Math.sin(clock * 8)) * exposure;
    mist.material.opacity = exposure * (drained ? .17 : .32);
  };
}

function makeIntestines(root, skin, lobe, random, glow) {
  const folds = [];
  const pillars = [];
  for (let i = 0; i < 7; i++) {
    const z = -39 + i * 11;
    const points = [];
    const thick = .81 + random() * .61, swell = random() * TAU;
    // Each fold springs from the floor at both walls.
    const bend = Math.sin(i * .95) * 3.3, footZ = z + Math.cos(i * .45) * 3.4;
    const east = across(25 + bend, footZ, thick * 1.5), west = across(-25 + bend, footZ, thick * 1.5);
    for (let segment = 0; segment <= 14; segment++) {
      const theta = segment / 14 * Math.PI;
      points.push([(east + west) / 2 + Math.cos(theta) * (east - west) / 2, 2.8 + 9.7 * Math.sin(theta) ** .66,
        z + Math.cos(theta * 2 + i * .45) * 3.4]);
    }
    points.unshift([points[0][0] + 1.4, -1.6, points[0][2] + .8]);
    points.push([points[15][0] - 1.4, -1.6, points[15][2] - .8]);
    folds.push(tube(points, t => thick * (1 + .16 * Math.sin(t * 26 + swell) + .5 * Math.exp(-Math.min(t, 1 - t) * 16)), 50, 11, { ends: [0, 0] }));
    for (const side of [-1, 1]) {
      // Loops of gut that rise from the floor and pass out through the wall.
      const out = Math.max(across(side * 24, z + 4, .8) * side - 24, across(side * 23.8, z - 2, .8) * side - 23.8);
      pillars.push(tube([[side * (31.5 + out), -2, z + 7.4], [side * (24 + out), 2.1, z + 4], [side * (23.8 + out), 4.6, z - 2],
        [side * (27 + out), 7.7, z - 6], [side * (35 + out), 10.4, z - 8.5]], t => .68 * (1 + .12 * Math.sin(t * 40)), 27, 10, { ends: [0, 0] }));
    }
  }
  tubes(root, folds, skin(0xf0b0a2));
  tubes(root, pillars, skin(0xd08078));
  // The villus forest itself lives in level-props.mjs.
  // Light passes down the gut from one glow to the next, as food does.
  const far = centerGlow(root, glow, 4, 4, -34, 0xffa078, 280, 28);
  const near = centerGlow(root, glow, -16, 3.3, -9, 0xffb890, 200, 23);
  return time => {
    far(.22, Math.sin(time * .7));
    near(.22, time && Math.sin(time * .7 - 1.6));
  };
}

function makeColon(root, skin, lobe, random, glow) {
  // Semilunar folds arch over the gut from floor to floor, drawn in tight where the three bands of
  // muscle that run its length cross them.
  const haustra = [];
  const bands = [];
  const BANDS = [.55, Math.PI / 2, Math.PI - .55];
  // Half the width they span: their feet stand past the edge of the floor a suit walks.
  const SPAN = 31.6;
  for (let i = 0; i < 9; i++) {
    const z = -41 + i * 9.6;
    const points = [];
    for (let segment = 0; segment <= 16; segment++) {
      const theta = segment / 16 * Math.PI;
      points.push([Math.cos(theta) * SPAN, 1.5 + 11.5 * Math.sin(theta) ** .7, z + Math.sin(theta * 3 + i) * 1.4]);
    }
    points.unshift([SPAN + 1, -2.4, points[0][2]]);
    points.push([-SPAN - 1, -2.4, points[17][2]]);
    const thick = 1.25 + random() * .5;
    haustra.push(tube(points, t => {
      const theta = (t - .055) / .89 * Math.PI;
      return thick * (1.06 + .1 * Math.sin(t * 40 + i)) * (1 - .4 * BANDS.reduce((most, band) => Math.max(most, Math.exp(-(((theta - band) / .13) ** 2))), 0));
    }, 60, 12, { ends: [0, 0] }));
  }
  for (const angle of BANDS) {
    const points = [];
    for (let step = 0; step <= 12; step++) {
      const z = -46 + step * 7.8;
      points.push([Math.cos(angle) * SPAN * .964, 1.5 + Math.sin(angle) * 11.5 + Math.sin(step * .9) * .4, z]);
    }
    // Flat ribbons, lying against the folds they gather.
    bands.push(tube(points, t => 1.25 + .2 * Math.sin(t * 38), 60, 10, { ends: [0, 0], flat: [new THREE.Vector3(-Math.sin(angle), Math.cos(angle), 0), .42] }));
  }
  tubes(root, haustra, skin(0xe0a48e, { clearcoat: .74, roughness: .38 }));
  tubes(root, bands, skin(0xc8806e, { roughness: .5 }));
  // The pouches the wall bulges into between the folds, sunk well into it.
  const pouches = instances(root, lobe.large, skin(0xe0a890, { clearcoat: .7 }), 34, index => {
    const side = index % 2 ? -1 : 1;
    const z = -42 + Math.floor(index / 2) * 5.2;
    const size = 2.6 + random() * 1.8;
    // (Further out by the .07 they are drawn in at the height of a squeeze.)
    return { position: [side * Math.max(30.5 + random() * 2, across(27, z, size * .67) / .93), 2.5 + random() * 5, z], scale: [size * .6, size, size * .9],
      angles: [0, side * .3, side * .2], brightness: .7 + random() * .3 };
  });
  pouches.frustumCulled = false;
  const { phages, colonies } = standsOf('colon');
  // (Some are 7 m long and met at arm's length: the finer lump.)
  const residue = instances(root, lobe.large, skin(0xa07c48, { roughness: .78, clearcoat: .2 }), 46, () => {
    const angle = random() * TAU;
    const radial = .86 + random() * .1;
    const size = .5 + random() ** 2 * 2.2;
    let x = Math.cos(angle) * 30 * radial, z = Math.sin(angle) * 41 * radial;
    // Those a crouched suit's eye would be inside of are banked against the wall instead, along it
    // from the phages and the toadstools.
    const clear = (at, room) => Math.hypot(at.x - x * WIDE, at.z - z * WIDE) > room + size * 1.4 * WIDE;
    for (let turn = angle, tries = 0; size > .55 && tries < 60; tries++, turn += .05) {
      [x, z] = outside(Math.cos(turn) * 30 * radial, Math.sin(turn) * 41 * radial, size * 1.42);
      if (colonies.every(colony => clear(colony, 3)) && phages.every(phage => clear(phage, 2.5))) break;
    }
    return { position: [x, size * .3, z],
      scale: [size * 1.3, size * .6, size], angles: [0, random() * TAU, 0], brightness: .55 + random() * .4 };
  });
  residue.frustumCulled = false;
  const copper = centerGlow(root, glow, -6, 4.5, -30, 0xf0a860, 300, 34);
  const mint = centerGlow(root, glow, 14, 3.5, 6, 0x60f0b0, 460, 30);
  return (time, active) => {
    copper(.16, Math.sin(time * .6));
    mint(.24, Math.sin(time * 1.1));
    const squeeze = .02 + .05 * active;
    pouches.scale.set(1 - Math.sin(time * 1.6) * squeeze, 1, 1);
  };
}

function makeLymph(root, skin, lobe, random, glow) {
  // Trabeculae: beams of the capsule that root in the floor at the walls and meet at the crown.
  const trabeculae = [];
  const joints = [];
  for (let i = 0; i < 14; i++) {
    const angle = i / 14 * TAU + random() * .2;
    const x = Math.cos(angle) * 28;
    const z = Math.sin(angle) * 39;
    const thick = .55 + random() * .3;
    // Its foot stands past the edge a suit can walk to, up to where the beam clears its head.
    const [footX, footZ] = outside(x, z, thick * 2.3);
    const beam = shapeCurve([[footX, -1.4, footZ], [footX, 2.4, footZ], [x * .92, 7.4, z * .92], [x * .62, 11.7, z * .62], [x * .3, 13.5, z * .3], [0, 14.2, 0]]);
    trabeculae.push(tube(beam, t => thick * (1 - .35 * t + 1.3 * Math.exp(-t * 11)), 30, 10, { ends: [0, 0] }));
    joints.push(beam.getPointAt(.34 + random() * .2), beam.getPointAt(.62 + random() * .2));
  }
  // The reticulum: a real net. Free knots hang between the beams, and every knot is tied to the
  // few nearest it, with a swelling at each end where the fibres run together.
  const beams = joints.length;
  for (let tries = 0; joints.length < beams + 30 && tries < 400; tries++) {
    const angle = random() * TAU, r = Math.sqrt(random());
    const knot = new THREE.Vector3(Math.cos(angle) * 24 * r, 7.6 + random() * 4.6, Math.sin(angle) * 34 * r);
    if (joints.every(joint => joint.distanceToSquared(knot) > 20)) joints.push(knot);
  }
  const reticulum = [];
  const tied = new Set();
  for (let a = beams; a < joints.length; a++) {
    const nearest = joints.map((joint, b) => [joint.distanceTo(joints[a]), b]).filter(([, b]) => b !== a).sort((p, q) => p[0] - q[0]).slice(0, 4);
    for (const [distance, b] of nearest) {
      const key = Math.min(a, b) + ':' + Math.max(a, b);
      if (tied.has(key)) continue;
      tied.add(key);
      const mid = joints[a].clone().lerp(joints[b], .5);
      mid.y -= distance * (.04 + random() * .08);
      const thick = .045 + random() * .04;
      reticulum.push(tube([joints[a], mid, joints[b]].map(point => point.toArray()), t => thick * (1 + 2.2 * Math.exp(-Math.min(t, 1 - t) * distance * 1.4)), 10, 5,
        { ends: [thick, thick] }));
    }
  }
  const knots = joints.slice(beams);
  for (const knot of knots) reticulum.push(at(lobe.small, knot.toArray(), [.2, .24, .2]));
  tubes(root, trabeculae, skin(0xe0c0ca, { clearcoat: .7 }));
  tubes(root, reticulum, skin(0xe6d4dc, { roughness: .35, emissive: 0x6a7fa8, emissiveIntensity: .12 }));
  // Follicles: dense spheres of resting lymphocytes packed against the capsule.
  const follicles = [];
  for (let i = 0; i < 8; i++) {
    const angle = i / 8 * TAU + .3;
    const radius = 3.4 + random() * 1.6, x = Math.cos(angle) * 26, z = Math.sin(angle) * 36;
    // They lean in over the floor, so they hang clear of a suit's head in a jump.
    const clear = eyeOver('lymph', x * WIDE, z * WIDE, radius * WIDE) / HIGH;
    follicles.push([x, Math.max(radius * .85 + .3 + random() * 2.2, clear + radius * .72), z, radius, clear]);
  }
  const lymphocytes = chunkInstances(instances(root, lobe.small, skin(0xf4eef4, { roughness: .4, clearcoat: .8, sheen: .8, sheenColor: 0xe0ecff,
    emissive: 0x4a5878, emissiveIntensity: .35 }),
    follicles.length * 70, index => {
      const [x, y, z, radius, clear] = follicles[Math.floor(index / 70)];
      const phi = index * 2.39996;
      const h = (index % 70) / 69 * 2 - 1;
      const r = Math.sqrt(1 - h * h) * radius * (.75 + random() * .3);
      const size = .32 + random() * .16;
      return { position: [x + Math.cos(phi) * r, Math.max(y + h * radius * .8, clear + size * 1.1), z + Math.sin(phi) * r],
        scale: [size, size, size], angles: [random(), random(), random()], brightness: .78 + random() * .22 };
    }), { cell: 20 });
  // The germinal centre at the heart of each: a deep blue glass ball crowded with dividing cells.
  const GERMINAL = new THREE.Color(.05, .19, .62);
  const time = { value: 0 };
  const germinal = glassy(time, { core: 0xffffff, rim: 0xb8dcff, opacity: .5, rimPower: 2.4, rimAlpha: .9, side: THREE.FrontSide, cells: bioTexture('biofilm') });
  const cores = instances(root, quiltedBall(9, (x, y, z, gradient) => { gradient.fill(0); return 1; }), germinal, follicles.length, index => {
    const [x, y, z, radius] = follicles[index];
    // The anatomy is stretched more across than up; the balls stay round.
    return { position: [x, y, z], scale: [radius * .55, radius * .72, radius * .55], angles: [0, index * 1.7, 0], brightness: 1 };
  });
  cores.renderOrder = 4;
  // Dendritic cells sit at knots of the net, reaching out over it with long tapering arms.
  const dendrites = [];
  for (let i = 0; i < 7; i++) {
    const center = knots[i * 4 % knots.length].toArray();
    dendrites.push(at(lobe, center, [.9, .7, .9], [0, random() * TAU, 0]));
    for (let arm = 0; arm < 9; arm++) {
      const theta = arm * 2.39996 + random();
      const lift = (random() - .5) * 1.6;
      const reach = 3 + random() * 3.5;
      const thick = .15 + random() * .06;
      dendrites.push(tube([center, [center[0] + Math.cos(theta) * reach * .45, center[1] + lift * .5 + .3, center[2] + Math.sin(theta) * reach * .45],
        [center[0] + Math.cos(theta + .3) * reach, center[1] + lift - .5, center[2] + Math.sin(theta + .3) * reach]], t => thick * (1 - .72 * t) + .12 * Math.exp(-t * 12), 11, 6, { ends: [0, reach * .3] }));
    }
  }
  tubes(root, dendrites, skin(0xe7cbbf, { clearcoat: .8, emissive: 0x7a4d9c, emissiveIntensity: .12 }));
  centerGlow(root, glow, 0, 6, -24, 0xbcd8ff, 210, 36);
  centerGlow(root, glow, -14, 4, 14, 0xa6f0d6, 140, 30);
  centerGlow(root, glow, 16, 4, 14, 0xd6c8ff, 140, 30);
  return (clock, active) => {
    time.value = clock;
    lymphocytes.position.y = Math.sin(clock * .9) * .05;
    germinal.uniforms.core.value.copy(GERMINAL).multiplyScalar(1 + Math.sin(clock * 2.1) * .14 + .6 * active);
  };
}

function makeEar(root, skin, lobe, random, glow) {
  // The cochlea hangs over the floor, every turn of it clear of a suit's head in a jump. Its mouth
  // comes up out of the ground past the edge, behind it.
  const hung = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-.09, .08, -.11)).setPosition(0, 8.2, -26);
  const coil = [];
  const cartilage = [];
  for (let i = 0; i <= 64; i++) {
    const t = i / 64;
    const angle = t * TAU * 2.46 - Math.PI * .81;
    const width = 8.9 * (1 - t) ** 1.15 + .8;
    const point = new THREE.Vector3(Math.cos(angle) * width, Math.sin(angle) * width * .5, -t * 2.5 + .32 * Math.sin(angle));
    cartilage.push(new THREE.Vector3(point.x * .98, point.y * .98, point.z + .62).applyMatrix4(hung).toArray());
    coil.push(point.applyMatrix4(hung).toArray());
  }
  const [mouthX, mouthZ] = outside(-19, -33, 1.5);
  coil.unshift([mouthX, -1.6, mouthZ], [mouthX, 3.4, mouthZ], [-14.5, 6.6, -31]);
  place(root, tube(coil, t => 1.3 - .55 * t, 115, 13, { ends: [0, .8] }), skin(0xd4b8b8, { clearcoat: .88, roughness: .30 }), 0, 0, 0);
  place(root, tube(cartilage, .25, 104, 7), skin(0xb97577), 0, 0, 0);
  const canalArches = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const z = -15 - i * 6;
      // The semicircular canals: up out of the floor by the wall, over, and home to the vestibule
      // behind the cochlea, each swelling into its ampulla just before it joins.
      const thick = .68 + i * .11;
      // (They stand past the edge a suit can walk to until they clear its head.)
      const [footX, footZ] = outside(side * 23.2, z + 10.4, thick), [kneeX, kneeZ] = outside(side * 25, z + 5, thick);
      canalArches.push(tube([[footX, -2.6, footZ], [kneeX, 4, kneeZ],
        [side * 22.4, 8, z - 3], [side * 18, 10.8, z - 7], [side * 10, 11.8, z - 7.8],
        [side * 6, 8.2, -27.5 - i], [side * 1.4, 5.6 - i * .5, -28.6]], t => thick * (1 + .95 * Math.exp(-(((t - .85) / .05) ** 2))), 44, 11, { ends: [0, 0] }));
    }
  }
  tubes(root, canalArches, skin(0xae93ad));
  tubes(root, [at(lobe, [0, 5, -28.8], [2.6, 2.5, 2])], skin(0xb79db4));
  // Cilia: fine hairs in rows along the walls, all combed the same way. Plain skin: made of wall
  // tissue (patchShell below), its vessels, blotches and wet foot turned them into black spears.
  const cilium = strand([[0, 0, 0], [.1, .5, .04], [.5, 1, .2]], { radius: t => .5 - .36 * t, segments: 4, radial: 5, ends: [0, .2], tile: 1 });
  const cilia = chunkInstances(instances(root, cilium, skin(0xf0dcd4, { map: null, normalMap: null }), 420, index => {
    const side = index % 2 ? -1 : 1;
    const lane = Math.floor(index / 56);
    const z = -34 + random() * 51;
    const y = .19 + random() ** 2 * .89;
    const x = side * (18.6 + lane * 1.38 + Math.sin(z * .22) * .76);
    return { position: [x, -.06, z], scale: [.07 + random() * .09, y * 1.5, .09 + random() * .08],
      angles: [.35, 0, side * .49], brightness: .67 + random() * .43 };
  }), { cell: 14 });
  centerGlow(root, glow, .2, 5.8, -21, 0xd0c3e4, 169, 34);
  centerGlow(root, glow, -16, 3.8, -12, 0x98d1ee, 126, 32);
  return (time, active) => { cilia.scale.y = 1 + Math.sin(time * 10) * (.005 + .055 * active); };
}

function makeBrain(root, skin, lobe, random, glow) {
  const axons = [];
  const dendrites = [];
  const gyri = [];
  const pathways = [];
  const bodies = [];
  const axonMaterial = skin(0x9974a8, { emissive: 0x604382, emissiveIntensity: .22 });
  const somas = Array.from({ length: 11 }, (_, i) => new THREE.Vector3((i % 2 ? -1 : 1) * (19 + random() * 7), 5.9 + random() * 4, -37 + i * 5.4));
  for (const [i, { x, y, z }] of somas.entries()) {
    const side = Math.sign(x);
    bodies.push(at(lobe.large, [x, y, z], [1.52 + random() * 1.7, 1.14 + random() * 1.1, 1.6 + random()], [0, random() * TAU, 0]));
    // Its axon crosses the chamber to a neuron on the far wall and closes on it in a synaptic bulb.
    const other = somas[i + 3 < somas.length ? i + 3 : i - 3];
    const path = shapeCurve([[x, y, z], [x * .88, y + 2.1, z + 2.5], [x * .66, y + 2.8, z + 4.3],
      [x * .35, y + 4.2, z + 5.6], [x * -.11, 12.8, (z + other.z) / 2 + 2], [other.x * .7, 11.6, other.z + 1.5], [other.x, other.y + 1.1, other.z]]);
    pathways.push(path);
    const thick = .155 + random() * .10;
    axons.push(tube(path, t => thick * (1 + 1.6 * Math.exp(-(((t - .955) / .012) ** 2)) + 1.2 * Math.exp(-t * 30)), 46, 8, { ends: [0, .5] }));
    // Its dendrites reach down and root in the cortex below, thinning all the way.
    for (let j = 0; j < 5; j++) {
      const span = j - 2;
      const limbX = x + span * 1.7;
      const limbZ = z + Math.sin(j * 2.35) * 5;
      const root = .12 + random() * .08, wave = random() * TAU, stray = .5 + random() * .5;
      const top = [x, y, z], out = [limbX, y - 2.8 + Math.abs(span), limbZ * .92 + z * .08];
      const foot = [limbX + span * 1.7 - side * .6, -.3, limbZ + Math.sin(j * 2.35) * 3.4];
      // They wander on the way down, more the lower they get.
      const points = [top, out];
      for (let k = 1; k <= 4; k++) {
        const t = k / 5, sway = stray * t * 1.6;
        points.push([THREE.MathUtils.lerp(out[0], foot[0], t ** .8) + Math.sin(wave + k * 1.2) * sway, THREE.MathUtils.lerp(out[1], foot[1], t),
          THREE.MathUtils.lerp(out[2], foot[2], t ** .8) + Math.cos(wave * 1.7 + k * 1.5) * sway]);
      }
      points.push(foot);
      dendrites.push(tube(points, t => root * (1 - t) ** 1.2 + .022 + .2 * Math.exp(-t * 14), 44, 6, { ends: [0, 0] }));
    }
  }
  // Spikes of charge running the length of each axon.
  const signals = new THREE.InstancedMesh(lobe.small, new THREE.MeshBasicMaterial({ transparent: true, opacity: .67 }), pathways.length);
  signals.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  signals.frustumCulled = false;
  const offsets = pathways.map((_, i) => (signals.setColorAt(i, new THREE.Color(i % 2 ? 0xecc1fa : 0x9ad7fb)), random()));
  root.add(signals);
  // Gyri: folds of cortex climbing the far wall and on up through the roof.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const x = side * (6.6 + i * 4.0), swell = random() * TAU;
      // (Their feet stand past the edge a suit can walk to, up to where they clear its head.)
      const [footX, footZ] = outside(x * .78, -39, 1);
      gyri.push(tube([[footX, -1.5, footZ], [footX, 3.6, footZ], [x, 7, -35], [x + side * 1.3, 10.5, -29], [x * .95, 12.2, -24],
        [x - side * 1.9, 12.8, -19], [x + side * 1.4, 13.8, -14], [x * 1.05, 16.2, -8], [x * 1.05, 18.5, -5]], t => .84 * (1 + .16 * Math.sin(t * 34 + swell)), 38, 11, { ends: [0, 0] }));
    }
  }
  tubes(root, bodies, skin(0xd3a9c9, { sheen: .34, sheenColor: 0xe4c2e8 }));
  tubes(root, gyri, skin(0x977a97, { clearcoat: .57 }));
  tubes(root, axons, axonMaterial);
  tubes(root, dendrites, skin(0x9a648a));
  const sheaths = instances(root, lobe.small, skin(0xd3b6bf, { roughness: .29, clearcoat: .89 }), pathways.length * 10, index => {
    const path = pathways[Math.floor(index / 10)];
    const at = .14 + index % 10 * .075;
    const position = path.getPointAt(at), tangent = path.getTangentAt(at).normalize();
    const angle = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, tangent));
    return { position: position.toArray(), scale: [.31, .65 + random() * .19, .32],
      angles: [angle.x, angle.y, angle.z], brightness: .7 + random() * .33 };
  });
  sheaths.frustumCulled = false;
  centerGlow(root, glow, 5, 5, -27, 0xb28cfa, 188, 36);
  centerGlow(root, glow, -12, 4, -15, 0x92bde9, 108, 30);
  const spot = new THREE.Vector3(), spike = new THREE.Matrix4().makeScale(.12, .16, .12);
  // Counted up, so the spikes only quicken when the pace changes, and never leap along their axons.
  let run = 0, last = 0;
  return (time, active) => {
    run += Math.max(0, time - last) * .19 * (1 + active);
    last = time;
    pathways.forEach((path, i) => {
      path.getPointAt((offsets[i] + run) % 1, spot);
      signals.setMatrixAt(i, spike.setPosition(spot));
    });
    signals.instanceMatrix.needsUpdate = true;
    axonMaterial.emissiveIntensity = .24 + .38 * active;
  };
}

const BUILDERS = {
  lungs: makeLungs, stomach: makeStomach, intestines: makeIntestines, colon: makeColon, lymph: makeLymph,
  ear: makeEar, brain: makeBrain,
};
export function createOrganEnvironment(area, { membraneMaps, floorHeight, glow, nodes, detail = { value: 1 } }) {
  const profile = PROFILES[area];
  const root = new THREE.Group();
  // The anatomy is made of what the walls are made of, so it wears their tissue.
  const maps = bioSurface(profile.surfaces[1]);
  const cast = new THREE.Color(profile.light?.anatomy ?? 0xffffff);
  const skin = (color, overrides = {}) => new THREE.MeshPhysicalMaterial({
    ...maps, color: new THREE.Color(color).multiply(cast), roughness: .4, clearcoat: .5, clearcoatRoughness: .25,
    normalScale: new THREE.Vector2(.9, .9), ...overrides,
  });
  const lobe = tissueLobe(6);
  // Hundreds of fist-sized cells use a coarser copy of the same lump, sacs several metres wide a finer one.
  lobe.small = tissueLobe(4);
  lobe.large = lumpySphere(4 / 3, .14, 11);
  const anatomy = new THREE.Group();
  anatomy.scale.set(...ANATOMY_SCALE);
  root.add(anatomy);
  const updateAnatomy = BUILDERS[area](anatomy, skin, lobe, seedRandom(profile.seed), glow, membraneMaps);
  const updateHazard = createHazardFX(area, root, floorHeight);
  const updateAirways = area === 'lungs' ? makeBronchialPorts(root, skin, lobe, glow, floorHeight, nodes) : null;
  const updateGastric = area === 'stomach' ? makeGastricValves(root, skin, lobe, glow, floorHeight) : null;
  // The organ's own walls, folds and lobes are most of what the player sees around the arena, so
  // every textured tissue surface gets the shell treatment (ground-fx.mjs): no visible tile, a
  // second blended tissue, varied colour and relief, vessels, wet streaks and the rim glow.
  const sheenTint = new THREE.Color(profile.back ?? profile.accent).lerp(new THREE.Color(0xffffff), .5);
  const patched = new Set();
  root.traverse(object => {
    const material = object.material;
    if (!material?.isMeshPhysicalMaterial || !material.map || patched.has(material) || material.transparent) return;
    patched.add(material);
    patchShell(material, { area, kind: 'wall', detail, sheenTint, sheenStrength: .18, foot: .9 });
  });
  // How far the organ is into its hazard's motion, 0 to 1: it swells and dies away over a second or
  // so, or whatever moves with it would jump as the hazard starts and stops.
  let active = 0, last = 0;
  return {
    root, maps, updateAirways, updateGastric,
    update(state, time, reduced, gastric, camera) {
      active = reduced ? 0 : THREE.MathUtils.damp(active, state?.phase === 'active' ? 1 : 0, 2.5, THREE.MathUtils.clamp(time - last, 0, .1));
      last = time;
      updateAnatomy(reduced ? 0 : time, active, gastric);
      updateHazard(state, time, reduced, gastric, camera);
    },
  };
}
