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

test('a warning goes with its boss when it dies or its mission is replaced', () => {
  const world = fakeWorld();
  const fx = new BossFX(world);
  const enemy = boss({ telegraph: { kind: 'slam', x: 0, z: 0, radius: 9, duration: 1.15, remaining: .04 } });
  for (let t = 0; t < .3; t += 1 / 30) fx.update({ enemies: [enemy] }, 1 / 30, false);
  const zone = fx.zones.find(item => item.tell === enemy.telegraph);
  assert.ok(zone.disc.visible);
  for (let t = 0; t < 2; t += 1 / 30) fx.update({ enemies: [] }, 1 / 30, false);
  assert.ok(!zone.disc.visible, 'its zone is gone from the floor');
  assert.equal(zone.tell, null);
  assert.ok(fx.rings.every(ring => !ring.mesh.visible), 'and the blow never lands');
});

test('the White Cell never coils far enough to turn its pseudopods inside out', () => {
  const world = fakeWorld(), view = bossView(), other = bossView();
  const warned = design => boss({ boss: design, warning: 'CRUSH', telegraph: { kind: 'crush', x: 0, z: 0, radius: 5, duration: 1, remaining: .1 } });
  const cell = warned('macrophage'), colossus = warned('colossus');
  for (let i = 0; i < 60; i++) { world.clock += 1 / 60; poseBoss(world, cell, view, 1 / 60, false); poseBoss(world, colossus, other, 1 / 60, false); }
  assert.ok(view.clench <= .3 && view.clench > .25);
  assert.ok(other.clench > .9);
  assert.ok(view.model.rotation.x < other.model.rotation.x, 'it rears back further instead');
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

test('the Mega Nano Bot paints its missile circles and laser fan, and its laser burns a trail', () => {
  const world = fakeWorld();
  const fx = new BossFX(world);
  const rings = [{ x: 10, z: 0, radius: 3 }, { x: -10, z: 5, radius: 3 }, { x: 0, z: 12, radius: 3 }];
  const bot = boss({ boss: 'nanobot', telegraph: { kind: 'salvo', x: 0, z: 0, radius: 3, rings, duration: 1, remaining: .5 } });
  fx.update({ enemies: [bot] }, 1 / 30, false);
  const discs = fx.zones.filter(zone => zone.tell === bot.telegraph);
  assert.equal(discs.length, 3, 'a circle per missile');
  bot.telegraph.remaining = .05;
  fx.update({ enemies: [bot] }, 1 / 30, false);
  bot.telegraph = { kind: 'sweep', x: 0, z: 0, radius: 44, from: -.6, to: .6, duration: 1.2, remaining: 1.2 };
  fx.update({ enemies: [bot] }, 1 / 30, false);
  assert.ok(fx.rings.filter(ring => ring.mesh.visible).length >= 3, 'the missiles land');
  const fan = fx.zones.find(zone => zone.tell === bot.telegraph);
  assert.equal(fan.uniforms.shape.value, 2);
  fan.fan.geometry.computeBoundingBox();
  assert.ok(fan.fan.geometry.boundingBox.max.z > 40, 'the fan reaches out to the laser length');
  bot.telegraph = null;
  bot.laser = { stage: 'fire', to: { x: 5, z: 20 } };
  const before = world.bursts;
  for (let t = 0; t < .3; t += 1 / 30) fx.update({ enemies: [bot] }, 1 / 30, false);
  assert.ok(world.bursts > before, 'the beam throws sparks where it burns');
  fx.note({ type: 'levelBoss', boss: 'nanobot', stage: 'ability', ability: 'emp', x: 0, z: 0, radius: 18 }, false);
  assert.ok(world.explosions.shake > 0, 'the EMP jolts the camera');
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

test('the Mega Nano Bot banks as it flies and winds up its attacks without squashing', async () => {
  const { poseNanobot, noteNanobotEvent } = await import('../dist/boss-motion.mjs');
  const world = fakeWorld();
  const view = bossView();
  const bot = boss({ boss: 'nanobot', vx: 8, vz: 0, telegraph: { kind: 'emp', x: 0, z: 0, radius: 18, duration: 1, remaining: .2 } });
  for (let i = 0; i < 20; i++) { world.clock += 1 / 30; bot.x += 8 / 30; poseNanobot(world, bot, view, 1 / 30, false); }
  assert.ok(Math.abs(view.model.rotation.z) > .02, 'banked into its turn');
  assert.ok(Math.abs(view.model.scale.y - bot.scale) < 1e-9, 'never squashed');
  noteNanobotEvent(view, { type: 'levelBoss', boss: 'nanobot', stage: 'ability', ability: 'shield-down' });
  assert.equal(view.bossMotion.act, 'shield-down');
  const still = bossView();
  poseNanobot(world, bot, still, 1 / 30, true);
  assert.equal(still.model.rotation.x, 0);
});

test('the Mega Virus flinches when hit and ruptures lobe by lobe as it dies', async () => {
  const { createMegaVirus } = await import('../dist/mega-virus.mjs');
  const calls = { burst: 0, explode: 0, shockwave: 0, jolt: 0 };
  const fx = Object.fromEntries(Object.keys(calls).map(key => [key, () => calls[key]++]));
  const { BRAIN_BOSS_LOBES } = await import('../dist/brain-boss.mjs');
  const virus = createMegaVirus(() => ({}), new THREE.Texture(), fx);
  const lobe = BRAIN_BOSS_LOBES[1];
  const state = { state: 'sealed', phase: 1, remaining: 3, duration: 3, openness: 0, weakPoint: lobe.weakPoint };
  for (let t = 0; t < .5; t += 1 / 60) virus.update(state, t, 1 / 60, false);
  virus.note({ type: 'boss', stage: 'hit', x: lobe.x, y: lobe.y, z: lobe.z });
  virus.update(state, .52, 1 / 60, false);
  state.state = 'defeated';
  virus.note({ type: 'boss', stage: 'defeated', x: 0, y: 6, z: 0 });
  for (let t = 0; t < 4; t += 1 / 30) virus.update(state, .52 + t, 1 / 30, false);
  assert.ok(calls.explode >= 3 && calls.shockwave >= 3, 'each lobe bursts in turn');
});
