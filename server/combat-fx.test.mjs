// The pooled combat effects: tracers and sparks, spent cases, barrel smoke, lightning and debris.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../dist/vendor/three.module.js';
import { CasingPool, MuzzleHeat, TracerPool, createMuzzleFlash } from '../dist/shot-fx.mjs';
import { AbilityFX } from '../dist/ability-fx.mjs';
import { DeathFX } from '../dist/death-fx.mjs';
import { World } from '../dist/world.mjs';
import { setTerrainArea } from '../dist/arena-scene.mjs';
import { arenaObstacles } from '../dist/simulation.mjs';
import { climbable, suitSolids } from '../dist/solids.mjs';

// What the textures are painted with does not matter here; no browser is needed.
const context = () => new Proxy({
  createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }),
}, { get: (target, key) => target[key] ?? (() => {}), set: () => true });
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: context }) };

const camera = new THREE.PerspectiveCamera();
camera.position.set(0, 1.7, 0);
camera.updateMatrixWorld();
const run = (step, seconds, dt = 1 / 60) => { for (let t = 0; t < seconds - 1e-9; t += dt) step(dt); };

test('a tracer is drawn at full strength on the frame it is fired, all of them in one draw', () => {
  const scene = new THREE.Scene(), pool = new TracerPool(scene, 8, 1, false, () => 0);
  assert.equal(scene.children.length, 1);
  const { geometry } = pool.batch.mesh;
  pool.add(new THREE.Vector3(0, 1.5, -1), new THREE.Vector3(0, 1.5, -21), 0xffffff, .09, .05, 9);
  // Even a slow frame shows the shot it fired.
  pool.update(.2, camera);
  assert.equal(geometry.drawRange.count, 6);
  const heads = Array.from(geometry.attributes.position.array.slice(0, 12)).filter((_, i) => i % 3 === 2);
  assert.ok(Math.min(...heads) < -7, 'the head is already well out of the barrel');
  pool.update(.2, camera);
  assert.equal(geometry.drawRange.count, 0);
  assert.equal(pool.batch.mesh.visible, false);
  // Past its size the pool reuses the oldest.
  for (let i = 0; i < 30; i++) pool.add(new THREE.Vector3(), new THREE.Vector3(0, 0, -9), 0xffffff, .09);
  pool.update(1 / 60, camera);
  assert.equal(pool.live.length, 8);
  pool.clear();
  assert.equal(pool.free.length, 8);
});

test('sparks arc, bounce off the floor and go out, returning to their pool', () => {
  const pool = new TracerPool(new THREE.Scene(), 1, 1, false, () => 0);
  const total = pool.sparkPool.length;
  pool.spark(0, 1, -4, 2, 0, 0, [1, .6, .2], 1.2);
  const [spark] = pool.sparks;
  let lowest = Infinity, bounced = false;
  run(dt => {
    pool.update(dt, camera);
    lowest = Math.min(lowest, spark.position.y);
    if (spark.velocity.y > .5) bounced = true;
  }, 1.1);
  assert.ok(lowest >= 0);
  assert.ok(bounced);
  assert.ok(spark.position.x > .5);
  run(dt => pool.update(dt, camera), .3);
  assert.equal(pool.sparkPool.length, total);
  for (let i = 0; i < total + 20; i++) pool.spark(0, 1, 0, 0, 0, 0, [1, 1, 1], 1);
  assert.equal(pool.sparks.length, total);
});

test('a spent case leaves when the action throws it, lands on what is under it, rests and is gone', () => {
  const scene = new THREE.Scene(), cases = new CasingPool(scene, (x, z, y) => (y > .5 ? .6 : 0));
  assert.equal(scene.children.length, 1);
  let thrown = 0;
  const port = (position, velocity) => { thrown++; position.set(0, 1.4, 0); velocity.set(.7, 2, -.6); };
  cases.eject('launcher', port);
  assert.equal(cases.used, 0, 'a rocket launcher has no case to throw');
  cases.eject('shotgun', port);
  cases.update(.1);
  assert.equal(thrown, 0, 'the pump has not been worked yet');
  run(dt => cases.update(dt), 2);
  assert.equal(thrown, 1);
  const [item] = cases.items;
  assert.ok(item.resting);
  assert.ok(Math.abs(item.position.y - .6 - item.thickness) < 1e-6, 'it lies on the raised ground it fell onto');
  // Lying down: its long axis is level.
  assert.ok(Math.abs(new THREE.Vector3(0, 1, 0).applyQuaternion(item.turn).y) < 1e-6);
  run(dt => cases.update(dt), 3.5);
  assert.equal(cases.mesh.visible, false);
  assert.equal(cases.used, 0);
  // Held fire never outgrows the pool, and a weapon put away before its case leaves throws none.
  for (let i = 0; i < 200; i++) cases.eject('carbine', () => false);
  cases.update(1 / 60);
  assert.ok(cases.mesh.count <= cases.items.length);
  assert.ok(cases.items.every(entry => entry.left === 0));
});

test('a barrel smokes after a long burst, not after a single shot, and thinly enough to see through', () => {
  const puffs = [], fx = { smoke: 2, sprite: (kind, at, options) => puffs.push(options) };
  const muzzle = new THREE.Vector3(), direction = new THREE.Vector3(0, 0, -1), heat = new MuzzleHeat();
  heat.shot(fx, 'carbine', muzzle, direction, 0, () => {});
  puffs.length = 0;
  run(dt => heat.update(dt, fx, () => muzzle, 0), 1);
  assert.equal(puffs.length, 0);
  for (let i = 0; i < 14; i++) { heat.shot(fx, 'carbine', muzzle, direction, 0, () => {}); heat.update(.1, fx, () => muzzle, 0); }
  puffs.length = 0;
  run(dt => heat.update(dt, fx, () => muzzle, 0), 4);
  assert.ok(puffs.length > 4);
  assert.ok(puffs.every(puff => puff.opacity <= .18));
  const [hip] = puffs;
  heat.reset();
  for (let i = 0; i < 14; i++) heat.shot(fx, 'carbine', muzzle, direction, 1, () => {});
  puffs.length = 0;
  run(dt => heat.update(dt, fx, () => muzzle, 1), 1);
  assert.ok(puffs[0].opacity < hip.opacity * .5, 'fainter still over the sights');
});

test('a streak flying away from the eye never shows a flat end wider than it looks long', () => {
  const pool = new TracerPool(new THREE.Scene(), 1, 1), { batch } = pool, p = batch.position;
  const eye = { position: new THREE.Vector3() }, point = i => new THREE.Vector3().fromBufferAttribute(p, i);
  const size = (a, b) => point(a).angleTo(point(b));
  // Nearly along the line of sight, then across it.
  for (const [x, slim] of [[.02, true], [8, false]]) {
    batch.begin(eye);
    batch.streak(new THREE.Vector3(x, 0, -1), new THREE.Vector3(0, 0, -4), .06, 1, 1, 1);
    const long = point(0).lerp(point(1), .5).angleTo(point(2).lerp(point(3), .5));
    assert.ok(size(2, 3) <= long * .85 && size(0, 1) <= long * .85);
    assert.equal(point(2).distanceTo(point(3)) < .1199, slim, 'the full width when seen from the side');
  }
});

test('the muzzle flash lies along the barrel, differs per weapon and dims after its first frame', () => {
  const flash = createMuzzleFlash(), [petals, front] = flash.children;
  const reach = weapon => {
    flash.userData.fire(() => .5, weapon);
    flash.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(petals);
    return { ahead: -box.min.z, across: Math.max(box.max.x - box.min.x, box.max.y - box.min.y) };
  };
  const rifle = reach('carbine'), sniper = reach('sniper'), shotgun = reach('shotgun'), pistol = reach('pistol');
  for (const { ahead, across } of [rifle, sniper, pistol]) assert.ok(ahead > across, 'a jet, not a disc');
  assert.ok(sniper.ahead > rifle.ahead * 1.6 && pistol.ahead < rifle.ahead);
  assert.ok(shotgun.across > rifle.across * 1.4);
  flash.userData.burn(1);
  const full = front.material.color.r;
  flash.userData.burn(.5);
  assert.ok(front.material.color.r < full * .5);
});

test('a stun charge strikes on the frame it goes off, in one draw, and falls quiet again', () => {
  const scene = new THREE.Scene(), sprites = [];
  let seed = 7;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const fx = new AbilityFX(scene, { glow: 0, flare: 1, sprite: (kind, at, options) => sprites.push(options) }, random);
  const { mesh } = fx.lightning.batch;
  const targets = Array.from({ length: 40 }, (_, i) => ({ x: i % 8 - 4, y: 1.5, z: -6 - i / 8 }));
  fx.note({ type: 'stun', x: 0, y: .6, z: -8, radius: 6, stunned: targets }, false);
  assert.ok(fx.light.intensity > 0 && sprites.length);
  fx.crackle({ enemies: [] }, camera, 1 / 60, false, null);
  const quads = mesh.geometry.drawRange.count / 6;
  assert.ok(quads > 300 && quads <= fx.lightning.batch.size, String(quads));
  assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite));
  // Reduced motion strikes far fewer, dimmer bolts.
  const calm = new AbilityFX(new THREE.Scene(), { sprite() {} }, random);
  calm.note({ type: 'stun', x: 0, y: .6, z: -8, radius: 6, stunned: [] }, true);
  calm.crackle({ enemies: [] }, camera, 1 / 60, true, null);
  assert.ok(calm.lightning.batch.count < quads * .3);
  run(dt => fx.crackle({ enemies: [] }, camera, dt, false, null), .6);
  assert.equal(mesh.visible, false);
});

test('a ring laid again starts at its own blast, not where the last one lay', () => {
  const fx = new AbilityFX(new THREE.Scene(), { sprite() {} });
  fx.ring(0, .06, 0, 0xffffff, 6, .5);
  fx.update({ projectiles: [], enemies: [] }, camera, .3, false, null);
  fx.reset();
  const { mesh } = fx.ring(20, .06, 9, 0xffffff, 6, .5), { position } = mesh.geometry.attributes;
  assert.equal(fx.rings.length, 1, 'the pooled ring is used again');
  for (let i = 0; i < position.count; i++) assert.ok(Math.hypot(position.getX(i) - 20, position.getZ(i) - 9) < 1);
});

test('a spent rod topples flat on the floor, never left standing on its end', () => {
  let seed = 3;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const deaths = new DeathFX({ scene: new THREE.Scene(), clock: 0, random, burst() {}, groundUnder: () => 1 });
  for (let i = 0; i < 30; i++) deaths.chunk({ x: i, y: 3, z: 0 }, 0x803020, { shape: ['rod', 'blob', 'shard'][i % 3], life: 60, stain: false });
  run(dt => deaths.updateChunks(dt), 5);
  const up = new THREE.Vector3();
  for (const { mesh, shape, size } of deaths.chunks) {
    up.set(0, 1, 0).applyQuaternion(mesh.quaternion);
    assert.ok(shape === 2 ? Math.abs(up.y) < .001 : up.y > .999, 'on its side');
    assert.ok(mesh.position.y > 1 && mesh.position.y < 1 + (shape === 2 ? size.x : size.y) * .5, 'on the floor, not over it');
  }
});

test('debris and puddles are one draw per shape, land on shelves and come back to their pools', () => {
  setTerrainArea('artery');
  const world = { scene: new THREE.Scene(), clock: 0, random: Math.random, burst() {}, groundUnder: (x, z, y = -Infinity) => (x > 1 && y > .9 ? 1 : 0) };
  const deaths = new DeathFX(world);
  const pools = [deaths.chunkPool.length, deaths.splatPool.length], before = world.scene.children.length;
  for (let i = 0; i < 30; i++) deaths.chunk({ x: 3, y: 2, z: 0 }, 0x803020, { shape: ['blob', 'shard', 'rod'][i % 3], speed: 0, up: 0, life: 1.5, stain: false });
  deaths.splat(3, 0, 0x803020, 1, { from: 2 });
  deaths.splat(-3, 0, 0x803020, 1, { from: 2 });
  deaths.updateChunks(1 / 60);
  deaths.updateSplats(1 / 60);
  assert.equal(world.scene.children.length, before, 'nothing joins the scene');
  assert.deepEqual(deaths.chunkMeshes.map(mesh => mesh.count), [10, 10, 10]);
  assert.equal(deaths.splatMesh.count, 2);
  assert.ok(Math.abs(deaths.splats[0].position.y - 1) < .1 && deaths.splats[1].position.y < .1);
  const [wide, lip] = [deaths.splat(6, 0, 0x803020, 3, { from: 2 }), deaths.splat(1.5, 0, 0x803020, 3, { from: 2 })];
  assert.equal(wide.size, 3);
  assert.ok(lip.size < 1.3, 'a puddle near the edge of a shelf does not hang out over it');
  run(dt => deaths.updateChunks(dt), 1);
  assert.ok(deaths.chunks.every(item => item.mesh.position.y >= 1), 'they lie on the shelf, not under it');
  run(dt => { deaths.updateChunks(dt); deaths.updateSplats(dt); }, 8);
  assert.deepEqual([deaths.chunkPool.length, deaths.splatPool.length], pools);
  assert.ok(deaths.chunkMeshes.every(mesh => !mesh.visible) && !deaths.splatMesh.visible);
});

test('what falls comes to rest on a clot, on a shelf and under an arch it passes beneath', () => {
  setTerrainArea('artery');
  const world = Object.assign(Object.create(World.prototype), { groundClock: 0, lowSolids: suitSolids('artery', arenaObstacles('artery')).filter(climbable) });
  const [x, z] = arenaObstacles('artery')[0];
  assert.ok(world.groundUnder(x, z, 5) > world.groundUnder(x, z) + .5, 'the top of the clot, not the floor inside it');
  const arch = world.lowSolids.find(solid => solid.c - solid.half > 2);
  assert.ok(arch, 'the artery has vessels overhead');
  assert.ok(world.groundUnder(arch.x, arch.z, 9) > world.groundUnder(arch.x, arch.z, 1) + 1.5);
});

// One pathogen shot dead, its body played out: `each` sees the model every frame.
function die(type, { eye = 40, each = () => {}, extra = {} } = {}) {
  let seed = 3;
  const sprites = [], random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const world = { scene: new THREE.Scene(), clock: 0, random, burst() {}, groundUnder: () => 0, releaseEnemyView() {}, camera: new THREE.PerspectiveCamera(),
    explosions: { glow: 'glow', flare: 'flare', sprite: (kind, at, options) => sprites.push({ kind, ...options }) } };
  world.camera.position.set(0, 1.7, eye);
  const deaths = new DeathFX(world), model = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshStandardMaterial());
  body.name = 'attack-membrane';
  model.add(body);
  model.position.set(0, 1.6, 0);
  model.rotation.order = 'YXZ';
  const view = { model, shadow: new THREE.Object3D(), type, enemy: { id: 7, type, radius: .9, x: 0, y: 1.6, z: 0 }, attackMembrane: body.material, ...extra };
  world.scene.add(model);
  deaths.note([{ type: 'kill', id: 7 }], { x: 0, y: 1.7, z: eye });
  assert.ok(deaths.claim(7, view));
  for (let i = 0; i < 300 && deaths.corpses.length; i++) {
    deaths.update(1 / 60, false);
    if (deaths.corpses.length) model.updateMatrixWorld(true), each(model, i);
  }
  return { sprites };
}

test('a body that melts ends as a low mound, whichever way up it lies', () => {
  for (const type of ['bacillus', 'guard', 'filovirus', 'amoeba']) {
    const box = new THREE.Box3(), size = new THREE.Vector3();
    die(type, { each: model => box.setFromObject(model, true) });
    box.getSize(size);
    assert.ok(size.y < .8 && size.y < .5 * Math.min(size.x, size.z), `${type}: ${size.toArray().map(n => n.toFixed(2)).join(' x ')} m`);
  }
});

test('a body that bursts hands over to a flash its own width, and is thrown clear of the eye as it swells', () => {
  let widest = 0;
  const { sprites } = die('virus', { each: model => { widest = Math.max(widest, model.scale.x * 2); } });
  const flash = sprites.find(sprite => sprite.kind === 'glow');
  assert.ok(flash.size > widest * .8 && flash.size < widest * 1.6, `${flash.size.toFixed(1)} m of light for ${widest.toFixed(1)} m of body`);
  die('virus', { eye: 1.5, each: model => {
    assert.ok(Math.hypot(model.position.x, model.position.z - 1.5) > model.scale.x, 'the eye is outside it');
  } });
});

test('an elite\'s halo goes out as its body melts', () => {
  const eliteHalo = { visible: true, material: { opacity: .6 } }, seen = [];
  die('amoeba', { extra: { eliteHalo }, each: () => seen.push(eliteHalo.material.opacity) });
  assert.ok(seen[0] > .5, 'not at a stroke');
  assert.ok(seen[45] < .03, 'and long before the body is gone');
});
