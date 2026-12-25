// What a shot looks like leaving the barrel: the muzzle flash on the first-person weapon, the tracer
// streaks every gun draws into the arena, the spent case that spins out and clatters across the
// floor, and the smoke a hot barrel breathes.
//
// The muzzle flash is three layers that read from any angle: a jagged star facing down the barrel,
// crossed petals that show the jet of burning propellant leaving it, and a hot core. Each shot
// re-rolls the turn, length and petal mix, and each gun has its own proportions, so automatic fire
// flickers instead of stamping the same shape every frame.
//
// Tracers, sparks and lightning (ability-fx.mjs) are camera-facing ribbons, any number of them in
// one draw (RibbonBatch). A tracer is bright at the head and fades along its tail, and travels
// from the muzzle to the impact during its short life rather than appearing as a static line.
import * as THREE from './vendor/three.module.js';

const TAU = Math.PI * 2;

function canvasTexture(size, draw, width = size) {
  // Headless model checks (node) have no canvas; the shapes still build around a blank texture.
  if (typeof document === 'undefined') return new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = size;
  draw(canvas.getContext('2d'), width, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Value noise around a circle or along a line, for the flash's ragged edges.
function roughness(seed) {
  const table = Array.from({ length: 64 }, () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296));
  const at = x => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return table[i & 63] * (1 - u) + table[(i + 1) & 63] * u; };
  return (x, y) => at(x + at(y * 1.7 + 11) * 2.1 + y * .6);
}

function paint(size, shade, width = size) {
  return canvasTexture(size, (c, w, h) => {
    const image = c.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [heat, alpha] = shade((x + .5) / w, (y + .5) / h), i = (y * w + x) * 4;
      // White where it is hottest, deepening through yellow to orange at the edges (the material
      // tints and brightens it).
      image.data[i] = 255; image.data[i + 1] = Math.round(130 + 125 * heat); image.data[i + 2] = Math.round(40 + 215 * heat * heat);
      image.data[i + 3] = Math.round(255 * Math.max(0, Math.min(1, alpha)));
    }
    c.putImageData(image, 0, 0);
  }, width);
}

// A ragged star seen down the barrel: a few long tongues, many short ones, nothing at the rim.
function starTexture() {
  const noise = roughness(4423);
  return paint(128, (u, v) => {
    const x = u * 2 - 1, y = v * 2 - 1, r = Math.hypot(x, y), a = Math.atan2(y, x) / TAU + .5;
    const tongue = Math.max(0, noise(a * 9 % 9, r * 2) - .38) * 1.5, long = Math.max(0, Math.cos(a * TAU * 2.5 + 1)) ** 18 * .45;
    const reach = .26 + tongue * .42 + long, body = Math.max(0, 1 - r / reach);
    return [Math.min(1, body * 1.7), body ** 1.3 * 1.5 * (1 - r)];
  });
}

// A flame petal from the side: a hot root that swells, then breaks into licks toward the tip.
function petalTexture() {
  const noise = roughness(991);
  return paint(64, (u, v) => {
    const off = (v - .5) * 2 + (noise(u * 6, 3) - .5) * .5 * u;
    const width = (.24 + .62 * Math.sin(Math.min(1, u * 1.7) * Math.PI * .5)) * (1 - u) ** .75 * (.55 + .75 * noise(u * 11 - Math.abs(off) * 2, off > 0 ? 1 : 7));
    const body = Math.max(0, 1 - Math.abs(off) / Math.max(.02, width));
    return [Math.min(1, body * (1.35 - u)), body ** .8 * (1 - u) ** .6 * Math.min(1, .35 + u * 9)];
  }, 256);
}

function coreTexture() {
  return canvasTexture(64, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.25, 'rgba(255,255,255,.8)'); g.addColorStop(.6, 'rgba(255,255,255,.18)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
}

// Along the ribbon (u): a hard bright head at u = 1 fading to nothing at the tail.
// Across it (v): a hot centre line inside a soft glow.
function tracerTexture() {
  return canvasTexture(32, (c, w, h) => {
    const image = c.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = x / (w - 1), v = Math.abs(y / (h - 1) - .5) * 2;
      const along = Math.pow(u, 1.6) * (1 - Math.pow(Math.max(0, u - .94) / .06, 2));
      const across = Math.exp(-v * v * 10) * .55 + Math.exp(-v * v * 90) * .7;
      const a = Math.min(1, along * across * 1.25);
      const core = Math.exp(-v * v * 90) * Math.pow(u, 3);
      const i = (y * w + x) * 4;
      image.data[i] = 255; image.data[i + 1] = 255; image.data[i + 2] = Math.round(200 + 55 * core); image.data[i + 3] = Math.round(a * 255);
    }
    c.putImageData(image, 0, 0);
  }, 128);
}

const additive = (map, color, opacity = 1) => new THREE.MeshBasicMaterial({
  map, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
});

// For the first-person weapon scene: adds light but leaves the target's alpha untouched. The post
// pipeline composites the weapon as scene * (1 - alpha) + weapon, so a glow that wrote alpha would
// cut a dark hole in the arena behind it instead of brightening it.
const weaponGlow = (map, color, opacity = 1) => Object.assign(additive(map, color, opacity), {
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
});

let shared;
function textures() {
  return shared ??= { star: starTexture(), petal: petalTexture(), core: coreTexture(), tracer: tracerTexture() };
}

// Each gun's flash: how far the jet reaches, how wide it is, how big the star is, and how many
// sparks it spits (those fly in the arena, see MuzzleHeat).
const FLASHES = {
  carbine: { jet: 1.2, wide: 1.25, star: 1.2 },
  sniper: { jet: 2.1, wide: 1.25, star: 1.2 },
  shotgun: { jet: 1.35, wide: 2, star: 1.35 },
  launcher: { jet: 1.5, wide: 3, star: 2.3 },
  pistol: { jet: .72, wide: .85, star: .82 },
};

// The flash group points down -Z (the barrel). fire() re-rolls its shape for the next shot, and
// burn() dims it over the two or three frames it lasts.
export function createMuzzleFlash() {
  const { star, petal, core } = textures();
  const flash = new THREE.Group();
  const layer = (map, color, power, width, height) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), weaponGlow(map, color, 1));
    mesh.userData.colour = mesh.material.color.clone().multiplyScalar(power);
    return mesh;
  };
  const front = layer(star, 0xffd9a0, 3.6, .27, .27);
  front.position.z = -.03;
  const petals = Array.from({ length: 3 }, (_, i) => {
    const mesh = layer(petal, 0xffc27a, 3.4, .26, .1);
    mesh.geometry.translate(.13, 0, 0);
    // Each petal lies along the barrel, crossed around it: turned to point down it first (the
    // order reads right to left), then rolled about it.
    mesh.rotation.order = 'ZYX';
    mesh.rotation.set(0, Math.PI / 2, i / 3 * Math.PI);
    return mesh;
  });
  const petalRoot = new THREE.Group();
  petalRoot.add(...petals);
  const glow = layer(core, 0xffe6b8, 3, .1, .1);
  glow.position.z = -.012;
  flash.add(petalRoot, front, glow);
  flash.visible = false;
  const layers = [front, glow, ...petals];
  // strength 1 at the shot, falling to 0: full for its first frame, then a dying orange lick.
  flash.userData.burn = strength => {
    const level = strength > .85 ? 1 : strength * .75;
    for (const mesh of layers) {
      mesh.material.color.copy(mesh.userData.colour).multiplyScalar(level);
      mesh.material.color.b *= .35 + .65 * level;
    }
  };
  flash.userData.fire = (random, weapon = 'carbine', aim = 0) => {
    const { jet, wide, star: size } = FLASHES[weapon] ?? FLASHES.carbine;
    front.rotation.z = random() * TAU;
    // Aimed, a big gun's flash would cover what it is shooting at.
    const spread = 1 - aim * (weapon === 'launcher' ? .45 : weapon === 'shotgun' ? .2 : 0);
    front.scale.setScalar(size * (.75 + random() * .5) * spread);
    // Down the sights the star sits just above the muzzle, clear of the sight picture.
    front.position.y = .02 * aim;
    petalRoot.rotation.z = random() * TAU;
    petals.forEach((p, i) => {
      p.scale.set(jet * (.65 + random() * .7), wide * (.75 + random() * .5) * spread, 1);
      // The first petal always burns, so every shot has a jet.
      p.visible = !i || random() > .25;
    });
    glow.scale.setScalar(size * (.85 + random() * .3) * spread);
    flash.userData.burn(1);
  };
  return flash;
}

const CASES = 40, CASE_LIFE = 4.5;
// Spent cases, by weapon: length and radius in metres (a little over life size, to read at a
// glance), colours of the tube and its base, and how long after the shot the action throws it.
const CASINGS = {
  carbine: { length: .062, radius: .0092, tube: 0xd8a23c, delay: 0 },
  pistol: { length: .036, radius: .0092, tube: 0xd8a23c, delay: 0 },
  sniper: { length: .1, radius: .013, tube: 0xd29a38, delay: .34 },
  shotgun: { length: .078, radius: .0165, tube: 0xb01a14, delay: .24 },
};

// Spent cases in the arena itself: thrown spinning from the ejection port, they bounce across the
// floor, ring to rest and lie there a few seconds. One draw for all of them.
export class CasingPool {
  constructor(scene, floorHeight) {
    this.floorHeight = floorHeight;
    // A shouldered tube open at the mouth, a rim round its base: unit length, unit radius, base down.
    const outline = [[0, -.5], [1, -.5], [1.12, -.49], [1.12, -.42], [.86, -.41], [1, -.36], [1, .5], [.8, .5], [.78, .1]];
    const geometry = new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 9);
    const base = new THREE.InstancedBufferAttribute(new Float32Array(CASES * 3).fill(1), 3);
    this.mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ metalness: .5, roughness: .27, side: THREE.DoubleSide }), CASES);
    this.mesh.instanceColor = base;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.name = 'spent-cases';
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.items = Array.from({ length: CASES }, () => ({
      left: 0, delay: 0, position: new THREE.Vector3(), velocity: new THREE.Vector3(), turn: new THREE.Quaternion(), axis: new THREE.Vector3(1, 0, 0), color: new THREE.Color(), size: new THREE.Vector3(),
    }));
    this.next = 0;
    this.used = 0;
    this.matrix = new THREE.Matrix4();
    this.scale = new THREE.Vector3();
    this.spin = new THREE.Quaternion();
    this.flat = new THREE.Quaternion();
  }

  // `port`: called when the case leaves (a pumped shell leaves later than its shot), it fills in
  // where from and how fast: port(position, velocity) → false if there is no gun to throw it.
  eject(weapon, port) {
    const kind = CASINGS[weapon];
    if (!kind) return;
    const index = this.next, item = this.items[index];
    this.next = (index + 1) % CASES;
    this.used = Math.max(this.used, this.next || CASES);
    Object.assign(item, { left: CASE_LIFE, delay: kind.delay, port, spin: 16 + Math.random() * 20, resting: false, thickness: kind.radius });
    item.size.set(kind.radius, kind.length, kind.radius);
    item.color.set(kind.tube);
    item.axis.set(Math.random() - .5, Math.random() * .35, Math.random() - .5).normalize();
    item.turn.setFromUnitVectors(Y_AXIS, this.scale.set(Math.random() - .5, .2, -1).normalize());
    this.mesh.setColorAt(index, item.color);
    this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt) {
    let shown = false;
    for (let i = 0; i < this.used; i++) {
      const item = this.items[i];
      const { position, velocity } = item;
      if (item.left > 0) {
        if (item.port) {
          item.delay -= dt;
          if (item.delay <= 0) { if (item.port(position, velocity) === false) item.left = 0; item.port = null; }
        } else {
          item.left -= dt;
          if (!item.resting) this.fly(item, dt);
        }
      }
      const size = item.port ? 0 : Math.min(1, Math.max(0, item.left) / .4);
      if (item.left > 0) shown = true;
      this.mesh.setMatrixAt(i, this.matrix.compose(position, item.turn, this.scale.copy(item.size).multiplyScalar(Math.max(1e-5, size))));
    }
    this.mesh.visible = shown;
    this.mesh.count = this.used;
    if (shown) this.mesh.instanceMatrix.needsUpdate = true;
    else this.used = this.next = 0;
  }

  fly(item, dt) {
    const { position, velocity } = item;
    velocity.y -= 10.5 * dt;
    position.addScaledVector(velocity, dt);
    item.turn.premultiply(this.spin.setFromAxisAngle(item.axis, item.spin * dt));
    if (velocity.y > 0) return;
    const floor = this.floorHeight(position.x, position.z, position.y + .3) + item.thickness;
    if (position.y > floor) return;
    position.y = floor;
    if (velocity.y > -.9) {
      // At rest on its side, pointing whichever way it last tumbled.
      item.resting = true;
      velocity.set(0, 1, 0).applyQuaternion(item.turn);
      velocity.y = 0;
      if (velocity.lengthSq() < .01) velocity.set(1, 0, 0);
      item.turn.setFromUnitVectors(Y_AXIS, velocity.normalize());
      return;
    }
    velocity.set(velocity.x * .55 + (Math.random() - .5) * .5, velocity.y * -.38, velocity.z * .55 + (Math.random() - .5) * .5);
    item.spin *= .6;
    item.axis.set(Math.random() - .5, .3, Math.random() - .5).normalize();
  }

  clear() {
    for (const item of this.items) { item.left = 0; item.port = null; }
    this.used = this.next = this.mesh.count = 0;
    this.mesh.visible = false;
  }
}
const Y_AXIS = new THREE.Vector3(0, 1, 0);

// Smoke off the player's own barrel: a wisp thrown out by each shot and, once a long burst has
// heated the barrel, threads that curl up from the muzzle after the trigger is let go. Always
// thin: it must never veil what the player is shooting at.
export class MuzzleHeat {
  constructor() { this.reset(); }

  reset() { this.heat = this.since = this.next = 0; }

  // muzzle and direction in the arena; aim 0..1 thins the smoke while the sights are up.
  shot(fx, weapon, muzzle, direction, aim, spark) {
    this.heat = Math.min(16, this.heat + (weapon === 'shotgun' || weapon === 'sniper' ? 5 : weapon === 'pistol' ? .6 : 1));
    this.since = 0;
    const heavy = weapon === 'sniper' || weapon === 'shotgun';
    for (let i = 0; i < (heavy ? 3 : 1); i++) {
      const speed = 1.6 + Math.random() * (heavy ? 3.2 : 1.4);
      fx.sprite(fx.smoke, muzzle, {
        size: .05, to: (heavy ? .34 : .2) * (.7 + Math.random() * .6), snap: 6, life: .3 + Math.random() * .25, opacity: (heavy ? .2 : .12) * (1 - aim * .6), color: SMOKE,
        vx: direction.x * speed + (Math.random() - .5) * .5, vy: direction.y * speed + .25, vz: direction.z * speed + (Math.random() - .5) * .5, drag: 5,
      });
    }
    // Unburnt grains thrown forward out of the bigger guns, and now and then from a rifle.
    const sparks = weapon === 'shotgun' ? 7 : weapon === 'sniper' ? 5 : Math.random() < .4 ? 1 : 0;
    for (let i = 0; i < sparks; i++) {
      const speed = 9 + Math.random() * 12, wide = weapon === 'shotgun' ? 5 : 2.6;
      spark(muzzle.x, muzzle.y, muzzle.z, direction.x * speed + (Math.random() - .5) * wide, direction.y * speed + (Math.random() - .3) * wide,
        direction.z * speed + (Math.random() - .5) * wide, GRAIN, .1 + Math.random() * .16, .006);
    }
  }

  // `muzzle()` finds the muzzle in the arena; asked only when there is smoke to make.
  update(dt, fx, muzzle, aim) {
    this.since += dt;
    this.heat = Math.max(0, this.heat - dt * 3.5);
    if (this.heat < 4 || this.since < .1) return;
    this.next -= dt;
    if (this.next > 0) return;
    this.next = .055;
    const strength = Math.min(1, (this.heat - 2.5) / 5);
    fx.sprite(fx.smoke, muzzle(), {
      size: .025, to: .13 + Math.random() * .1, snap: 2.2, life: .6 + Math.random() * .5, opacity: .17 * strength * (1 - aim * .7), color: SMOKE,
      vx: (Math.random() - .5) * .16, vy: .3 + Math.random() * .2, vz: (Math.random() - .5) * .16, drag: .8,
    });
  }
}
const SMOKE = [.8, .76, .73], GRAIN = [1, .6, .2];

// Camera-facing ribbons, `size` quads in one draw. Colours are vertex colours, past 1 to bloom.
// `liquid` ribbons blend normally instead of adding light, so a pathogen's fluid reads as wet
// matter rather than glowing rays.
export class RibbonBatch {
  constructor(scene, size, liquid = false) {
    this.size = size;
    this.count = 0;
    this.eye = new THREE.Vector3();
    this.side = new THREE.Vector3();
    this.view = new THREE.Vector3();
    this.last = new THREE.Vector3();
    this.tailSide = new THREE.Vector3();
    const geometry = new THREE.BufferGeometry(), index = new Uint16Array(size * 6);
    for (let i = 0; i < size; i++) index.set([0, 2, 1, 2, 3, 1].map(k => i * 4 + k), i * 6);
    const attribute = (name, width) => {
      const buffer = new THREE.BufferAttribute(new Float32Array(size * 4 * width), width).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, buffer);
      return buffer;
    };
    this.position = attribute('position', 3);
    this.color = attribute('color', 3);
    this.uv = attribute('uv', 2);
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    geometry.setDrawRange(0, 0);
    const material = additive(textures().tracer, 0xffffff);
    material.vertexColors = true;
    if (liquid) material.blending = THREE.NormalBlending;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  begin(camera) {
    this.count = 0;
    if (camera) this.eye.copy(camera.position);
  }

  // The offset from a ribbon's middle line to its edge at `point`, facing the camera.
  edge(point, direction, width) {
    return this.side.crossVectors(direction, this.view.subVectors(point, this.eye)).normalize().multiplyScalar(width);
  }

  // One quad between two points with their edge offsets; u runs along the streak texture (0 its
  // faded tail, 1 its bright head).
  quad(from, fromEdge, to, toEdge, u0, u1, r, g, b) {
    if (this.count >= this.size) return;
    const at = this.count++ * 4, p = this.position.array, c = this.color.array, t = this.uv.array;
    for (let i = 0; i < 4; i++) {
      const point = i < 2 ? from : to, edge = i < 2 ? fromEdge : toEdge, sign = i % 2 ? 1 : -1, k = (at + i) * 3, m = (at + i) * 2;
      p[k] = point.x + edge.x * sign; p[k + 1] = point.y + edge.y * sign; p[k + 2] = point.z + edge.z * sign;
      c[k] = r; c[k + 1] = g; c[k + 2] = b;
      t[m] = i < 2 ? u0 : u1; t[m + 1] = i % 2;
    }
  }

  // Always slimmer than it looks long: flying straight away from the eye, a streak of one width
  // showed its flat end as a paper wedge.
  streak(tail, head, width, r, g, b) {
    const { side, view, tailSide } = this, near = this.last.subVectors(tail, this.eye).length() || 1;
    this.last.subVectors(head, tail);
    side.crossVectors(this.last, view.subVectors(head, this.eye));
    const far = view.length() || 1, across = side.length();
    if (across < 1e-9) return;
    side.divideScalar(across);
    tailSide.copy(side).multiplyScalar(Math.min(width, across / far * .4));
    side.multiplyScalar(Math.min(width, across / near * .4));
    this.quad(tail, tailSide, head, side, 0, 1, r, g, b);
  }

  end() {
    const { geometry } = this.mesh;
    this.mesh.visible = this.count > 0;
    geometry.setDrawRange(0, this.count * 6);
    if (!this.count) return;
    for (const attribute of [this.position, this.color, this.uv]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * 4 * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }
}

const SPARKS = 128;

// Travelling tracers, and the sparks that fly off what they hit, in one RibbonBatch.
export class TracerPool {
  // hdr scales colours past 1 so tracers bloom.
  constructor(scene, size = 96, hdr = 4.5, liquid = false, floorHeight = null) {
    this.hdr = hdr;
    this.floorHeight = floorHeight;
    this.sparksMax = floorHeight ? SPARKS : 0;
    this.batch = new RibbonBatch(scene, size + this.sparksMax, liquid);
    this.free = Array.from({ length: size }, () => ({ start: new THREE.Vector3(), end: new THREE.Vector3(), color: new THREE.Color() }));
    this.live = [];
    this.sparkPool = Array.from({ length: this.sparksMax }, () => ({ position: new THREE.Vector3(), velocity: new THREE.Vector3() }));
    this.sparks = [];
    this.view = new THREE.Vector3();
    this.head = new THREE.Vector3();
    this.tail = new THREE.Vector3();
  }

  get meshes() { return [this.batch.mesh]; }

  // width in metres; tail is the streak's length in metres; life in seconds.
  add(start, end, color, life, width = .03, tail = 5) {
    const tracer = this.free.pop() ?? this.live.shift();
    if (!tracer) return;
    tracer.start.copy(start); tracer.end.copy(end);
    tracer.color.set(color).multiplyScalar(this.hdr);
    Object.assign(tracer, { life, remaining: life, width, tail, fresh: true });
    this.live.push(tracer);
  }

  // A hot fleck thrown from a point: it arcs, drags, bounces once or twice and cools. rgb is 0..1.
  spark(x, y, z, vx, vy, vz, rgb, life, width = .016) {
    const spark = this.sparkPool.pop();
    if (!spark) return;
    spark.position.set(x, y, z); spark.velocity.set(vx, vy, vz);
    Object.assign(spark, { rgb, life, remaining: life, width, fresh: true, flown: 0 });
    this.sparks.push(spark);
  }

  update(dt, camera) {
    const { batch, head, tail } = this;
    batch.begin(camera);
    let count = 0;
    for (const tracer of this.live) {
      // Drawn at full strength on the frame it is fired; it ages from the next.
      if (!tracer.fresh) tracer.remaining -= dt;
      tracer.fresh = false;
      if (tracer.remaining <= 0) { this.free.push(tracer); continue; }
      this.live[count++] = tracer;
      const length = tracer.start.distanceTo(tracer.end);
      // Already well out of the barrel when first seen, the head reaches the impact half way
      // through the life; the tail then catches up.
      const t = 1 - tracer.remaining / tracer.life;
      const headAt = Math.min(1, .35 + t * 1.3);
      const tailAt = Math.max(0, headAt - Math.min(1, tracer.tail / Math.max(length, .01)) * (1 - Math.max(0, t - .66) * 2.9));
      head.lerpVectors(tracer.start, tracer.end, headAt);
      tail.lerpVectors(tracer.start, tracer.end, Math.min(tailAt, headAt - .0001));
      // Never thinner than about two pixels, however far the streak is.
      const width = Math.max(tracer.width, this.view.subVectors(head, batch.eye).length() * .0026);
      const { r, g, b } = tracer.color;
      batch.streak(tail, head, width * (.6 + .4 * (1 - t)), r, g, b);
    }
    this.live.length = count;

    count = 0;
    const drag = Math.exp(-dt * 1.7);
    for (const spark of this.sparks) {
      const { position, velocity } = spark;
      if (!spark.fresh) {
        spark.remaining -= dt;
        velocity.multiplyScalar(drag);
        velocity.y -= 11 * dt;
      }
      spark.fresh = false;
      position.addScaledVector(velocity, dt);
      if (spark.remaining <= 0) { this.sparkPool.push(spark); continue; }
      this.sparks[count++] = spark;
      if (velocity.y < 0) {
        const floor = this.floorHeight(position.x, position.z, position.y + .3) + .02;
        if (position.y < floor) {
          position.y = floor;
          velocity.set(velocity.x * .5, velocity.y * -.42, velocity.z * .5);
        }
      }
      const age = 1 - spark.remaining / spark.life, heat = (1 - age) ** 1.5 * 8, [r, g, b] = spark.rgb;
      // As long as it moves while the shutter is open, and never a mere dot.
      // Its trail starts where it did: longer, it would reach back out of a gun's muzzle over the barrel.
      const speed = velocity.length() + .001, trail = Math.max(.035, Math.min(speed * .036, spark.flown += speed * dt));
      tail.copy(position).addScaledVector(velocity, -trail / speed);
      const width = Math.max(spark.width, this.view.subVectors(position, batch.eye).length() * .0019);
      // It reddens as it cools.
      batch.streak(tail, position, width, r * heat, g * heat * (1 - age * .55), b * heat * (1 - age * .85));
    }
    this.sparks.length = count;
    batch.end();
  }

  clear() {
    this.free.push(...this.live); this.sparkPool.push(...this.sparks);
    this.live.length = this.sparks.length = 0;
    this.batch.begin(); this.batch.end();
  }
}

// The reticle projected in a reflex or red-dot sight's glass: a lit dot inside a broken ring with
// four short ticks, drawn additively so it glows over whatever is behind the window. Faces +Z
// (back toward the eye). Fine lines at twice the size they are shown, so they stay crisp.
function reticleTexture() {
  return canvasTexture(256, (c, w, h) => {
    const x = w / 2, y = h / 2;
    c.strokeStyle = '#fff'; c.lineCap = 'butt';
    const ring = (width, alpha) => {
      c.lineWidth = width; c.globalAlpha = alpha;
      for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(x, y, 84, i * TAU / 4 + .16, (i + 1) * TAU / 4 - .16); c.stroke(); }
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        c.beginPath(); c.moveTo(x + dx * 84, y + dy * 84); c.lineTo(x + dx * (dy > 0 ? 118 : 102), y + dy * (dy > 0 ? 118 : 102)); c.stroke();
      }
    };
    ring(13, .10); ring(8, .22); ring(4.6, 1);
    c.globalAlpha = 1;
    const dot = c.createRadialGradient(x, y, 0, x, y, 17);
    dot.addColorStop(0, 'rgba(255,255,255,1)'); dot.addColorStop(.42, 'rgba(255,255,255,1)'); dot.addColorStop(.56, 'rgba(255,255,255,.28)'); dot.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = dot; c.beginPath(); c.arc(x, y, 17, 0, TAU); c.fill();
  });
}

// The marksman optics' reticle: hairlines that stop short of a lit centre dot, with range marks.
function crossTexture() {
  return canvasTexture(256, (c, w, h) => {
    const x = w / 2, y = h / 2;
    c.fillStyle = '#fff';
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const bar = (from, to, half, alpha) => {
        c.globalAlpha = alpha;
        const ax = x + dx * from, ay = y + dy * from, bx = x + dx * to, by = y + dy * to;
        c.fillRect(Math.min(ax, bx) - (dx ? 0 : half), Math.min(ay, by) - (dy ? 0 : half), dx ? to - from : half * 2, dy ? to - from : half * 2);
      };
      if (dy >= 0) { bar(16, 66, 1.4, .8); bar(66, 118, 3.4, .55); }
      if (dx || dy > 0) for (const at of [30, 44, 58]) {
        c.globalAlpha = .85;
        c.fillRect(x + dx * at - (dx ? 1.2 : 6), y + dy * at - (dy ? 1.2 : 6), dx ? 2.4 : 12, dy ? 2.4 : 12);
      }
    }
    c.globalAlpha = 1;
    const dot = c.createRadialGradient(x, y, 0, x, y, 8);
    dot.addColorStop(0, 'rgba(255,255,255,1)'); dot.addColorStop(.5, 'rgba(255,255,255,1)'); dot.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = dot; c.beginPath(); c.arc(x, y, 8, 0, TAU); c.fill();
  });
}

let reticleMap, crossMap;
// `window` is the half width and height of the glass it shows in, in metres: a collimated reticle
// moves across the glass to stay on the aim (weapon-view.mjs) and goes out at its edge.
export function createHoloReticle(size, color = 0x7dffa4, window = null, style = 'ring') {
  const map = style === 'cross' ? crossMap ??= crossTexture() : reticleMap ??= reticleTexture();
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), weaponGlow(map, color, 1));
  mesh.material.color.multiplyScalar(2.4);
  mesh.renderOrder = 3;
  mesh.userData.reticle = window ?? { x: size * .75, y: size * .6 };
  return mesh;
}
