import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { BossFX } from '../dist/boss-fx.mjs';
import { entrancePose, noteBossEvent, poseBoss } from '../dist/boss-motion.mjs';
import { ROOF_GLSL, roofHeight, roofScale } from '../dist/landmarks.mjs';
import { BOSS_FLOATS, ENTRANCE, LEVEL_BOSSES } from '../dist/level-bosses.mjs';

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

test('the bosses whose limbs would turn inside out never coil that far', () => {
  const warned = design => boss({ boss: design, warning: 'CRUSH', telegraph: { kind: 'crush', x: 0, z: 0, radius: 5, duration: 1, remaining: .1 } });
  const coil = design => {
    const world = fakeWorld(), view = bossView(), enemy = warned(design);
    for (let i = 0; i < 60; i++) { world.clock += 1 / 60; poseBoss(world, enemy, view, 1 / 60, false); }
    return view;
  };
  const whole = coil('leech');
  assert.ok(whole.clench > .9);
  for (const design of ['macrophage', 'colossus', 'thrombus']) {
    const view = coil(design);
    assert.ok(view.clench <= .3 && view.clench > .25, design);
    assert.ok(view.model.rotation.x < whole.model.rotation.x, `${design} rears back further instead`);
  }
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

test('a boss is drawn swinging round to a new heading, and is on it well before a wind-up ends', () => {
  const world = fakeWorld(), view = bossView(), enemy = boss({ boss: 'thrombus' });
  const frame = () => { world.clock += 1 / 60; poseBoss(world, enemy, view, 1 / 60, false); return view.model.rotation.y; };
  const off = yaw => Math.abs(Math.atan2(Math.sin(yaw - enemy.heading), Math.cos(yaw - enemy.heading)));
  assert.equal(frame(), 0, 'it starts on its heading');
  // The simulation turns it right round in a step, and onto its next charge again before it is there.
  for (const heading of [Math.PI * .98, -2, 6]) {
    enemy.heading = heading;
    let last = view.model.rotation.y;
    for (let i = 0; i < 55; i++) {
      const yaw = frame();
      assert.ok(Math.abs(yaw - last) < .13, `turned ${((yaw - last) * 57.3).toFixed(0)} degrees in a frame`);
      last = yaw;
    }
    assert.ok(off(last) < .05, `${(off(last) * 57.3).toFixed(0)} degrees off after .9 s`);
  }
  // Under the floor it turns unseen.
  enemy.hidden = true; frame(); enemy.heading += 2; frame(); enemy.hidden = false;
  assert.ok(off(frame()) < .01);
});

test('a blow swings a boss through the frames between, at any hour of a mission', () => {
  const world = fakeWorld(), view = bossView(), enemy = boss({ boss: 'thrombus' });
  const tell = { kind: 'slam', x: 0, z: 0, radius: 9, duration: 1.2, remaining: 1.2 };
  world.clock = 600;
  let last = null, turned = 0, sized = 0, lit = 0, flips = 0, rose = 0;
  for (let i = 0; i < 240; i++) {
    const left = 1.2 - i / 60;
    enemy.telegraph = left > 0 ? tell : null;
    tell.remaining = left;
    enemy.warning = enemy.telegraph ? 'SLAM' : '';
    world.clock += 1 / 60;
    poseBoss(world, enemy, view, 1 / 60, false);
    const { rotation, scale } = view.model, glow = view.attackMembrane.emissiveIntensity;
    if (last) {
      turned = Math.max(turned, Math.abs(rotation.x - last.x));
      sized = Math.max(sized, Math.abs(scale.y - last.y) / enemy.scale);
      if (left > 0) { const rise = Math.sign(glow - last.glow); flips += rise !== rose; rose = rise; lit = Math.max(lit, Math.abs(glow - last.glow)); }
    }
    last = { x: rotation.x, y: scale.y, glow };
  }
  assert.ok(turned > .1 && turned < .21, `pitched ${turned.toFixed(2)} in a frame`);
  assert.ok(sized < .13, `squashed ${sized.toFixed(2)} in a frame`);
  // A pulse that quickens, not a strobe.
  assert.ok(flips < 16 && lit < .5, `the glow turned ${flips} times, ${lit.toFixed(2)} in a frame`);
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

test('a boss rises out of nothing: never drawn whole first', () => {
  const world = fakeWorld(), view = bossView(), enemy = boss(), sizes = [];
  // The view is posed before the event reaches it, in the same frame.
  for (let i = 0; i < 60; i++) {
    poseBoss(world, enemy, view, 1 / 60, false);
    if (!i) noteBossEvent(view, { type: 'levelBoss', stage: 'arrive', boss: 'colossus' });
    sizes.push(view.model.scale.y / enemy.scale);
  }
  assert.ok(sizes[0] < .01 && sizes[1] < .15, `it began at ${sizes[0].toFixed(2)}, ${sizes[1].toFixed(2)}`);
  for (let i = 1; i < 16; i++) assert.ok(sizes[i] > sizes[i - 1], `it shrank at frame ${i}`);
  assert.ok(Math.abs(sizes.at(-1) - 1) < .1);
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

test('the Mega Nano Bot never sways its pylons or brain off the spheres the simulation shoots at', async () => {
  const { poseNanobot, noteNanobotEvent } = await import('../dist/boss-motion.mjs');
  const { NANOBOT, NANOBOT_LAYOUT, NANOBOT_RULES, nanobotPoint } = await import('../dist/nanobot-boss.mjs');
  const drawn = new THREE.Vector3();
  let worst = 0;
  for (const kind of ['salvo', 'sweep', 'emp']) for (const act of ['salvo', 'emp', 'shield-down', 'phase', 'shield-up', 'drones']) {
    const world = fakeWorld(), view = bossView();
    const bot = boss({ boss: 'nanobot', y: NANOBOT.y, scale: NANOBOT.scale, telegraph: { kind, x: 0, z: 0, radius: 18, duration: 1.4, remaining: 1.4 } });
    noteNanobotEvent(view, { type: 'levelBoss', boss: 'nanobot', stage: 'ability', ability: act });
    for (let i = 0; i < 90; i++) {
      world.clock += 1 / 60; bot.heading += .02; bot.x += .1;
      bot.telegraph.remaining = Math.max(.01, bot.telegraph.remaining - 1 / 60);
      view.knock = new THREE.Vector3(.2, 0, .2);
      poseNanobot(world, bot, view, 1 / 60, false);
      view.model.updateMatrixWorld();
      for (const part of [...NANOBOT_LAYOUT.pylons, NANOBOT_LAYOUT.brain]) {
        const shot = nanobotPoint(bot, part.x, part.y, part.z);
        worst = Math.max(worst, view.model.localToWorld(drawn.set(part.x, part.y, part.z)).distanceTo(shot));
      }
    }
  }
  assert.ok(worst < NANOBOT_RULES.pylonRadius * .75, `drawn ${worst.toFixed(2)} m from where it is hit`);
});

test('a warning lies on what stands on the floor, and is left out where it would hang down a side', () => {
  const world = fakeWorld();
  const asked = [];
  // A shelf two metres high beyond x = 3.
  world.groundUnder = (x, z, y) => { asked.push(y); return x > 3 ? 2 : 0; };
  const fx = new BossFX(world);
  const slam = boss({ telegraph: { kind: 'slam', x: 0, z: 0, radius: 9, duration: 1, remaining: .5 } });
  fx.update({ enemies: [slam] }, 1 / 30, false);
  const zone = fx.zones.find(item => item.tell === slam.telegraph), at = zone.disc.geometry.attributes.position;
  let raised = 0, low = 0;
  for (let i = 0; i < at.count; i++) if (at.getX(i) > 3.01) { raised++; assert.ok(at.getY(i) > 2 && at.getY(i) < 2.2); } else if (at.getX(i) < 2.9) { low++; assert.ok(at.getY(i) < .5); }
  assert.ok(raised > 100 && low > 100);
  assert.ok(Math.max(...asked) < 1.2, 'only what rests on the floor lifts it, not what hangs over it');
  assert.match(zone.disc.material.fragmentShader, /dFdx\(vPlace\)/);
  // A lane and its shockwave climb it too.
  const charge = boss({ id: 2, telegraph: { kind: 'charge', x: 0, z: 0, radius: 3, duration: 1, remaining: .5, toX: 20, toZ: 0, length: 20 } });
  fx.update({ enemies: [charge] }, 1 / 30, false);
  const lane = fx.zones.find(item => item.tell === charge.telegraph).lane.geometry;
  // It is laid again only while it is still being aimed: that is hundreds of questions about the ground.
  const before = asked.length;
  fx.update({ enemies: [charge] }, 1 / 30, false);
  assert.equal(asked.length, before);
  charge.telegraph.toZ = 4;
  fx.update({ enemies: [charge] }, 1 / 30, false);
  assert.ok(asked.length > before);
  lane.computeBoundingBox();
  assert.ok(lane.boundingBox.max.y > 2 && lane.boundingBox.min.y < .5);
});

test('a boss open to fire pours heat from its clefts, and a sealed one does not', () => {
  const heat = extra => {
    const world = fakeWorld(), view = bossView();
    view.attackMembrane.coreHeat = { value: new THREE.Color(0, 0, 0) };
    view.attackMembrane.attackHeat = { value: new THREE.Color(0, 0, 0) };
    view.attackMembrane.color = new THREE.Color(1, 1, 1); view.membraneColor = new THREE.Color(1, 1, 1);
    for (let i = 0; i < 60; i++) { world.clock += 1 / 60; poseBoss(world, boss(extra), view, 1 / 60, true); }
    return { core: view.attackMembrane.coreHeat.value.r, rim: view.attackMembrane.attackHeat.value.r, skin: view.attackMembrane.color.r };
  };
  const sealed = heat({ boss: 'thrombus', damageScale: .4 }), open = heat({ boss: 'thrombus', damageScale: 1.7, state: 'stunned' });
  assert.ok(open.core > sealed.core * 4, `${open.core} against ${sealed.core}`);
  assert.ok(open.rim > .2 && open.skin < .7, 'its edge beats gold over a dulled skin');
  assert.deepEqual([sealed.rim, sealed.skin], [0, 1]);
  assert.equal(heat({ damageScale: 1 }).core, 0, 'the rest stay dark until they open');
});

test("the Mega Nano Bot's brain outshines its shielded self while it is exposed", async () => {
  const { dressNanobot } = await import('../dist/nanobot-view.mjs');
  const { NANOBOT } = await import('../dist/nanobot-boss.mjs');
  const world = { scene: new THREE.Scene(), clock: 0 }, view = bossView();
  const brain = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ emissive: 0xff66aa }));
  brain.name = 'nanobot-brain';
  view.model.add(brain);
  const bot = boss({ boss: 'nanobot', y: NANOBOT.y, scale: NANOBOT.scale, state: 'hover', shielded: true });
  const glow = shielded => {
    bot.shielded = shielded;
    for (let i = 0; i < 90; i++) { world.clock += 1 / 60; dressNanobot(world, bot, view, 1 / 60, true, []); }
    return brain.material.emissiveIntensity;
  };
  const sealed = glow(true), open = glow(false);
  assert.ok(open > sealed * 3, `${open} against ${sealed}`);
  assert.ok(Math.abs(glow(true) - sealed) < .05, 'and it dims again as the shield comes back');
});

test('every boss comes through the floor or the roof out of sight first, and is at rest when it may fight', () => {
  for (const { id, scale, radius } of Object.values(LEVEL_BOSSES)) {
    if (id === 'nanobot') continue;
    const flies = BOSS_FLOATS.includes(id);
    for (const reduced of [false, true]) {
      const world = fakeWorld(), view = bossView(), enemy = boss({ boss: id, scale, radius, y: 2, arrival: ENTRANCE.breach }), rest = bossView();
      let last = null;
      for (let t = ENTRANCE.breach; t < ENTRANCE.length; t += 1 / 60) {
        enemy.arrival = t;
        poseBoss(world, enemy, view, 1 / 60, reduced);
        const { position, scale: size, rotation } = view.model;
        if (last === null && !flies) assert.ok(size.y / scale < .5 || position.y < -.5, `${id} is not simply there: ${(size.y / scale).toFixed(2)} of its size at ${position.y.toFixed(1)} m`);
        if (last !== null) assert.ok(Math.abs(size.y - last) / scale < .2, `${id} jumps in size at ${t.toFixed(2)} s`);
        if (reduced) assert.ok(Math.abs(rotation.x) < 1e-6 && Math.abs(rotation.z) < 1e-6 && Math.abs(size.x - scale) < scale * .08, `${id} only rises`);
        last = size.y;
      }
      const { down, pitch, roll, sx, sy, sz } = entrancePose(id, ENTRANCE.length, reduced);
      for (const [name, value, at] of [['down', down, 0], ['pitch', pitch, 0], ['roll', roll, 0], ['sx', sx, 1], ['sy', sy, 1], ['sz', sz, 1]]) {
        assert.ok(Math.abs(value - at) < .03, `${id} ends its entrance with ${name} ${value.toFixed(3)}`);
      }
      enemy.arrival = null;
      poseBoss(world, enemy, view, 1 / 60, reduced);
      poseBoss(world, enemy, rest, 1 / 60, reduced);
      assert.ok(Math.abs(view.model.position.y - rest.model.position.y) < .35 * scale, `${id} takes its place without a jump`);
    }
  }
});

test('the floor opens under a boss as one draw, stands clear of the rest of the arena and heals', () => {
  const world = Object.assign(fakeWorld(), { area: 'artery' }), fx = new BossFX(world), { breaches } = fx;
  const children = world.scene.children.length;
  fx.note({ type: 'levelBoss', boss: 'thrombus', stage: 'arrive', x: 4, y: 0, z: -9 }, false);
  assert.equal(breaches.holes.length, 1);
  let highest = 0;
  for (let t = 0; t < 9; t += 1 / 60) {
    breaches.update(1 / 60, false);
    if (breaches.mesh.visible) highest = Math.max(highest, breaches.mesh.instanceMatrix.array[5]);
  }
  assert.ok(highest > 1, 'it swells');
  assert.ok(!breaches.mesh.visible && !breaches.holes.length, 'and is gone with the hole shut');
  // A pack coming in at once never costs a boss its hole.
  for (let i = 0; i < 40; i++) breaches.open(i, 0, { radius: 1 });
  const small = breaches.holes.length;
  assert.ok(breaches.open(0, 9, { radius: 3 }) && breaches.holes.length === small + 1);
  breaches.reset();
  assert.equal(breaches.mesh.count, 0);
  assert.equal(world.scene.children.length, children);
});

test('a hole overhead follows the roof the arena draws', () => {
  // The shader's roof is the same formula written twice: run it, and hold it to the one the arena uses.
  const body = ROOF_GLSL.match(/\{([^]*)\}/)[1].replace('float edge', 'let edge').replace(/p \/ vec2\((\d+)\., (\d+)\.\)/, 'p.x / $1, p.y / $2').replace(/\b(min|cos)\(/g, 'Math.$1(').replace('length(', 'Math.hypot(');
  const drawn = new Function('p', 'scale', body);
  for (let x = -60; x <= 60; x += 7) for (let y = -90; y <= 90; y += 11) assert.ok(Math.abs(drawn({ x, y }, .85) - roofHeight(x, y, .85)) < 1e-9);
  for (const area of ['lungs', 'ear', 'brain', 'colon']) {
    const world = Object.assign(fakeWorld(), { area, room: { floor: { material: new THREE.MeshStandardMaterial() } } }), { breaches } = new BossFX(world);
    breaches.open(3, -8, { radius: 3, roof: true });
    assert.equal(breaches.roof.value, roofScale(area));
    // A hand's breadth under it, or the roof is drawn across the hole.
    const under = roofHeight(3, -8, roofScale(area)) - breaches.holes[0].y;
    assert.ok(under > 0 && under < .2, `${area}: ${under}`);
  }
});

test('the Mega Virus puts itself together core by core behind its first seal, then roars', async () => {
  const { ASSEMBLY, assembling, corePose } = await import('../dist/mega-virus.mjs');
  const first = { phase: 1, openings: 0, state: 'sealed', duration: 4.5, remaining: 4.5 };
  assert.equal(assembling(first), 0);
  assert.ok(ASSEMBLY.whole < first.duration - 1, 'whole well before it first opens');
  for (const id of ['left', 'right', 'center']) {
    assert.ok(corePose(id, 0).size < .1 && corePose(id, 0).back > 3);
    assert.ok(Math.abs(corePose(id, 4.4).size - 1) < .01 && corePose(id, 4.4).back === 0);
    for (let t = 0; t < 4; t += 1 / 60) assert.ok(corePose(id, t, true).size <= 1, 'plainly, with reduced motion');
  }
  // A suit that joins later, or the seal of any other cycle, finds it whole.
  for (const later of [{ openings: 1 }, { phase: 2 }, { state: 'warning' }]) {
    const { size, back } = corePose('center', assembling({ ...first, ...later }));
    assert.ok(size === 1 && back === 0);
  }
});
