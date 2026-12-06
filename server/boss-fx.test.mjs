import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { BossFX } from '../dist/boss-fx.mjs';
import { noteBossEvent, poseBoss } from '../dist/boss-motion.mjs';

function fakeWorld() {
  const explosions = { shake: 0 };
  return {
    scene: new THREE.Scene(), random: Math.random, clock: 0, explosions,
    camera: new THREE.PerspectiveCamera(), bursts: 0, burst() { this.bursts++; },
  };
}

function bossView() {
  const membrane = new THREE.MeshStandardMaterial({ emissive: 0x220000 });
  return {
    model: new THREE.Group(), shadow: new THREE.Object3D(), hit: 0, clench: 0, phase: 0,
    attackMembrane: membrane, membraneGlow: membrane.emissive.clone(), membraneIntensity: 1,
  };
}

const boss = extra => ({ id: 1, boss: 'colossus', x: 0, y: 2.4, z: 0, scale: 4.2, heading: 0, radius: 3, state: 'advance', ...extra });

test('a boss warning is painted on the floor and lands as a shockwave when it runs out', () => {
  const world = fakeWorld();
  const fx = new BossFX(world);
  const enemy = boss({ state: 'slam', telegraph: { kind: 'slam', x: 0, z: 0, radius: 9, duration: 1.15, remaining: 1.15 } });
  const sim = { enemies: [enemy] };
  fx.update(sim, 1 / 30, false);
  const zone = fx.zones.find(item => item.tell === enemy.telegraph);
  assert.ok(zone, 'the warning has a zone');
  for (let t = 0; t < .3; t += 1 / 30) fx.update(sim, 1 / 30, false);
  assert.ok(zone.disc.visible && zone.uniforms.fade.value > .9, 'the zone shows');
  enemy.telegraph.remaining = .5;
  fx.update(sim, 1 / 30, false);
  assert.ok(Math.abs(zone.uniforms.fill.value - (1 - .5 / 1.15)) < 1e-6, 'it fills with the countdown');
  enemy.telegraph.remaining = .05;
  fx.update(sim, 1 / 30, false);
  enemy.telegraph = null;
  fx.update(sim, 1 / 30, false);
  assert.ok(fx.rings.some(ring => ring.mesh.visible), 'the blow sends a shockwave');
  assert.ok(world.explosions.shake > 0, 'and jolts the camera');
  assert.ok(world.bursts > 0, 'and throws debris');
  for (let t = 0; t < 2; t += 1 / 30) fx.update(sim, 1 / 30, false);
  assert.ok(!zone.disc.visible && fx.rings.every(ring => !ring.mesh.visible), 'and everything fades away');
});

test('a warning cut short fades without a blow', () => {
  const world = fakeWorld();
  const fx = new BossFX(world);
  const enemy = boss({ telegraph: { kind: 'crush', x: 0, z: 0, radius: 5, duration: .85, remaining: .6 } });
  fx.update({ enemies: [enemy] }, 1 / 30, false);
  enemy.telegraph = null;
  fx.update({ enemies: [enemy] }, 1 / 30, false);
  assert.ok(fx.rings.every(ring => !ring.mesh.visible));
  assert.equal(world.explosions.shake, 0);
});

test('a charge is painted as a lane toward its target', () => {
  const fx = new BossFX(fakeWorld());
  const enemy = boss({ boss: 'thrombus', state: 'aim', telegraph: { kind: 'charge', x: 0, z: 0, radius: 3.5, duration: 1.15, remaining: 1, toX: 0, toZ: 20, length: 30 } });
  fx.update({ enemies: [enemy] }, 1 / 30, false);
  const zone = fx.zones.find(item => item.tell === enemy.telegraph);
  assert.equal(zone.uniforms.shape.value, 1);
  assert.equal(zone.uniforms.laneLength.value, 30);
  zone.lane.geometry.computeBoundingBox();
  const box = zone.lane.geometry.boundingBox;
  assert.ok(box.max.z > 29 && box.min.z < 1 && box.max.x - box.min.x > 6.9, 'the lane runs its length, as wide as the boss');
});

test('the Mega Nano Bot keeps its own effects', () => {
  const fx = new BossFX(fakeWorld());
  fx.update({ enemies: [boss({ boss: 'nanobot', telegraph: { kind: 'slam', x: 0, z: 0, radius: 5, duration: 1, remaining: .5 } })] }, 1 / 30, false);
  assert.ok(fx.zones.every(zone => !zone.tell));
});

test('a boss rears back through its warning and slams forward as it lands', () => {
  const world = fakeWorld();
  const view = bossView();
  const enemy = boss({ warning: 'SLAM', telegraph: { kind: 'slam', x: 0, z: 0, radius: 9, duration: 1, remaining: .1 } });
  poseBoss(world, enemy, view, 1 / 30, false);
  assert.ok(view.model.rotation.x < -.1, 'reared back late in the warning');
  enemy.telegraph = null; enemy.warning = '';
  world.clock += 1 / 30;
  poseBoss(world, enemy, view, 1 / 30, false);
  assert.equal(view.bossMotion.act, 'smash');
  assert.ok(view.model.rotation.x > .1, 'thrown forward by the blow');
  assert.ok(view.model.scale.y < enemy.scale, 'and squashed');
});

test('hits flash a boss white and events drive its acts', () => {
  const world = fakeWorld();
  const view = bossView();
  const enemy = boss();
  poseBoss(world, enemy, view, 1 / 30, false);
  const rest = view.attackMembrane.emissiveIntensity;
  view.hit = 1;
  poseBoss(world, enemy, view, 1 / 60, false);
  assert.ok(view.attackMembrane.emissiveIntensity > rest + .5);
  assert.ok(view.attackMembrane.emissive.g > .4, 'flashed toward white');
  noteBossEvent(view, { type: 'levelBoss', stage: 'phase', boss: 'colossus' });
  assert.equal(view.bossMotion.act, 'phase');
  noteBossEvent(view, { type: 'levelBoss', stage: 'ability', ability: 'stunned', boss: 'colossus' });
  assert.equal(view.bossMotion.act, 'stunned');
  // Burrowed bosses are not drawn; surfacing throws them up out of the floor.
  poseBoss(world, { ...enemy, hidden: true }, view, 1 / 30, false);
  assert.equal(view.model.visible, false);
  poseBoss(world, enemy, view, 1 / 30, false);
  assert.equal(view.bossMotion.act, 'erupt');
  assert.ok(view.model.position.y < enemy.y, 'starting below the floor');
});

test('reduced motion keeps a boss still', () => {
  const world = fakeWorld();
  const view = bossView();
  const enemy = boss({ warning: 'SLAM', telegraph: { kind: 'slam', x: 0, z: 0, radius: 9, duration: 1, remaining: .2 } });
  poseBoss(world, enemy, view, 1 / 30, true);
  assert.equal(view.model.rotation.x, 0);
  assert.ok(Math.abs(view.model.scale.y - enemy.scale) < 1e-9);
});
