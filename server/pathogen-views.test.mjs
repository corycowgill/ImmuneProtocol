// How the pathogens are drawn: strikes that stay with the body, facing, hits with weight, and
// wind-ups that build (dist/pathogen-views.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { World } from '../dist/world.mjs';
import { groundLevel } from '../dist/arena-scene.mjs';
import { addPathogenRim, createGuardCarapace } from '../dist/enemy-models.mjs';
import { STRIKE_TIME, aimGlint, attackHeat, blockShot, bodyShape, comingPose, skinPoint } from '../dist/pathogen-views.mjs';
import { ARRIVAL } from '../dist/simulation.mjs';

// The glyph over an elite is painted on a canvas; what it looks like does not matter here.
const paint = new Proxy({ createRadialGradient: () => ({ addColorStop() {} }) }, { get: (target, key) => target[key] ?? (() => {}), set: () => true });
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => paint }) };

const SPECIES = ['virus', 'bacillus', 'spore', 'phage', 'flagellate', 'splitter', 'blister', 'filovirus', 'amoeba', 'rogue', 'guard'];

function stage(types = SPECIES) {
  const models = new Map(types.map(type => {
    const model = new THREE.Group();
    const membrane = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), addPathogenRim(new THREE.MeshStandardMaterial({ emissive: 0x110000 })));
    membrane.name = 'attack-membrane';
    model.add(membrane);
    if (type === 'guard') { const plates = new THREE.Group(); plates.name = 'guard-carapace'; model.add(plates); }
    return [type, model];
  }));
  // Well off, so nothing is drawn clear of the eye (keepArmsLength) unless a test means it to be.
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 1, 80);
  return Object.assign(Object.create(World.prototype), {
    scene: new THREE.Scene(), camera, enemyModels: models, enemyViews: new Map(), enemyPool: new Map(),
    shadowGeometry: new THREE.PlaneGeometry(2, 2), shadowMaterial: new THREE.MeshBasicMaterial(), random: () => .5, clock: 0,
  });
}
let ids = 0;
const enemy = (type, extra) => ({ id: ++ids, type, x: 0, y: 1, z: 0, heading: 0, radius: 1, maxHealth: 60, action: 'idle', actionProgress: 0, ...extra });
const step = (world, list, dt = 1 / 60, reduced = false) => { world.clock += dt; world.updateEnemies(list, dt, reduced); };
const strayed = (world, body) => {
  const { position } = world.enemyViews.get(body.id).model;
  return Math.hypot(position.x - body.x, position.z - body.z);
};

test('a body striking tissue stays where it is, however far off the tissue', () => {
  const world = stage();
  const bodies = SPECIES.map((type, i) => enemy(type, { x: i * 4, node: { x: 0, y: 1, z: 45 } }));
  step(world, bodies);
  for (const body of bodies) world.enemyViews.get(body.id).strike = STRIKE_TIME;
  let furthest = 0;
  for (let i = 0; i < 20; i++) {
    step(world, bodies);
    for (const body of bodies) {
      const off = strayed(world, body);
      assert.ok(off < .5, `${body.type} is ${off.toFixed(2)} m from its body`);
      furthest = Math.max(furthest, off);
    }
  }
  assert.ok(furthest > .2, 'the thrust still shows');
  for (const body of bodies) assert.ok(strayed(world, body) < .01, `${body.type} is back in place`);
});

test('a blocked shot shoves the Shellback back from the shooter, a little, and it recovers', () => {
  const world = stage(['guard']), guard = enemy('guard', { maxHealth: 160, node: { x: 0, y: 1, z: 45 } });
  step(world, [guard]);
  const view = world.enemyViews.get(guard.id);
  let furthest = 0;
  // Sustained fire from +Z: each hit lands on the plates facing it.
  for (let i = 0; i < 90; i++) {
    if (i < 60 && i % 5 === 0) blockShot(view, { x: 0, y: 1, z: 1 });
    step(world, [guard]);
    assert.ok(view.model.position.z < .06, 'never toward the shooter, but for the sway of settling');
    furthest = Math.max(furthest, strayed(world, guard));
  }
  assert.ok(furthest > .05 && furthest < .3, `rocked ${furthest.toFixed(2)} m`);
  assert.ok(strayed(world, guard) < .02, 'and back');
});

test('a body turns to where it is going, at a rate it could turn, instead of spinning', () => {
  const world = stage(['phage']), body = enemy('phage');
  step(world, [body]);
  const view = world.enemyViews.get(body.id);
  let last = view.model.rotation.y;
  for (let i = 0; i < 90; i++) {
    body.x += 3 / 60;
    step(world, [body]);
    assert.ok(Math.abs(view.model.rotation.y - last) < .1, 'no jump');
    last = view.model.rotation.y;
  }
  assert.ok(Math.abs(view.facing - Math.PI / 2) < .1, 'facing its travel');
  for (let i = 0; i < 300; i++) step(world, [body]);
  assert.ok(Math.abs(view.facing) < .1, 'and its heading at rest');
  // Stunned it holds its pose.
  body.x += .1; body.stunRemaining = 1; step(world, [body]);
  const held = view.facing;
  body.heading = 2; step(world, [body]);
  assert.ok(Math.abs(view.facing - held) < .02);
});

test('a hit drives a body back and tips it away from the shot, heavy bodies less', () => {
  const world = stage(['virus']), light = enemy('virus'), heavy = enemy('virus', { x: 6, maxHealth: 320 });
  step(world, [light, heavy]);
  for (const body of [light, heavy]) world.enemyViews.get(body.id).knock = new THREE.Vector3(0, 0, -.12);
  const back = [0, 0], tip = [0, 0];
  for (let i = 0; i < 60; i++) {
    step(world, [light, heavy]);
    [light, heavy].forEach((body, k) => {
      const { model } = world.enemyViews.get(body.id);
      back[k] = Math.min(back[k], model.position.z); tip[k] = Math.min(tip[k], model.rotation.x);
    });
  }
  assert.ok(back[0] < -.08 && back[0] > -.5, `driven ${back[0]}`);
  assert.ok(tip[0] < -.08, 'its top is thrown back');
  assert.ok(back[1] > back[0] * .7);
  assert.ok(strayed(world, light) < .02, 'and it settles where it is');
});

test('a wind-up builds to the strike, draws back from the target, and lets go of its light after', () => {
  let last = -1;
  for (let k = 0; k <= 1; k += .05) {
    const heat = attackHeat('virus-windup', k, true);
    assert.ok(heat >= last, 'a steady ramp under reduced motion');
    last = heat;
  }
  assert.ok(last > 2.5 && attackHeat('virus-windup', .5) < 1);
  let dips = 0;
  for (let k = .6, before = attackHeat('virus-windup', .59); k <= 1; k += .01) {
    const heat = attackHeat('virus-windup', k);
    if (heat < before) dips++;
    before = heat;
  }
  assert.ok(dips > 3, 'one beat, dark then bright, just before the strike');

  const world = stage(['virus']);
  world.camera.position.set(0, 1, 20);
  const body = enemy('virus');
  step(world, [body]);
  body.action = 'virus-windup';
  for (let i = 0; i <= 28; i++) { body.actionProgress = i / 30; step(world, [body]); }
  const view = world.enemyViews.get(body.id);
  assert.ok(view.model.position.z < -.15, 'drawn back from its target');
  assert.ok(view.model.rotation.x < -.25, 'and reared up');
  assert.ok(view.attackMembrane.attackHeat.value.r > .8, 'its outline burns');
  assert.ok(view.tell.visible && view.tell.material.opacity > .3, 'and a glow stands behind it');
  assert.ok(view.tell.position.z < view.model.position.z, 'behind, seen from the camera');
  const { tell } = view, children = world.scene.children.length;
  step(world, []);
  assert.equal(tell.visible, false);
  step(world, [enemy('virus')]);
  assert.equal(world.scene.children.length, children, 'one glow per body, reused with it');
  assert.equal(tell.visible, false);
});

test('a soldier\'s sight glints as its burst comes due, and only then', () => {
  const soldier = { state: 'strafe', targetId: 'a', burst: 0, rest: 0, aimTime: 0 };
  assert.equal(aimGlint(soldier), 0);
  assert.ok(aimGlint({ ...soldier, aimTime: .2 }) < aimGlint({ ...soldier, aimTime: .35 }));
  assert.equal(aimGlint({ ...soldier, aimTime: 2 }), 1);
  assert.ok(aimGlint({ ...soldier, aimTime: 2, rest: .3 }) < .2, 'resting between bursts it dims');
  for (const other of [{ burst: 3 }, { rest: .8 }, { state: 'reload' }, { state: 'cover' }, { targetId: null }]) assert.equal(aimGlint({ ...soldier, aimTime: 2, ...other }), 0);
});

test('the Shellback\'s plates cover the front that turns shots, and no more', () => {
  const shield = createGuardCarapace(() => ({})), [plates] = shield.children;
  assert.equal(shield.name, 'guard-carapace');
  assert.equal(shield.children.length, 1, 'one mesh, one draw');
  const { position } = plates.geometry.attributes, point = new THREE.Vector3();
  let widest = 0, across = 0;
  for (let i = 0; i < position.count; i++) {
    const away = point.fromBufferAttribute(position, i).angleTo(new THREE.Vector3(0, 0, 1));
    widest = Math.max(widest, away);
    if (Math.abs(point.y) < .1) across = Math.max(across, away);
  }
  // guardFaces (simulation.mjs) turns shots from within acos(.55) of its heading, on the level.
  assert.ok(Math.abs(across - Math.acos(.55)) < .16, `on the level it reaches ${(across * 57.3).toFixed(0)} degrees`);
  assert.ok(widest < Math.acos(.55) + .16);
});

// The largest turn, shift and change of shape between one frame and the next while `play` runs.
function smoothest(world, body, frames, play) {
  const most = { turn: 0, move: 0, size: 0 };
  let last = null;
  for (let i = 0; i < frames; i++) {
    play(i / 60, i);
    step(world, [body]);
    const { quaternion, position, scale } = world.enemyViews.get(body.id).model;
    if (last) {
      most.turn = Math.max(most.turn, quaternion.angleTo(last.quaternion) * 57.3);
      most.move = Math.max(most.move, position.distanceTo(last.position));
      most.size = Math.max(most.size, Math.abs(scale.x - last.scale.x), Math.abs(scale.y - last.scale.y), Math.abs(scale.z - last.scale.z));
    }
    last = { quaternion: quaternion.clone(), position: position.clone(), scale: scale.clone() };
  }
  return most;
}

test('a strike, a grab and a machine taking aim are seen on the way there, not only before and after', () => {
  const world = stage([...SPECIES, 'rogue-bot', 'crawler']);
  const act = (body, action, from, length) => time => { if (time >= from && time < from + length) body.action = action, body.actionProgress = (time - from) / length; };
  const strike = enemy('virus', { heading: 1 }), coil = act(strike, 'virus-windup', .2, 1), leap = act(strike, 'virus-pounce', 1.2, .4), rest = act(strike, 'virus-recover', 1.6, .5);
  const pounce = smoothest(world, strike, 126, time => { coil(time); leap(time); rest(time); });
  assert.ok(pounce.turn < 26 && pounce.size < .2, JSON.stringify(pounce));
  // Swimming one way, it takes hold of tissue that lies the other.
  const node = { x: 0, y: 1, z: 9 }, worm = enemy('filovirus', { heading: Math.PI, node }), pull = act(worm, 'bacillus-windup', .8, .5), tear = act(worm, 'bacillus-tear', 1.3, .4);
  Object.assign(world, { tetherStart: new THREE.Vector3(), tetherEnd: new THREE.Vector3(), tetherDirection: new THREE.Vector3(), tetherGeometry: new THREE.BufferGeometry(), tetherMaterial: new THREE.MeshBasicMaterial() });
  const grab = smoothest(world, worm, 100, time => { worm.latched = time > .3; worm.heading = worm.latched ? 0 : Math.PI; pull(time); tear(time); });
  assert.ok(grab.turn < 18 && grab.move < .12, JSON.stringify(grab));
  assert.ok(Math.abs(world.enemyViews.get(worm.id).facing) < .1, 'and it faces what it holds');
  for (const type of ['rogue-bot', 'crawler']) {
    const machine = enemy(type), lock = act(machine, 'laser-windup', .5, 1), { turn } = smoothest(world, machine, 90, time => { machine.heading = time < .5 ? 0 : 3; lock(time); });
    assert.ok(turn < 15, `${type} turned ${turn.toFixed(0)} degrees in a frame`);
    assert.ok(Math.abs(world.enemyViews.get(machine.id).facing - 3) < .03, `${type} is on its aim as it fires`);
  }
});

test('a Shellback turned about in one step swings its plates round in a few frames, holding a wound or not', () => {
  for (const latched of [false, true]) {
    const world = stage(['guard']), guard = enemy('guard', { latched, node: { x: 0, y: 1, z: 9 } }), plates = () => world.enemyViews.get(guard.id).model.rotation.y;
    Object.assign(world, { tetherStart: new THREE.Vector3(), tetherEnd: new THREE.Vector3(), tetherDirection: new THREE.Vector3(), tetherGeometry: new THREE.BufferGeometry(), tetherMaterial: new THREE.MeshBasicMaterial() });
    const off = () => Math.abs(Math.atan2(Math.sin(guard.heading - plates()), Math.cos(guard.heading - plates()))) * 57.3;
    // On its way it turns with its route, which the plates keep up with.
    for (let i = 0; i < 40; i++) { guard.heading += .01; step(world, [guard]); }
    assert.ok(off() < 2, `${off().toFixed(1)} degrees behind a slow turn`);
    guard.heading += 1.8;
    let last = plates(), most = 0;
    for (let i = 0; i < 9; i++) {
      step(world, [guard]);
      most = Math.max(most, Math.abs(Math.atan2(Math.sin(plates() - last), Math.cos(plates() - last))) * 57.3);
      last = plates();
    }
    assert.ok(most < 15, `it turned ${most.toFixed(0)} degrees in a frame`);
    assert.ok(off() < 10, `still ${off().toFixed(0)} degrees off after nine frames`);
  }
});

// A body is drawn where it is unless that puts the eye, or a suit on screen, inside it.
const inside = (view, x, y, z) => {
  const shape = bodyShape(view), { position, rotation, scale } = view.model;
  const dx = x - position.x, dz = z - position.z, s = Math.sin(rotation.y), c = Math.cos(rotation.y);
  return Math.hypot((dx * c - dz * s) / (shape.x * scale.x), (y - position.y - shape.middle * scale.y) / (shape.y * scale.y), (dx * s + dz * c) / (shape.z * scale.z)) < 1;
};

test('a body that crosses the eye is drawn round it, never over it, and without a jump', () => {
  for (const type of SPECIES) for (const aside of [0, .05, .4]) {
    const world = stage([type]), body = enemy(type, { x: -6, y: 1.5, heading: Math.PI / 2 });
    world.camera.position.set(0, 1.7, aside);
    step(world, [body]);
    const view = world.enemyViews.get(body.id), last = view.model.position.clone();
    let nearest = 9;
    for (let i = 0; i < 240; i++) {
      body.x = Math.min(6, body.x + 7 / 60);
      step(world, [body]);
      const { position } = view.model;
      assert.ok(!inside(view, 0, 1.7, aside), `${type} is over the eye at ${body.x.toFixed(2)}`);
      const moved = Math.hypot(position.x - last.x, position.z - last.z);
      assert.ok(moved < .55, `${type} jumped ${moved.toFixed(2)} m at ${body.x.toFixed(2)}`);
      last.copy(position);
      nearest = Math.min(nearest, Math.hypot(position.x, position.z - aside));
    }
    assert.ok(nearest > .9 && nearest < 2.6, `${type} passed at ${nearest.toFixed(2)} m`);
    assert.ok(strayed(world, body) < .02, `${type} is drawn where it is once past`);
  }
});

test('a body at the eye stays in line with where it is, so a shot at it goes through both', () => {
  const world = stage(['virus']), body = enemy('virus', { x: .5, y: 1.6, z: -.3 });
  world.camera.position.set(0, 1.7, 0);
  for (let i = 0; i < 30; i++) step(world, [body]);
  const view = world.enemyViews.get(body.id), { position } = view.model;
  assert.ok(!inside(view, 0, 1.7, 0));
  assert.ok(Math.abs(Math.atan2(position.x, position.z) - Math.atan2(body.x, body.z)) < .1);
  assert.ok(Math.abs(view.shadow.position.x - position.x) < .3 && Math.abs(view.shadow.position.z - position.z) < .3, 'its shadow under it');
  // The shot starts inside the simulated body, so it is reported at the eye; what shows is on the skin.
  const at = skinPoint(view, { x: 0, y: 1.7, z: 0 }, world.camera.position, new THREE.Vector3());
  assert.ok(at.distanceTo(world.camera.position) > .3 && at.dot(position) > 0);
  // And back, unhurried, when the eye leaves.
  world.camera.position.set(0, 1.7, 30);
  let last = position.clone();
  for (let i = 0; i < 60; i++) { step(world, [body]); last = position.clone(); }
  assert.ok(last.distanceTo(new THREE.Vector3(body.x, last.y, body.z)) < .1);
});

test('a body that bites, shakes or reels a hand\'s breadth from the eye keeps its side of it', () => {
  for (const type of ['bacillus', 'filovirus', 'virus', 'amoeba', 'guard']) for (const [x, z] of [[.2, 0], [0, .25], [-.15, .1], [.03, -.02]]) {
    // Beside a wound that lies straight ahead: each lunge carries the body past the eye.
    const world = stage([type]), body = enemy(type, { x, y: 1.5, z, node: { x: 0, y: 1, z: 4 } });
    world.camera.position.set(0, 1.7, 0);
    for (let i = 0; i < 60; i++) step(world, [body]);
    const view = world.enemyViews.get(body.id), last = view.model.position.clone();
    for (let i = 0; i < 90; i++) {
      if (i === 5 || i === 50) view.strike = STRIKE_TIME;
      if (i === 30) (view.knock ??= new THREE.Vector3()).set(.2, 0, .2);
      body.stunRemaining = i > 70 ? 1 : 0;
      step(world, [body]);
      const { position } = view.model, moved = Math.hypot(position.x - last.x, position.z - last.z);
      assert.ok(moved < .1, `${type} slid ${moved.toFixed(2)} m at frame ${i}`);
      assert.ok(!inside(view, 0, 1.7, 0), `${type} is over the eye at frame ${i}`);
      last.copy(position);
    }
  }
});

test('a body that has touched the eye is drawn where it is once clear, though it goes on circling', () => {
  for (const speed of [3, 6, 9]) {
    const world = stage(['virus']), body = enemy('virus', { x: .8, y: 1.5 });
    world.camera.position.set(0, 1.7, 0);
    let bearing = 0, away = .8;
    for (let i = 0; i < 300; i++) {
      away = Math.min(4.5, away + 2 / 60);
      bearing += speed / away / 60;
      Object.assign(body, { x: Math.cos(bearing) * away, z: Math.sin(bearing) * away, heading: bearing });
      step(world, [body]);
      if (away > 2.4) assert.ok(strayed(world, body) < .03, `${strayed(world, body).toFixed(2)} m off at ${away.toFixed(1)} m, ${speed} m/s`);
    }
  }
});

test('suits on screen keep bodies out of theirs, and one that holds on is let in', () => {
  const world = stage(['amoeba', 'latcher']), suit = { x: 0, y: 1.7, z: 0 };
  world.drawnSuits = [suit];
  const body = enemy('amoeba', { x: .2, y: 1.4 }), holder = enemy('latcher', { x: 0, y: 1.7, z: -.5, action: 'cling' });
  for (let i = 0; i < 20; i++) step(world, [body, holder]);
  assert.ok(!inside(world.enemyViews.get(body.id), 0, 1.4, 0));
  assert.ok(strayed(world, holder) < .3);
  // What is rooted to the spot is never slid along the floor.
  const nest = enemy('amoeba', { nest: true, scale: 3.4, x: .4 });
  step(world, [nest]);
  assert.ok(strayed(world, nest) < 1e-9);
});

test('the light of an elite or a wind-up lies behind its body and thins out at the floor', () => {
  const world = stage(['virus']), body = enemy('virus', { z: -8, elite: 'swift', action: 'virus-windup', actionProgress: .8 });
  world.camera.position.set(0, 1.7, 0);
  for (let i = 0; i < 40; i++) step(world, [body]);
  const { eliteHalo, tell } = world.enemyViews.get(body.id);
  const { ground, behind } = eliteHalo.material.userData;
  assert.ok(behind.value >= body.radius, 'no part of it is drawn over the body');
  assert.ok(Math.abs(ground.value - groundLevel(body.x, body.z, world.clock)) < 1e-6);
  assert.equal(tell.material.customProgramCacheKey(), eliteHalo.material.customProgramCacheKey(), 'one program for both');
  // The lines it leans on are still in three.js's own shader.
  const { vertexShader, fragmentShader } = THREE.ShaderLib.sprite, shader = { uniforms: {}, vertexShader, fragmentShader };
  eliteHalo.material.onBeforeCompile(shader);
  assert.match(shader.vertexShader, /vGlowAbove = /);
  assert.match(shader.fragmentShader, /diffuseColor\.a \*= smoothstep/);
  assert.equal(shader.uniforms.glowGround, ground);
});

test('a pathogen squeezes in: small and low on its first frame, whole and in its place on its last', () => {
  for (const reduced of [false, true]) for (const way of ['floor', 'mouth']) {
    const world = stage(['virus']), body = enemy('virus', { y: 1.63, z: -8, way, arriving: ARRIVAL.time });
    const settled = enemy('virus', { y: 1.63, x: 6, z: -8 }), sizes = [];
    let shade = 0;
    for (let i = 0; i < 48; i++) {
      body.arriving = Math.max(0, ARRIVAL.time - i / 60);
      step(world, [body, settled], 1 / 60, reduced);
      const { model, shadow } = world.enemyViews.get(body.id), whole = world.enemyViews.get(settled.id);
      sizes.push(model.scale.y / whole.model.scale.y);
      if (!i) {
        assert.ok(sizes[0] < .4, `it is ${sizes[0].toFixed(2)} of its size when first drawn`);
        if (way === 'floor') assert.ok(model.position.y < groundLevel(body.x, body.z, world.clock), 'under the floor');
        assert.ok(shadow.material.opacity < .05, 'and throws no shadow yet');
      }
      if (i) assert.ok(Math.abs(sizes[i] - sizes[i - 1]) < .2, `it jumped at frame ${i}`);
      shade = shadow.material.opacity / whole.shadow.material.opacity;
    }
    assert.ok(Math.abs(sizes.at(-1) - 1) < .1 && Math.abs(shade - 1) < .1);
    assert.ok(reduced ? Math.max(...sizes) < 1.1 : Math.max(...sizes) > 1.08, 'it springs past its size, unless motion is reduced');
  }
  assert.deepEqual(comingPose({ arriving: 0, way: 'floor' }), { size: 1, down: 0 });
});

test('a Latcher swings into its grip over frames that show it, at any frame rate', () => {
  for (const dt of [1 / 30, 1 / 60, 1 / 120]) {
    const world = stage(['latcher']), body = enemy('latcher', { z: -3, y: 1.6, action: 'virus-pounce', actionProgress: .6, heading: 2.4 });
    for (let i = 0; i < 40; i++) step(world, [body], dt);
    Object.assign(body, { action: 'cling', heading: 0, z: -.6 });
    const { model } = world.enemyViews.get(body.id);
    let last = model.quaternion.clone(), size = model.scale.x, time = 0;
    for (; time < 1; time += dt) {
      step(world, [body], dt);
      const turned = last.angleTo(model.quaternion) * 180 / Math.PI;
      // (It turns about two axes at once: some 17 degrees on each.)
      assert.ok(turned < 25, `it turned ${turned.toFixed(0)} degrees in one frame of ${(dt * 1000).toFixed(0)} ms`);
      assert.ok(Math.abs(model.scale.x - size) < .13, 'and drew itself in as smoothly');
      last = model.quaternion.clone(); size = model.scale.x;
      if (time > .35) assert.ok(Math.abs(model.rotation.x + .55) < .06 && Math.abs(model.rotation.y) < .02 && Math.abs(model.scale.x - .62) < .04, 'and holds on squarely');
    }
  }
});
