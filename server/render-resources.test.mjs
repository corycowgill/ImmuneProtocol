import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../dist/vendor/three.module.js';
import { ExplosionFX } from '../dist/explosions.mjs';
import { World } from '../dist/world.mjs';

function effects() {
  // Canvas drawing is irrelevant to resource lifetime; no WebGL context is needed.
  const original = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
  }) }) };
  try { return new ExplosionFX(new THREE.Scene()); }
  finally { globalThis.document = original; }
}

test('repeated explosions and rocket trails keep bounded reusable GPU resources', () => {
  const fx = effects();
  const children = fx.scene.children.length;
  const capacities = [fx.spritePool.length, fx.ringPool.length, fx.rocketPool.length];
  const sprites = new Set(fx.spritePool);
  const geometry = new Set(fx.ringPool.map(item => item.ring.geometry));
  const start = new THREE.Vector3(0, 1, 0), end = new THREE.Vector3(0, 1, -10);
  for (let run = 0; run < 80; run++) {
    fx.launch(start, end, .2, false);
    fx.explode(0, 1, -5);
    for (let frame = 0; frame < 200; frame++) fx.update(1 / 60);
    assert.equal(fx.sprites.length + fx.rings.length + fx.rockets.length, 0);
    assert.deepEqual([fx.spritePool.length, fx.ringPool.length, fx.rocketPool.length], capacities);
    assert.equal(fx.scene.children.length, children);
    assert.ok(fx.spritePool.every(item => sprites.has(item)));
    assert.ok(fx.ringPool.every(item => geometry.has(item.ring.geometry)));
  }
});

test('saturation drops only decorative effects and clear returns every resource exactly once', () => {
  const fx = effects();
  const capacities = [fx.spritePool.length, fx.ringPool.length, fx.rocketPool.length];
  for (let i = 0; i < 50; i++) {
    fx.explode(i, 1, 0);
    fx.launch(new THREE.Vector3(), new THREE.Vector3(0, 0, -10), 1, false);
  }
  assert.equal(fx.spritePool.length, 0);
  assert.equal(fx.sprites.length, capacities[0]);
  fx.clear(); fx.clear();
  assert.deepEqual([fx.spritePool.length, fx.ringPool.length, fx.rocketPool.length], capacities);
  assert.equal(new Set(fx.spritePool).size, capacities[0]);
  assert.equal(fx.batch.mesh.visible, false);
  assert.equal(fx.batch.mesh.geometry.instanceCount, 0);
  assert.ok(fx.lights.every(light => light.intensity === 0 && light.userData.remaining === 0));
  const sprite = fx.sprite(fx.smoke, { x: 0, y: 0, z: 0 }, { size: 1, life: 1, delay: .5, vx: 3, fuel: 1 });
  fx.clear();
  assert.equal(fx.sprite(fx.glow, { x: 1, y: 2, z: 3 }, { size: 2, life: 1 }), sprite);
  const item = fx.sprites[0];
  assert.equal(item.delay, 0);
  assert.equal(item.vx, 0);
  assert.equal(item.heat, 0);
});

test('every soft sprite of a blast is drawn in one instanced call, farthest first', () => {
  const fx = effects(), camera = new THREE.PerspectiveCamera();
  camera.updateMatrixWorld();
  const { geometry } = fx.batch.mesh, place = geometry.attributes.place;
  for (const z of [-4, -12, -8]) fx.sprite(fx.smoke, { x: 0, y: 1, z }, { size: 1, life: 1 });
  fx.sprite(fx.smoke, { x: 0, y: 1, z: -6 }, { size: 1, life: 1, delay: .5 });
  fx.draw(camera);
  // The one still waiting its turn is not drawn.
  assert.equal(geometry.instanceCount, 3);
  assert.deepEqual([place.getZ(0), place.getZ(1), place.getZ(2)], [-12, -8, -4]);
  fx.clear();
  const meshes = fx.scene.children.filter(child => child.visible).length;
  fx.explode(0, 1, -9);
  fx.draw(camera);
  assert.ok(geometry.instanceCount > 10);
  // The batch and the ground ring.
  assert.equal(fx.scene.children.filter(child => child.visible).length, meshes + 2);
});

test('a blast lights the arena on the very frame it goes off, and burns in its own colour', () => {
  const fx = effects();
  fx.explode(0, 1, -5);
  const lit = fx.lights.filter(light => light.intensity > 0);
  assert.equal(lit.length, 1);
  assert.ok(lit[0].color.r > lit[0].color.g && lit[0].color.g > lit[0].color.b);
  fx.clear();
  fx.explode(0, 1, -5, 5, false, 'antibody');
  const jade = fx.lights.find(light => light.intensity > 0);
  assert.ok(jade.color.g > jade.color.r);
  assert.ok(fx.sprites.filter(item => item.fuel > 0).every(item => item.ember[1] > item.ember[0]));
});

test('reduced motion and low quality build a blast from fewer sprites', () => {
  const fx = effects();
  const count = (reduceMotion, low) => {
    fx.clear(); fx.low = low; fx.explode(0, 1, -5, 5, reduceMotion);
    return fx.sprites.length;
  };
  const full = count(false, false);
  assert.ok(count(true, false) < full * .5);
  assert.ok(count(false, true) < full * .5);
});

test('a rocket is out of sight until it has cleared the tube, and trails smoke by distance', () => {
  for (const frame of [1 / 30, 1 / 120]) {
    const fx = effects();
    fx.launch(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, -20), 1, false);
    const [{ model }] = fx.rockets;
    let puffs = 0;
    const { sprite } = fx;
    fx.sprite = (...args) => { if (args[0] === fx.smoke) puffs++; return sprite.apply(fx, args); };
    for (let t = 0; t < .9; t += frame) {
      fx.update(frame);
      assert.equal(model.visible, -model.position.z > 1.2);
    }
    // One for every .75 m past the first two, whatever the frame rate.
    assert.ok(Math.abs(puffs - 21) <= 2, String(puffs));
  }
});

test('reused pathogen rigs retain isolated membrane materials and reset combat state', () => {
  const source = new THREE.Group();
  const membrane = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), new THREE.MeshStandardMaterial({ emissive: 0x110000 }));
  membrane.name = 'attack-membrane'; source.add(membrane);
  const world = Object.assign(Object.create(World.prototype), {
    scene: new THREE.Scene(), enemyModels: new Map([['virus', source]]), enemyViews: new Map(), enemyPool: new Map(),
    shadowGeometry: new THREE.PlaneGeometry(2, 2), shadowMaterial: new THREE.MeshBasicMaterial(), random: () => .5, clock: 0,
  });
  const enemy = id => ({ id, type: 'virus', x: 0, y: 1, z: -4, heading: 0, radius: 1 });
  world.updateEnemies([enemy(1), enemy(2)], 0, true);
  const first = world.enemyViews.get(1), second = world.enemyViews.get(2);
  assert.notEqual(first.attackMembrane, second.attackMembrane);
  assert.notEqual(first.attackMembrane, membrane.material);
  first.hit = 1; first.strike = .2;
  world.updateEnemies([enemy(2)], 0, true);
  assert.equal(first.model.visible, false);
  world.updateEnemies([enemy(3), enemy(2)], 0, true);
  assert.equal(world.enemyViews.get(3), first);
  assert.equal(first.hit, 0); assert.equal(first.strike, 0);
  assert.equal(first.model.visible, true);
  assert.equal(world.scene.children.length, 4);
});

test('camera turns restore culled cells with their original colours', () => {
  const cells = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2);
  cells.setColorAt(0, new THREE.Color(0xff0000));
  cells.setColorAt(1, new THREE.Color(0x00ff00));
  const cellPath = [10, -10].map(z => ({ x: 0, y: 0, z, phase: 0, spin: 0, radius: .5 }));
  const world = Object.assign(Object.create(World.prototype), {
    atmosphere: { cells, cellPath, motes: new THREE.Object3D(), clouds: [] },
    camera: new THREE.PerspectiveCamera(), cellBudget: 2, clock: 0,
    cellFrustum: new THREE.Frustum(), cellProjection: new THREE.Matrix4(),
    cellBounds: new THREE.Sphere(), cellColors: cells.instanceColor.clone(),
    tempPosition: new THREE.Vector3(), transform: new THREE.Object3D(),
  });
  for (const [yaw, hex] of [[0, 0x00ff00], [Math.PI, 0xff0000], [0, 0x00ff00]]) {
    world.camera.rotation.y = yaw;
    world.camera.updateMatrixWorld();
    world.updateAtmosphere(.01);
    assert.equal(cells.count, 1);
    const color = new THREE.Color();
    cells.getColorAt(0, color);
    assert.equal(color.getHex(), hex);
  }
});

test('direct rendering skips depth clear and weapon draw while spectating', () => {
  const scene = new THREE.Scene(), weaponScene = new THREE.Scene(), calls = [];
  const renderer = {
    autoClear: true, setRenderTarget() {}, render(target) { calls.push(target); }, clearDepth() { calls.push('clear'); },
  };
  const world = { scene, weaponScene, renderer };
  weaponScene.visible = false;
  World.prototype.renderDirect.call(world);
  assert.deepEqual(calls, [scene]);
  calls.length = 0;
  weaponScene.visible = true;
  World.prototype.renderDirect.call(world);
  assert.deepEqual(calls, [scene, 'clear', weaponScene]);
  assert.equal(renderer.autoClear, true);
});

test('a blast in the face is thinner and shorter than one across the room, and calmer with reduced motion', () => {
  const blast = (away, reduce = false) => {
    const fx = effects();
    fx.update(0, { position: new THREE.Vector3(0, 1.7, 0), rotation: { z: 0 } });
    fx.explode(0, 1, -away, 5, reduce);
    const fire = fx.sprites.filter(item => item.fuel && !item.delay), smoke = fx.sprites.filter(item => item.fuel && item.delay);
    const mean = (list, key) => list.reduce((sum, item) => sum + item[key], 0) / list.length;
    return { fire: mean(fire, 'opacity'), smoke: mean(smoke, 'opacity'), life: mean(smoke, 'life'), count: fx.sprites.length, shake: fx.shake,
      light: Math.max(...fx.lights.map(light => light.intensity)), bright: Math.max(...fx.sprites.map(item => item.r)), fx };
  };
  const near = blast(1.5), far = blast(14), calm = blast(14, true);
  assert.ok(near.fire < far.fire * .7 && near.smoke < far.smoke * .4 && near.life < far.life * .7);
  assert.ok(near.shake > far.shake, 'but it is felt more');
  assert.ok(calm.light < far.light * .5 && calm.bright < far.bright * .5 && calm.count < far.count && calm.shake === 0);
  // The gun in hand is lit by the blast nearest it, and by none once they have burnt out.
  const { fx } = far, eye = new THREE.Vector3(0, 1.7, 0), first = fx.brightest(eye);
  fx.explode(2, 1, -4);
  assert.ok(fx.brightest(eye).level > first.level * 3);
  assert.equal(fx.brightest(eye).light.position.x, 2);
  for (let i = 0; i < 60; i++) fx.update(1 / 60);
  assert.equal(fx.brightest(eye), null);
});

test('a salvo whose machine lost its shield comes apart in the air, every missile of it, and nobody else\'s', () => {
  const fx = effects(), at = (x, z) => new THREE.Vector3(x, 6, z), end = (x, z) => new THREE.Vector3(x, 0, z);
  const pools = [fx.spritePool.length, fx.rocketPool.length];
  for (let i = 0; i < 5; i++) fx.launch(at(i, 0), end(i * 3, 20), 1.5, false, 7);
  fx.launch(at(9, 0), end(9, 20), 1.5, false);
  for (let i = 0; i < 30; i++) fx.update(1 / 60);
  fx.shake = 0;
  const lost = fx.breakUp(7);
  assert.equal(lost.length, 5, 'one pop for each missile');
  for (const { y, z } of lost) assert.ok(y > 1 && z > 2 && z < 18, 'out in the air, where it was');
  assert.equal(fx.rockets.length, 1, 'the suit\'s own rocket flies on');
  assert.equal(fx.shake, 0, 'it is no blast');
  assert.ok(fx.lights.every(light => light.userData.remaining <= 0));
  assert.deepEqual(fx.breakUp(7), []);
  for (let i = 0; i < 300; i++) fx.update(1 / 60);
  assert.deepEqual([fx.spritePool.length, fx.rocketPool.length], pools, 'and everything goes back to its pool');
});
