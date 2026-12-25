import assert from 'node:assert/strict';
import test from 'node:test';
import { createArsenalView } from '../dist/arsenal-models.mjs';
import { Simulation, TURRET_INTERVAL } from '../dist/simulation.mjs';
import {
  DEFAULT_WEAPON_LOADOUT, WEAPON_CHARMS, WEAPON_DECALS, WEAPON_ORDER, WEAPON_SKINS, loadoutWithBuild,
  loadoutWithWeapon, normalizeWeaponBuild, weaponStats,
} from '../dist/weapon-mods.mjs';

test('builds keep known skins and decals and drop unknown ones', () => {
  for (const skin of Object.keys(WEAPON_SKINS)) assert.equal(normalizeWeaponBuild({ skin }).skin, skin);
  for (const decal of Object.keys(WEAPON_DECALS)) assert.equal(normalizeWeaponBuild({ decal }).decal, decal);
  const build = normalizeWeaponBuild({ skin: 'paisley', decal: 'graffiti' });
  assert.equal(build.skin, 'none');
  assert.equal(build.decal, 'none');
});

test('every charm changes the weapon, and the skull trades accuracy for damage', () => {
  const plain = weaponStats(DEFAULT_WEAPON_LOADOUT);
  for (const charm of Object.keys(WEAPON_CHARMS)) {
    if (charm === 'none') continue;
    const stats = weaponStats(loadoutWithBuild(DEFAULT_WEAPON_LOADOUT, 'carbine', { charm }));
    assert.notDeepEqual(stats, plain, charm + ' has a buff');
  }
  const skull = weaponStats(loadoutWithBuild(DEFAULT_WEAPON_LOADOUT, 'carbine', { charm: 'skull' }));
  assert.ok(skull.bodyDamage > plain.bodyDamage);
  assert.ok(skull.hipSpread > plain.hipSpread);
});

test('every charm has a model that hangs from every weapon', () => {
  const view = createArsenalView({ showHands: false });
  const pivot = view.model.getObjectByName('weapon-charm');
  const models = pivot.children.filter(part => part.isGroup);
  assert.equal(models.length, Object.keys(WEAPON_CHARMS).length - 1);
  for (const weapon of WEAPON_ORDER) {
    for (const charm of Object.keys(WEAPON_CHARMS)) {
      const loadout = loadoutWithBuild(loadoutWithWeapon(DEFAULT_WEAPON_LOADOUT, 'primary', weapon), weapon, { charm });
      view.setLoadout({ ...loadout, slot: 'primary' });
      assert.equal(view.weapon, weapon);
      assert.equal(pivot.visible, charm !== 'none', weapon + ' ' + charm);
      assert.equal(models.filter(model => model.visible).length, charm === 'none' ? 0 : 1, weapon + ' ' + charm);
    }
  }
});

test('every weapon has a modelled body, a bolt node and a weathering atlas', async () => {
  const { readFileSync } = await import('node:fs');
  for (const weapon of WEAPON_ORDER) {
    const file = readFileSync(new URL('../dist/assets/weapons/' + weapon + '.glb', import.meta.url));
    assert.equal(file.toString('ascii', 0, 4), 'glTF', weapon + ' is a binary glTF');
    const json = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
    const names = json.nodes.map(node => node.name);
    assert.ok(names.includes('body'), weapon + ' has a body node');
    assert.ok(names.includes('bolt'), weapon + ' has a bolt node');
    const roles = new Set(json.materials.map(material => material.name));
    for (const role of roles) {
      assert.ok(['shell', 'steel', 'dark', 'edge', 'rubber', 'accent', 'glass', 'cellGlass', 'shellCasing', 'brass']
        .includes(role), weapon + ' material ' + role + ' maps to a kit role');
    }
    assert.ok(json.meshes.every(mesh => mesh.primitives.every(primitive => 'TEXCOORD_1' in primitive.attributes)),
      weapon + ' meshes carry atlas UVs');
    const atlas = readFileSync(new URL('../dist/assets/weapons/' + weapon + '-weathering.webp', import.meta.url));
    assert.equal(atlas.toString('ascii', 8, 12), 'WEBP');
  }
});

test('weathering noise tiles seamlessly and stays in range', async () => {
  const { fractalNoise, latticeNoise } = await import('../dist/weapon-skins.mjs');
  const lattice = latticeNoise(7, 8), fractal = fractalNoise(7, 4, 3);
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    assert.ok(Math.abs(lattice(0, t) - lattice(1, t)) < 1e-6 && Math.abs(lattice(t, 0) - lattice(t, 1)) < 1e-6, 'lattice tiles');
    assert.ok(Math.abs(fractal(0, t) - fractal(1, t)) < 1e-6, 'fractal tiles');
    for (const value of [lattice(t, t * .7), fractal(t * .3, t)]) assert.ok(value >= 0 && value <= 1, 'in range');
  }
});

test('a held trigger keeps the rated fire at any frame rate, and letting go banks nothing', () => {
  for (const weapon of ['carbine', 'pistol']) {
    const weaponLoadout = loadoutWithWeapon(DEFAULT_WEAPON_LOADOUT, 'primary', weapon);
    for (const fps of [30, 45, 60, 144]) {
      const sim = new Simulation('lymph', { weaponLoadout, ai: { seed: 1 }, encounterSeed: 1 }); sim.start();
      let shots = 0;
      for (let i = 0; i < fps * 6; i++) {
        sim.player.ammo = 30; sim.player.health = 100; sim.enemies.length = 0;
        sim.step(1 / fps, { fire: true });
        shots += sim.events.filter(event => event.type === 'shot').length;
      }
      const rated = 6 / sim.weapon.interval;
      assert.ok(Math.abs(shots - rated) <= 1.5, `${weapon} at ${fps} fps fired ${shots} of ${rated.toFixed(1)}`);
      // Trigger up through the end of the pause: the next shot starts a full one.
      sim.step(1 / fps, {}); for (let i = 0; i < fps; i++) sim.step(1 / fps, {});
      sim.enemies.length = 0; sim.player.ammo = 30; sim.step(1 / fps, { fire: true });
      assert.equal(sim.fireCooldown, sim.weapon.interval);
    }
  }
});

test('the turret keeps its rated fire at any frame rate too', () => {
  for (const fps of [30, 60, 144]) {
    const sim = new Simulation('lymph', { ai: { seed: 1 }, encounterSeed: 1 }); sim.start();
    const target = sim.createEnemy('guard', 0, 0, sim.nodes[0]);
    Object.assign(target, { type: 'bacillus', health: 1e9 });
    sim.enemies = [target]; sim.obstacles = [];
    const turret = { x: 0, y: 0, z: 8, yaw: 0, pitch: 0, cooldown: 0 };
    let shots = 0;
    for (let i = 0; i < fps * 12; i++) { sim.events = []; sim.fireTurret(turret, 1 / fps); shots += sim.events.filter(event => event.stage === 'fire').length; }
    assert.ok(Math.abs(shots - 12 / TURRET_INTERVAL) <= 1.01, `${shots} at ${fps} fps`);
  }
});
