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
import { SMASHES } from './boss-motion.mjs';

// Each boss's own colour for its shockwaves and the hot edge of its warnings.
export const BOSS_TINT = Object.freeze({
  thrombus: 0xff5a3c, leech: 0xffb84a, bloom: 0x5cf0c8, drill: 0xff8a4a,
  tapeworm: 0xffd27a, colossus: 0xc8f05a, macrophage: 0xc49cff, screamer: 0x7cc8ff,
});
const DUST = 0x8a5a50;
const RINGS = 10;
const PUFFS = 64;
const ZONES = 2;
const LIFT = .07;
// Ring rows from the centre out; the brightness channel carries the radius fraction to the shader.
const DISC_ROWS = [0, .15, .3, .45, .6, .72, .82, .9, .94, .97, .99, 1].map(fraction => [fraction, fraction]);
const LANE_STEPS = 40;
const LANE_ACROSS = [-1, -.96, -.9, -.5, 0, .5, .9, .96, 1];

// The floor zone of a warning. `shape` is 0 for a disc, 1 for a lane; vColor.r is the radius
// fraction (disc) or the distance down the lane, vColor.g how far across it.
const ZONE_VERTEX = `
varying vec3 vMark;
void main() {
  vMark = color;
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
varying vec3 vMark;
void main() {
  float along = vMark.r, across = vMark.g;
  float edge, inside, front, pattern;
  if (shape < .5) {
    // A disc: its rim, a front sweeping out from the centre, and faint spokes turning.
    float r = along;
    edge = smoothstep(.9, .975, r) * (1.0 - smoothstep(.985, 1.0, r));
    inside = step(r, fill);
    front = exp(-pow((r - fill) * 18.0, 2.0)) * step(.02, fill);
    pattern = .5 + .5 * sin(r * 40.0 - time * 6.0);
  } else {
    // A lane: its two sides, filling from the boss down its length, chevrons running ahead.
    float side = abs(across);
    edge = smoothstep(.86, .95, side) * (1.0 - smoothstep(.97, 1.0, side));
    edge *= smoothstep(0.0, .03, along) * (1.0 - smoothstep(.97, 1.0, along));
    inside = step(along, fill);
    front = exp(-pow((along - fill) * 30.0, 2.0)) * (1.0 - side * .5);
    float chevron = fract(along * laneLength / 2.2 - side * .45 - time * 1.8);
    pattern = smoothstep(.0, .12, chevron) * (1.0 - smoothstep(.28, .4, chevron)) * (1.0 - smoothstep(.85, 1.0, side));
  }
  // Amber turning to red as the blow nears.
  vec3 warm = mix(vec3(1.0, .55, .12), vec3(1.0, .12, .05), smoothstep(.4, 1.0, fill));
  vec3 rim = mix(warm, hot, .35);
  float glow = edge * (.8 + 1.2 * fill) + inside * (.025 + .06 * fill) + pattern * inside * (.06 + .16 * fill) + pattern * (1.0 - inside) * .035 + front * .55;
  vec3 color = rim * glow + vec3(1.0, .92, .8) * flash * (edge * 1.1 + inside * .12);
  gl_FragColor = vec4(color * fade, 1.0);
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
function layLane(geometry, x, z, toX, toZ, length, width) {
  const dx = toX - x, dz = toZ - z, d = Math.hypot(dx, dz) || 1;
  const fx = dx / d, fz = dz / d, px = -fz, pz = fx;
  const position = geometry.attributes.position;
  for (let i = 0; i <= LANE_STEPS; i++) {
    const t = i / LANE_STEPS * length;
    LANE_ACROSS.forEach((v, j) => {
      const wx = x + fx * t + px * v * width, wz = z + fz * t + pz * v * width;
      position.setXYZ(i * LANE_ACROSS.length + j, wx, floorHeight(wx, wz) + LIFT, wz);
    });
  }
  position.needsUpdate = true;
  geometry.computeBoundingSphere();
}

export class BossFX {
  constructor(world) {
    this.world = world;
    this.scene = world.scene;
    this.random = world.random ?? Math.random;
    this.time = 0;
    this.tracked = new Map();
    // Warning zones on the floor.
    this.zones = Array.from({ length: ZONES }, () => {
      const uniforms = {
        hot: { value: new THREE.Color() }, fill: { value: 0 }, flash: { value: 0 }, fade: { value: 0 },
        shape: { value: 0 }, time: { value: 0 }, laneLength: { value: 10 },
      };
      const material = new THREE.ShaderMaterial({
        uniforms, vertexShader: ZONE_VERTEX, fragmentShader: ZONE_FRAGMENT, vertexColors: true,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2,
        toneMapped: false,
      });
      const disc = new THREE.Mesh(groundRing(DISC_ROWS), material);
      const lane = new THREE.Mesh(laneGeometry(), material);
      for (const mesh of [disc, lane]) {
        mesh.frustumCulled = false;
        mesh.visible = false;
        mesh.renderOrder = 2;
        this.scene.add(mesh);
      }
      return { disc, lane, uniforms, tell: null, owner: null, release: 0, fadeOut: 0 };
    });
    // Shockwave rings.
    this.rings = Array.from({ length: RINGS }, () => {
      const material = new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
        polygonOffset: true, polygonOffsetFactor: -3,
      });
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
  }

  reset() {
    for (const zone of this.zones) zone.disc.visible = zone.lane.visible = false, zone.tell = null, zone.owner = null;
    for (const ring of this.rings) ring.mesh.visible = false, ring.age = ring.life;
    for (const puff of this.puffs) puff.sprite.visible = false, puff.age = puff.life;
    this.tracked.clear();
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
      puff.sprite.position.set(px, floorHeight(px, pz) + .3 + this.random() * .4, pz);
      puff.sprite.material.rotation = this.random() * Math.PI * 2;
      puff.sprite.visible = true;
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
    const tint = BOSS_TINT[boss.boss] ?? 0xffb070;
    const x = tell.x ?? boss.x, z = tell.z ?? boss.z, r = tell.radius ?? 4;
    const heavy = tell.kind === 'slam' || tell.kind === 'eruption';
    this.shockwave(x, z, r * 1.15, tint, heavy ? .7 : .5, heavy ? 1.3 : 1);
    if (heavy) this.shockwave(x, z, r * 1.6, tint, 1, .55);
    if (!reduceMotion) {
      this.dust(x, z, r * .8, heavy ? 16 : 9, heavy ? 3.2 : 2.4, heavy ? 2.4 : 1.6);
      this.world.burst?.(x, floorHeight(x, z) + .3, z, tint, heavy ? 40 : 22, heavy ? 6 : 4);
      this.jolt(x, z, heavy ? .45 : .25);
    }
  }

  // Boss events (world.mjs processEvents).
  note(event, reduceMotion) {
    if (event.type !== 'levelBoss' || event.boss === 'nanobot' || !Number.isFinite(event.x)) return;
    const tint = BOSS_TINT[event.boss] ?? 0xffb070;
    const { x, z } = event;
    const kind = event.stage === 'ability' ? event.ability : event.stage;
    const calm = reduceMotion;
    switch (kind) {
      case 'arrive':
        this.shockwave(x, z, 12, tint, 1.1, 1.2);
        if (!calm) { this.dust(x, z, 3, 18, 3.4, 2.2); this.jolt(x, z, .5, 45); }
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

  update(sim, dt, reduceMotion) {
    this.time += dt;
    // Warnings: one zone per boss with a live floor footprint.
    const bosses = (sim.enemies ?? []).filter(enemy => (enemy.boss && enemy.boss !== 'nanobot') && !enemy.segmentOf);
    const seen = new Set();
    for (const boss of bosses) {
      seen.add(boss.id);
      const tell = boss.telegraph?.remaining > 0 && boss.telegraph.kind !== 'pulse' ? boss.telegraph : null;
      const last = this.tracked.get(boss.id);
      // A warning that ran out (rather than one cut short) lands its blow.
      if (last?.tell && last.tell !== tell && last.left < .12 && SMASHES.has(last.tell.kind)) this.impact(last.tell, boss, reduceMotion);
      if (last?.tell && last.tell !== tell) {
        const zone = this.zones.find(item => item.tell === last.tell);
        if (zone) { zone.tell = null; zone.fadeOut = 1; zone.release = last.left < .12 ? 1 : 0; }
      }
      this.tracked.set(boss.id, { tell, left: tell?.remaining ?? 0 });
      if (tell) this.paint(boss, tell);
      // A charge throws up dust from its feet as it runs.
      if (boss.state === 'charge' && !reduceMotion && this.random() < dt * 14) {
        this.dust(boss.x, boss.z, boss.radius ?? 2, 1, 2.6, 1.2);
      }
    }
    for (const id of [...this.tracked.keys()]) if (!seen.has(id)) this.tracked.delete(id);
    // Zones: fade in while live, flash and fade out after.
    for (const zone of this.zones) {
      const mesh = zone.uniforms.shape.value ? zone.lane : zone.disc;
      const { uniforms } = zone;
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
      }
      mesh.visible = uniforms.fade.value > .01;
      (mesh === zone.lane ? zone.disc : zone.lane).visible = false;
    }
    // Rings.
    for (const ring of this.rings) {
      if (!ring.mesh.visible) continue;
      ring.age += dt;
      const k = ring.age / ring.life;
      if (k >= 1) { ring.mesh.visible = false; continue; }
      const radius = ring.from + (ring.to - ring.from) * (1 - (1 - k) ** 3);
      layRing(ring.mesh.geometry, ring.x, ring.z, radius, LIFT + .02, floorHeight);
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

  // Lays (or re-lays, as a charge re-aims) a warning's zone on the floor.
  paint(boss, tell) {
    let zone = this.zones.find(item => item.tell === tell) ?? this.zones.find(item => item.owner === boss.id);
    zone ??= this.zones.find(item => !item.tell && !item.fadeOut) ?? this.zones[0];
    const lane = tell.kind === 'charge' || tell.kind === 'pull';
    if (zone.tell !== tell) {
      zone.tell = tell;
      zone.owner = boss.id;
      zone.fadeOut = 0;
      zone.uniforms.fade.value = 0;
      zone.uniforms.hot.value.set(BOSS_TINT[boss.boss] ?? 0xffb070);
      zone.uniforms.shape.value = lane ? 1 : 0;
      if (!lane) layRing(zone.disc.geometry, tell.x, tell.z, tell.radius, LIFT, floorHeight);
    }
    if (lane) {
      const toX = tell.toX ?? boss.x, toZ = tell.toZ ?? boss.z;
      const length = tell.kind === 'charge' ? tell.length ?? 40 : Math.hypot(toX - tell.x, toZ - tell.z);
      // The charge lane leaves from where the boss stands as it aims.
      const fromX = tell.kind === 'charge' ? boss.x : tell.x, fromZ = tell.kind === 'charge' ? boss.z : tell.z;
      layLane(zone.lane.geometry, fromX, fromZ, toX, toZ, length, tell.radius);
      zone.uniforms.laneLength.value = length;
    }
  }
}
