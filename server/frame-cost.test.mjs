// Per-frame shortcuts that must not change what is drawn or simulated: the light stand-ins skip
// their scene walk when no light was added, spore globules and spray particles are reused, and
// low scenery is looked up on a grid. Each is checked against the plain version it replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../dist/vendor/three.module.js';
import { World } from '../dist/world.mjs';
import { Simulation, arenaObstacles, shotStandIn } from '../dist/simulation.mjs';
import { CAMPAIGN_AREAS } from '../dist/coop-protocol.mjs';
import { climbable, solidTopAt, suitSolids } from '../dist/solids.mjs';
import { radarSnapshot } from '../dist/radar.mjs';

function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function lightWorld() {
  return Object.assign(Object.create(World.prototype), {
    scene: new THREE.Scene(), area: 'artery', lightProxies: new Map(), lightMembers: new Map(),
  });
}

// World.syncLights as it was, walking the whole scene every call.
function referenceSyncLights(world) {
  let members = world.lightMembers.get(world.area);
  if (!members) world.lightMembers.set(world.area, members = new Set());
  const found = [];
  world.scene.traverse(object => {
    if (object.isPointLight && !object.userData.standIn && !world.lightProxies.has(object)) found.push(object);
  });
  for (const light of found) {
    const proxy = new THREE.PointLight();
    proxy.userData.standIn = true;
    light.layers.disableAll();
    world.lightProxies.set(light, proxy);
    world.scene.add(proxy);
  }
  for (const [light, proxy] of world.lightProxies) {
    let shown = light.visible;
    let node = light.parent;
    while (node && node !== world.scene) {
      shown &&= node.visible;
      node = node.parent;
    }
    const attached = node === world.scene;
    if (attached && shown) members.add(light);
    proxy.visible = attached && members.has(light);
    if (!proxy.visible) continue;
    proxy.intensity = shown ? light.intensity : 0;
    proxy.color.copy(light.color);
    proxy.distance = light.distance;
    proxy.decay = light.decay;
    light.getWorldPosition(proxy.position);
  }
}

function countWalks(scene) {
  let walks = 0;
  const traverse = scene.traverse;
  scene.traverse = function (callback) { walks++; return traverse.call(this, callback); };
  return () => walks;
}

test('light stand-ins skip the scene walk until a light is added, and still find every new light', () => {
  const world = lightWorld();
  const rig = new THREE.Group();
  world.scene.add(rig, new THREE.Mesh());
  const first = new THREE.PointLight(0xff0000, 4, 9, 2);
  first.position.set(1, 2, 3);
  rig.add(first);
  const walks = countWalks(world.scene);
  world.syncLights();
  assert.equal(walks(), 1);
  assert.ok(world.lightProxies.get(first).visible);
  assert.equal(world.lightProxies.get(first).intensity, 4);

  // Frames with no new light, even with other objects coming and going, walk nothing.
  for (let frame = 0; frame < 5; frame++) {
    const spark = new THREE.Sprite();
    world.scene.add(spark);
    world.scene.remove(spark);
    first.intensity = frame;
    world.syncLights();
  }
  assert.equal(walks(), 1);
  assert.equal(world.lightProxies.get(first).intensity, 4, 'the stand-in still follows its light');
  assert.equal(world.lightProxies.size, 1);

  // A light added later, deep in a group that is already in the scene.
  const deep = new THREE.Group();
  rig.add(deep);
  const later = new THREE.PointLight(0x00ff00, 2);
  deep.add(later);
  world.syncLights();
  assert.ok(world.lightProxies.get(later)?.visible, 'a light added later gets its stand-in');

  // A light built into a group away from the scene, then brought in with the group.
  const prop = new THREE.Group();
  const lamp = new THREE.PointLight(0x0000ff, 3);
  prop.add(new THREE.Group().add(lamp));
  world.syncLights();
  assert.equal(world.lightProxies.has(lamp), false, 'not in the scene yet');
  world.scene.add(prop);
  world.syncLights();
  assert.ok(world.lightProxies.get(lamp)?.visible);

  // attach() brings a light in without add().
  const attached = new THREE.PointLight(0xffffff, 1);
  world.scene.attach(attached);
  world.syncLights();
  assert.ok(world.lightProxies.get(attached)?.visible);

  // A removed light's stand-in leaves with it; a hidden one's goes dark but stays.
  later.removeFromParent();
  lamp.visible = false;
  world.syncLights();
  assert.equal(world.lightProxies.get(later).visible, false);
  assert.equal(world.lightProxies.get(lamp).visible, true);
  assert.equal(world.lightProxies.get(lamp).intensity, 0);
  // The stand-ins themselves never count as new lights.
  const before = walks();
  world.syncLights();
  world.syncLights();
  assert.equal(walks(), before);
});

test('light stand-ins match the full walk through random scene edits', () => {
  const random = seeded(77);
  const fast = lightWorld(), slow = lightWorld();
  const pick = list => list[Math.floor(random() * list.length)];
  // The same edits on two scenes, built in lockstep.
  const mirror = new Map([[fast.scene, slow.scene]]);
  const nodes = [fast.scene];
  for (let step = 0; step < 400; step++) {
    const roll = random();
    if (roll < .35) {
      const parent = pick(nodes);
      const light = random() < .4;
      const make = () => light ? new THREE.PointLight(new THREE.Color(random(), random(), random()), random() * 9, 12, 2) : new THREE.Group();
      const a = make(), b = make();
      b.color?.copy(a.color);
      if (light) { b.intensity = a.intensity; }
      a.position.set(random() * 9, random() * 9, random() * 9);
      b.position.copy(a.position);
      // Sometimes built away from the scene and added later.
      if (random() < .3) {
        const holderA = new THREE.Group(), holderB = new THREE.Group();
        holderA.add(a); holderB.add(b);
        mirror.set(holderA, holderB);
        nodes.push(holderA);
      } else {
        parent.add(a);
        mirror.get(parent).add(b);
      }
      mirror.set(a, b);
      nodes.push(a);
    } else if (roll < .5) {
      const node = pick(nodes);
      if (node === fast.scene) continue;
      node.removeFromParent();
      mirror.get(node).removeFromParent();
    } else if (roll < .65) {
      const node = pick(nodes), parent = pick(nodes);
      if (node === fast.scene || node === parent) continue;
      let up = parent;
      while (up && up !== node) up = up.parent;
      if (up === node) continue;
      parent.add(node);
      mirror.get(parent).add(mirror.get(node));
    } else if (roll < .8) {
      const node = pick(nodes);
      node.visible = mirror.get(node).visible = random() < .6;
      if (node.isPointLight) node.intensity = mirror.get(node).intensity = random() * 5;
    } else {
      fast.area = slow.area = pick(['artery', 'heart', 'lungs']);
      fast.syncLights();
      referenceSyncLights(slow);
      assert.equal(fast.lightProxies.size, slow.lightProxies.size);
      for (const [light, proxy] of fast.lightProxies) {
        const other = slow.lightProxies.get(mirror.get(light));
        assert.ok(other, 'same lights have stand-ins');
        assert.equal(proxy.visible, other.visible);
        if (!proxy.visible) continue;
        assert.equal(proxy.intensity, other.intensity);
        assert.ok(proxy.color.equals(other.color));
        assert.ok(proxy.position.equals(other.position));
      }
      // Stand-ins join the scene in the same order.
      const lightsInOrder = (world, map = light => light) => {
        const owner = new Map([...world.lightProxies].map(([light, proxy]) => [proxy, light]));
        return world.scene.children.filter(child => child.userData.standIn).map(proxy => map(owner.get(proxy)));
      };
      assert.deepEqual(lightsInOrder(fast, light => mirror.get(light)), lightsInOrder(slow));
    }
  }
});

function projectileWorld() {
  const scene = new THREE.Scene();
  return Object.assign(Object.create(World.prototype), {
    scene, projectileViews: new Map(), projectileDirection: new THREE.Vector3(), clock: 0, quality: 'high',
    sporeDroplet: new THREE.SphereGeometry(1, 6, 4), sporeTrail: new THREE.SphereGeometry(1, 6, 4),
    sporeDropletMaterial: new THREE.MeshBasicMaterial(), sporeTrailMaterial: new THREE.MeshBasicMaterial(),
    sporeHaloMaterial: new THREE.SpriteMaterial(),
  });
}

test('spore globules reuse their meshes and are posed as fresh ones would be', () => {
  const world = projectileWorld();
  const globule = (id, vx = 0, vz = -4) => ({ id, x: id, y: 1.2, z: -3, vx, vy: 0, vz, radius: .2 });
  world.updateProjectiles([globule(1, 3), globule(2)], false);
  const children = world.scene.children.length;
  const first = world.projectileViews.get(1);
  world.updateProjectiles([globule(2)], false);
  assert.equal(world.scene.children.length, children, 'a landed globule stays in the scene, hidden');
  assert.equal(first.model.visible || first.trail.visible || first.halo.visible, false);
  // The next globule takes the spent meshes; one with no velocity keeps no old heading.
  world.updateProjectiles([globule(2), globule(3, 0, 0)], false);
  assert.equal(world.projectileViews.get(3), first);
  assert.equal(world.scene.children.length, children);
  assert.ok(first.model.visible && first.halo.visible && first.trail.visible);
  assert.ok(first.model.quaternion.equals(new THREE.Quaternion()));
  assert.deepEqual(first.model.position.toArray(), [3, 1.2, -3]);
  // A burst of spit beyond the pool's size still cleans up after itself.
  const many = Array.from({ length: 40 }, (_, i) => globule(100 + i, 1, 1));
  world.updateProjectiles(many, false);
  world.updateProjectiles([], false);
  assert.equal(world.projectileViews.size, 0);
  assert.ok(world.projectilePool.length <= 24);
  assert.equal(world.scene.children.length, world.projectilePool.length * 3);
  assert.ok(world.scene.children.every(child => !child.visible));
});

function particleWorld(seed) {
  const positions = new Float32Array(288 * 3), colors = new Float32Array(288 * 3), sizes = new Float32Array(288);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('pSize', new THREE.BufferAttribute(sizes, 1));
  return Object.assign(Object.create(World.prototype), {
    particles: [], palette: new THREE.Color(), random: seeded(seed), particlePositions: positions, particleColors: colors,
    particleSizes: sizes, particleCloud: { geometry },
  });
}

// The spray as it was: a new object per particle and drag worked out per particle.
function referenceBurst(world, x, y, z, color, count, spread) {
  world.palette.set(color);
  for (let i = 0; i < count; i++) {
    if (world.particles.length >= 288) world.particles.shift();
    const speed = (.25 + world.random() * .9) * spread;
    const angle = world.random() * Math.PI * 2;
    const life = .14 + world.random() * .37;
    world.particles.push({
      x, y, z, vx: Math.cos(angle) * speed, vy: (.25 + world.random() * .66) * speed, vz: Math.sin(angle) * speed,
      r: world.palette.r, g: world.palette.g, b: world.palette.b, life, remaining: life,
      size: world.random() < .18 ? 1.5 + world.random() * .9 : .45 + world.random() * .7,
    });
  }
}
function referenceUpdate(world, dt) {
  let count = 0;
  for (const particle of world.particles) {
    particle.remaining -= dt;
    if (particle.remaining <= 0) continue;
    particle.x += particle.vx * dt; particle.y += particle.vy * dt; particle.z += particle.vz * dt;
    particle.vy -= 2.4 * dt;
    const drag = Math.exp(-dt * 3.2);
    particle.vx *= drag; particle.vz *= drag;
    const index = count * 3, fade = particle.remaining / particle.life;
    world.particleSizes[count] = particle.size * (.35 + .65 * fade);
    world.particlePositions[index] = particle.x; world.particlePositions[index + 1] = particle.y; world.particlePositions[index + 2] = particle.z;
    const glow = fade * (1 + fade * .45);
    world.particleColors[index] = particle.r * glow; world.particleColors[index + 1] = particle.g * glow; world.particleColors[index + 2] = particle.b * glow;
    world.particles[count++] = particle;
  }
  world.particles.length = count;
  world.particleCloud.geometry.setDrawRange(0, count);
}

test('pooled spray particles draw exactly what fresh ones did', () => {
  const fast = particleWorld(5), slow = particleWorld(5), script = seeded(9);
  for (let frame = 0; frame < 900; frame++) {
    if (script() < .3) {
      const args = [script() * 9, script() * 3, script() * 9, Math.floor(script() * 0xffffff), Math.floor(script() * 90), .5 + script() * 8];
      fast.burst(...args);
      referenceBurst(slow, ...args);
    }
    const dt = frame % 97 === 0 ? 0 : 1 / 60 + script() * .02;
    fast.updateParticles(dt);
    referenceUpdate(slow, dt);
    assert.equal(fast.particleCloud.geometry.drawRange.count, slow.particleCloud.geometry.drawRange.count);
    assert.deepEqual(fast.particlePositions, slow.particlePositions);
    assert.deepEqual(fast.particleColors, slow.particleColors);
    assert.deepEqual(fast.particleSizes, slow.particleSizes);
  }
  assert.equal(new Set(fast.particles).size, fast.particles.length, 'no particle is live twice');
  assert.ok(fast.particles.every(particle => !fast.particlePool.includes(particle)), 'no live particle sits in the pool');
});

test('low scenery found on the grid is the same as testing every solid', () => {
  const random = seeded(31);
  for (const area of CAMPAIGN_AREAS) {
    const sim = new Simulation(area);
    const low = (sim.solids ?? []).filter(climbable);
    for (let i = 0; i < 4000; i++) {
      // Mostly near the scenery, where the answers are not 0.
      const solid = low.length && random() < .8 ? low[Math.floor(random() * low.length)] : null;
      const point = solid
        ? { x: solid.x + (random() * 2 - 1) * solid.r * 1.2, z: solid.z + (random() * 2 - 1) * solid.r * 1.2 }
        : { x: (random() * 2 - 1) * 120, z: (random() * 2 - 1) * 120 };
      assert.equal(sim.overLowScenery(point), low.length ? solidTopAt(low, point.x, point.z) : 0, `${area} at ${point.x}, ${point.z}`);
    }
    // Exactly on a footprint's edge, and points the grid does not cover.
    for (const solid of low.slice(0, 40)) {
      for (const point of [{ x: solid.x + solid.r, z: solid.z }, { x: solid.x, z: solid.z - solid.r }, { x: solid.x - solid.r, z: solid.z + solid.r }]) {
        assert.equal(sim.overLowScenery(point), solidTopAt(low, point.x, point.z));
      }
    }
    for (const point of [{ x: NaN, z: 0 }, { x: Infinity, z: 2 }, { x: -1e9, z: 1e9 }]) {
      assert.equal(sim.overLowScenery(point), low.length ? solidTopAt(low, point.x, point.z) : 0);
    }
    sim.ai?.dispose?.();
  }
});

test('a shot stand-in stops on the same scenery, worked out once per arena', () => {
  for (const area of [...CAMPAIGN_AREAS, 'heart', 'junction']) {
    const solids = suitSolids(area, arenaObstacles(area));
    const state = { area, nodes: [], enemies: [], player: { x: 0, y: 1.7, z: 0 } };
    const tracer = shotStandIn(state, []);
    assert.deepEqual(tracer.shotSolids, area === 'heart' ? solids.filter(climbable) : solids);
    assert.equal(shotStandIn(state, []).shotSolids, tracer.shotSolids);
    assert.deepEqual(Object.keys(tracer), ['enemies', 'nodes', 'valve', 'boss', 'tutorial', 'shotSolids']);
  }
});

test('decor of arenas outside the scene is left alone and culled as before once back', async () => {
  const { chunkInstances, cullDecor } = await import('../dist/decor-chunks.mjs');
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0, .036);
  const geometry = new THREE.IcosahedronGeometry(.3, 1), coarse = new THREE.IcosahedronGeometry(.3, 0);
  const random = seeded(4);
  const arena = () => {
    const root = new THREE.Group();
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 900);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < 900; i++) mesh.setMatrixAt(i, matrix.makeScale(.2 + random() * 3, 1, 1).setPosition(random() * 260 - 130, 0, random() * 260 - 130));
    root.add(mesh);
    return { root, group: chunkInstances(mesh, { lod: coarse }) };
  };
  const here = arena(), away = arena();
  scene.add(here.root);
  const camera = new THREE.PerspectiveCamera(70, 1.7, .1, 300);
  // The culling rule, applied to every patch it is handed.
  const expected = (patch, wasCoarse) => {
    const center = patch.boundingSphere.center.clone().applyMatrix4(patch.matrixWorld);
    const scale = patch.matrixWorld.getMaxScaleOnAxis();
    const near = center.distanceTo(camera.position) - patch.boundingSphere.radius * scale;
    const visible = near < Math.sqrt(-Math.log(.01)) / scene.fog.density;
    if (!visible) return { visible, coarse: wasCoarse };
    const px = patch.userData.lod.radius * scale * camera.projectionMatrix.elements[5] * 540 / Math.max(near, .01);
    return { visible, coarse: px < 10 ? true : px > 11 ? false : wasCoarse };
  };
  for (const patch of away.group.children) { patch.visible = true; patch.geometry = geometry; }
  for (let frame = 0; frame < 60; frame++) {
    camera.position.set(random() * 200 - 100, 1.7, random() * 200 - 100);
    camera.updateMatrixWorld();
    if (frame === 30) { here.root.removeFromParent(); scene.add(away.root); }
    scene.updateMatrixWorld();
    const [shown, hidden] = frame < 30 ? [here, away] : [away, here];
    const before = new Map(shown.group.children.map(patch => [patch, patch.geometry === coarse]));
    const frozen = hidden.group.children.map(patch => [patch.visible, patch.geometry]);
    cullDecor(camera, scene.fog);
    for (const patch of shown.group.children) {
      const want = expected(patch, before.get(patch));
      assert.equal(patch.visible, want.visible);
      assert.equal(patch.geometry === coarse, want.coarse);
    }
    assert.deepEqual(hidden.group.children.map(patch => [patch.visible, patch.geometry]), frozen, 'an arena out of the scene is not touched');
  }
});

// The motion tracker as it was, building each contact through scratch objects.
function referenceRadar(sim, { range = 30, reduceMotion = false } = {}) {
  const player = sim?.player;
  if (!player) return null;
  const yaw = player.yaw ?? 0;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  // The suit faces (-sin, -cos) in the arena; its right is (cos, -sin).
  const place = (x, z) => {
    const dx = x - player.x, dz = z - player.z;
    return { x: (dx * cos - dz * sin) / range, y: (-dx * sin - dz * cos) / range };
  };
  const contacts = [];
  const add = (kind, at, extra = {}, keepOnRim = false) => {
    const point = place(at.x, at.z);
    const distance = Math.hypot(point.x, point.y);
    if (distance > 1) {
      if (!keepOnRim) return;
      point.x /= distance; point.y /= distance;
      extra.rim = true;
    }
    contacts.push({ kind, ...point, ...extra });
  };

  for (const enemy of sim.enemies ?? []) {
    if (enemy.hidden || enemy.health <= 0 || enemy.segmentOf && !enemy.boss) continue;
    const height = (enemy.y ?? 0) - (player.y ?? 1.7);
    const level = height > 2.2 ? 'above' : height < -1.4 ? 'below' : null;
    if (enemy.boss) add('boss', enemy, { size: Math.min(2.4, (enemy.radius ?? 2) / 1.2), level }, true);
    else if (enemy.nest) add('nest', enemy);
    else add('enemy', enemy, { size: Math.max(.8, Math.min(1.5, (enemy.radius ?? 1) / .95)), level, ...(enemy.elite ? { elite: enemy.elite } : {}),
      ...(enemy.action === 'cling' ? { gripping: true } : {}) });
  }
  (sim.nodes ?? []).forEach((node, index) => {
    if (sim.airway || (sim.tutorial && index > 0)) return;
    add('node', node, { index, health: node.health, attacked: !!node.underAttack }, true);
  });
  for (const pickup of sim.pickups ?? []) add('cache', pickup);
  for (const mate of sim.players ?? []) {
    if (mate === player || mate.id === player.id || mate.linked === false || (mate.health <= 0 && !mate.downed)) continue;
    // A downed teammate stays on the tracker, and flashes while their call for help is fresh.
    add('ally', mate, mate.downed ? { downed: true, help: (mate.helpUntil ?? 0) > (sim.clock ?? 0) } : {}, true);
  }
  const turrets = sim.turrets ?? (sim.turret ? [sim.turret] : []);
  for (const turret of turrets) if (turret && !turret.carried) add('turret', turret, { own: (turret.ownerId ?? null) === (player.id ?? null) });
  const drones = sim.drones ?? (sim.drone ? [sim.drone] : []);
  for (const drone of drones) if (drone) add('drone', drone);

  return { range, contacts, time: reduceMotion ? null : sim.clock ?? 0 };
}

test('the motion tracker lists the same contacts, key for key', () => {
  const random = seeded(12);
  const pick = list => list[Math.floor(random() * list.length)];
  for (let round = 0; round < 300; round++) {
    const player = { id: 'me', x: random() * 40 - 20, y: 1.7, z: random() * 40 - 20, yaw: random() * 7 };
    const enemies = Array.from({ length: 30 }, (_, id) => ({
      id, x: random() * 100 - 50, y: random() * 6, z: random() * 100 - 50, health: random() < .1 ? 0 : 50,
      radius: random() < .2 ? undefined : random() * 3, hidden: random() < .05,
      boss: random() < .06 ? 'thrombus' : undefined, nest: random() < .08, segmentOf: random() < .05 ? 1 : undefined,
      elite: random() < .2 ? pick(['armoured', 'swift', 'splitting']) : undefined, action: random() < .1 ? 'cling' : 'idle',
    }));
    if (round % 7 === 0) enemies.push({ id: 99, x: NaN, y: 1, z: 0, health: 5 });
    const sim = { player, enemies, clock: round, nodes: [{ x: 3, z: -40, health: 40 }], pickups: [{ x: 1, z: 2 }] };
    assert.deepEqual(radarSnapshot(sim), referenceRadar(sim));
    assert.deepEqual(radarSnapshot(sim).contacts.map(Object.keys), referenceRadar(sim).contacts.map(Object.keys));
  }
});
