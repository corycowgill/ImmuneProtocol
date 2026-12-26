import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { DISEASE, diseased, infect, Infection, LIFE, nodeReach, SITES, waveSites } from '../dist/infection.mjs';
import { growVeins, paintInfection, veinHalf } from '../dist/infection-field.mjs';
import { patchGround, patchShell } from '../dist/ground-fx.mjs';
import { KEY_LIGHT, keyDirection } from '../dist/tissue-light.mjs';
import { Simulation, TISSUE_NODES } from '../dist/simulation.mjs';
import { createTerrainView } from '../dist/terrain-view.mjs';
import { terrainFor } from '../dist/terrain.mjs';
import { addPathogenRim, rimOnRot } from '../dist/enemy-models.mjs';

const AREAS = ['artery', 'junction', 'heart', 'lungs', 'stomach', 'intestines', 'colon', 'lymph', 'ear', 'brain'];
// The fight as any suit knows it, a co-op guest's included: no more than this is ever read.
const fight = (area, more = {}) => ({
  area, phase: 'combat', wave: 1, remaining: 40, tutorial: null, outro: null, airway: null, enemies: [], player: { x: 0, z: 30 },
  nodes: TISSUE_NODES[area].map(({ x, z }) => ({ x, z, health: 100 })), ...more,
});
const run = (infection, sim, seconds, calm = false) => { for (let t = 0; t < seconds; t += 1 / 30) infection.update(sim, 1 / 30, calm); };
const spread = list => list.reduce((sum, site) => sum + site.reach, 0);

test('the veins branch and never close a loop', () => {
  const veins = growVeins();
  assert.ok(veins.length > 3000);
  // Every piece grew from an earlier one, so following them back always ends at a root; and none is
  // thicker than what it grew from: they taper to nothing.
  veins.forEach(({ up, thick }, i) => assert.ok(up < i && (up < 0 || thick <= veins[up].thick), `piece ${i}`));
  assert.ok(veins.filter(({ up }) => up < 0).length < 20);
});

test('the painted field is mostly dead tissue, with few and thin veins', () => {
  const size = 512, field = paintInfection(size);
  assert.equal(field.length, size * size * 4);
  let inside = 0, bright = 0, rim = 255;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x + .5 - size / 2, y + .5 - size / 2) / (size / 2), at = (y * size + x) * 4;
    if (r > .97) { rim = Math.min(rim, field[at + 2]); continue; }
    if (r > .74) continue;
    inside++;
    // On a vein: nearer its middle than half its width. (The thinnest are hardly drawn.)
    const thick = field[at + 1] / 255;
    if (field[at] && 1 - field[at] / 255 < veinHalf(thick)) bright += Math.min(1, thick / .3);
  }
  assert.ok(bright / inside < .12, `veins cover ${(bright / inside * 100).toFixed(1)} %`);
  assert.ok(rim > 255 * .74, 'the rot never reaches the rim of its disc, where it would be cut off');
});

test('tissue holds out in islands all through a patch, not only along its edge', () => {
  const size = 256, field = paintInfection(size), held = [0, 0, 0, 0], all = [0, 0, 0, 0];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot(x + .5 - size / 2, y + .5 - size / 2) / (size / 2), ring = Math.floor(r / .2);
    if (ring > 3) continue;
    all[ring]++;
    // What lags behind its distance from the middle: the shader leaves the more stubborn of it alive.
    if (field[(y * size + x) * 4 + 2] / 255 - r > .02) held[ring]++;
  }
  // (Not round the very middle, which is a node or the mouth of an inlet.)
  held.forEach((count, ring) => { const share = count / all[ring]; assert.ok(ring ? share > .3 && share < .6 : share < .3, `ring ${ring}: ${(share * 100).toFixed(0)} %`); });
});

test('the ground is rolled out over the sides of raised blocks, so nothing drawn on it is drawn out there', () => {
  // The infection is laid where the floor's own texture is (ground-fx.mjs): 4.6 m to a tile everywhere.
  for (const area of ['artery', 'lungs', 'heart']) {
    const view = createTerrainView(terrainFor(area), () => 0, area, new THREE.MeshPhysicalMaterial(), color => color.set(0xffffff));
    let checked = 0;
    view.traverse(({ geometry }) => {
      if (!geometry?.index) return;
      const { position, normal, uv } = geometry.attributes, { array } = geometry.index, at = [0, 1, 2].map(() => new THREE.Vector3()), on = [0, 1, 2].map(() => new THREE.Vector2());
      for (let i = 0; i < array.length; i += 3) {
        for (let k = 0; k < 3; k++) { at[k].fromBufferAttribute(position, array[i + k]); on[k].fromBufferAttribute(uv, array[i + k]).multiplyScalar(4.6); }
        if (Math.max(...[0, 1, 2].map(k => Math.abs(normal.getY(array[i + k])))) > .6) continue;
        for (let k = 0; k < 3; k++) {
          const a = at[k], b = at[(k + 1) % 3], height = Math.abs(a.y - b.y);
          if (height < .05 || height < .9 * a.distanceTo(b)) continue; // straight up the side
          const ratio = on[k].distanceTo(on[(k + 1) % 3]) / a.distanceTo(b);
          assert.ok(ratio > .8 && ratio < 1.35, `${area}: ${ratio.toFixed(2)} m of pattern to a metre of side`);
          checked++;
        }
      }
    });
    assert.ok(checked > 20, area);
  }
});

test('a body that stands on rot burns brighter along its outline, and a boss does not', () => {
  const infection = new Infection(), sim = fight('lymph'), [node] = sim.nodes;
  infection.setArea('lymph');
  for (const each of sim.nodes) each.health = 100;
  node.health = 20; sim.remaining = 0; infection.settle(sim);
  const site = infection.nodes[0];
  assert.equal(infection.rottenAt(node.x, node.z), 1);
  assert.equal(infection.rottenAt(node.x + site.reach + 3, node.z), 0);
  const body = addPathogenRim(new THREE.MeshPhysicalMaterial()), boss = addPathogenRim(new THREE.MeshPhysicalMaterial(), true), own = body.rimBody.value.x, bossOwn = boss.rimBody.value.x;
  rimOnRot(body, 1); rimOnRot(boss, 1);
  assert.ok(body.rimBody.value.x > own * 1.3); assert.equal(boss.rimBody.value.x, bossOwn);
  rimOnRot(body, 0); assert.equal(body.rimBody.value.x, own);
  assert.doesNotThrow(() => rimOnRot(undefined, 1));
});

test('the healing front shakes droplets off the tissue near the suit, and none with reduced motion', () => {
  for (const calm of [false, true]) {
    const infection = new Infection(), sim = fight('artery');
    infection.setArea('artery'); run(infection, sim, 8);
    sim.remaining = 0; sim.outro = { remaining: 4, duration: 4, final: false };
    const near = TISSUE_NODES.artery.reduce((a, b) => Math.hypot(a.x, a.z - 30) < Math.hypot(b.x, b.z - 30) ? a : b), drops = [];
    for (let t = 0; t < 4; t += 1 / 30) {
      infection.update(sim, 1 / 30, calm);
      infection.shed(sim.player, 1 / 30, () => .3, (x, z) => { drops.push(Math.hypot(x - near.x, z - near.z) - LIFE.lifeWave.value.z); });
    }
    if (calm) { assert.equal(drops.length, 0); continue; }
    assert.ok(drops.length > 10 && drops.length < 120, `${drops.length} drops`);
    assert.ok(drops.every(off => Math.abs(off) < 1e-6), 'they rise from the line itself');
  }
});

test('every arena has its own disease, darker than the tissue it eats', () => {
  const seen = new Set();
  for (const area of AREAS) {
    const own = DISEASE[area];
    assert.ok(own, area);
    seen.add(own.vein.join() + own.rot.join());
    assert.ok(Math.max(...own.rot) <= .55, area + ' rot is dark');
    assert.ok(Math.max(...own.bruise) < 1 && Math.max(...own.stale) < 1, area + ' never brightens what it reaches');
  }
  assert.equal(seen.size, AREAS.length);
});

test('a wave lays its patches from its openings toward the nodes, within what the shader can hold', () => {
  for (const area of AREAS) for (let wave = 1; wave <= 6; wave++) {
    const sites = waveSites(area, wave);
    assert.ok(sites.length >= TISSUE_NODES[area].length, area);
    assert.ok(sites.length + TISSUE_NODES[area].length + 2 <= SITES, area);
    for (const site of sites) assert.ok([site.x, site.z, site.size, site.start, site.long].every(Number.isFinite), area);
  }
});

test('the rot round a node grows as it fails', () => {
  assert.equal(nodeReach(100), 0);
  for (let health = 97; health > 0; health -= 5) assert.ok(nodeReach(health - 5) > nodeReach(health));
  const infection = new Infection(), sim = fight('lungs');
  infection.setArea('lungs'); run(infection, sim, 8);
  assert.equal(infection.nodes[0].reach, 0);
  sim.nodes[0].health = 30; run(infection, sim, 12);
  const worst = infection.nodes[0].reach;
  assert.ok(worst > 7 && infection.nodes[1].reach === 0);
  sim.nodes[0].health = 80; run(infection, sim, 12);
  assert.ok(infection.nodes[0].reach < worst - 3, 'sealing the node drives it back');
});

test('every kill drives the wave back', () => {
  const infection = new Infection(), sim = fight('artery');
  infection.setArea('artery'); run(infection, sim, 15);
  let before = spread(infection.front);
  assert.ok(before > 20, 'it has come in');
  assert.ok(LIFE.lifeCount.value > 0 && LIFE.lifeCount.value <= SITES);
  for (const left of [25, 10, 2]) {
    sim.remaining = left; run(infection, sim, 12);
    const now = spread(infection.front);
    assert.ok(now < before, `${left} left`);
    before = now;
  }
});

test('a cleared wave is washed away and leaves the nodes their wounds; the last one heals everything', () => {
  for (const final of [false, true]) {
    const infection = new Infection(), sim = fight('stomach');
    sim.nodes[0].health = 40;
    infection.setArea('stomach'); run(infection, sim, 15);
    sim.remaining = 0; sim.outro = { remaining: 4, duration: 4, final };
    run(infection, sim, .7);
    assert.ok(LIFE.lifeWave.value.z > 5 && LIFE.lifeWave.value.w > .5, 'the front is rolling');
    run(infection, sim, 3.2);
    assert.equal(LIFE.lifeWave.value.w, 0, 'it is over before the pause between waves is');
    assert.equal(spread(infection.front), 0);
    assert.equal(infection.nodes[0].reach > 0, !final);
    assert.equal(LIFE.lifeCount.value, final ? 0 : 1);
    if (final) { sim.outro = null; sim.phase = 'won'; run(infection, sim, 2); assert.equal(LIFE.lifeWave.value.w, 0, 'and it rolls once'); }
  }
});

test('with reduced motion nothing rolls or pulses: the rot fades, and a wound that is left fades in again', () => {
  for (const final of [false, true]) {
    const infection = new Infection(), sim = fight('brain');
    sim.nodes[0].health = 40;
    infection.setArea('brain'); run(infection, sim, 12, true);
    assert.equal(LIFE.lifeTime.value, 0);
    sim.remaining = 0; sim.outro = { remaining: 4, duration: 4, final };
    let last = LIFE.lifeShow.value, least = 1;
    for (let i = 0; i < 110; i++) {
      infection.update(sim, 1 / 30, true);
      assert.equal(LIFE.lifeWave.value.w, 0);
      assert.ok(Math.abs(LIFE.lifeShow.value - last) < .06, 'no step in it that would be a flash');
      last = LIFE.lifeShow.value; least = Math.min(least, last);
    }
    assert.ok(least < .05);
    assert.equal(LIFE.lifeCount.value, final ? 0 : 1);
    assert.equal(LIFE.lifeShow.value, 1, 'ready for what comes next');
  }
});

test('the ground dies under a boss and recovers behind it', () => {
  const infection = new Infection(), boss = { boss: true, health: 100, x: 5, z: -5 }, sim = fight('brain', { enemies: [boss] });
  infection.setArea('brain'); run(infection, sim, 6);
  assert.ok(infection.steps.some(site => site.reach > 5 && Math.hypot(site.x - 5, site.z + 5) < 1));
  boss.x = 25; run(infection, sim, 10);
  assert.ok(infection.steps.some(site => site.reach > 5 && Math.hypot(site.x - 25, site.z + 5) < 6));
  boss.health = 0; run(infection, sim, 6);
  assert.equal(spread(infection.steps), 0);
});

test('a real mission starts healthy and nothing spreads during the first instructions', () => {
  const sim = new Simulation('artery', { ai: { seed: 1 } }), infection = new Infection();
  sim.start(); infection.setArea('artery');
  assert.equal(LIFE.lifeCount.value, 0);
  sim.tutorial ??= { step: 0 };
  run(infection, sim, 5);
  assert.equal(spread(infection.front), 0);
});

test('whatever stands in it takes it too, over the patch it already wears', () => {
  const material = new THREE.MeshStandardMaterial(), calls = [];
  material.onBeforeCompile = shader => { calls.push(shader); shader.fragmentShader += '// own'; };
  material.customProgramCacheKey = () => 'own';
  diseased(material); diseased(material);
  assert.equal(material.customProgramCacheKey(), 'own|diseased', 'and only once');
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  material.onBeforeCompile(shader);
  assert.equal(calls.length, 1);
  assert.match(shader.fragmentShader, /own$/);
  assert.match(shader.vertexShader, /vLife = lifeCorner/);
  assert.match(shader.fragmentShader, /vLife\.x \* \.94/);
  assert.equal(shader.uniforms.lifeSite, LIFE.lifeSite, 'every surface reads the same patches');
  // Glass keeps its own light, and ground and walls have their own reading of it.
  const glass = new THREE.MeshPhysicalMaterial({ transmission: .5 }), floor = new THREE.MeshPhysicalMaterial();
  floor.userData.ground = true;
  const root = new THREE.Group(), box = new THREE.BoxGeometry();
  root.add(new THREE.Mesh(box, glass), new THREE.Mesh(box, floor));
  infect(root, null, undefined);
  for (const kept of [glass, floor]) assert.ok(!String(kept.customProgramCacheKey()).includes('diseased'));
});

test('floor and walls read the infection, and never take a derivative inside a branch for it', () => {
  for (const patch of [m => patchGround(m, { time: { value: 0 }, area: 'lungs', maps: null, detail: { value: 1 } }), m => patchShell(m, { area: 'lungs', kind: 'wall', detail: { value: 1 } })]) {
    const material = new THREE.MeshPhysicalMaterial({ clearcoat: .4 });
    patch(material);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    material.onBeforeCompile(shader);
    assert.match(shader.fragmentShader, /vec2 lifeDx = dFdx\(\w+\), lifeDy = dFdy\(\w+\);\s*if \(lifeCount > 0/);
    assert.match(shader.fragmentShader, /lifeStained\(diffuseColor\.rgb/);
    assert.match(shader.fragmentShader, /lifeMended\(distance/);
    const reading = shader.fragmentShader.slice(shader.fragmentShader.indexOf('void lifeRead'), shader.fragmentShader.indexOf('vec3 lifeStained'));
    assert.doesNotMatch(reading, /dFd[xy]|texture2D|texture\(/);
    // Too far is found out before anything is read.
    assert.ok(reading.indexOf('continue;') < reading.indexOf('textureGrad'));
    assert.equal(shader.uniforms.lifeMap, LIFE.lifeMap);
  }
});

test('every arena is lit from its own side, low beyond its first node', () => {
  const ways = new Set();
  for (const area of AREAS) {
    const [round, up, strength] = KEY_LIGHT[area], way = keyDirection(area);
    assert.ok(Math.abs(way.length() - 1) < 1e-6 && up >= 10 && up <= 30 && strength > 1 && strength < 2, area);
    ways.add(`${round},${up}`);
    const sim = new Simulation(area, { ai: { seed: 1 } }); sim.start();
    const { player } = sim, nearest = Math.min(...TISSUE_NODES[area].map(node => {
      const x = node.x - player.x, z = node.z - player.z;
      return Math.acos((x * way.x + z * way.z) / Math.hypot(x, z) / Math.hypot(way.x, way.z));
    }));
    assert.ok(nearest < .12, `${area}: the light stands ${(nearest * 57.3).toFixed(0)} degrees beside the nearest node`);
  }
  assert.ok(ways.size >= AREAS.length);
});
