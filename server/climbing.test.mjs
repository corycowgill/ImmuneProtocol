import assert from 'node:assert/strict';
import test from 'node:test';
import { ARENA, Simulation } from '../dist/simulation.mjs';
import { abilityState } from '../dist/abilities.mjs';
import { clearSegment } from '../dist/ai-navigation.mjs';
import { solidGround, solidSpan, suitSolids } from '../dist/solids.mjs';
import { arenaObstacles } from '../dist/simulation.mjs';

const DT = 1 / 30;
function field(area) {
  const sim = new Simulation(area);
  sim.start();
  sim.tutorial = null;
  sim.enemies = [];
  sim.spawnIndex = 1e9;
  return sim;
}
const go = (sim, seconds, input) => {
  const events = [];
  for (let t = 0; t < seconds; t += DT) {
    sim.events = [];
    sim.movePlayer(DT, input);
    events.push(...sim.events);
  }
  return events;
};
// Stands the suit `gap` metres off a solid's edge, facing its centre.
function faceSolid(sim, solid, gap = 2) {
  const p = sim.player;
  Object.assign(abilityState(sim), { feet: 0, airborne: false, vy: 0, mantle: null });
  p.x = solid.x;
  p.z = solid.z + solid.r + gap;
  p.yaw = 0;
}

test('a clot is a wall to walk into, but a jump at it grabs the edge and climbs on top', () => {
  const sim = field('artery');
  const clot = sim.solids[2];
  faceSolid(sim, clot, 3);
  go(sim, 1.2, { moveZ: 1 });
  assert.equal(sim.player.feet, 0, 'walking alone does not climb it');
  assert.ok(Math.hypot(sim.player.x - clot.x, sim.player.z - clot.z) > clot.r * .9, 'it stops at the side');
  const events = [...go(sim, DT, { moveZ: 1, jump: true }), ...go(sim, .5, { moveZ: 1 })];
  assert.ok(events.some(event => event.type === 'mantle'), 'it grabs the ledge');
  go(sim, .4, { moveZ: 1 });
  assert.ok(sim.player.feet > 1.4, 'standing up on the clot');
  // And walks over the top and down the far side.
  go(sim, 2.5, { moveZ: 1 });
  assert.ok(sim.player.z < clot.z - clot.r, 'over the far side');
});

test('no firing while the hands are on the ledge', () => {
  const sim = field('artery');
  faceSolid(sim, sim.solids[2], .3);
  sim.player.ammo = 30;
  let climbed = false, shotsWhileClimbing = 0;
  for (let t = 0; t < 1; t += DT) {
    sim.events = [];
    sim.movePlayer(DT, { moveZ: 1, jump: t < DT });
    const before = sim.player.ammo;
    if (sim.player.mantling) { climbed = true; sim.fireCooldown = 0; sim.updateRifle(DT, { fire: true }, false); if (sim.player.ammo < before) shotsWhileClimbing++; }
  }
  assert.ok(climbed);
  assert.equal(shotsWhileClimbing, 0);
});

test('pillars stay walls: no standing on them and no climbing them', () => {
  const sim = field('lungs');
  const column = sim.solids[0];
  assert.equal(column.kind, 'pillar');
  faceSolid(sim, column, 1);
  const events = [...go(sim, .6, { moveZ: 1 }), ...go(sim, DT, { moveZ: 1, jump: true }), ...go(sim, 1, { moveZ: 1 })];
  assert.ok(!events.some(event => event.type === 'mantle'));
  assert.ok(Math.hypot(sim.player.x - column.x, sim.player.z - column.z) >= column.r - 1e-6);
  assert.equal(sim.player.feet, 0);
});

// The stretches of vessel a suit can get to: some come up out of the wall's foot, outside its floor.
const withinReach = solid => solid.kind === 'tube' && Math.hypot(solid.x / ARENA.x, solid.z / ARENA.z) < 1;

test('the artery vessels: climb onto a low run, walk under a high one', () => {
  const sim = field('artery');
  const tubes = sim.solids.filter(withinReach);
  const low = tubes.find(tube => tube.c + tube.half > .9 && tube.c + tube.half < 1.3 && tube.r > 2);
  faceSolid(sim, low, 1);
  const events = [...go(sim, DT, { moveZ: 1, jump: true }), ...go(sim, 1.2, { moveZ: 1 })];
  assert.ok(events.some(event => event.type === 'mantle'), 'it climbs onto the low vessel');
  // A stretch whose underside clears the suit's head is walked straight under.
  // (One the suit comes at from the side, rather than along its own low end.)
  const high = tubes.find(tube => tube.c - tube.half > 3.4 && tube.c - tube.half < 4 && tube.r > 1 && solidGround(sim.solids, tube.x, tube.z + tube.r + 1, 0) === 0);
  assert.ok(solidSpan(high, high.x, high.z), 'it is over that spot');
  faceSolid(sim, high, 1);
  go(sim, 1, { moveZ: 1 });
  assert.equal(sim.player.feet, 0);
  assert.ok(sim.player.z < high.z, 'under and past its centre line');
});

test('clot, mound and biofilm solids match what each arena draws; other arenas only have pillars', () => {
  for (const area of ['artery', 'stomach', 'colon']) {
    const solids = suitSolids(area, arenaObstacles(area)).filter(solid => solid.kind === 'dome');
    assert.equal(solids.length, arenaObstacles(area).length, area);
    for (const solid of solids) {
      const top = solid.c + solid.half;
      assert.ok(top > 1.4 && top < 3.2, `${area} dome top ${top.toFixed(2)} is a climbable height`);
    }
  }
  for (const area of ['lungs', 'intestines', 'lymph', 'ear', 'brain', 'heart']) {
    assert.ok(suitSolids(area, arenaObstacles(area)).every(solid => solid.kind === 'pillar'), area);
  }
});

test('a suit up on a clot can be seen and hit; spit passes over a clot below it', () => {
  const sim = field('artery');
  const clot = sim.solids[2];
  const perched = { x: clot.x, z: clot.z, feet: clot.c + clot.half };
  const enemy = { x: clot.x, z: clot.z + clot.r + 6 };
  assert.equal(clearSegment(sim.obstacles, enemy, perched), true, 'in plain view up there');
  assert.equal(clearSegment(sim.obstacles, enemy, { x: clot.x, z: clot.z - clot.r - 3, feet: 0 }), false, 'but the clot hides a suit behind it');
});

test('floating pathogens fly up and over to attack a suit standing on a clot', () => {
  for (const type of ['virus', 'spore']) {
    const sim = new Simulation('artery', { ai: { seed: 4 } });
    sim.start();
    sim.tutorial = null;
    sim.spawnIndex = 1e9;
    const clot = sim.solids[2], player = sim.player;
    const state = abilityState(sim);
    Object.assign(state, { feet: clot.c + clot.half, airborne: false, vy: 0, mantle: null });
    Object.assign(player, { x: clot.x, z: clot.z, y: state.eye + state.feet, feet: state.feet });
    sim.enemies = [sim.createEnemy(type, clot.x + 7, clot.z + 2, sim.nodes[0])];
    const health = player.health;
    let highest = 0;
    for (let t = 0; t < 14 && sim.enemies.length; t += DT) {
      sim.step(DT, {});
      highest = Math.max(highest, sim.enemies[0]?.y ?? 0);
    }
    assert.ok(player.health < health, `${type}: the suit on the clot is hit`);
    assert.ok(highest > clot.c + clot.half, `${type}: it rises above the clot`);
  }
});

test('crawlers climb a clot after a suit on it, and rogue bots shoot down onto it', () => {
  for (const [type, dx] of [['crawler', 7], ['rogue-bot', 9]]) {
    const sim = new Simulation('artery', { ai: { seed: 4 } });
    sim.start();
    sim.tutorial = null;
    sim.spawnIndex = 1e9;
    const clot = sim.solids[2], player = sim.player;
    const state = abilityState(sim);
    Object.assign(state, { feet: clot.c + clot.half, airborne: false, vy: 0, mantle: null });
    Object.assign(player, { x: clot.x, z: clot.z, y: state.eye + state.feet, feet: state.feet });
    sim.enemies = [sim.createEnemy(type, clot.x + dx, clot.z + 2, sim.nodes[0])];
    const health = player.health;
    let highest = 0;
    for (let t = 0; t < 10 && sim.enemies.length; t += DT) {
      sim.step(DT, {});
      highest = Math.max(highest, sim.enemies[0]?.y ?? 0);
    }
    assert.ok(player.health < health, `${type}: the suit on the clot is hit`);
    if (type === 'crawler') assert.ok(highest > 1.5, 'the crawler walked up onto the clot');
  }
});

test('a suit walks up a rising vessel only as far as the climbing ceiling', async () => {
  const { CLIMB_CEILING } = await import('../dist/abilities.mjs');
  const sim = new Simulation('artery');
  sim.start();
  sim.tutorial = null;
  sim.enemies = [];
  sim.spawnIndex = 1e9;
  // The run of tube samples that climbs from the floor; stand on its low end facing up it.
  const tubes = sim.solids.filter(withinReach);
  const top = tube => tube.c + tube.half;
  const start = tubes.findIndex(tube => top(tube) < 1.6 && top(tube) > .6 && tube.r > 2);
  assert.ok(start >= 0);
  const low = tubes[start];
  const up = tubes.slice(start).find(tube => top(tube) > CLIMB_CEILING + 1);
  const state = abilityState(sim);
  Object.assign(state, { feet: low.c + low.half, airborne: false, vy: 0, mantle: null });
  Object.assign(sim.player, { x: low.x, z: low.z, feet: state.feet });
  sim.player.yaw = Math.atan2(-(up.x - low.x), -(up.z - low.z));
  let highest = 0;
  for (let t = 0; t < 8; t += DT) { sim.events = []; sim.movePlayer(DT, { moveZ: 1 }); highest = Math.max(highest, sim.player.feet); }
  assert.ok(highest > 1.5, `it walks up the vessel (${highest.toFixed(2)} m)`);
  assert.ok(highest <= CLIMB_CEILING + .05, `but not past ${CLIMB_CEILING} m`);
});

test('every arena has ledges a jump and a grab tall, and each one can be climbed', async () => {
  const { TERRAIN } = await import('../dist/terrain.mjs');
  for (const area of ['junction', 'heart', 'lungs', 'intestines', 'lymph', 'ear', 'brain']) {
    const ledges = TERRAIN[area].filter(piece => piece.ledge);
    assert.equal(ledges.length, 3, area);
    for (const piece of ledges) {
      const sim = new Simulation(area);
      sim.start();
      sim.tutorial = null;
      sim.enemies = [];
      sim.spawnIndex = 1e9;
      const state = abilityState(sim);
      Object.assign(state, { feet: 0, airborne: false, vy: 0, mantle: null });
      Object.assign(sim.player, { x: piece.x, z: piece.z + piece.radius + 2.5, yaw: 0 });
      go(sim, .5, { moveZ: 1 });
      assert.ok(sim.player.feet < .5, `${area}: too tall to walk or hop onto`);
      go(sim, DT, { moveZ: 1, jump: true });
      go(sim, 1.2, { moveZ: 1 });
      assert.ok(Math.abs(sim.player.feet - piece.top) < .1, `${area}: climbed the ${piece.top} m ledge (feet ${sim.player.feet.toFixed(2)})`);
    }
  }
});

test('a jump at something waist-high and thin vaults clean over it; a deep one is climbed onto', () => {
  for (const [r, vaults] of [[.45, true], [3, false]]) {
    const sim = new Simulation('artery');
    sim.start();
    sim.tutorial = null;
    sim.enemies = [];
    sim.spawnIndex = 1e9;
    // A log (or a broad mound) about a metre high on open floor.
    const log = Object.freeze({ x: 0, z: 40, r, c: -.2, half: 1.25, kind: 'dome' });
    sim.solids = [...sim.solids, log];
    Object.assign(abilityState(sim), { feet: 0, airborne: false, vy: 0, mantle: null });
    Object.assign(sim.player, { x: 0, z: 40 + r + 1.2, yaw: 0 });
    let highest = 0;
    const events = [...go(sim, .15, { moveZ: 1 }), ...go(sim, DT, { moveZ: 1, jump: true })];
    for (let t = 0; t < 1.2; t += DT) { events.push(...go(sim, DT, { moveZ: 1 })); if (!sim.player.mantling) highest = Math.max(highest, sim.player.feet); }
    const mantle = events.find(event => event.type === 'mantle');
    assert.ok(mantle, `r ${r}: it grabbed the edge`);
    assert.equal(!!mantle.vault, vaults, `r ${r}: ${vaults ? 'vaults' : 'climbs'}`);
    if (vaults) assert.ok(sim.player.z < 40 - r && sim.player.feet < .3, 'over and down the far side');
    else assert.ok(highest > .8, 'up on top');
  }
});

test('a jump under a vessel ends where the head meets it, and never on top of it', () => {
  const sim = field('artery');
  let jumped = 0;
  for (const { x, z } of sim.solids.filter(solid => withinReach(solid) && solid.c - solid.half > 1.9 && solid.c - solid.half < 2.9)) {
    // (Not where a lower stretch beside it already fills the place.)
    if (solidGround(sim.solids, x, z, 0) > 0) continue;
    Object.assign(sim.player, { x, z });
    Object.assign(abilityState(sim), { feet: 0, airborne: false, vy: 0, mantle: null });
    const under = Math.min(...sim.solids.map(solid => solidSpan(solid, x, z)?.[0] ?? Infinity));
    let top = 0;
    for (let i = 0; i < 30; i++) { go(sim, DT, { jump: !i }); top = Math.max(top, sim.player.feet); }
    assert.ok(top + 1.85 <= under, `the head reaches ${(top + 1.85).toFixed(2)} under a vessel at ${under.toFixed(2)}`);
    assert.equal(sim.player.feet, 0, 'and it lands where it stood');
    jumped++;
  }
  assert.ok(jumped > 10, `${jumped} places tried`);
});
