// A small pathogen comes apart the way it was hit (death-fx.mjs BLOWS): torn by a shotgun, pierced by a
// sniper, thrown by a blast, burnt out by a stun charge; and as it always did by everything else.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { DeathFX, deathRecipe } from '../dist/death-fx.mjs';
import { Simulation } from '../dist/simulation.mjs';
import { setTerrainArea } from '../dist/arena-scene.mjs';
import { loadoutWithWeapon, normalizeWeaponLoadout } from '../dist/weapon-mods.mjs';

const context = () => new Proxy({
  createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }),
}, { get: (target, key) => target[key] ?? (() => {}), set: () => true });
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: context }) };
setTerrainArea('artery');

const VIEWER = { x: 0, y: 1.7, z: 9 };
function stage(quality = 'high') {
  let seed = 3;
  const sprites = [], sprays = [], bursts = [], random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const world = { scene: new THREE.Scene(), quality, clock: 0, random, burst: (...args) => bursts.push(args), groundUnder: () => 0, releaseEnemyView() {}, camera: new THREE.PerspectiveCamera(),
    sprays: { add: (from, to) => sprays.push([from.clone(), to.clone()]) },
    explosions: { shake: 0, glow: 'glow', flare: 'flare', smoke: 'smoke', explode() {}, sprite: (kind, at, options) => sprites.push({ kind, ...options }) } };
  world.camera.position.set(0, 1.7, 40);
  return { world, sprites, sprays, bursts, deaths: new DeathFX(world) };
}
let ids = 100;
function body(world, type = 'virus', { x = 0, y = 1.6, z = 0, ...more } = {}) {
  const model = new THREE.Group(), mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshStandardMaterial());
  mesh.name = 'attack-membrane';
  model.add(mesh);
  model.position.set(x, y, z);
  model.rotation.order = 'YXZ';
  world.scene.add(model);
  return { model, shadow: new THREE.Object3D(), type, enemy: { id: ids++, type, radius: .9, x, y, z, ...more }, attackMembrane: mesh.material };
}
const told = (view, how) => {
  const { id, x, y, z } = view.enemy, kill = source => [{ type: 'hit', id, lethal: true, source, x, y, z }, { type: 'kill', id, source, x, y, z }];
  return { shotgun: [{ type: 'shot', weapon: 'shotgun' }, ...kill('player')], sniper: [{ type: 'shot', weapon: 'sniper' }, ...kill('player')], carbine: [{ type: 'shot', weapon: 'carbine' }, ...kill('player')],
    rocket: [{ type: 'explosion', x: x + 2, y: .4, z }, ...kill('player')], grenade: [{ type: 'explosion', kind: 'antibody', x: x + 2, y: .4, z }, ...kill('grenade')],
    melee: kill('melee'), stun: kill('stun'), turret: kill('turret'), bare: [kill('player')[1]] }[how];
};
const HOWS = ['shotgun', 'sniper', 'rocket', 'grenade', 'melee', 'stun'];
// Kills one and plays it out; `each` sees every frame.
function die(how, type = 'virus', { quality, still = false, each = () => {}, viewer = VIEWER, ...more } = {}) {
  const at = stage(quality), { world, deaths } = at, view = body(world, type, more);
  deaths.update(1 / 60, still);
  deaths.note(told(view, how), viewer);
  assert.ok(deaths.claim(view.enemy.id, view));
  const corpse = deaths.corpses[0];
  let thrown = null, frames = 0;
  while (deaths.corpses.length && frames < 400) {
    deaths.update(1 / 60, still);
    if (deaths.corpses.length) each(view.model, corpse); else thrown = deaths.chunks.map(item => item.velocity.clone());
    frames++;
  }
  assert.ok(frames < 400);
  return { ...at, corpse, thrown, frames, view };
}
const mean = list => list.reduce((sum, v) => sum.add(v), new THREE.Vector3()).divideScalar(list.length);

test('the weapon is read from the events a real fight sends, before anything is thrown', () => {
  const blow = (weapon, act, frames = 1) => {
    const sim = new Simulation('artery', { weaponLoadout: normalizeWeaponLoadout(loadoutWithWeapon(normalizeWeaponLoadout({}), 'primary', weapon === 'pistol' ? 'carbine' : weapon)) });
    sim.start(); sim.tutorial = null; sim.obstacles = [];
    if (weapon === 'pistol') sim.setWeaponLoadout({ ...sim.weaponLoadout, slot: 'secondary' });
    sim.enemies.length = 0; sim.switching = 0; sim.fireCooldown = 0;
    const { player } = sim, distance = act?.melee ? 1.8 : 6;
    Object.assign(player, { yaw: 0, pitch: 0 });
    const enemy = sim.createEnemy('virus', player.x, player.z - distance);
    Object.assign(enemy, { y: player.y, health: 1 });
    sim.enemies.push(enemy);
    const { world, deaths } = stage(), view = body(world, 'virus', { ...enemy, id: enemy.id });
    for (let i = 0; i < frames; i++) {
      sim.step(1 / 60, i ? {} : act ?? { fire: true });
      Object.assign(enemy, { x: player.x, z: player.z - distance, y: player.y });
      deaths.note(sim.events, player);
      if (!sim.enemies.includes(enemy)) break;
    }
    assert.ok(!sim.enemies.includes(enemy), weapon + ' killed it');
    assert.ok(deaths.claim(enemy.id, view));
    return deaths.corpses[0].blow;
  };
  const shotgun = blow('shotgun'), sniper = blow('sniper'), rocket = blow('launcher', null, 90), grenade = blow('carbine', { grenade: true }, 240), bash = blow('carbine', { melee: true }, 40);
  assert.ok(shotgun?.tears && shotgun.quick);
  assert.ok(sniper?.pierces);
  assert.ok(rocket?.rise > 3 && rocket === grenade, 'a rocket and a grenade throw alike');
  assert.ok(bash && !bash.quick);
  assert.equal(blow('carbine'), null);
  assert.equal(blow('pistol'), null);
});

test('its pieces leave with the blow: a fan ahead of a shotgun, a narrow line past a sniper, away from a blast', () => {
  // The viewer stands at +z, so a shot runs toward -z. The blasts go off at +x.
  const shotgun = die('shotgun').thrown, sniper = die('sniper').thrown, blast = die('grenade').thrown, plain = die('carbine').thrown;
  assert.ok(mean(shotgun).z < -2 && Math.abs(mean(shotgun).x) < 2, 'on from the shooter');
  assert.ok(mean(blast).x < -2, 'away from the blast, not from the player');
  assert.ok(mean(plain).z > -2.2, 'an ordinary shot only nudges them');
  const along = sniper.filter(v => v.z < -5), off = along.map(v => Math.abs(Math.atan2(v.x, -v.z)));
  assert.ok(along.length >= 3 && Math.max(...off) < .2, 'the fast ones keep to the line of the round');
  assert.ok(sniper.length - along.length >= 2, 'and the rest drops where it stood');
  const mate = { ...VIEWER, id: 'a' }, at = stage(), view = body(at.world);
  at.world.drawnSuits = [{ id: 'b', x: 9, z: 0 }];
  at.deaths.note(told(view, 'shotgun').map(event => ({ ...event, playerId: 'b' })), mate);
  at.deaths.claim(view.enemy.id, view);
  assert.ok(at.deaths.corpses[0].dir.x < -.9, 'a teammate\'s kill goes the way the teammate shot');
});

test('a shotgun tears up close only, and what it tears does not swell first', () => {
  assert.ok(die('shotgun').frames < 5 && die('carbine').frames > 6);
  assert.ok(die('shotgun', 'bacillus').frames < 5, 'even a body that would have melted');
  const far = die('shotgun', 'virus', { viewer: { x: 0, y: 1.7, z: 22 } });
  assert.equal(far.corpse.blow, null);
  assert.equal(far.frames, die('carbine').frames);
});

test('a blast throws the body whole, over the floor and never under it, and one that melts lies down where it lands', () => {
  let highest = 0, lowest = 9;
  die('grenade', 'virus', { each: model => { highest = Math.max(highest, model.position.y); } });
  assert.ok(highest > 2);
  for (const type of ['bacillus', 'virus', 'spore', 'crawler']) for (const y of [.5, 1.6]) die('rocket', type, { y, each: (model, { landed }) => { if (!landed) lowest = Math.min(lowest, model.position.y); } });
  assert.ok(lowest > 0, `${lowest}`);
  let turned = 0; const box = new THREE.Box3(), size = new THREE.Vector3();
  const { corpse } = die('grenade', 'bacillus', { each: (model, { landed }) => { model.updateMatrixWorld(true); box.setFromObject(model, true); if (!landed) turned = Math.max(turned, Math.abs(model.rotation.x)); } });
  assert.ok(turned > 4, 'it goes over on the way');
  assert.ok(corpse.position.x < -1.5, 'and comes down away from the blast');
  assert.ok(box.getSize(size).y < .8, 'to melt like any other');
  let still = 0;
  die('grenade', 'virus', { still: true, each: (model, { rotation }) => { still = Math.max(still, Math.abs(model.rotation.x - rotation.x)); } });
  assert.ok(still < .7, 'with reduced motion it hardly turns');
});

test('a stun charge burns a body out: it sinks, blackens and leaves cinders, not gore', () => {
  for (const type of ['virus', 'bacillus', 'spore']) {
    const { gore } = deathRecipe({ type }), { deaths, bursts, frames } = die('stun', type);
    assert.ok(frames > 30, type);
    assert.ok(deaths.chunks.length && deaths.chunks.every(item => item.color !== gore), type);
    assert.ok(deaths.splats.every(({ size }) => size < 1.2) && deaths.splats.length === 1);
    assert.ok(bursts.every(([, , , color]) => color !== gore));
  }
});

test('bosses, their parts, nests, soldiers and every other death are left as they were', () => {
  for (const how of HOWS) {
    for (const [type, more] of [['virus', { boss: 'thrombus', scale: 3 }], ['virus', { segmentOf: 5 }], ['virus', { nest: true }], ['colony', {}]]) assert.equal(die(how, type, more).corpse.blow, null, how);
    const { deaths } = stage();
    assert.equal(deaths.blowOn({ type: 'nanonaut' }, deathRecipe({ type: 'nanonaut' }), how, 5), null);
  }
  // From the turret, from an older server's bare word of it, and from a light gun.
  for (const how of ['turret', 'bare', 'carbine']) assert.equal(die(how).corpse.blow, null, how);
});

test('no heavy death throws more of its own skin than today, and Low quality and reduced motion get less of everything', () => {
  const skins = how => { let count = 0; const fragment = DeathFX.prototype.tear; DeathFX.prototype.tear = function (point, corpse, n, options) { count += this.low ? Math.ceil(n / 2) : n; return fragment.call(this, point, corpse, n, options); };
    try { return [die(how), count, count = 0, die(how, 'virus', { quality: 'low' }), count].filter(n => typeof n === 'number'); } finally { DeathFX.prototype.tear = fragment; } };
  const [today] = skins('carbine');
  for (const how of HOWS) { const [high, , low] = skins(how); assert.ok(high <= today, `${how}: ${high} of ${today}`); assert.ok(low <= Math.ceil(high / 2), how); }
  for (const how of ['shotgun', 'sniper', 'grenade', 'melee']) {
    const high = die(how), low = die(how, 'virus', { quality: 'low' }), still = die(how, 'virus', { still: true });
    assert.ok(low.sprays.length < high.sprays.length && still.sprays.length < high.sprays.length, how);
    assert.ok(low.sprites.length <= high.sprites.length);
  }
});

test('a dozen dying at one stroke stay within the pools and spray no more than a few would', () => {
  for (const how of HOWS) for (const type of ['virus', 'blister', 'bacillus', 'spore']) {
    const { world, deaths, sprays } = stage(), pools = () => [deaths.chunkPool.length, deaths.fragmentPool.length, deaths.splatPool.length];
    const full = pools(), views = Array.from({ length: 12 }, (_, i) => body(world, type, { x: (i % 4) * 2 - 3, z: -Math.floor(i / 4) * 2 }));
    const children = world.scene.children.length;
    deaths.note(views.flatMap(view => told(view, how)), VIEWER);
    for (const view of views) assert.ok(deaths.claim(view.enemy.id, view));
    let most = 0, before = 0;
    for (let i = 0; i < 60 * 14; i++) { deaths.update(1 / 60); most = Math.max(most, sprays.length - before); before = sprays.length; assert.ok(deaths.splats.length <= 32); }
    assert.ok(most <= 50, `${how} ${type}: ${most} streaks in one frame`);
    assert.equal(world.scene.children.length, children, 'nothing joins the scene');
    assert.equal(deaths.corpses.length, 0);
    assert.deepEqual(pools(), full, 'and every piece comes back');
  }
});
