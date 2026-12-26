// What a mission boss's attacks look like in the world, beside the body language (boss-motion.mjs):
//   - its warning, painted on the floor it covers: a glowing zone that fills from the centre (or
//     along a charge's lane, with chevrons running down it) as the countdown runs, shifting from
//     amber to red, with a bright edge that flashes as the blow lands;
//   - the blow: a shockwave ring that rolls out across the floor, dust thrown up around it, a
//     spray of debris and a camera jolt that falls off with distance;
//   - the rest: a burrow's spray of soil, the tremors of it tunnelling, a charge kicking up dust
//     as it runs, a stun's impact, a sonic pulse's rings, a phase change's roar.
// Telegraph outlines on screen stay in boss-telegraphs.mjs; this is the world-space layer.
// Everything is pooled. The Mega Nano Bot has its own effects (nanobot-view.mjs, world.mjs).
import * as THREE from './vendor/three.module.js';
import { floorHeight } from './arena-scene.mjs';
import { groundRing, layRing } from './ground-ring.mjs';
import { SHEET_FLOOR, drawnFloor } from './ground-sheet.mjs';
import { SMASHES } from './boss-motion.mjs';
import { leavesCover } from './post-fx.mjs';
import { BOSS_FLOATS, ENTRANCE, LEVEL_BOSSES } from './level-bosses.mjs';
import { BreachFX } from './breach-fx.mjs';

// Each boss's own colour for its shockwaves and the hot edge of its warnings.
export const BOSS_TINT = Object.freeze({
  thrombus: 0xff5a3c, leech: 0xffb84a, bloom: 0x5cf0c8, drill: 0xff8a4a,
  tapeworm: 0xffd27a, colossus: 0xc8f05a, macrophage: 0xc49cff, screamer: 0x7cc8ff,
});
const DUST = 0x8a5a50;
const WIDTH = Object.freeze(Object.fromEntries(Object.values(LEVEL_BOSSES).map(({ id, radius }) => [id, radius])));
const FLESH = new THREE.Color(0xa04038), TONE = new THREE.Color();
// An entrance is felt right across the arena.
const FELT = 120;
const RINGS = 10;
const PUFFS = 64;
const ZONES = 8;
const LIFT = .07;
// A zone climbs onto whatever stands on the floor under it (shelves, clots, vessels) no higher than this.
const CLIMB = .6;
// Ring rows from the centre out; the brightness channel carries the radius fraction to the shader.
const DISC_ROWS = [0, ...Array.from({ length: 17 }, (_, i) => .06 + i * .05), .9, .93, .95, .97, .985, 1].map(fraction => [fraction, fraction]);
const LANE_STEPS = 72;
const LANE_ACROSS = [-1, -.96, -.9, -.66, -.33, 0, .33, .66, .9, .96, 1];
// The two rows that only draw the edge take their height from the rows either side: a lane is laid
// again every frame while it follows its target, and asking what the ground is there is the cost.
const LANE_BETWEEN = LANE_ACROSS.map((v, j) => Math.abs(v) > .7 && Math.abs(v) < 1 ? (v < 0 ? [0, 3] : [7, 10]) : null);
const FAN_STEPS = 48;
const FAN_ROWS = [.03, ...Array.from({ length: 16 }, (_, i) => .08 + i * .055), .95, .98, 1];

// The floor zone of a warning. `shape` is 0 for a disc, 1 for a lane, 2 for a fan; vColor.r is the
// radius fraction (disc, fan) or the distance down the lane, vColor.g how far across it (lane) or
// round it (fan).
const ZONE_VERTEX = `
varying vec3 vMark, vPlace;
void main() {
  vMark = color;
  vPlace = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const ZONE_FRAGMENT = `
uniform vec3 hot;
uniform float fill;
uniform float flash;
uniform float fade;
uniform float shape;
uniform float time;
uniform float laneLength;
varying vec3 vMark, vPlace;
void main() {
  // It lies on the flat of things: where it would hang down the side of a shelf it is left out.
  vec3 slope = cross(dFdx(vPlace), dFdy(vPlace));
  float lies = smoothstep(.5, .72, abs(slope.y) / max(length(slope), 1e-6));
  float along = vMark.r, across = vMark.g;
  float edge, inside, front, pattern;
  if (shape < .5) {
    // A disc: its rim, a front sweeping out from the centre, and faint spokes turning.
    float r = along;
    edge = smoothstep(.9, .975, r) * (1.0 - smoothstep(.985, 1.0, r));
    inside = step(r, fill);
    front = exp(-1024.0 * (r - fill) * (r - fill)) * step(.02, fill);
    pattern = .5 + .5 * sin(r * 40.0 - time * 6.0);
  } else if (shape > 1.5) {
    // A fan (the Nano Bot's laser sweep): its rim and two sides, the side the beam starts from
    // brightest, filling across the arc the way the beam will travel, with bands running that way.
    float r = along, t = across;
    float sides = (1. - smoothstep(.0, .02, t)) + smoothstep(.98, 1.0, t);
    edge = (smoothstep(.95, .985, r) * (1.0 - smoothstep(.99, 1.0, r)) + sides * 1.5) * smoothstep(.0, .08, r);
    inside = step(t, fill);
    front = exp(-1600.0 * (t - fill) * (t - fill)) * smoothstep(.0, .1, r);
    float band = fract(t * laneLength - time * 1.6);
    pattern = smoothstep(.0, .15, band) * (1.0 - smoothstep(.3, .45, band)) * smoothstep(.05, .2, r);
  } else {
    // A lane: its two sides, filling from the boss down its length, chevrons running ahead.
    float side = abs(across);
    edge = smoothstep(.86, .95, side) * (1.0 - smoothstep(.97, 1.0, side));
    edge *= smoothstep(0.0, .03, along) * (1.0 - smoothstep(.97, 1.0, along));
    inside = step(along, fill);
    front = exp(-900.0 * (along - fill) * (along - fill)) * (1.0 - side * .5);
    float chevron = fract(along * laneLength / 2.2 - side * .45 - time * 1.8);
    pattern = smoothstep(.0, .12, chevron) * (1.0 - smoothstep(.28, .4, chevron)) * (1.0 - smoothstep(.85, 1.0, side));
  }
  // Amber turning to red as the blow nears.
  vec3 warm = mix(vec3(1.0, .5, .08), vec3(1.0, .1, .04), smoothstep(.4, 1.0, fill));
  vec3 rim = mix(warm, hot, .25);
  // The edge says where it is safe, so it burns brightest: the player is often standing inside.
  float glow = edge * (.95 + .85 * fill) + inside * (.02 + .06 * fill) + pattern * inside * (.07 + .13 * fill) + pattern * (1.0 - inside) * .04 + front * .55;
  vec3 color = rim * glow + vec3(1.0, .92, .8) * flash * (edge * 1.1 + inside * .12);
  // The ground inside it is darkened, so it reads on pale wet tissue as well as on dark.
  float shade = max(edge, .34 + .2 * inside) * (1.0 - smoothstep(.97, 1.0, shape < .5 || shape > 1.5 ? along : abs(across))) * (1.0 - flash);
  gl_FragColor = vec4(color, shade) * fade * lies;
}`;

function softTexture() {
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x - size / 2 + .5, y - size / 2 + .5) / (size / 2);
    const a = Math.max(0, 1 - r) ** 1.8;
    data.set([255, 255, 255, Math.round(a * 255)], (y * size + x) * 4);
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.needsUpdate = true;
  return texture;
}

function laneGeometry() {
  const geometry = new THREE.BufferGeometry();
  const count = (LANE_STEPS + 1) * LANE_ACROSS.length;
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const marks = new Float32Array(count * 3);
  for (let i = 0; i <= LANE_STEPS; i++) LANE_ACROSS.forEach((v, j) => marks.set([i / LANE_STEPS, Math.abs(v), 0], (i * LANE_ACROSS.length + j) * 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(marks, 3));
  const index = [];
  for (let i = 0; i < LANE_STEPS; i++) for (let j = 0; j < LANE_ACROSS.length - 1; j++) {
    const a = i * LANE_ACROSS.length + j, b = a + LANE_ACROSS.length;
    index.push(a, a + 1, b, a + 1, b + 1, b);
  }
  geometry.setIndex(index);
  return geometry;
}

// Lays a lane from (x, z) toward (toX, toZ), `length` long and `width` across, over the floor.
function layLane(geometry, x, z, toX, toZ, length, width, ground) {
  const dx = toX - x, dz = toZ - z, d = Math.hypot(dx, dz) || 1;
  const fx = dx / d, fz = dz / d, px = -fz, pz = fx;
  const position = geometry.attributes.position;
  for (let i = 0; i <= LANE_STEPS; i++) {
    const t = i / LANE_STEPS * length, row = i * LANE_ACROSS.length;
    LANE_ACROSS.forEach((v, j) => {
      const wx = x + fx * t + px * v * width, wz = z + fz * t + pz * v * width;
      position.setXYZ(row + j, wx, LANE_BETWEEN[j] ? 0 : ground(wx, wz) + LIFT, wz);
    });
    LANE_BETWEEN.forEach((rows, j) => {
      if (!rows) return;
      const [a, b] = rows, k = (LANE_ACROSS[j] - LANE_ACROSS[a]) / (LANE_ACROSS[b] - LANE_ACROSS[a]);
      position.setY(row + j, position.getY(row + a) * (1 - k) + position.getY(row + b) * k);
    });
  }
  position.needsUpdate = true;
  geometry.computeBoundingSphere();
}

function fanGeometry() {
  const geometry = new THREE.BufferGeometry();
  const count = (FAN_STEPS + 1) * FAN_ROWS.length;
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const marks = new Float32Array(count * 3);
  for (let i = 0; i <= FAN_STEPS; i++) FAN_ROWS.forEach((f, j) => marks.set([f, i / FAN_STEPS, 0], (i * FAN_ROWS.length + j) * 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(marks, 3));
  const index = [];
  for (let i = 0; i < FAN_STEPS; i++) for (let j = 0; j < FAN_ROWS.length - 1; j++) {
    const a = i * FAN_ROWS.length + j, b = a + FAN_ROWS.length;
    index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  geometry.setIndex(index);
  return geometry;
}

// Lays a fan round (x, z) out to `radius`, from bearing `from` to `to` (radians, as the simulation's:
// x = sin, z = cos), over the floor.
function layFan(geometry, x, z, radius, from, to, ground) {
  const position = geometry.attributes.position;
  for (let i = 0; i <= FAN_STEPS; i++) {
    const bearing = from + (to - from) * i / FAN_STEPS, s = Math.sin(bearing), c = Math.cos(bearing);
    FAN_ROWS.forEach((f, j) => {
      const wx = x + s * radius * f, wz = z + c * radius * f;
      position.setXYZ(i * FAN_ROWS.length + j, wx, ground(wx, wz) + LIFT, wz);
    });
  }
  position.needsUpdate = true;
  geometry.computeBoundingSphere();
}

// The floor footprints of a warning: several circles (a missile salvo), a fan (a laser sweep), a
// lane (a charge or a pull) or one circle.
function footprints(tell) {
  if (tell.rings) return tell.rings.map(ring => ({ shape: 0, x: ring.x, z: ring.z, radius: ring.radius }));
  if (tell.kind === 'sweep') return [{ shape: 2, x: tell.x, z: tell.z, radius: tell.radius, from: tell.from, to: tell.to }];
  if (tell.kind === 'charge' || tell.kind === 'pull') return [{ shape: 1 }];
  return [{ shape: 0, x: tell.x, z: tell.z, radius: tell.radius }];
}

export class BossFX {
  constructor(world) {
    this.world = world;
    this.scene = world.scene;
    this.random = world.random ?? Math.random;
    this.time = 0;
    this.tracked = new Map();
    // What its effects lie on: the floor as it is drawn (its mesh strays a few centimetres from the
    // formula it was shaped by, enough to swallow a flat zone) or whatever stands on it there.
    this.ground = (x, z) => {
      const floor = floorHeight(x, z), { geometry } = SHEET_FLOOR;
      if (geometry !== this.floorMesh) { this.floorMesh = geometry; this.drawn = geometry && drawnFloor(geometry, floorHeight); }
      return Math.max(this.drawn ? this.drawn(x, z) : floor, this.world.groundUnder?.(x, z, floor + CLIMB) ?? floor);
    };
    // Warning zones on the floor.
    this.zones = Array.from({ length: ZONES }, () => {
      const uniforms = {
        hot: { value: new THREE.Color() }, fill: { value: 0 }, flash: { value: 0 }, fade: { value: 0 },
        shape: { value: 0 }, time: { value: 0 }, laneLength: { value: 10 },
      };
      const material = leavesCover(new THREE.ShaderMaterial({
        uniforms, vertexShader: ZONE_VERTEX, fragmentShader: ZONE_FRAGMENT, vertexColors: true,
        transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false,
      }));
      const disc = new THREE.Mesh(groundRing(DISC_ROWS), material);
      const lane = new THREE.Mesh(laneGeometry(), material);
      const fan = new THREE.Mesh(fanGeometry(), material);
      for (const mesh of [disc, lane, fan]) {
        mesh.frustumCulled = false;
        mesh.visible = false;
        mesh.renderOrder = 2;
        this.scene.add(mesh);
      }
      return { disc, lane, fan, meshes: [disc, lane, fan], uniforms, tell: null, part: 0, owner: null, release: 0, fadeOut: 0 };
    });
    // Shockwave rings.
    this.rings = Array.from({ length: RINGS }, () => {
      const material = leavesCover(new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
        polygonOffset: true, polygonOffsetFactor: -3,
      }));
      const mesh = new THREE.Mesh(groundRing([[.7, 0], [.9, 1], [.96, .6], [1, 0]]), material);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 3;
      this.scene.add(mesh);
      return { mesh, x: 0, z: 0, from: 0, to: 1, life: 0, age: 1, strength: 1, color: new THREE.Color() };
    });
    // Dust: soft, unlit sprites that billow up and out and thin away.
    const texture = softTexture();
    this.puffs = Array.from({ length: PUFFS }, () => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, color: DUST, transparent: true, depthWrite: false, opacity: 0 }));
      sprite.visible = false;
      this.scene.add(sprite);
      return { sprite, age: 1, life: 1, vx: 0, vy: 0, vz: 0, size: 1, grow: 1, alpha: .5 };
    });
    this.nextPuff = 0;
    this.trailAt = 0;
    this.breaches = new BreachFX(world);
  }

  reset() {
    for (const zone of this.zones) { for (const mesh of zone.meshes) mesh.visible = false; Object.assign(zone, { tell: null, owner: null, fadeOut: 0 }); zone.uniforms.fade.value = 0; }
    for (const ring of this.rings) ring.mesh.visible = false, ring.age = ring.life;
    for (const puff of this.puffs) puff.sprite.visible = false, puff.age = puff.life;
    this.tracked.clear();
    this.breaches.reset();
  }

  // A shockwave from (x, z) out to `radius`.
  shockwave(x, z, radius, color, life = .55, strength = 1) {
    const ring = this.rings.reduce((oldest, item) => item.age / item.life > oldest.age / oldest.life ? item : oldest);
    Object.assign(ring, { x, z, from: Math.min(1, radius * .1), to: radius, life, age: 0, strength });
    ring.color.set(color);
    ring.mesh.visible = true;
  }

  // A billow of `count` dust puffs around (x, z), within `radius`, `size` metres across.
  dust(x, z, radius, count, size = 2.4, up = 1.6) {
    // (Each puff is a draw of its own: half of them do on Low.)
    if (this.world.quality === 'low') count = Math.ceil(count / 2);
    for (let i = 0; i < count; i++) {
      const puff = this.puffs[this.nextPuff++ % PUFFS];
      const angle = this.random() * Math.PI * 2, reach = radius * (.3 + this.random() * .7);
      const px = x + Math.cos(angle) * reach, pz = z + Math.sin(angle) * reach;
      const out = 1.2 + this.random() * 2.4;
      Object.assign(puff, {
        age: 0, life: 1.2 + this.random() * 1.1,
        vx: Math.cos(angle) * out, vy: up * (.4 + this.random() * .8), vz: Math.sin(angle) * out,
        size: size * (.55 + this.random() * .6), grow: 1.6 + this.random(), alpha: .42 + this.random() * .2,
      });
      puff.sprite.position.set(px, this.ground(px, pz) + .3 + this.random() * .4, pz);
      puff.sprite.material.rotation = this.random() * Math.PI * 2;
      puff.sprite.visible = true;
    }
  }

  // Torn tissue flung from a breach, or (`up` 0) falling out of one overhead: raw flesh, in the
  // light of the arena's own haze.
  rubble(x, y, z, radius, up) {
    const { r, g, b } = this.world.scene.fog?.color ?? FLESH, peak = Math.max(r, g, b, .001);
    const tones = [1, .7, .38].map(tone => TONE.setRGB(FLESH.r * (.5 + .5 * r / peak), FLESH.g * (.5 + .5 * g / peak), FLESH.b * (.5 + .5 * b / peak)).multiplyScalar(tone).getHex());
    for (let i = 0; i < 26; i++) {
      const clod = i % 3 === 0;
      this.world.deaths?.chunk({ x: x + (this.random() - .5) * radius, y, z: z + (this.random() - .5) * radius }, tones[clod || i % 5 ? i % 3 : 1],
        { shape: clod || i % 5 ? 'blob' : 'shard', size: clod ? .7 + this.random() * .5 : .38 + this.random() * .4, speed: 3 + this.random() * 5, up: 1 + up * ((clod ? 5 : 7) + this.random() * 5), life: 2.8 });
    }
  }

  // A jolt for the camera, fading with distance from it.
  jolt(x, z, amount, reach = 30) {
    const camera = this.world.camera?.position;
    if (!camera || !this.world.explosions) return;
    const falloff = Math.max(0, 1 - Math.hypot(camera.x - x, camera.z - z) / reach);
    this.world.explosions.shake = Math.min(1, this.world.explosions.shake + amount * falloff);
  }

  // The blow a warning promised, landing (or a cancelled one fading out).
  impact(tell, boss, reduceMotion) {
    this.world.props?.react?.(tell.x, 0, tell.z, tell.radius ?? 6);
    const tint = BOSS_TINT[boss.boss] ?? 0xffb070;
    const x = tell.x ?? boss.x, z = tell.z ?? boss.z, r = tell.radius ?? 4;
    const heavy = tell.kind === 'slam' || tell.kind === 'eruption';
    this.shockwave(x, z, r * 1.15, tint, heavy ? .7 : .5, heavy ? 1.3 : 1);
    if (heavy) this.shockwave(x, z, r * 1.6, tint, 1, .55);
    if (!reduceMotion) {
      this.dust(x, z, r * .8, heavy ? 16 : 9, heavy ? 3.2 : 2.4, heavy ? 2.4 : 1.6);
      this.world.burst?.(x, this.ground(x, z) + .3, z, tint, heavy ? 40 : 22, heavy ? 6 : 4);
      this.jolt(x, z, heavy ? .45 : .25);
    }
  }

  // Boss events (world.mjs processEvents).
  note(event, reduceMotion) {
    if (event.type !== 'levelBoss' || !Number.isFinite(event.x)) return;
    if (event.boss === 'nanobot') { this.noteNanobot(event, reduceMotion); return; }
    const tint = BOSS_TINT[event.boss] ?? 0xffb070;
    const { x, z } = event;
    const kind = event.stage === 'ability' ? event.ability : event.stage;
    const calm = reduceMotion;
    switch (kind) {
      case 'arrive':
        // The tissue over it (or, for what flies, in the roof above) bulges and strains.
        this.breaches.open(x, z, { radius: (WIDTH[event.boss] ?? 2.4) * 1.2, swell: ENTRANCE.breach, roof: BOSS_FLOATS.includes(event.boss) });
        if (!calm) { this.dust(x, z, 3, 9, 2.4, 1); this.jolt(x, z, .3, FELT); }
        break;
      case 'breach': {
        // It tears open: clods, dust and a burnt, bloody mark that outlasts the hole.
        const radius = WIDTH[event.boss] ?? 2.4, floor = this.ground(x, z), above = event.from === 'roof';
        this.world.impacts?.chars?.lay(x, floor + .5, z, radius * (above ? 1.6 : 2.7), this.world.impacts.wound, this.world.clock, this.world.impacts.ground);
        if (calm) break;
        this.world.burst?.(x, above ? event.y : floor + .4, z, 0xd8694e, 46, 8);
        // A column over the hole and a skirt round it, lit from under.
        if (!above) { this.dust(x, z, radius * .6, 14, 4.6, 8.5); this.dust(x, z, radius * 1.25, 14, 3.6, 2); }
        this.world.explosions?.glare(x, above ? event.y - 1 : floor + 1.4, z, 0xff4a22, { reach: radius, peak: above ? 90 : 170 });
        this.rubble(x, above ? event.y - 2 : floor + .4, z, radius, above ? 0 : 1);
        this.jolt(x, z, .85, FELT);
        break;
      }
      case 'roar':
        this.shockwave(x, z, 10, tint, .7, .8);
        this.shockwave(x, z, 16, DUST, 1.1, .8);
        if (!calm) { this.dust(x, z, 3.4, 10, 3, 1.4); this.jolt(x, z, .5, FELT); }
        break;
      case 'phase': case 'enrage':
        this.shockwave(x, z, 9, 0xff3a1c, .9, 1.1);
        this.shockwave(x, z, 14, tint, 1.3, .6);
        if (!calm) this.jolt(x, z, .35, 40);
        break;
      case 'stunned':
        this.shockwave(x, z, 6, tint, .6, 1.2);
        if (!calm) { this.dust(x, z, 2.5, 14, 3, 2); this.jolt(x, z, .4); }
        break;
      case 'burrow':
        this.shockwave(x, z, 5, DUST, .6, .7);
        if (!calm) { this.dust(x, z, 2.2, 16, 3, 2.8); this.jolt(x, z, .2); }
        break;
      case 'tremor':
        if (!calm) { this.dust(x, z, 1.5, 2, 1.8, .9); this.jolt(x, z, .05, 18); }
        break;
      case 'pulse':
        // The Otolith Screamer's pulse: rings racing out from under it, one after another.
        this.shockwave(x, z, 26, tint, .8, 1.4);
        this.shockwave(x, z, 18, 0xffffff, .55, .8);
        this.shockwave(x, z, 34, tint, 1.2, .6);
        if (!calm) this.jolt(x, z, .45, 60);
        break;
      case 'knocked': case 'broken': case 'split': case 'devour':
        this.shockwave(x, z, 4, tint, .45, .7);
        break;
      default:
    }
  }

  // The Mega Nano Bot's moments: its shield, its EMP, its phases, its drones.
  noteNanobot(event, reduceMotion) {
    const { x, z } = event;
    const kind = event.stage === 'ability' ? event.ability : event.stage;
    const ground = floorHeight(x, z);
    switch (kind) {
      case 'arrive':
        // It cuts its way in through the roof, and what it cut comes down before it.
        this.breaches.open(x, z, { radius: 4, swell: .12, hold: 3.4, roof: true });
        if (reduceMotion) break;
        this.rubble(x, Math.min(event.y ?? 16, 16) + 2, z, 4, 0);
        this.jolt(x, z, .55, FELT);
        break;
      case 'shield-down':
        // The bubble bursts: a cyan shatter in the air, a ring across the floor and a jolt.
        this.world.burst?.(x, event.y ?? ground + 6, z, 0x9ff6ff, reduceMotion ? 20 : 110, 9);
        this.shockwave(x, z, 16, 0x7fe8ff, 1, 1.3);
        if (!reduceMotion) this.jolt(x, z, .45, 55);
        break;
      case 'shield-up':
        this.shockwave(x, z, 9, 0x7fe8ff, .8, .8);
        break;
      case 'emp':
        // The discharge: rings of current racing out across the whole floor.
        this.shockwave(x, z, event.radius ?? 18, 0xbfefff, .55, 1.6);
        this.shockwave(x, z, (event.radius ?? 18) * 1.4, 0x7fd8ff, .9, 1);
        this.shockwave(x, z, (event.radius ?? 18) * .5, 0xffffff, .35, 1.2);
        if (!reduceMotion) this.jolt(x, z, .55, 60);
        break;
      case 'phase':
        this.shockwave(x, z, 14, 0xff3a1c, 1, 1.2);
        if (!reduceMotion) { this.world.burst?.(x, event.y ?? ground + 6, z, 0xffb060, 40, 6); this.jolt(x, z, .35, 50); }
        break;
      case 'drones':
        this.shockwave(x, z, 5, 0xffc070, .5, .7);
        break;
      default:
    }
  }

  // Ends a warning: its zones flash and fade if its blow `landed`, or only fade.
  release(tell, landed) {
    for (const zone of this.zones) {
      if (zone.tell !== tell) continue;
      zone.tell = null; zone.fadeOut = 1; zone.release = landed ? 1 : 0;
    }
  }

  update(sim, dt, reduceMotion) {
    this.time += dt;
    this.breaches.update(dt, reduceMotion);
    // Warnings: a zone per floor footprint of every boss's live warning.
    const bosses = (sim.enemies ?? []).filter(enemy => enemy.boss && !enemy.segmentOf);
    const seen = new Set();
    for (const boss of bosses) {
      seen.add(boss.id);
      const tell = boss.telegraph?.remaining > 0 && boss.telegraph.kind !== 'pulse' ? boss.telegraph : null;
      const last = this.tracked.get(boss.id);
      if (last?.tell && last.tell !== tell) {
        // A warning that ran out (rather than one cut short) lands its blow.
        const landed = last.left < .12;
        if (landed && SMASHES.has(last.tell.kind)) this.impact(last.tell, boss, reduceMotion);
        if (landed && last.tell.rings) {
          for (const ring of last.tell.rings) this.shockwave(ring.x, ring.z, ring.radius * 1.4, 0xff7a3a, .5, 1);
        }
        this.release(last.tell, landed);
      }
      this.tracked.set(boss.id, { tell, left: tell?.remaining ?? 0 });
      if (tell) this.paint(boss, tell);
      // A charge throws up dust from its feet as it runs.
      if (boss.state === 'charge' && !reduceMotion && this.random() < dt * 14) {
        this.dust(boss.x, boss.z, boss.radius ?? 2, 1, 2.6, 1.2);
      }
      // The Nano Bot's laser burns a trail of glowing rings across the floor, throwing sparks.
      if (boss.laser?.stage === 'fire') {
        this.trailAt -= dt;
        if (this.trailAt <= 0) {
          this.trailAt = .045;
          const { x, z } = boss.laser.to;
          this.shockwave(x, z, 1.3, 0xff4a1a, .9, 1.4);
          if (!reduceMotion) {
            this.world.burst?.(x, this.ground(x, z) + .2, z, 0xffc070, 5, 2.6);
            if (this.random() < .3) this.dust(x, z, .5, 1, 1.6, 1);
            this.jolt(x, z, .015, 16);
          }
        }
      }
    }
    // A boss gone in the middle of a warning (killed, or its simulation replaced) takes it along.
    for (const [id, last] of this.tracked) {
      if (seen.has(id)) continue;
      if (last.tell) this.release(last.tell, false);
      this.tracked.delete(id);
    }
    // Zones: fade in while live, flash and fade out after.
    for (const zone of this.zones) {
      const { uniforms } = zone;
      const mesh = zone.meshes[uniforms.shape.value];
      uniforms.time.value = reduceMotion ? 0 : this.time;
      if (zone.tell) {
        uniforms.fade.value = Math.min(1, uniforms.fade.value + dt * 8);
        uniforms.fill.value = THREE.MathUtils.clamp(1 - zone.tell.remaining / (zone.tell.duration || 1), 0, 1);
        uniforms.flash.value = 0;
      } else if (zone.fadeOut > 0) {
        zone.fadeOut = Math.max(0, zone.fadeOut - dt / .35);
        uniforms.fade.value = zone.fadeOut;
        uniforms.flash.value = zone.release * zone.fadeOut ** 2;
        uniforms.fill.value = zone.release ? 1 : uniforms.fill.value;
        if (!zone.fadeOut) zone.owner = null;
      } else uniforms.fade.value = 0;
      for (const item of zone.meshes) item.visible = item === mesh && uniforms.fade.value > .01;
    }
    // Rings.
    for (const ring of this.rings) {
      if (!ring.mesh.visible) continue;
      ring.age += dt;
      const k = ring.age / ring.life;
      if (k >= 1) { ring.mesh.visible = false; continue; }
      const radius = ring.from + (ring.to - ring.from) * (1 - (1 - k) ** 3);
      layRing(ring.mesh.geometry, ring.x, ring.z, radius, LIFT + .02, this.ground);
      ring.mesh.material.color.copy(ring.color).multiplyScalar(ring.strength * 1.3 * (1 - k) ** 1.5);
    }
    // Dust.
    for (const puff of this.puffs) {
      if (!puff.sprite.visible) continue;
      puff.age += dt;
      const k = puff.age / puff.life;
      if (k >= 1) { puff.sprite.visible = false; continue; }
      const drag = Math.exp(-dt * 2.4);
      puff.vx *= drag; puff.vz *= drag; puff.vy = puff.vy * Math.exp(-dt * 1.2);
      puff.sprite.position.x += puff.vx * dt;
      puff.sprite.position.y += puff.vy * dt;
      puff.sprite.position.z += puff.vz * dt;
      puff.sprite.scale.setScalar(puff.size * (1 + puff.grow * (1 - (1 - k) ** 2)));
      puff.sprite.material.opacity = puff.alpha * Math.min(1, k * 8) * (1 - k) ** 1.4;
    }
  }

  // Lays (or re-lays, as a charge re-aims) a warning's zones on the floor.
  paint(boss, tell) {
    footprints(tell).forEach((print, part) => {
      let zone = this.zones.find(item => item.tell === tell && item.part === part);
      if (!zone) {
        zone = this.zones.find(item => !item.tell && !item.fadeOut) ??
          this.zones.find(item => !item.tell) ?? this.zones.find(item => item.part === part) ?? this.zones[0];
        Object.assign(zone, { tell, part, owner: boss.id, fadeOut: 0, laid: null });
        zone.uniforms.fade.value = 0;
        zone.uniforms.hot.value.set(BOSS_TINT[boss.boss] ?? 0xffb070);
        zone.uniforms.shape.value = print.shape;
        if (print.shape === 0) layRing(zone.disc.geometry, print.x, print.z, print.radius, LIFT, this.ground);
        if (print.shape === 2) {
          layFan(zone.fan.geometry, print.x, print.z, print.radius, print.from, print.to, this.ground);
          // Bands about every four metres round the middle of the arc.
          zone.uniforms.laneLength.value = Math.max(2, Math.abs(print.to - print.from) * print.radius * .5 / 4);
        }
      }
      if (print.shape === 1) {
        const toX = tell.toX ?? boss.x, toZ = tell.toZ ?? boss.z;
        const length = tell.kind === 'charge' ? tell.length ?? 40 : Math.hypot(toX - tell.x, toZ - tell.z);
        // The charge lane leaves from where the boss stands as it aims.
        const fromX = tell.kind === 'charge' ? boss.x : tell.x, fromZ = tell.kind === 'charge' ? boss.z : tell.z;
        // Once it has committed to a line the lane lies still.
        const at = [fromX, fromZ, toX, toZ, length];
        if (zone.laid?.every((value, i) => Math.abs(value - at[i]) < .02)) return;
        zone.laid = at;
        layLane(zone.lane.geometry, fromX, fromZ, toX, toZ, length, tell.radius, this.ground);
        zone.uniforms.laneLength.value = length;
      }
    });
  }
}
