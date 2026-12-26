// The Mega Virus: a brain-wall of three lobes whose weak points open in turn (brain-boss.mjs).
// Its body language: the lobes breathe and writhe out of step; a weak point about to open swells,
// glows and shudders harder as its warning runs out; its petals spring open past their stops and
// snap shut with a bounce; a hit makes the lobe flinch back and its core flash white; birthing
// brood convulses the lobe; a new phase makes the whole brain heave and flare red with a
// shockwave and a jolt; and its death is a chain of ruptures, lobe by lobe, before what is left
// slumps into the floor.
import * as THREE from './vendor/three.module.js';
import { BRAIN_BOSS_LOBES } from './brain-boss.mjs';
import { fuse } from './mesh-lod.mjs';

const TAU = Math.PI * 2;
const vector = (x, y, z) => new THREE.Vector3(x, y, z);

function surface(parent, geometry, material, position) {
  const mesh = new THREE.Mesh(geometry, material);
  if (position) mesh.position.copy(position);
  parent.add(mesh);
  return mesh;
}

function cord(parent, points, radius, material) {
  const path = new THREE.CatmullRomCurve3(points);
  surface(parent, new THREE.TubeGeometry(path, 36, radius, 10, false), material);
  return path;
}

function capsule(radius, cut) {
  const geometry = new THREE.SphereGeometry(radius, 64, 42, 0, TAU, cut, Math.PI - cut);
  geometry.rotateX(Math.PI / 2);
  const position = geometry.attributes.position;
  for (let index = 0; index < position.count; index++) {
    const { x, y, z } = vector().fromBufferAttribute(position, index).multiplyScalar(1 / radius);
    const wrinkle = 1 + .045 * Math.sin(13 * x + 7 * z) * Math.sin(14 * y - 4 * z) +
      .019 * Math.sin(32 * x - 17 * y + 10 * z);
    position.setXYZ(index, x * radius * wrinkle, y * radius * wrinkle, z * radius * wrinkle);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function petalGeometry(radius) {
  const points = [];
  const indices = [];
  const uv = [];
  for (let row = 0; row <= 12; row++) {
    const t = row / 12;
    for (let col = 0; col <= 6; col++) {
      const side = col / 3 - 1;
      points.push(-radius * t, side * radius * (.38 * (1 - t) + .045), radius * (.18 * Math.sin(t * Math.PI) + .025 * side ** 2));
      uv.push(t, col / 6);
      if (row < 12 && col < 6) {
        const base = row * 7 + col;
        indices.push(base, base + 7, base + 1, base + 1, base + 7, base + 8);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// The wall's flesh: a cool rim, so its lobes stand clear of the warm tissue behind them, and `heat`,
// the light inside it, which comes out through the clefts between the membrane's cells and along its
// edge instead of tinting the whole lobe one flat colour. Every part shares one program.
const COOL_RIM = { value: new THREE.Color(0xc4b4ff).multiplyScalar(.5) };
function flesh(material) {
  const heat = { value: new THREE.Color(0, 0, 0) };
  material.heat = heat.value;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { coolRim: COOL_RIM, heat });
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 coolRim, heat;\nvoid main() {')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float edge = 1. - saturate(dot(normalize(normal), normalize(vViewPosition)));
        float cleft = 0.;
        #ifdef USE_ROUGHNESSMAP
          cleft = 1. - smoothstep(.56, .72, texelRoughness.g);
        #endif
        totalEmissiveRadiance += coolRim * edge * edge * edge + heat * (cleft * 1.5 + edge * edge * .5 + .03);`);
  };
  material.customProgramCacheKey = () => 'mega-virus-flesh';
  return material;
}

const { clamp } = THREE.MathUtils;
const HIT_WHITE = new THREE.Color(0xfff4e8);
const ROAR_RED = new THREE.Color(0xff2a1a);
const WARM = new THREE.Color(0xff8a3a);
const EMBER = new THREE.Color(0xff4a1c);
// When each lobe ruptures in the death (seconds), and how long the whole death lasts.
const RUPTURES = { left: .45, right: 1.1, center: 1.85 };
const DEATH = 3.6;
const NO_FX = { burst() {}, shockwave() {}, jolt() {}, explode() {} };

// When each core pushes out of the wall as the Mega Virus arrives, how long that takes it, and when the
// whole of it roars (seconds since its first seal began).
export const ASSEMBLY = Object.freeze({ left: .35, right: .85, center: 1.4, push: .6, whole: 2.2 });
export const assembling = boss => boss.phase === 1 && !boss.openings && boss.state === 'sealed' ? Math.max(0, boss.duration - boss.remaining) : Infinity;
// A core `since` seconds into that: its size, and how far back in the wall it still is.
export function corePose(id, since, reduceMotion = false) {
  const t = clamp((since - ASSEMBLY[id]) / ASSEMBLY.push, 0, 1), out = t * t * (3 - 2 * t), after = since - ASSEMBLY[id] - ASSEMBLY.push * .8;
  const spring = reduceMotion || after <= 0 || after > 2 ? 0 : .16 * Math.exp(-after * 5) * Math.sin(after * 15);
  return { size: .04 + .96 * out + spring, back: 5 * (1 - out) };
}

// `fx` reaches the world's effects: burst(x, y, z, color, count, spread), shockwave(x, z, radius,
// color, life, strength), jolt(x, z, amount, reach), explode(x, y, z, radius).
export function createMegaVirus(membraneMaps, glow, fx = NO_FX) {
  const root = new THREE.Group();
  root.visible = false;
  const maps = membraneMaps(87191, [150, 89, 107]);
  const membrane = new THREE.MeshPhysicalMaterial({
    ...maps, color: 0x6f4660, roughness: .38, clearcoat: .72, clearcoatRoughness: .27,
    normalScale: new THREE.Vector2(.84, .84), side: THREE.DoubleSide,
  });
  const fibers = flesh(membrane.clone());
  fibers.color.setHex(0x6b3448);
  const plates = flesh(membrane.clone());
  plates.color.setHex(0xa8695c);
  plates.roughness = .43;
  const throat = new THREE.MeshStandardMaterial({ color: 0x260a21, roughness: .62 });
  // What never moves on its own is fused, so a lobe and its fifty spikes are a handful of draws.
  const still = (parent, build) => { const parts = new THREE.Group(); build(parts); parent.add(...fuse(parts)); };
  const cap = new THREE.SphereGeometry(1, 14, 9);
  const stem = new THREE.CylinderGeometry(.7, 1, 1, 9);
  const ports = [];

  for (const [index, lobe] of BRAIN_BOSS_LOBES.entries()) {
    const { radius, weakPoint } = lobe;
    const body = new THREE.Group();
    body.position.set(lobe.x, lobe.y, lobe.z);
    root.add(body);
    const cut = Math.asin(weakPoint.radius * 1.03 / radius);
    // Each lobe has its own membrane so one can flash or flare without the others.
    const skin = flesh(membrane.clone());
    skin.userData.base = skin.color.clone();
    const hull = surface(body, capsule(radius, cut), skin);
    const mouthZ = radius * Math.cos(cut) + .035;
    surface(body, new THREE.CircleGeometry(weakPoint.radius * 1.07, 42), throat, vector(0, 0, mouthZ - .24));

    const nucleus = flesh(new THREE.MeshPhysicalMaterial({
      ...maps, color: 0xc8842a, emissive: 0xffa030, emissiveIntensity: .4, roughness: .25,
      normalScale: new THREE.Vector2(.84, .84), clearcoat: .9, clearcoatRoughness: .17, side: THREE.DoubleSide,
    }));
    const core = surface(body, capsule(weakPoint.radius * .76, 0), nucleus, vector(0, 0, mouthZ - .06));
    core.scale.z = .51;
    const sheen = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow, color: 0xffad52, transparent: true, opacity: .22, depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    sheen.position.set(0, 0, mouthZ + .54);
    sheen.scale.setScalar(weakPoint.radius * 3.6);
    body.add(sheen);
    const lamp = new THREE.PointLight(0xffa232, 0, 11, 2);
    lamp.position.copy(sheen.position);
    body.add(lamp);

    const leaves = [];
    const petal = petalGeometry(weakPoint.radius * 1.09);
    for (let segment = 0; segment < 9; segment++) {
      const angle = segment * TAU / 9;
      const hinge = new THREE.Group();
      hinge.position.set(Math.cos(angle) * weakPoint.radius, Math.sin(angle) * weakPoint.radius, mouthZ + .12);
      hinge.rotation.z = angle;
      body.add(hinge);
      leaves.push(surface(hinge, petal, plates));
    }

    still(body, parts => {
      surface(parts, new THREE.TorusGeometry(weakPoint.radius * 1.06, radius * .082, 13, 64), fibers, vector(0, 0, mouthZ));
      for (let spike = 0; spike < 50; spike++) {
        const z = 1 - 2 * (spike + .5) / 50;
        if (z > .86) continue;
        const angle = spike * 2.399963 + index * .71;
        const side = Math.sqrt(1 - z * z);
        const ray = vector(Math.cos(angle) * side, Math.sin(angle) * side, z);
        const length = radius * (.12 + .13 * (.5 + .5 * Math.sin(spike * 8.73)));
        const barb = surface(parts, stem, fibers, ray.clone().multiplyScalar(radius + length * .38));
        barb.scale.set(length * .31, length, length * .30);
        barb.quaternion.setFromUnitVectors(vector(0, 1, 0), ray);
        const head = surface(parts, cap, plates, ray.clone().multiplyScalar(radius + length * .91));
        head.scale.setScalar(length * .43);
      }
    });
    ports.push({
      lobe, body, hull, core, sheen, lamp, leaves, skin, rest: body.position.clone(),
      leaf: 0, leafSpeed: 0, flinch: 0, flinchSpeed: 0, flash: 0, gulp: 0, beat: index * 2.1, ruptured: false, index,
    });
  }

  const signals = [];
  const lumen = new THREE.MeshStandardMaterial({
    color: 0xf9989f, emissive: 0xbb335e, emissiveIntensity: .85, roughness: .44,
  });
  const strand = flesh(membrane);
  still(root, parts => {
    for (const side of [-1, 1]) {
      for (let branch = 0; branch < 3; branch++) {
        const path = cord(parts, [
          vector(side * 1.85, 5.2 + branch * .65, -21.5 + branch * .58),
          vector(side * 4.0, 3.6 + branch * 1.65, -20.8 + branch * .35),
          vector(side * 5.45, 4.35 + branch * .25, -19 + branch * .64),
          vector(side * 7.05, 4.0 + branch * .57, -18.1),
        ], .24 - branch * .049, fibers);
        signals.push({ path, bead: surface(root, cap, lumen), slot: branch / 3 + (side + 1) * .2 });
      }
      cord(parts, [
        vector(side * 6.7, 3.7, -18.9), vector(side * 9.8, 2.4, -23),
        vector(side * 13, 1.15, -23.9), vector(side * 18, .20, -28),
      ], .28, fibers);
      cord(parts, [
        vector(side * 6.9, 5, -18.5), vector(side * 9.8, 6.1, -21.7),
        vector(side * 12, 8.4, -23.7), vector(side * 18.5, 12, -30),
      ], .22, strand);
    }
    cord(parts, [vector(0, 4, -21), vector(.5, 1.8, -20.5), vector(-2, .1, -22), vector(-5, .1, -27)], .46, fibers);
  });

  let roar = 0, death = 0, signalled = 0, reducedNow = false, whole = false;
  const shake = new THREE.Vector3();
  const nearest = x => ports.reduce((best, port) => Math.abs(port.lobe.x - x) < Math.abs(best.lobe.x - x) ? port : best);
  const front = port => ({ x: port.lobe.x, y: port.lobe.y, z: port.lobe.z + port.lobe.radius });

  // One core has forced its way out of the wall.
  function seat(port) {
    const { x, y, z } = front(port);
    fx.burst(x, y, z, 0xfa9686, reducedNow ? 6 : 34, 6);
    fx.shockwave(x, z + 2.5, 5, 0xff8a5a, .55, .7);
    if (!reducedNow) fx.jolt(x, z + 4, .3, 60);
  }

  function rupture(port) {
    port.ruptured = true;
    const { x, y, z } = front(port);
    fx.burst(x, y, z, 0xfa9686, reducedNow ? 20 : 90, 8);
    fx.burst(x, y, z, 0xffc26a, reducedNow ? 6 : 30, 5);
    fx.explode(x, y, z, port.lobe.radius * 1.4);
    fx.shockwave(x, z + 3, 9, 0xff6a4a, .8, 1.1);
    if (!reducedNow) fx.jolt(x, z + 6, .55, 50);
  }

  return {
    root,
    // Boss events (world.mjs processEvents).
    note(event) {
      if (event.type !== 'boss') return;
      const port = Number.isFinite(event.x) ? nearest(event.x) : null;
      if (event.stage === 'hit' && port) {
        port.flash = 1;
        port.flinchSpeed += 3.2;
      }
      if (event.stage === 'block' && port) port.flinchSpeed += .6;
      if (event.stage === 'expose' && port) {
        // Bursting open: the lobe recoils and spits a cloud from its mouth.
        port.flinchSpeed -= 2.4;
        const { x, y, z } = front(port);
        fx.burst(x, y, z + .4, 0xffb96a, reducedNow ? 8 : 34, 4.5);
        fx.shockwave(x, z + 2.5, 6, 0xffa040, .6, .8);
      }
      if (event.stage === 'closing' && port) port.flinchSpeed += 1.2;
      if (event.stage === 'spawn' && port) port.gulp = 1;
      if (event.stage === 'phase' && (event.phase ?? 1) > 1) {
        roar = 1.6;
        fx.shockwave(0, -14, 16, 0xff3a1c, 1.1, 1.2);
        fx.shockwave(0, -14, 26, 0xff8a5a, 1.5, .6);
        if (!reducedNow) fx.jolt(0, -12, .5, 60);
      }
      if (event.stage === 'defeated') death = 0;
    },
    update(boss, time, dt, reduced) {
      reducedNow = reduced;
      root.visible = !!boss;
      if (!boss) {
        death = 0;
        roar = 0;
        whole = false;
        root.scale.setScalar(1);
        root.position.set(0, 0, 0);
        for (const port of ports) {
          Object.assign(port, { seated: false, leaf: 0, leafSpeed: 0, flinch: 0, flinchSpeed: 0, flash: 0, gulp: 0, ruptured: false });
          port.body.position.copy(port.rest);
          port.body.scale.setScalar(1);
          port.body.visible = true;
        }
        return;
      }
      const defeated = boss.state === 'defeated';
      death = defeated ? death + dt : 0;
      // It puts itself together out of the wall, one core after another, and roars when it is whole:
      // timed by the boss's own first seal (brain-boss.mjs), which none of it can be hurt through.
      const since = assembling(boss);
      if (!whole && since >= ASSEMBLY.whole) {
        whole = true;
        if (since < ASSEMBLY.whole + .5) {
          roar = 1.6;
          fx.shockwave(0, -14, 16, 0xff3a1c, 1.1, 1.1);
          if (!reduced) fx.jolt(0, -12, .6, 80);
        }
      }
      roar = Math.max(0, roar - dt);
      const roaring = reduced ? 0 : Math.sin(clamp(roar / 1.6, 0, 1) * Math.PI);
      // The death: each lobe ruptures in turn, then the whole wall slumps into the floor.
      const slump = clamp((death - 2.3) / (DEATH - 2.3), 0, 1);
      root.position.y = -3.5 * slump * slump;
      root.scale.y = 1 - .3 * slump;
      root.visible = !defeated || death < DEATH;
      // The whole brain heaves through a roar.
      shake.set(0, 0, 0);
      if (!reduced && (roaring > 0 || (defeated && death < 2.3))) {
        const amount = .12 * roaring + (defeated ? .06 : 0);
        shake.set((Math.random() - .5) * amount, (Math.random() - .5) * amount, 0);
      }
      root.position.x = shake.x;
      root.position.z = shake.z;

      for (const port of ports) {
        const { lobe, body, hull, core, sheen, lamp, leaves, skin, rest, index } = port;
        const selected = !defeated && lobe.id === boss.weakPoint.id;
        const warning = selected && boss.state === 'warning';
        // How far through its warning (0 to 1): it swells and shakes harder toward the end.
        const build = warning ? clamp(1 - boss.remaining / (boss.duration || 1), 0, 1) : 0;
        // (Run up from its changing rate: the clock times that rate would strobe.)
        port.beat += dt * (warning ? 9 + 14 * build : 5);
        const beat = reduced ? .5 : .5 + .5 * Math.sin(port.beat);
        const breathe = reduced ? 0 : Math.sin(time * 1.25 + index * 2.1);

        // Springs: the flinch (a hit pushes it back into the wall) and the petals.
        const step = Math.min(dt, 1 / 30);
        port.flinchSpeed += (-port.flinch * 120 - port.flinchSpeed * 11) * step;
        port.flinch = clamp(port.flinch + port.flinchSpeed * step, -.6, .6);
        const target = selected ? boss.openness : 0;
        port.leafSpeed += ((target - port.leaf) * 260 - port.leafSpeed * 15) * step;
        port.leaf = clamp(port.leaf + port.leafSpeed * step, -.1, 1.25);
        port.flash = Math.max(0, port.flash - dt * 5);
        port.gulp = Math.max(0, port.gulp - dt * 1.6);
        if (reduced) { port.flinch = 0; port.leaf = target; }

        // Rupturing in the death.
        if (defeated && !port.ruptured && death >= RUPTURES[lobe.id]) rupture(port);
        const until = defeated ? RUPTURES[lobe.id] - death : 1;
        const swell = defeated && !port.ruptured ? clamp(1 - until / .5, 0, 1) : 0;
        const torn = port.ruptured ? clamp((death - RUPTURES[lobe.id]) / .5, 0, 1) : 0;

        const { size, back } = corePose(lobe.id, since, reduced);
        if (!port.seated && since >= ASSEMBLY[lobe.id] + ASSEMBLY.push * .6) {
          port.seated = true;
          if (since < ASSEMBLY.whole) seat(port);
        }

        const gulp = Math.sin(port.gulp * Math.PI);
        const grow = size * (1 + .028 * breathe + .07 * build + .06 * roaring + .1 * gulp + .25 * swell - .35 * torn);
        // A burst lobe deflates into a dark, sagging husk that stays until the wall sinks.
        body.scale.set(grow * (1 + .05 * port.flinch + .12 * torn), grow * (1 + .03 * port.flinch) * (1 - .3 * torn), grow * (1 - .1 * port.flinch));
        body.position.set(
          rest.x + (!reduced ? (Math.random() - .5) * (.09 * build * build + .1 * swell) : 0),
          rest.y + (reduced ? 0 : .12 * Math.sin(time * .8 + index * 1.7)) - .9 * torn,
          rest.z - .45 * port.flinch - back,
        );
        body.rotation.set(
          reduced ? 0 : .025 * Math.sin(time * .6 + index), reduced ? 0 : .03 * Math.sin(time * .45 + index * 2.3),
          reduced ? 0 : .02 * Math.sin(time * .7 + index * 1.1) + .2 * torn,
        );

        hull.scale.setScalar(1 + (reduced ? 0 : .018 * beat));
        // Petals spring open past their stops and quiver through the warning.
        for (const leaf of leaves) leaf.rotation.y = -port.leaf * 1.23 - (warning ? (.05 + .12 * build) * beat : 0);
        core.visible = port.leaf > .16 && !port.ruptured;
        core.material.emissiveIntensity = .3 + .3 * beat + port.flash * 2.4;
        core.material.emissive.setHex(0xffa030).lerp(HIT_WHITE, port.flash * .7);
        core.material.heat.setHex(0xffc35a).multiplyScalar(1 + 1.4 * beat + port.flash * 2);
        sheen.visible = !port.ruptured && (warning || port.leaf > .16 || port.flash > .05);
        sheen.material.opacity = warning ? .14 + .25 * beat * (.5 + build) : .25 * clamp(port.leaf, 0, 1) + .3 * port.flash;
        lamp.intensity = port.ruptured ? 0 : warning ? 3 + 9 * beat * (.4 + build) : 18 * clamp(port.leaf, 0, 1) + 22 * port.flash;
        // The membrane: heat building behind its clefts through the warning, red as it roars or
        // swells to burst, embers cooling in the husk, and white all over on a hit.
        skin.color.copy(skin.userData.base).multiplyScalar(1 - .75 * torn);
        skin.heat.setHex(0x000000);
        if (warning) skin.heat.copy(WARM).multiplyScalar(.25 + 1.6 * build * build * (.55 + .45 * beat));
        if (roaring > 0 || swell > 0) skin.heat.lerp(ROAR_RED, Math.max(roaring, swell)).multiplyScalar(1 + roaring + 2 * swell);
        if (torn > 0) skin.heat.copy(EMBER).multiplyScalar(2.2 * torn * Math.exp((RUPTURES[lobe.id] - death) * 1.1));
        skin.emissive.copy(HIT_WHITE);
        skin.emissiveIntensity = .3 * port.flash;
      }
      // Signals race along the cords faster as a weak point readies, and in a roar.
      signalled = (signalled + dt * (.54 + boss.phase * .12 + (boss.state === 'warning' ? .5 : 0) + roaring)) % 1;
      for (const { bead, path, slot } of signals) {
        bead.visible = !defeated && (boss.state !== 'sealed' || boss.phase > 1);
        path.getPoint(reduced ? .5 : (signalled + slot) % 1, bead.position);
        bead.scale.setScalar(.15 + .018 * boss.phase + .08 * roaring);
      }
    },
  };
}
