// What the suit's abilities look like in the world: the antibody grenade and stun charge in flight
// (models, spin, blinking cores, trails), the stun charge's shock (flash, ring, lightning to every
// pathogen it caught), crackling arcs on stunned pathogens, the antibody burst's ring, and the
// bash's impact rings. The camera side (dash lean, landing dip, dodge flash) lives in world.mjs.
import * as THREE from './vendor/three.module.js';
import { baseFloorHeight, floorHeight } from './arena-scene.mjs';
import { groundRing, layRing, softRing } from './ground-ring.mjs';
import { RibbonBatch } from './shot-fx.mjs';
import { leavesCover } from './post-fx.mjs';
import { BOOSTS } from './boosts.mjs';

const JADE = 0x6dffc1;
const VOLT = 0x7fd8ff;
// How long a stun charge goes on striking.
const SHOCK = .45;

export function grenadeModel() {
  const group = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({ color: 0xd9dfd4, metalness: .55, roughness: .32 });
  const core = new THREE.MeshStandardMaterial({ color: 0x1b3a2c, emissive: JADE, emissiveIntensity: 2.2, roughness: .25 });
  const band = new THREE.MeshStandardMaterial({ color: 0x2a2f33, metalness: .8, roughness: .35 });
  // A capsule body with a glowing window and the Y of an antibody on top.
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(.07, .1, 6, 14), shell);
  group.add(body);
  const window = new THREE.Mesh(new THREE.CylinderGeometry(.073, .073, .06, 18, 1, true), core);
  group.add(window);
  for (const y of [-.06, .06]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(.073, .008, 6, 18), band);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    group.add(ring);
  }
  const arm = new THREE.CapsuleGeometry(.014, .07, 4, 8);
  const stem = new THREE.Mesh(arm, shell);
  stem.position.y = .16;
  group.add(stem);
  for (const side of [-1, 1]) {
    const branch = new THREE.Mesh(arm, shell);
    branch.position.set(side * .04, .23, 0);
    branch.rotation.z = -side * .7;
    group.add(branch);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(.022, 10, 8), core);
    tip.position.set(side * .075, .27, 0);
    group.add(tip);
  }
  group.userData.glow = core;
  return group;
}

export function stunModel() {
  const group = new THREE.Group();
  const casing = new THREE.MeshStandardMaterial({ color: 0x2b3138, metalness: .75, roughness: .3 });
  const coil = new THREE.MeshStandardMaterial({ color: 0x0f2a3a, emissive: VOLT, emissiveIntensity: 2.4, roughness: .2 });
  const puck = new THREE.Mesh(new THREE.CylinderGeometry(.11, .12, .06, 22), casing);
  group.add(puck);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.105, .016, 8, 26), coil);
  ring.rotation.x = Math.PI / 2;
  group.add(ring);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(.045, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), coil);
  cap.position.y = .03;
  group.add(cap);
  for (let i = 0; i < 3; i++) {
    const prong = new THREE.Mesh(new THREE.ConeGeometry(.012, .07, 6), casing);
    const angle = i * Math.PI * 2 / 3;
    prong.position.set(Math.cos(angle) * .1, -.05, Math.sin(angle) * .1);
    prong.rotation.x = Math.PI;
    group.add(prong);
  }
  group.userData.glow = coil;
  return group;
}

// Lightning, brightest in the channel (linear colours past 1, so it blooms).
const CHANNEL = [3.4, 5.6, 7.5], HALO = [.12, .45, 1.1];
// The boosts' own bolts and sparks (boosts.mjs), in the colours of their cards.
const BOOST_LIGHT = {
  cytotoxic: { channel: [7.5, 3.6, 1.6], halo: [1.1, .34, .08], spark: [1, .5, .2] },
  arc: { channel: CHANNEL, halo: HALO, spark: [.45, .8, 1] },
  phagocyte: { channel: [1.4, 5.2, 2.4], halo: [.1, .8, .28], spark: [.35, 1, .55] },
  cytokine: { channel: [5, 4, 7.5], halo: [.5, .28, 1.1], spark: [.7, .55, 1] },
  lysozyme: { channel: [7, 5.4, 1.8], halo: [.95, .6, .08], spark: [1, .82, .3] },
  complement: { channel: [2, 6.6, 5], halo: [.1, .95, .6], spark: [.4, 1, .8] },
};
const TAU = Math.PI * 2;
// The most points along one bolt: midpoints are put in four times over.
const JOINTS = 17;

// Draws a bolt as a camera-facing ribbon. Its path is a line broken at its middle again and
// again, each break half as far off as the last, which gives lightning its big bends with small
// kinks in them. It thins toward its far end and throws off up to `branches` side bolts there.
class Lightning {
  constructor(scene, random) {
    this.random = random;
    this.batch = new RibbonBatch(scene, 1400);
    this.batch.mesh.name = 'lightning';
    this.batch.mesh.renderOrder = 6;
    this.tint(CHANNEL, HALO);
    // One path per depth of branching, as a branch is drawn part way through its parent.
    this.paths = Array.from({ length: 2 }, () => ({
      points: Array.from({ length: JOINTS }, () => new THREE.Vector3()), edges: Array.from({ length: JOINTS }, () => new THREE.Vector3()),
    }));
    this.along = new THREE.Vector3();
    this.tip = new THREE.Vector3();
  }

  // The colour of the bolts that follow, and how stout they are: at 1 they thin toward their far end,
  // at 2 they are twice as thick and carry it nearly all the way.
  tint(channel, halo, stout = 1) { this.channel = channel; this.halo = halo; this.stout = stout; }

  bolt(from, to, width, level, branches = 0, steps = 16, depth = 0) {
    const { random, batch, along, stout } = this, { points, edges } = this.paths[depth];
    points[0].copy(from); points[steps].copy(to);
    let stray = from.distanceTo(to) * .2;
    for (let span = steps; span > 1; span /= 2, stray *= .52) {
      for (let i = span / 2; i < steps; i += span) {
        const point = points[i].addVectors(points[i - span / 2], points[i + span / 2]).multiplyScalar(.5);
        point.x += (random() - .5) * stray; point.y += (random() - .5) * stray; point.z += (random() - .5) * stray;
      }
    }
    const thick = i => {
      // Never thinner than a couple of pixels, or a distant bolt breaks up into dots; never as thick
      // as a rod when it plays over a body at arm's length; and drawn to a point at its root.
      const far = points[i].distanceTo(batch.eye);
      return Math.max(Math.min(width, far * .0085) * stout * (1 - .72 / stout * i / steps), far * .0019 * stout) * Math.min(1, .12 + i * .44);
    };
    // Each joint has one edge, shared by the pieces on both sides, so the ribbon never gapes.
    for (let i = 0; i <= steps; i++) {
      along.subVectors(points[Math.min(steps, i + 1)], points[Math.max(0, i - 1)]);
      edges[i].copy(batch.edge(points[i], along, thick(i)));
    }
    const [r, g, b] = this.channel, { halo } = this;
    for (let i = 0; i < steps; i++) {
      const fade = level * (1 - .55 * (i / steps) ** 2);
      batch.quad(points[i], edges[i], points[i + 1], edges[i + 1], .9, .9, r * fade, g * fade, b * fade);
    }
    if (depth) return;
    // The glow of the air around the main channel, in longer pieces.
    for (let i = 0; i <= steps; i += 4) edges[i].multiplyScalar(5);
    for (let i = 0; i < steps; i += 4) batch.quad(points[i], edges[i], points[i + 4], edges[i + 4], .9, .9, halo[0] * level, halo[1] * level, halo[2] * level);
    for (let i = 0; i < branches; i++) {
      const at = 2 + Math.floor(random() * (steps - 5)), start = points[at], reach = from.distanceTo(to) * (.18 + random() * .22);
      along.subVectors(points[at + 2], points[at - 2]).normalize();
      this.tip.set(along.x + (random() - .5) * 1.7, along.y + (random() - .5) * 1.7, along.z + (random() - .5) * 1.7).normalize().multiplyScalar(reach).add(start);
      this.bolt(start, this.tip, width * .5, level * .55, 0, 8, 1);
    }
  }
}

export class AbilityFX {
  // `fx` is the ExplosionFX whose soft sprites the flashes and trails share; `spark` throws one
  // bouncing streak (TracerPool.spark).
  constructor(scene, fx, random = Math.random, spark = () => {}) {
    this.scene = scene;
    this.fx = fx;
    this.random = random;
    this.spark = spark;
    this.items = new Map();
    this.pools = { grenade: [], stun: [] };
    this.shocks = [];
    this.rings = [];
    // Bolts of stun blasts and stunned pathogens alike, struck afresh every few frames.
    this.lightning = new Lightning(scene, random);
    this.arcClock = 0;
    this.center = new THREE.Vector3();
    this.from = new THREE.Vector3();
    this.to = new THREE.Vector3();
    this.light = new THREE.PointLight(VOLT, 0, 16, 2);
    scene.add(this.light);
    this.lightLife = 0;
    this.lightPeak = 0;
  }

  ring(x, y, z, color, radius, life, flat = true) {
    // A flat ring is laid over the ground (each vertex at the floor's height under it), so uneven
    // ground never cuts it into dashes; its edges fade out (vertex brightness, additive), so it
    // never draws as a hard white line that bloom turns into a band.
    let ring = this.rings.find(item => item.life <= 0 && item.flat === flat);
    if (!ring) {
      const mesh = new THREE.Mesh(flat ? groundRing([[.87, 0], [.96, 1], [1, 0]]) : softRing(), leavesCover(new THREE.MeshBasicMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, vertexColors: true,
      })));
      mesh.renderOrder = 5;
      mesh.frustumCulled = !flat;
      this.scene.add(mesh);
      ring = { mesh, life: 0, flat };
      this.rings.push(ring);
    }
    ring.mesh.visible = true;
    ring.mesh.material.color.setHex(color);
    if (flat) ring.mesh.position.set(0, 0, 0);
    else ring.mesh.position.set(x, y, z);
    ring.mesh.rotation.set(0, 0, 0);
    // The size the first update gives it: a facing ring drew one frame a metre wide, filling the
    // view, and one on the ground where the last one had been.
    ring.mesh.scale.setScalar(flat ? 1 : radius * .15);
    if (flat) layRing(ring.mesh.geometry, x, z, radius * .15, y - floorHeight(x, z), floorHeight);
    Object.assign(ring, { life, duration: life, radius, flat, x, y, z, facing: false });
    return ring;
  }

  flash(x, y, z, color, intensity, life) {
    this.light.color.setHex(color);
    this.light.position.set(x, y, z);
    this.lightPeak = this.light.intensity = intensity;
    this.lightLife = this.lightDuration = life;
  }

  // Called with each simulation event (and the camera position for facing rings).
  note(event, reduceMotion) {
    if (event.type === 'melee' && !reduceMotion) this.strike(event);
    if (event.type === 'stun') {
      const ground = floorHeight(event.x, event.z) + .06;
      this.ring(event.x, ground, event.z, VOLT, event.radius, .55);
      // The inner flash: a pale tint of the charge's colour (pure white blew out under bloom).
      this.ring(event.x, ground + .02, event.z, 0xb8ecff, event.radius * .55, .3);
      this.flash(event.x, event.y + 1, event.z, VOLT, reduceMotion ? 18 : 60, .45);
      this.shocks.push({ x: event.x, y: event.y, z: event.z, life: SHOCK, targets: event.stunned ?? [] });
      // The first bolts are in the very frame that sets them off.
      this.arcClock = 0;
      // The discharge: a blue-white flash that is gone in three frames, and the ozone glow after it.
      const at = { x: event.x, y: ground + .45, z: event.z };
      this.fx.sprite(this.fx.flare, at, { size: 1.7, grow: 9, life: .06, color: [.6, .85, 1], power: reduceMotion ? 1.5 : 7 });
      this.fx.sprite(this.fx.glow, at, { size: 5, grow: 5, life: .32, color: [.1, .42, 1], power: reduceMotion ? .5 : 1.3 });
      for (let i = 0; i < (reduceMotion ? 0 : 18); i++) {
        const turn = this.random() * TAU, speed = 2.5 + this.random() * 7;
        this.spark(at.x, at.y, at.z, Math.cos(turn) * speed, 1 + this.random() * 5, Math.sin(turn) * speed, [.45, .8, 1], .25 + this.random() * .5, .012);
      }
    }
    if (event.type === 'boost') this.boost(event, reduceMotion);
    if (event.type === 'melee' && event.hits) {
      for (const target of event.targets ?? []) {
        const { x, y, z } = this.struck(target);
        this.ring(x, y, z, 0xffc98a, .42, .18, false).facing = true;
      }
    }
    if (event.type === 'throw' && event.stage === 'bounce' && !reduceMotion) {
      this.ring(event.x, floorHeight(event.x, event.z) + .05, event.z, event.kind === 'stun' ? VOLT : JADE, .35, .18);
    }
  }

  // A boost taken, or one of the specials going off: rings, sprites, sparks and bolts there are already,
  // in the colour of its card. Smaller than a grenade or a stun charge, as they come far more often.
  boost(event, reduceMotion) {
    const { id, x, y, z, targets = [] } = event, light = BOOST_LIGHT[id], ground = floorHeight(x, z) + .06, calm = reduceMotion ? .3 : 1;
    if (event.stage === 'take') {
      this.ring(x, ground, z, parseInt(BOOSTS[id]?.color.slice(1) ?? 'c8f794', 16), 2.6, .5);
      return;
    }
    if (!light) return;
    const color = parseInt(BOOSTS[id].color.slice(1), 16), at = { x, y, z };
    const flare = (point, size, power) => {
      this.fx.sprite(this.fx.flare, point, { size, grow: size * 5, life: .06, color: light.spark, power: power * calm });
      this.fx.sprite(this.fx.glow, point, { size: size * 2.4, grow: size * 2, life: .26, color: light.halo, power: 1.1 * calm });
    };
    const sparks = (point, count, fast) => {
      for (let i = 0; i < (reduceMotion ? 0 : count); i++) {
        const turn = this.random() * TAU, speed = fast * (.4 + this.random());
        this.spark(point.x, point.y, point.z, Math.cos(turn) * speed, 1 + this.random() * fast, Math.sin(turn) * speed, light.spark, .22 + this.random() * .4, .012);
      }
    };
    if (id === 'cytotoxic') {
      flare(at, 1.1, 5);
      sparks(at, 16, 6);
      this.ring(x, y, z, color, event.radius * .62, .26, false).facing = true;
      this.ring(x, ground, z, color, event.radius, .4);
      for (const target of targets) flare(target, .5, 3);
      this.flash(x, y, z, color, reduceMotion ? 8 : 26, .25);
    } else if (id === 'cytokine') {
      this.ring(x, ground, z, color, event.radius, .5);
      this.shocks.push({ x, y, z, life: SHOCK * .8, targets, light, strays: 5 });
      this.flash(x, y, z, color, reduceMotion ? 8 : 24, .35);
    } else if (id === 'lysozyme') {
      // At arm's length, where a burst of the usual size would fill the view.
      flare(at, .45, 2);
      sparks(at, 14, 5);
      this.ring(x, y, z, color, .9, .2, false).facing = true;
      this.flash(x, y, z, color, reduceMotion ? 3 : 7, .2);
    } else if (id === 'phagocyte') {
      // What the suit takes in: motes that fly from the kill to its chest, under the crosshair.
      const [suit] = targets, life = .42;
      for (let i = 0; suit && i < (reduceMotion ? 2 : 6); i++) {
        const from = { x: x + (this.random() - .5) * .9, y: y + (this.random() - .5) * .9, z: z + (this.random() - .5) * .9 };
        this.fx.sprite(this.fx.glow, from, { size: .6, grow: -.7, life, delay: i * .04, drag: 0, color: light.spark, power: 3.2 * calm,
          vx: (suit.x - from.x) / life * .8, vy: (suit.y - .7 - from.y) / life * .8, vz: (suit.z - from.z) / life * .8 });
      }
      this.ring(x, y, z, color, .8, .22, false).facing = true;
    } else {
      // Bolts from the body that was hit, or from the tissue under the sealer, to each one they reach:
      // from the near side of one to the near side of the other, as both would hide its ends.
      const start = this.struck(at, 1, .2), ends = targets.map(target => this.struck(target, 1, .1));
      // The arc is a card's whole point and is over in a moment, so it is drawn stouter and stays longer
      // than the sealer's, and ends in one flash on the pathogen it reached.
      const arc = id === 'arc', life = SHOCK * (arc ? 1 : .7);
      this.shocks.push({ ...start, life, full: life, targets: ends, light, strays: 0, exact: true, stout: arc ? 2.2 : 1.4 });
      flare(start, .5, 3);
      for (const end of ends) { flare(end, arc ? 1.3 : .8, arc ? 6 : 4); sparks(end, arc ? 12 : 8, 5); }
      this.flash(x, y, z, color, reduceMotion ? 5 : 12, .2);
      if (id === 'complement') this.ring(x, ground, z, color, 2.4, .35);
    }
    this.arcClock = 0;
  }

  // Where a bash is seen to land: on the near side of the body, over the weapon swung across it,
  // which hid the point itself.
  struck(target, metres = .35, lift = .16) {
    const { eye } = this.fx;
    if (!eye) return target;
    const dx = eye.x - target.x, dy = eye.y - target.y, dz = eye.z - target.z, near = Math.min(metres, .3 * Math.hypot(dx, dy, dz)) / Math.max(.01, Math.hypot(dx, dy, dz));
    return { x: target.x + dx * near, y: target.y + dy * near + lift, z: target.z + dz * near };
  }

  // A bash that connects: a hot spark-spitting flash where the butt met the body.
  strike(event) {
    for (const point of event.targets ?? []) {
      const target = this.struck(point);
      this.fx.sprite(this.fx.flare, target, { size: .5, grow: 3, life: .05, color: [1, .82, .55], power: 3 });
      for (let i = 0; i < 9; i++) {
        const turn = this.random() * TAU, speed = 2 + this.random() * 4;
        this.spark(target.x, target.y, target.z, Math.cos(turn) * speed, 1 + this.random() * 3, Math.sin(turn) * speed, [1, .72, .35], .2 + this.random() * .35, .01);
      }
    }
  }

  update(sim, camera, dt, reduceMotion, enemyViews) {
    const seen = new Set();
    for (const item of sim.throwables ?? []) {
      seen.add(item.id);
      let view = this.items.get(item.id);
      if (!view) {
        const model = this.pools[item.kind].pop() ?? (item.kind === 'grenade' ? grenadeModel() : stunModel());
        this.scene.add(model);
        view = { model, kind: item.kind, trail: 0 };
        this.items.set(item.id, view);
      }
      const ground = item.rest ? baseFloorHeight(item.x, item.z) : 0;
      view.model.position.set(item.x, item.y + ground, item.z);
      view.model.rotation.set(item.rest ? 0 : item.spin, item.spin * .6, item.rest ? 0 : item.spin * .3);
      // The core blinks faster as the fuse runs down.
      const rate = 6 + 26 * Math.max(0, 1 - item.fuse / 1.5);
      view.model.userData.glow.emissiveIntensity = 1.2 + 2.4 * (.5 + .5 * Math.sin(item.age * rate));
      view.trail -= dt;
      if (!reduceMotion && !item.rest && view.trail <= 0) {
        view.trail = .016;
        this.fx.sprite(this.fx.glow, view.model.position, { size: .3, grow: -.7, life: .28, color: item.kind === 'stun' ? [.1, .45, 1] : [.1, 1, .5], power: 1.1 });
      }
    }
    for (const [id, view] of this.items) {
      if (seen.has(id)) continue;
      this.scene.remove(view.model);
      this.pools[view.kind].push(view.model);
      this.items.delete(id);
    }
    for (const ring of this.rings) {
      if (ring.life <= 0) continue;
      ring.life -= dt;
      const t = 1 - Math.max(0, ring.life) / ring.duration;
      const scale = Math.max(.01, ring.radius * (.15 + .85 * (1 - (1 - t) ** 3)));
      if (ring.flat) layRing(ring.mesh.geometry, ring.x, ring.z, scale, ring.y - floorHeight(ring.x, ring.z), floorHeight);
      else ring.mesh.scale.setScalar(scale);
      // Spread wide, a ground ring is dim: at one strength it washed over the floor at the player's feet.
      // Low quality adds light straight onto the finished picture, where as much of it burns white.
      ring.mesh.material.opacity = ring.flat ? (1 - t) ** 2 * (this.fx.low ? .3 : .7) : (1 - t) * .9;
      if (ring.facing) ring.mesh.quaternion.copy(camera.quaternion);
      if (ring.life <= 0) ring.mesh.visible = false;
    }
    this.lightLife = Math.max(0, this.lightLife - dt);
    this.light.intensity = this.lightLife > 0 ? this.lightPeak * (this.lightLife / this.lightDuration) ** 2 : 0;
  }

  // Strikes this frame's bolts. Run once the frame's events are in and the pathogens are posed.
  // Each set holds for a few frames, as real return strokes do, then strikes along new paths.
  crackle(sim, camera, dt, reduceMotion, enemyViews) {
    this.arcClock -= dt;
    let shocks = 0;
    for (const shock of this.shocks) {
      if (!shock.fresh) { shock.fresh = true; this.shocks[shocks++] = shock; continue; }
      if ((shock.life -= dt) > 0) this.shocks[shocks++] = shock;
    }
    this.shocks.length = shocks;
    if (this.arcClock > 0) return;
    this.arcClock = reduceMotion ? .15 : .045;
    const { random, from, to, lightning } = this;
    const calm = reduceMotion ? .3 : 1;
    lightning.batch.begin(camera);
    for (const shock of this.shocks) {
      const base = floorHeight(shock.x, shock.z), left = shock.life / (shock.full ?? SHOCK);
      from.set(shock.x, shock.exact ? shock.y : base + .4, shock.z);
      lightning.tint(shock.light?.channel ?? CHANNEL, shock.light?.halo ?? HALO, shock.stout);
      for (const target of shock.targets) {
        // Reaches every pathogen at first; the later strokes find only some of them.
        if (!shock.exact && random() > .35 + left) continue;
        to.set(target.x, target.y, target.z);
        lightning.bolt(from, to, shock.exact ? .14 : .075, calm * (.35 + .65 * left) * (.7 + random() * .5), reduceMotion ? 0 : 2);
      }
      const strays = Math.round((reduceMotion ? 3 : 9) / 9 * (shock.strays ?? 9) * (.3 + .7 * left));
      for (let i = 0; i < strays; i++) {
        const angle = (i + random()) / strays * TAU, reach = 1.2 + random() * 3.8;
        const x = shock.x + Math.cos(angle) * reach, z = shock.z + Math.sin(angle) * reach;
        to.set(x, floorHeight(x, z) + .04 + (random() < .3 ? random() * 1.4 : 0), z);
        lightning.bolt(from, to, .05, calm * (.25 + .6 * left) * (.5 + random() * .6), i % 3 ? 0 : 1);
      }
    }
    lightning.tint(CHANNEL, HALO);
    for (const enemy of sim.enemies ?? []) {
      if (!(enemy.stunRemaining > 0)) continue;
      const center = enemyViews?.get(enemy.id)?.model?.position ?? this.center.set(enemy.x, enemy.y, enemy.z);
      const radius = (enemy.radius ?? .8) * 1.12;
      for (let i = 0; i < (reduceMotion ? 1 : 3); i++) {
        // Short bolts that hug the body, from one side of it to another.
        const a = random() * TAU, b = a + .9 + random() * 1.4, low = (random() - .5) * 1.5, high = (random() - .5) * 1.5;
        from.set(center.x + Math.cos(a) * radius * Math.cos(low), center.y + Math.sin(low) * radius, center.z + Math.sin(a) * radius * Math.cos(low));
        to.set(center.x + Math.cos(b) * radius * Math.cos(high), center.y + Math.sin(high) * radius, center.z + Math.sin(b) * radius * Math.cos(high));
        lightning.bolt(from, to, .028, calm * (.35 + random() * .5), i ? 0 : 1, 8);
      }
    }
    lightning.batch.end();
  }

  // Puts one of everything in front of the camera so preparation compiles its shaders.
  warm(on, at = { x: 0, y: 1, z: 0 }) {
    if (!on) { this.reset(); return; }
    const sim = { throwables: [
      { id: -1, kind: 'grenade', x: at.x - .4, y: at.y, z: at.z, fuse: 1, age: 0, spin: 0 },
      { id: -2, kind: 'stun', x: at.x + .4, y: at.y, z: at.z, fuse: 1, age: 0, spin: 0 },
    ], enemies: [] };
    this.update(sim, { quaternion: new THREE.Quaternion() }, .016, false, null);
    this.note({ type: 'stun', x: at.x, y: at.y, z: at.z, radius: 3, stunned: [{ x: at.x, y: at.y + 1, z: at.z - 1 }] }, false);
    this.note({ type: 'melee', hits: 1, targets: [{ x: at.x, y: at.y, z: at.z }] }, false);
    for (const id of Object.keys(BOOST_LIGHT)) this.note({ type: 'boost', stage: 'trigger', id, radius: 3, ...at, targets: [{ x: at.x, y: at.y + 1, z: at.z - 1 }] }, false);
    this.crackle(sim, null, .016, false, null);
  }

  reset() {
    for (const [, view] of this.items) {
      this.scene.remove(view.model);
      this.pools[view.kind].push(view.model);
    }
    this.items.clear();
    for (const ring of this.rings) { ring.life = 0; ring.mesh.visible = false; }
    this.shocks.length = 0;
    this.lightning.batch.begin(); this.lightning.batch.end();
    this.light.intensity = 0;
    this.lightLife = 0;
  }
}
