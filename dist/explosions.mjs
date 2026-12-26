// Rocket flights and explosions. A blast is built in layers, each on its own clock: a white-hot
// core for two frames, a turbulent fireball that burns down to soot, smoke that rolls up out of it
// and is lit from inside, sparks that arc and bounce, a skirt of dust racing out along the ground
// behind the shock ring, clods of tissue thrown clear, and the light all of it casts. The soft
// parts are one instanced draw (fx-sprites.mjs), which deaths, impacts and abilities share.
import * as THREE from './vendor/three.module.js';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import { groundRing, layRing } from './ground-ring.mjs';
import { CORE, GLOW, PUFF, SpriteBatch } from './fx-sprites.mjs';
import { leavesCover } from './post-fx.mjs';

const TAU = Math.PI * 2;
const SPRITES = 224;
// A rocket clears the tube before it is drawn, and its flame burns clear of the visor.
const ROCKET_CLEAR = 1.2, FLAME_CLEAR = 2, TRAIL_STEP = .75;

// What a blast burns with (linear colours): `ember` is its fire and the light its smoke catches.
const BLASTS = {
  fire: {
    ember: [1, .29, .05], core: [1, .84, .6], soot: [.1, .076, .064], smoke: [.27, .22, .2],
    light: 0xffa255, ring: 0xffa45c, burst: [0xffd27a, 0xff6a2a], sparks: [[1, .66, .26], [1, .36, .08]],
  },
  // The antibody grenade: jade plasma, and a thin pale mist where a rocket leaves soot.
  antibody: {
    ember: [.04, .62, .3], core: [.6, 1, .84], soot: [.07, .2, .15], smoke: [.2, .36, .3],
    light: 0x6dffc1, ring: 0x5affb4, burst: [0xc8ffe8, 0x5affb4], sparks: [[.7, 1, .88], [.15, 1, .55]],
  },
};
const COLOR = new THREE.Color();
const POINT = new THREE.Vector3();
const WHITE = [1, 1, 1];

export class ExplosionFX {
  // burst: the round droplets (world.burst); spark: one bouncing streak (TracerPool.spark);
  // debris: a clod thrown from a point (death-fx.mjs chunks).
  constructor(scene, { floorHeight = () => 0, burst = () => {}, spark = () => {}, debris = () => {} } = {}) {
    this.scene = scene;
    this.floorHeight = floorHeight;
    this.burst = burst;
    this.spark = spark;
    this.debris = debris;
    // The kinds of sprite, by the names the other effects ask for them.
    this.glow = GLOW;
    this.flare = CORE;
    this.smoke = PUFF;
    this.sprites = [];
    this.rings = [];
    this.rockets = [];
    this.lights = [];
    this.shake = 0;
    this.eye = new THREE.Vector3(0, 1e3, 0);
    // The Camera shake option scales every jolt (1 is full strength).
    this.shakeScale = 1;
    // Low quality draws the same blast from fewer puffs (World.setQuality).
    this.low = false;
    for (let i = 0; i < 3; i++) {
      const light = new THREE.PointLight(0xffa255, 0, 26, 2);
      Object.assign(light.userData, { remaining: 0, life: 1, peak: 0, strength: 0, bright: 0, ember: WHITE });
      scene.add(light);
      this.lights.push(light);
    }
    // Fixed pools retain GPU resources between effects. A saturated pool drops only
    // decorative visuals; combat and damage remain authoritative in the simulation.
    this.batch = new SpriteBatch(scene, SPRITES);
    this.spritePool = Array.from({ length: SPRITES }, () => ({}));
    // The ground shockwave follows the floor (ground-ring.mjs), so uneven ground never cuts it up.
    this.ringPool = Array.from({ length: 16 }, () => {
      const ring = new THREE.Mesh(groundRing([[.72, 0], [.93, 1], [1, 0]]), leavesCover(new THREE.MeshBasicMaterial({
        color: 0xffd9a8, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })));
      ring.frustumCulled = false;
      ring.visible = false;
      scene.add(ring);
      return { ring };
    });
    const rocket = createRocket();
    this.rocketPool = Array.from({ length: 12 }, () => {
      const model = rocket.clone();
      model.visible = false;
      scene.add(model);
      return { model, start: new THREE.Vector3(), end: new THREE.Vector3(), direction: new THREE.Vector3() };
    });
  }

  // One soft sprite. kind: this.glow, this.flare or this.smoke. Options: size and grow in metres
  // across (per second), or `to`, a size it swells to at once and holds; life, delay and fadeIn (a
  // share of its life); color, opacity and, for lights, power (past 1 blooms); vx, vy, vz with
  // drag; fuel, how hot a puff starts out burning, in the `ember` colour; wisp, how torn and thin
  // it already is when it appears (0 a solid ball, .5 a haze that can be seen through).
  sprite(kind, { x, y, z }, options) {
    const item = this.spritePool.pop();
    if (!item) return null;
    Object.assign(item, {
      delay: 0, fadeIn: 0, vx: 0, vy: 0, vz: 0, drag: 2.2, opacity: 1, grow: 0, to: 0, snap: 10, fuel: 0, cooling: 2.6, spin: .4, wisp: 0, rise: undefined,
      ember: WHITE, color: 0xffffff, power: kind === PUFF ? 1 : kind === CORE ? 5 : 1.7,
    }, options, { kind, x, y, z, remaining: options.life, age: options.wisp ?? 0, turn: Math.random() * TAU, seed: Math.random(), depth: 0 });
    if (Array.isArray(item.color)) COLOR.setRGB(...item.color);
    else COLOR.set(item.color);
    item.r = COLOR.r * item.power; item.g = COLOR.g * item.power; item.b = COLOR.b * item.power;
    item.radius = item.size / 2;
    item.heat = item.fuel;
    item.alpha = item.fadeIn ? 0 : item.opacity;
    item.floor = kind === PUFF ? this.floorHeight(x, z, y) : -1e3;
    if (Math.random() < .5) item.spin = -item.spin;
    this.sprites.push(item);
    return item;
  }

  // A rocket that flies from `start` to `end` over `travel` seconds, trailing smoke.
  // `owner`: whoever guides it, who can lose it (breakUp).
  launch(start, end, travel, reduceMotion, owner = null) {
    const item = this.rocketPool.pop();
    if (!item) return;
    const { model } = item;
    model.position.copy(start);
    model.lookAt(end);
    model.rotateY(Math.PI);
    model.visible = false;
    item.start.copy(start);
    item.end.copy(end);
    item.direction.subVectors(end, start);
    const length = Math.max(.01, item.direction.length());
    item.direction.divideScalar(length);
    Object.assign(item, { travel: Math.max(.03, travel), length, elapsed: 0, laid: FLAME_CLEAR, reduceMotion, owner, flame: null, tip: null });
    this.rockets.push(item);
    if (reduceMotion) return;
    // The backblast rolls away from the tube to both sides, clear of the line of fire.
    const { x: dx, z: dz } = item.direction;
    for (let i = 0; i < (this.low ? 2 : 6); i++) {
      const side = i % 2 ? 1 : -1, push = 1.1 + Math.random() * 1.6;
      this.sprite(PUFF, start, {
        size: .16, to: .5 + Math.random() * .4, snap: 7, life: .55 + Math.random() * .35, opacity: .3, color: [.3, .27, .25], fuel: .55, ember: BLASTS.fire.ember, cooling: 7,
        vx: -dz * side * push - dx * .8, vy: .25 + Math.random() * .5, vz: dx * side * push - dz * .8, drag: 4,
      });
    }
  }

  // An owner's rockets still in the air come apart where they are, in a pop and a rag of smoke with no
  // light or blast to it: they were called off, and hurt nobody. Returns where each one was.
  breakUp(owner) {
    const lost = this.rockets.filter(rocket => rocket.owner === owner && rocket.owner != null).map(rocket => {
      const { model, flame, tip } = rocket, at = model.position.clone();
      for (const part of [flame, tip]) if (part) part.remaining = 0;
      model.visible = false;
      this.rocketPool.push(rocket);
      this.sprite(GLOW, at, { size: .5, to: 1.7, snap: 9, life: .16, color: [.6, .9, 1], power: 1.1 });
      for (let i = 0; i < (this.low ? 1 : 3) && !rocket.reduceMotion; i++) {
        this.sprite(PUFF, at, { size: .4, to: 1.1 + Math.random() * .5, snap: 6, life: .7 + Math.random() * .5, opacity: .4, color: [.26, .27, .3], fuel: 0, cooling: 9, ember: BLASTS.fire.ember,
          vx: (Math.random() - .5) * 2 + rocket.direction.x * 2, vy: Math.random() * .8, vz: (Math.random() - .5) * 2 + rocket.direction.z * 2, drag: 3 });
      }
      return at;
    });
    if (lost.length) this.rockets = this.rockets.filter(rocket => rocket.owner !== owner);
    return lost;
  }

  explode(x, y, z, radius = 5, reduceMotion = false, kind = 'fire') {
    const blast = BLASTS[kind] ?? BLASTS.fire;
    const { ember } = blast;
    const scale = radius / 5, few = reduceMotion || this.low;
    const ground = this.floorHeight(x, z, y), low = y - ground < radius * .5;
    const random = Math.random;
    // A blast in the player's face is over sooner and thinner: 0 at arm's length, 1 from 8 m out.
    const { smoothstep } = THREE.MathUtils, away = Math.hypot(x - this.eye.x, y - this.eye.y, z - this.eye.z);
    const clear = smoothstep(away, 2 * scale, 8 * scale);
    // A few frames of white heat, small enough to sit inside the fire, and the glow around it.
    this.sprite(CORE, { x, y, z }, { size: (1.1 + .9 * clear) * scale, grow: 5 * scale, life: .055, color: blast.core, power: reduceMotion ? 2 : 3 + 5 * clear });
    this.sprite(GLOW, { x, y, z }, { size: 5 * scale, grow: 9 * scale, life: .15, color: ember, power: reduceMotion ? .3 : .3 + .5 * clear });
    // The fireball: lobes thrown out evenly that brake hard in the fluid, billow and burn down.
    // The last is its heart, which rises through the others and stays hot the longest.
    const lobes = reduceMotion ? 4 : this.low ? 5 : 10, first = random() * TAU;
    for (let i = 0; i < lobes; i++) {
      const heart = i === lobes - 1;
      const turn = first + i * 2.4, lift = -.15 + 1.1 * (i + random() * .6) / lobes, flat = heart ? .15 : Math.sqrt(Math.max(0, 1 - lift * lift));
      const speed = (6.5 + random() * 6) * scale, dx = Math.cos(turn) * flat, dz = Math.sin(turn) * flat;
      this.sprite(PUFF, { x: x + dx * .35 * scale, y: Math.max(ground + .3 * scale, y + lift * .4 * scale), z: z + dz * .35 * scale }, {
        size: .9 * scale, to: (2 + random() * 1.3) * (.7 + .3 * clear) * scale, snap: 13, life: (.55 + random() * .35 + (heart ? .2 : 0)) * (.55 + .45 * clear), color: blast.soot, opacity: .55 + .42 * clear,
        fuel: (heart ? 1.2 : .82 + random() * .34), cooling: 2.3, ember, vx: dx * speed, vy: lift * speed + 1, vz: dz * speed, drag: 6.5, rise: 1.1 + (heart ? .8 : 0),
      });
    }
    // Smoke boils up through the fire and is lit by it: a column, its middle climbing fastest,
    // that thins so nothing hides behind it for long.
    const puffs = reduceMotion ? 4 : this.low ? 3 : 7;
    for (let i = 0; i < puffs; i++) {
      const middle = 1 - i / puffs, turn = first + i * 2.4 + 1, reach = (.15 + (1 - middle) * .85) * scale;
      this.sprite(PUFF, { x: x + Math.cos(turn) * reach, y: y + (.15 + middle * .8) * scale, z: z + Math.sin(turn) * reach }, {
        size: 1.2 * scale, to: (1.9 + random() * 1.5) * scale, snap: 3, life: (1 + random() * .5 + middle * .7) * (.45 + .55 * clear), delay: .06 + random() * .12, fadeIn: .12,
        color: blast.smoke, opacity: .2 + .6 * clear, fuel: .7, cooling: 6, ember,
        vx: Math.cos(turn) * 1.2 * scale, vy: 1.4 + middle * 2.4, vz: Math.sin(turn) * 1.2 * scale, drag: 1.6, rise: .35 + middle * .55,
      });
    }
    if (low) {
      // The shock: a faint ring over the ground, and the dust it lifts chasing out behind it.
      const item = this.ringPool.pop();
      if (item) {
        layRing(item.ring.geometry, x, z, .25, .06, this.floorHeight);
        // Low quality adds light straight onto the finished picture, where as much of it burns white.
        item.ring.material.color.set(blast.ring).multiplyScalar(this.low ? .1 : .5);
        item.ring.material.opacity = 1;
        item.ring.visible = true;
        Object.assign(item, { life: .26, remaining: .26, size: radius * 2.2, x, z });
        this.rings.push(item);
      }
      const skirt = few ? 0 : 9;
      for (let i = 0; i < skirt; i++) {
        const turn = first + (i + random() * .5) / skirt * TAU, speed = (9 + random() * 4) * scale;
        const dx = Math.cos(turn), dz = Math.sin(turn), sx = x + dx * .5 * scale, sz = z + dz * .5 * scale;
        this.sprite(PUFF, { x: sx, y: this.floorHeight(sx, sz, y) + .2 * scale, z: sz }, {
          size: .5 * scale, to: (1.1 + random() * .7) * scale, snap: 6, life: .6 + random() * .4, opacity: .25 + .3 * clear, color: this.dust(), vx: dx * speed, vy: .5, vz: dz * speed, drag: 4.6,
        });
      }
      for (let i = 0; i < (few ? 0 : 7); i++) this.debris({ x, y: ground + .25, z }, scale);
    }
    for (let i = 0; i < (reduceMotion ? 5 : this.low ? 10 : 26); i++) {
      const turn = random() * TAU, lift = .1 + random() * 1.1, speed = (10 + random() * 16) * Math.sqrt(scale);
      this.spark(x, y, z, Math.cos(turn) * speed, lift * speed * .75, Math.sin(turn) * speed, blast.sparks[i % 3 ? 0 : 1], .35 + random() * .75, .026);
    }
    this.burst(x, y, z, blast.burst[0], reduceMotion ? 8 : 26, 8 * scale);
    this.burst(x, y, z, blast.burst[1], reduceMotion ? 6 : 14, 5 * scale);
    // Its light hangs over it: any lower, the ground right under it is a white pool that outshines the fire.
    const light = this.lights.reduce((least, item) => (item.userData.remaining < least.userData.remaining ? item : least));
    light.position.set(x, Math.max(y, ground) + 1.7 * Math.min(1.5, scale), z);
    light.color.set(blast.light);
    Object.assign(light.userData, { remaining: .6, life: .6, peak: (120 + 150 * clear) * scale * (reduceMotion ? .4 : 1), bright: 2.6 * scale * scale, ember });
    this.shine(light);
    // Felt underfoot across half the chamber, but only nearby does it throw the view about.
    if (!reduceMotion) this.shake = Math.min(1, this.shake + .62 * Math.sqrt(scale) * (1 - .8 * smoothstep(away, 6, 34)));
  }

  // Ground dust in the arena's own colour, from its haze.
  dust() {
    const { r, g, b } = this.scene.fog?.color ?? COLOR.setRGB(.3, .2, .2), peak = Math.max(r, g, b, .001);
    return [.1 + .22 * r / peak, .07 + .16 * g / peak, .06 + .14 * b / peak];
  }

  // A glow of `color` that is no blast: what is hot under a floor that has just torn open. It takes the
  // place of the light that is nearest to gone.
  glare(x, y, z, color, { peak = 160, life = .8, reach = 2 } = {}) {
    const light = this.lights.reduce((least, item) => (item.userData.remaining < least.userData.remaining ? item : least));
    light.position.set(x, y, z);
    light.color.set(color);
    Object.assign(light.userData, { remaining: life, life, peak, bright: 0, ember: WHITE });
    this.shine(light);
    this.sprite(GLOW, { x, y: y - .6, z }, { size: reach * .8, to: reach * 2, snap: 5, life, color, power: 1.1 });
  }

  // A blast's light: a hard flash that is mostly gone in a tenth of a second, then firelight.
  shine(light) {
    const data = light.userData, left = data.remaining / data.life;
    const level = data.remaining > 0 ? left * left * (.4 + .6 * left ** 6) : 0;
    light.intensity = data.peak * level;
    data.strength = data.remaining > 0 ? data.bright * left * left : 0;
  }

  // The blast that lights a point (the gun in hand) the most: its light, and how strongly
  // (the light's intensity over the distance squared), or null.
  brightest(point) {
    let best = null, most = .05;
    for (const light of this.lights) {
      const level = light.intensity / (light.position.distanceToSquared(point) + 1);
      if (light.intensity > 0 && level > most) { most = level; best = light; }
    }
    return best && { light: best, level: most };
  }

  update(dt, camera, shake = true) {
    if (camera) this.eye.copy(camera.position);
    let count = 0;
    for (const rocket of this.rockets) {
      rocket.elapsed += dt;
      const t = Math.min(1, rocket.elapsed / rocket.travel), flown = t * rocket.length;
      const { position } = rocket.model;
      position.lerpVectors(rocket.start, rocket.end, t);
      rocket.model.rotateZ(dt * 14);
      rocket.model.visible = flown > ROCKET_CLEAR;
      if (!rocket.flame && flown > FLAME_CLEAR) {
        rocket.flame = this.sprite(GLOW, position, { size: 1.15, life: Infinity, color: BLASTS.fire.ember, power: rocket.reduceMotion ? .8 : 1.6 });
        rocket.tip = this.sprite(CORE, position, { size: .5, life: Infinity, color: [1, .8, .5], power: rocket.reduceMotion ? 1.5 : 5 });
      }
      for (const flame of [rocket.flame, rocket.tip]) {
        if (!flame) continue;
        flame.x = position.x - rocket.direction.x * .42;
        flame.y = position.y - rocket.direction.y * .42;
        flame.z = position.z - rocket.direction.z * .42;
        if (t >= 1) flame.remaining = 0;
      }
      // Laid by distance, not by frame, so the trail is even at any frame rate.
      for (; rocket.laid < flown && !rocket.reduceMotion; rocket.laid += this.low ? TRAIL_STEP * 2 : TRAIL_STEP) {
        const at = rocket.laid / rocket.length, drift = () => (Math.random() - .5) * .5;
        this.sprite(PUFF, POINT.lerpVectors(rocket.start, rocket.end, at), {
          size: .16, to: .5 + Math.random() * .25, snap: 5, life: .55 + Math.random() * .35, opacity: .42, color: [.34, .31, .29], fuel: .9, cooling: 14, ember: BLASTS.fire.ember,
          vx: drift(), vy: .2 + drift(), vz: drift(),
        });
      }
      if (t >= 1) {
        rocket.model.visible = false;
        this.rocketPool.push(rocket);
        continue;
      }
      this.rockets[count++] = rocket;
    }
    this.rockets.length = count;

    count = 0;
    for (const item of this.sprites) {
      if (item.delay > 0) {
        item.delay -= dt;
        this.sprites[count++] = item;
        continue;
      }
      item.remaining -= dt;
      if (item.remaining <= 0) {
        this.spritePool.push(item);
        continue;
      }
      const age = item.remaining === Infinity ? 0 : 1 - item.remaining / item.life;
      item.age = item.wisp + (1 - item.wisp) * age;
      if (item.to) item.radius += (item.to / 2 - item.radius) * (1 - Math.exp(-dt * item.snap));
      else item.radius = Math.max(.025, item.radius + item.grow / 2 * dt * (1 - age * .6));
      const drag = Math.exp(-dt * item.drag);
      item.vx *= drag; item.vz *= drag;
      // Held up by its own heat: `rise` is the speed it settles to once the throw is spent.
      if (item.rise !== undefined) item.vy = item.rise + (item.vy - item.rise) * drag;
      item.x += item.vx * dt;
      item.y += item.vy * dt;
      item.z += item.vz * dt;
      if (item.kind === PUFF && item.y - item.radius < item.floor + .3) item.floor = this.floorHeight(item.x, item.z, item.y);
      item.heat = item.fuel * Math.exp(-age * item.cooling);
      // Puffs are eaten away by their own noise as they age; lights simply go out.
      const fade = item.kind === PUFF || item.remaining === Infinity ? 1 : (1 - age) ** 1.4;
      item.alpha = item.opacity * fade * (item.fadeIn ? Math.min(1, age / item.fadeIn) : 1);
      item.turn += item.spin * dt;
      this.sprites[count++] = item;
    }
    this.sprites.length = count;

    count = 0;
    for (const item of this.rings) {
      item.remaining -= dt;
      if (item.remaining <= 0) {
        item.ring.visible = false;
        this.ringPool.push(item);
        continue;
      }
      const age = 1 - item.remaining / item.life;
      layRing(item.ring.geometry, item.x, item.z, (.5 + item.size * Math.sqrt(age)) / 2, .06, this.floorHeight);
      item.ring.material.opacity = (1 - age) ** 1.5;
      this.rings[count++] = item;
    }
    this.rings.length = count;

    for (const light of this.lights) {
      light.userData.remaining = Math.max(0, light.userData.remaining - dt);
      this.shine(light);
    }
    // Camera shake decays quickly; the caller adds the offset after positioning the camera.
    if (camera && shake && this.shake > .001) {
      const amount = this.shake * this.shake * .09 * this.shakeScale;
      camera.position.x += (Math.random() - .5) * amount;
      camera.position.y += (Math.random() - .5) * amount;
      camera.rotation.z += (Math.random() - .5) * amount * .4;
    }
    this.shake = Math.max(0, this.shake - dt * 2.4);
  }

  // Hands the live sprites to the GPU: last thing before a frame is drawn, so what this frame's
  // events set off is already in it.
  draw(camera) {
    this.batch.write(this.sprites, camera, this.lights);
  }

  clear() {
    for (const item of this.sprites) this.spritePool.push(item);
    for (const item of this.rings) { item.ring.visible = false; this.ringPool.push(item); }
    for (const rocket of this.rockets) { rocket.model.visible = false; this.rocketPool.push(rocket); }
    for (const light of this.lights) { light.intensity = 0; Object.assign(light.userData, { remaining: 0, strength: 0 }); }
    this.sprites.length = this.rings.length = this.rockets.length = 0;
    this.batch.write(this.sprites);
    this.shake = 0;
  }
}

// The rocket, nose along -z, in one mesh: its parts keep their colours as vertex colours.
function createRocket() {
  const parts = [];
  const part = (geometry, hex) => {
    const color = new THREE.Color(hex), colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
    parts.push(geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3)));
  };
  part(new THREE.CylinderGeometry(.075, .075, .55, 14).rotateX(Math.PI / 2), 0xb9b2a2);
  part(new THREE.ConeGeometry(.075, .2, 14).rotateX(-Math.PI / 2).translate(0, 0, -.37), 0x5fdca0);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2;
    part(new THREE.BoxGeometry(.012, .13, .14).rotateZ(a).translate(Math.cos(a) * .08, Math.sin(a) * .08, .22), 0x2c2f33);
  }
  return new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .35, roughness: .45 }));
}
