import assert from 'node:assert/strict';
import test from 'node:test';
import { Simulation } from '../dist/simulation.mjs';
import { CoopSimulation } from '../dist/coop-simulation.mjs';
import { AIWorld } from '../dist/tactical-ai.mjs';
import { BOSS_TUNING, bossSuit, bossDamageThreat, moveBoss, segmentCircle, telegraph } from '../dist/boss-tactics.mjs';
import { clearSegment } from '../dist/ai-navigation.mjs';
import { ENTRANCE, LEVEL_BOSSES, BOSS_FLOATS, SCREAMER_SPOTS, entryPoint, spawnLevelBoss, stepLevelBoss, levelBossStatus } from '../dist/level-bosses.mjs';
import { createBrainBoss, hitBrainBoss, stepBrainBoss } from '../dist/brain-boss.mjs';
import { telegraphOutline } from '../dist/boss-telegraphs.mjs';
import { LUNG_BRONCHUS, curvePoint } from '../dist/artery-vessels.mjs';
import { roofHeight, roofScale } from '../dist/landmarks.mjs';

const DT = 1 / 60;
function fixture(area = 'artery', obstacles = [], sim = new Simulation(area)) {
  sim.start(); sim.enemies = []; sim.ai.dispose(); sim.obstacles = obstacles; sim.ai = new AIWorld(sim);
  Object.assign(sim.nodes[0], { x: 0, z: -25 });
  Object.assign(sim.player, { x: 0, z: 15, health: 100 });
  const boss = spawnLevelBoss(sim);
  // On its feet, its entrance over: these are about the fight.
  Object.assign(boss, { x: 0, z: 0, hidden: false, arrival: null, y: LEVEL_BOSSES[area].y });
  return { sim, boss };
}
function step(sim, boss, seconds, each = () => {}) {
  for (let i = 0; i < Math.ceil(seconds / DT); i++) {
    sim.clock += DT; sim.events = []; stepLevelBoss(sim, boss, DT); each();
  }
}

test('boss vision respects solid cover and keeps only a stale last sighting', () => {
  const { sim, boss } = fixture('lymph', [[5, 5, 2]]);
  assert.ok(bossSuit(sim, boss));
  const last = { ...boss.lastSeen };
  Object.assign(sim.player, { x: 10, z: 10 });
  assert.equal(bossSuit(sim, boss), null);
  assert.deepEqual(boss.lastSeen, last);
});

test('co-op boss focus is stable and recent attackers can earn threat after commitment', () => {
  const coop = new CoopSimulation([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  const { sim, boss } = fixture('artery', [], coop);
  Object.assign(sim.players[0], { x: 0, z: 15 }); Object.assign(sim.players[1], { x: 1, z: 15 });
  assert.equal(bossSuit(sim, boss).player.id, 'a');
  bossDamageThreat(boss, sim.players[1], 600, sim.clock);
  assert.equal(bossSuit(sim, boss).player.id, 'a');
  sim.clock += 3;
  assert.equal(bossSuit(sim, boss).player.id, 'b');
  sim.players[1].health = 0;
  assert.equal(bossSuit(sim, boss).player.id, 'a');
});

test('large ground bosses route around solids using their full collision footprint', () => {
  const { sim, boss } = fixture('colon', [[0, 0, 4]]);
  Object.assign(boss, { x: -14, z: 0 });
  let side = 0;
  for (let i = 0; i < 700; i++) {
    const before = { x: boss.x, z: boss.z }; sim.clock += DT;
    moveBoss(sim, boss, 14, 0, 5, DT, .3);
    assert.ok(clearSegment(sim.obstacles, before, boss, boss.radius - .01));
    side = Math.max(side, Math.abs(boss.z));
  }
  assert.ok(side > 6.5); assert.ok(Math.hypot(boss.x - 14, boss.z) < .4);
});

test('Titan charge uses swept collision, stops at cover and opens its armour', () => {
  const { sim, boss } = fixture('artery', [[0, 7, 2]]);
  Object.assign(boss, { state: 'charge', timer: 4, chargeX: 0, chargeZ: 1, damageScale: .4 });
  const health = sim.player.health;
  step(sim, boss, 1);
  assert.equal(boss.state, 'stunned'); assert.equal(boss.damageScale, 1.7);
  assert.ok(boss.z <= 7 - 2 - boss.radius + .1);
  assert.equal(sim.player.health, health, 'cover protects the suit behind it');
  assert.equal(segmentCircle({ x: -10, z: 0 }, { x: 10, z: 0 }, 0, 0, 1), .45);
});

test('Titan locks the announced co-op victim and commits the final windup direction', () => {
  const coop = new CoopSimulation([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  const { sim, boss } = fixture('artery', [], coop);
  Object.assign(sim.players[0], { x: 0, z: 15 }); Object.assign(sim.players[1], { x: 20, z: 15 });
  boss.cooldown = 0; step(sim, boss, DT);
  assert.equal(boss.state, 'aim'); assert.equal(boss.chargeTargetId, 'a');
  Object.assign(sim.players[1], { x: 1, z: 1 }); step(sim, boss, .5);
  assert.equal(boss.chargeTargetId, 'a');
  boss.timer = .3; const x = boss.chargeX, z = boss.chargeZ;
  sim.players[0].x = 20; step(sim, boss, .1);
  assert.equal(boss.chargeX, x); assert.equal(boss.chargeZ, z);
});

test('Leech interruption prevents the final drain tick and healing', () => {
  const { sim, boss } = fixture('junction');
  Object.assign(boss, { state: 'drain', timer: 8, strikeAt: 0, health: 1000, damageTaken: boss.maxHealth * .14 });
  const node = boss.node, health = boss.health, tissue = node.health;
  step(sim, boss, DT);
  assert.equal(boss.state, 'reel'); assert.equal(node.health, tissue); assert.equal(boss.health, health);
});

test('Mold Crown commits its volley point and cannot accumulate unlimited summons', () => {
  const { sim, boss } = fixture('lungs');
  boss.cooldown = 0; step(sim, boss, DT);
  const point = { ...boss.volleyPoint };
  Object.assign(sim.player, { x: 20, z: 25 });
  step(sim, boss, 2.7);
  assert.deepEqual(boss.volleyPoint, point); assert.ok(boss.shots >= 6);
  for (let i = 0; i < 20; i++) {
    boss.state = 'orbit'; boss.cooldown = 99; boss.seedAt = 0;
    step(sim, boss, DT);
  }
  assert.equal(sim.enemies.filter(e => e.summonedBy === boss.id).length, BOSS_TUNING.minions);
});

test('Drill locks an eruption footprint, stays hidden through warning, and exposes after it', () => {
  const { sim, boss } = fixture('stomach');
  Object.assign(boss, { state: 'burrowed', timer: DT / 2, goalX: 8, goalZ: 8, hidden: true, tremorAt: 0 });
  step(sim, boss, DT);
  assert.equal(boss.state, 'erupting'); assert.equal(boss.hidden, true);
  const footprint = { x: boss.x, z: boss.z };
  sim.hitEnemy(boss, 1000, false, boss, 'player', sim);
  assert.equal(boss.health, boss.maxHealth, 'hidden bosses ignore all damage entry points');
  step(sim, boss, .5);
  assert.deepEqual({ x: boss.x, z: boss.z }, footprint);
  step(sim, boss, .6);
  assert.equal(boss.state, 'surfaced'); assert.equal(boss.damageScale, 1.25);
});

test('Colossus slam can be dodged or blocked by cover and grants a recovery opening', () => {
  const { sim, boss } = fixture('colon', [[0, 4, 1.5]]);
  Object.assign(sim.player, { x: 0, z: 7 }); Object.assign(boss, { state: 'slam', timer: DT / 2, splits: 0, lastHurt: 0, seenDamage: 0 });
  const health = sim.player.health;
  step(sim, boss, DT);
  assert.equal(sim.player.health, health); assert.equal(boss.state, 'recover'); assert.equal(boss.damageScale, 1.2);
  step(sim, boss, 1.3); assert.equal(boss.damageScale, 1);
});

test('Colossus threshold summons are staggered instead of dumping all phases at once', () => {
  const { sim, boss } = fixture('colon'); step(sim, boss, DT);
  boss.health = boss.maxHealth * .1;
  step(sim, boss, .2); assert.equal(boss.splits, 1);
  step(sim, boss, 3.1); assert.equal(boss.splits, 2);
});

test('Macrophage pull is warned, breaks on cover, and never drags through it', () => {
  const { sim, boss } = fixture('lymph'); boss.cooldown = 0;
  step(sim, boss, DT); assert.equal(boss.state, 'pull-windup');
  const z = sim.player.z; step(sim, boss, .5); assert.equal(sim.player.z, z);
  sim.obstacles.push([0, 7, 2]); step(sim, boss, DT);
  assert.equal(boss.state, 'hunt'); assert.equal(sim.player.z, z);
});

test('Screamer cannot move its committed pulse origin, and has a post-pulse opening', () => {
  const { sim, boss } = fixture('ear');
  Object.assign(boss, { state: 'charge', timer: 1, spot: 0, moved: false, health: boss.maxHealth * .4 });
  const at = { x: boss.x, z: boss.z }; step(sim, boss, .5);
  assert.deepEqual({ x: boss.x, z: boss.z }, at);
  step(sim, boss, .6); assert.equal(boss.state, 'recover'); assert.equal(boss.damageScale, 1.2);
});

test('boss phase changes are monotonic across healing and telegraphs serialize for co-op', () => {
  const { sim, boss } = fixture(); boss.health *= .4; step(sim, boss, DT);
  assert.equal(boss.phase, 2); boss.health = boss.maxHealth; step(sim, boss, DT); assert.equal(boss.phase, 2);
  telegraph(boss, 'slam', 1, 9); const outline = telegraphOutline(boss.telegraph);
  assert.equal(outline.length, 32);
  assert.ok(outline.every(p => Math.abs(Math.hypot(p.x - boss.x, p.z - boss.z) - 9) < .001));
  assert.doesNotThrow(() => JSON.stringify(boss)); assert.equal(levelBossStatus(sim).remaining, 1);
});

test('Heart colonies wind up before spitting and a closing valve smothers a pending spit', () => {
  const sim = new Simulation('heart'); sim.start();
  const colony = sim.enemies.find(enemy => enemy.type === 'colony' && enemy.valveIndex === 0);
  colony.attackCooldown = .5;
  sim.clock = 4.5 + .8; sim.updateValves(); sim.advanceColonies(.1);
  assert.ok(sim.valve.valves[0].exposed); assert.ok(colony.charging); assert.equal(sim.projectiles.length, 0);
  sim.clock = 4.5 + 3.65; sim.updateValves(); sim.advanceColonies(.1);
  assert.equal(sim.valve.valves[0].phase, 'closed'); assert.equal(colony.charging, false);
  assert.equal(sim.projectiles.filter(shot => shot.owner === colony).length, 0);
});

test('Mega Virus rejects stale core/phase/cycle hits, sealed hits and repeated kill credit', () => {
  const sim = new Simulation('brain'); sim.start(); createBrainBoss(sim);
  const boss = sim.boss, before = boss.health;
  hitBrainBoss(sim, { vulnerable: true }, boss.weakPoint); assert.equal(boss.health, before);
  boss.state = 'exposed'; boss.openness = 1;
  const hit = { vulnerable: true, weakPointId: boss.weakPoint.id, phase: 1, cycle: boss.cycle };
  hitBrainBoss(sim, hit, boss.weakPoint, 1e4); assert.equal(boss.phase, 2);
  const second = boss.health; boss.state = 'exposed'; boss.openness = 1;
  hitBrainBoss(sim, hit, boss.weakPoint, 1e4); assert.equal(boss.health, second);
  sim.events = [];
  sim.detonate({ owner: sim, bossHit: hit, impact: boss.weakPoint, weapon: { splashRadius: 5, bodyDamage: 90, splashDamage: 100 } });
  assert.equal(boss.health, second); assert.equal(sim.events.some(e => e.type === 'shot' && e.hit), false, 'stale rockets do not show a false hit marker');
  hitBrainBoss(sim, { vulnerable: true }, boss.weakPoint, 1e4); assert.equal(boss.phase, 3);
  boss.state = 'exposed'; boss.openness = 1;
  hitBrainBoss(sim, { vulnerable: true }, boss.weakPoint, 1e4, sim);
  const score = sim.player.score;
  hitBrainBoss(sim, { vulnerable: true }, boss.weakPoint, 1e4, sim);
  assert.equal(score, 3000); assert.equal(sim.player.score, score); assert.equal(sim.player.kills, 1);
});

test('Mega Virus brood respects its exact cap at the boundary', () => {
  const sim = new Simulation('brain'); sim.start(); createBrainBoss(sim);
  for (let i = 0; i < 5; i++) sim.enemies.push(sim.createEnemy('virus', i * 2, 0));
  sim.boss.remaining = .01; stepBrainBoss(sim, .02);
  assert.equal(sim.enemies.length, 6);
});

test('every ground boss can reach tissue through its authored arena at full body clearance', () => {
  for (const [area, design] of Object.entries(LEVEL_BOSSES)) {
    if (BOSS_FLOATS.includes(design.id)) continue;
    const sim = new Simulation(area); sim.start(); sim.enemies = [];
    const boss = spawnLevelBoss(sim), node = boss.node;
    for (let i = 0; i < 3600 && Math.hypot(boss.x - node.x, boss.z - node.z) > 3.1; i++) {
      sim.clock += DT; moveBoss(sim, boss, node.x, node.z, 10, DT, 3);
    }
    assert.ok(Math.hypot(boss.x - node.x, boss.z - node.z) <= 3.1, area + ' boss reaches its objective');
    sim.ai.dispose();
  }
});

test('the Tapeworm draws its chain out of the hole one segment at a time, never two in one place', () => {
  const sim = new Simulation('intestines'); sim.start(); sim.enemies = [];
  const boss = spawnLevelBoss(sim), hole = { x: boss.x, z: boss.z };
  const segments = sim.enemies.filter(e => e.segmentOf).sort((a, b) => a.order - b.order), out = [];
  assert.ok(segments.every(segment => segment.hidden), 'all of it starts under the floor');
  step(sim, boss, ENTRANCE.length + 14, () => {
    sim.player.health = 100;
    const shown = segments.filter(segment => !segment.hidden);
    if (shown.length > out.length) {
      out.push(segments.indexOf(shown.at(-1)));
      assert.ok(Math.hypot(shown.at(-1).x - hole.x, shown.at(-1).z - hole.z) < .6, 'it comes out of the hole');
    }
    const chain = [boss, ...shown];
    for (let i = 1; i < chain.length; i++) assert.ok(Math.hypot(chain[i].x - chain[i - 1].x, chain[i].z - chain[i - 1].z) > 1.5 || chain[i].order > 1 && boss.biteWindup);
  });
  assert.deepEqual(out, [0, 1, 2, 3, 4, 5, 6]);
});

test('burrowing bosses are immune to environmental digestion as well as weapon damage', () => {
  const { sim, boss } = fixture('stomach'); boss.hidden = true;
  const before = boss.health;
  sim.engulfPathogens(.1, { x: boss.x, z: boss.z, radius: 10 }, 1e5);
  assert.equal(boss.health, before);
});

test('major boss windups reserve additional pressure so minions leave room for counterplay', () => {
  const { sim, boss } = fixture('colon');
  telegraph(boss, 'slam', 1.15, 9);
  const director = sim.ai.director; director.limit = 4;
  assert.equal(director.acquire({ id: 101 }, 'player'), true);
  sim.clock += .2; assert.equal(director.acquire({ id: 102 }, 'player'), true);
  sim.clock += .2; assert.equal(director.acquire({ id: 103 }, 'player'), false);
});

test('a walking boss gets round the scenery to wherever it is going', () => {
  // It used to cut a corner, touch the clot, and plan the same blocked step for ever.
  let seed = 9;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (const area of ['artery', 'colon', 'lymph', 'ear']) {
    const sim = new Simulation(area); sim.start(); sim.enemies = [];
    const boss = spawnLevelBoss(sim);
    const spot = () => {
      for (;;) {
        const angle = random() * 2 * Math.PI, reach = Math.sqrt(random()) * .85, p = { x: Math.cos(angle) * 55 * reach, z: Math.sin(angle) * 77 * reach };
        if (sim.obstacles.every(([x, z, r]) => Math.hypot(p.x - x, p.z - z) > r + boss.radius + .3)) return p;
      }
    };
    for (let trip = 0; trip < 25; trip++) {
      const to = spot(); Object.assign(boss, spot());
      let arrived = false;
      for (let i = 0; i < 45 / DT && !arrived; i++) { sim.clock += DT; arrived = moveBoss(sim, boss, to.x, to.z, 6, DT); }
      assert.ok(arrived, `${area} trip ${trip}: stopped at ${boss.x.toFixed(1)}, ${boss.z.toFixed(1)} on the way to ${to.x.toFixed(1)}, ${to.z.toFixed(1)}`);
    }
  }
});

test('the Screamer hangs over open floor and goes round the pillars, so it can be seen, shot and hidden from', () => {
  const sim = new Simulation('ear', { ai: { seed: 3 }, encounterSeed: 3 }); sim.start(); sim.enemies = [];
  const boss = spawnLevelBoss(sim), { x: width, z: depth } = Simulation.arena;
  for (const [sx, sz] of SCREAMER_SPOTS) {
    const spot = { x: sx * width, z: sz * depth };
    for (const [x, z, r] of sim.obstacles) assert.ok(Math.hypot(spot.x - x, spot.z - z) > r + boss.radius + 1, `${spot.x}, ${spot.z}`);
    let seen = 0, floor = 0;
    for (let x = -50; x <= 50; x += 5) for (let z = -70; z <= 70; z += 5) {
      if (Math.hypot(x / width, z / depth) > .97 || sim.obstacles.some(([ox, oz, r]) => Math.hypot(x - ox, z - oz) < r)) continue;
      floor++; if (clearSegment(sim.obstacles, spot, { x, z })) seen++;
    }
    assert.ok(seen / floor > .7, `${Math.round(100 * seen / floor)}% of the floor has a line to it`);
  }
  for (const health of [1, .4]) {
    boss.health = boss.maxHealth * health;
    step(sim, boss, 60, () => {
      sim.player.health = 100;
      for (const [x, z, r] of sim.obstacles) assert.ok(Math.hypot(boss.x - x, boss.z - z) > r + boss.radius - .05, 'inside a pillar');
    });
  }
});

// ---------------------------------------------------------------- the entrance

const arenas = Object.keys(LEVEL_BOSSES);
test('a boss breaks in on open ground in front of the squad, clear of everything that stands there', () => {
  let seed = 5;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (const area of arenas) {
    const sim = new Simulation(area), { radius } = LEVEL_BOSSES[area];
    sim.start(); sim.enemies = [];
    for (let i = 0; i < 24; i++) {
      const node = sim.nodes[i % sim.nodes.length], angle = random() * 6.28;
      const at = sim.ai.navigation.project(i % 2 ? { x: node.x + Math.sin(angle) * 6, z: node.z + Math.cos(angle) * 6 } : { x: (random() * 2 - 1) * 40, z: (random() * 2 - 1) * 60 });
      Object.assign(sim.player, at, { yaw: random() * 6.28 });
      sim.turret = { x: at.x - Math.sin(sim.player.yaw) * 24, z: at.z - Math.cos(sim.player.yaw) * 24 };
      const point = entryPoint(sim, radius), where = `${area} from ${at.x.toFixed(0)},${at.z.toFixed(0)}: `;
      const gap = Math.hypot(point.x - at.x, point.z - at.z);
      assert.ok(gap > ENTRANCE.near - .1 && gap < ENTRANCE.far + .1, where + gap.toFixed(1) + ' m off');
      assert.ok(clearSegment(sim.obstacles, sim.player, point, 0), where + 'in plain sight');
      assert.ok(clearSegment(sim.obstacles, point, point, radius), where + 'clear of the scenery');
      assert.ok(sim.nodes.every(node => Math.hypot(node.x - point.x, node.z - point.z) > radius + 6), where + 'clear of the tissue');
      assert.ok(Math.hypot(sim.turret.x - point.x, sim.turret.z - point.z) > radius + 1, where + 'clear of the turret');
      assert.ok(sim.groundUnder(point) <= .3, where + 'on level ground');
    }
    sim.ai.dispose();
  }
});

test('the Otolith Screamer comes through the roof clear of the cochlea', () => {
  const sim = new Simulation('ear'), { radius } = LEVEL_BOSSES.ear;
  sim.start(); sim.enemies = [];
  for (let x = -36; x <= 36; x += 12) for (let z = -60; z <= 60; z += 12) for (const yaw of [0, 1.6, 3.1, 4.7]) {
    const at = sim.ai.navigation.project({ x, z });
    Object.assign(sim.player, at, { yaw });
    const point = entryPoint(sim, radius, ENTRANCE.flown);
    // (Its coils hang from about -20 to 20 across, from -44 to -54 along; what stands beyond is behind them.)
    assert.ok(point.z >= -36 || Math.abs(point.x) >= 20 + radius, JSON.stringify({ x, z, yaw, point }));
    assert.ok(Math.hypot(point.x - at.x, point.z - at.z) < 45, 'in reach of the eye');
  }
  sim.ai.dispose();
});

test('the Mold Crown drops out of the lungs\' roof beside the bronchi, not behind them', () => {
  const sim = new Simulation('lungs'), { radius } = LEVEL_BOSSES.lungs, across = 1.45 * 1.3, up = 1.22 * 1.15;
  sim.start(); sim.enemies = [];
  // The pipes as organ-world.mjs draws them.
  const pipes = [-1, 1].flatMap(side => Array.from({ length: 121 }, (_, i) => {
    const [x, y, z] = curvePoint(LUNG_BRONCHUS.points, i / 120);
    return { x: side * x * across, y: y * up, z: z * across, r: (LUNG_BRONCHUS.radius + LUNG_BRONCHUS.widens * i / 120) * across };
  }));
  const hidden = (from, hole) => pipes.some(pipe => {
    const way = [hole.x - from.x, hole.y - from.y, hole.z - from.z], long = way.reduce((sum, v) => sum + v * v, 0);
    const t = Math.max(0, Math.min(1, ((pipe.x - from.x) * way[0] + (pipe.y - from.y) * way[1] + (pipe.z - from.z) * way[2]) / long));
    return Math.hypot(from.x + way[0] * t - pipe.x, from.y + way[1] * t - pipe.y, from.z + way[2] * t - pipe.z) < pipe.r;
  });
  let behind = 0, places = 0;
  for (let x = -36; x <= 36; x += 9) for (let z = -54; z <= 54; z += 9) for (const yaw of [.4, 2.5, 4.6]) {
    const at = sim.ai.navigation.project({ x, z });
    Object.assign(sim.player, at, { yaw });
    const point = entryPoint(sim, radius, ENTRANCE.flown), y = roofHeight(point.x, point.z, roofScale('lungs')) - .5;
    places++;
    if (hidden({ x: at.x, y: 1.7, z: at.z }, { ...point, y })) behind++;
  }
  assert.ok(behind / places < .04, `${behind} of ${places} behind a bronchus`);
  sim.ai.dispose();
});

test('a boss breaks in ahead of the suit when the ground there is open', () => {
  const { sim } = fixture('artery');
  for (const yaw of [0, .8, 2, 3.4, 5]) {
    Object.assign(sim.player, { x: 0, z: 0, yaw });
    sim.nodes.forEach((node, i) => Object.assign(node, { x: i * 3, z: 0 }));
    const { x, z } = entryPoint(sim), off = Math.atan2(-x, -z) - yaw;
    assert.ok(Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < .8, `facing ${yaw}`);
  }
});

test('a squad all sees the boss break in, and it comes up under none of them', () => {
  const sim = new CoopSimulation(['a', 'b', 'c'].map(id => ({ id, name: id })), 'colon');
  sim.start(); sim.enemies = [];
  [[0, 0], [6, 4], [18, -20]].forEach(([x, z], i) => Object.assign(sim.players[i], sim.ai.navigation.project({ x, z }), { yaw: i }));
  const point = entryPoint(sim, 3);
  for (const player of sim.players) assert.ok(Math.hypot(player.x - point.x, player.z - point.z) >= ENTRANCE.near - .1);
  assert.ok(sim.players.filter(player => clearSegment(sim.obstacles, player, point, 0)).length >= 2);
  // One that is down on the very spot is still somebody there.
  const [, second, third] = sim.players;
  Object.assign(second, { health: 0, x: 40, z: 60 });
  Object.assign(third, { health: 0, x: 40, z: 60 });
  Object.assign(second, entryPoint(sim, 3));
  const moved = entryPoint(sim, 3);
  assert.ok(Math.hypot(second.x - moved.x, second.z - moved.z) > 8, 'nor does it come up under a suit that is down');
});

for (const area of arenas) test(`${LEVEL_BOSSES[area].name}: it comes through, roars and only then fights`, () => {
  const sim = new Simulation(area); sim.start(); sim.enemies = [];
  const boss = spawnLevelBoss(sim), stages = [], hole = { x: boss.x, z: boss.z }, full = boss.health;
  assert.equal(sim.hitEnemy(boss, 50, false, boss, 'player', sim), sim.hitEnemy(boss, 50, false, boss, 'player', sim));
  assert.equal(boss.health, full, 'nothing reaches it under the floor');
  let shown = 0;
  step(sim, boss, ENTRANCE.length - DT, () => {
    stages.push(...sim.events.filter(e => e.type === 'levelBoss').map(e => e.stage));
    assert.ok(!sim.events.some(e => e.type === 'damage' || e.type === 'explosion'), 'it harms nobody yet');
    assert.equal(sim.projectiles.length, 0);
    assert.equal(boss.telegraph, null);
    assert.deepEqual([boss.x, boss.z], [hole.x, hole.z]);
    if (boss.hidden) return;
    shown ||= boss.arrival;
    sim.hitEnemy(boss, 400, false, boss, 'player', sim);
    const bearing = Math.atan2(sim.player.x - boss.x, sim.player.z - boss.z);
    assert.ok(Math.abs(boss.heading - bearing) < 1e-6, 'it faces the suit');
  });
  assert.deepEqual(stages, ['breach', 'roar']);
  assert.ok(Math.abs(shown - ENTRANCE.breach) < .03);
  assert.ok(boss.health >= full * ENTRANCE.keeps - 101, `however hard it is hit, it lives: ${boss.health}`);
  assert.equal(JSON.parse(JSON.stringify(boss.arrival)) > 2, true, 'a co-op client is told how far in it is');
  step(sim, boss, .1);
  assert.equal(boss.arrival, null);
  assert.notEqual(boss.state, 'enter');
  assert.ok(Math.abs(boss.y - LEVEL_BOSSES[area].y) < .6);
});

test('the boss bar fills as it comes through', () => {
  const sim = new Simulation('colon'); sim.start(); sim.enemies = [];
  const boss = spawnLevelBoss(sim), bar = [levelBossStatus(sim).health];
  step(sim, boss, 2, () => bar.push(levelBossStatus(sim).health));
  assert.equal(bar[0], 0);
  assert.ok(bar.every((value, i) => !i || value >= bar[i - 1]));
  assert.equal(bar.at(-1), boss.maxHealth);
});
