import assert from 'node:assert/strict';
import test from 'node:test';
import { Simulation } from '../dist/simulation.mjs';
import { CoopSimulation } from '../dist/coop-simulation.mjs';
import { CAMPAIGN_AREAS } from '../dist/coop-protocol.mjs';
import { applyDifficulty } from '../dist/difficulty.mjs';
import { CHAIN_SECONDS, GRADE_LINES, GRADE_PARTS, HARM_SECONDS, causeOfLoss, freshTally, gradeMission, knownTally, noteHarm, parseGrades, recordGrade } from '../dist/score.mjs';

const DT = 1 / 30;
// A mission under way with nothing in the field, and nothing on its way in.
function quiet(area = 'artery', options = {}) {
  const sim = new Simulation(area, { ai: { seed: 4 }, encounterSeed: 4, boosts: false, ...options });
  sim.start();
  sim.tutorial = sim.encounter = sim.encounterPlan = sim.field = null;
  sim.enemies.length = 0;
  sim.spawnIndex = 1e6;
  return sim;
}
const add = (sim, type, x, z) => { const enemy = sim.createEnemy(type, x, z); sim.enemies.push(enemy); return enemy; };
const fell = (sim, enemy, source = 'player', suit = sim) => sim.hitEnemy(enemy, 1e4, false, { x: enemy.x, y: enemy.y, z: enemy.z }, source, suit);

test('kills in quick succession are one chain, and the longest of them is kept', () => {
  const sim = quiet(), { player } = sim;
  for (let i = 0; i < 3; i++) { fell(sim, add(sim, 'virus', i * 3, -9)); sim.clock += CHAIN_SECONDS - .1; }
  assert.equal(player.bestChain, 3);
  sim.clock += .2;
  fell(sim, add(sim, 'virus', 0, -9));
  assert.equal(sim.chain.count, 1, 'a pause ends it');
  assert.equal(player.bestChain, 3);
  // A turret's kill is not the suit's.
  fell(sim, add(sim, 'virus', 0, -9), 'turret', null);
  assert.equal(sim.chain.count, 1);
});

test('the tally counts triggers and hits, the lowest tissue, and not the drill', () => {
  const sim = quiet(), { player } = sim;
  Object.assign(player, { x: 0, z: 12, yaw: 0, pitch: 0 });
  sim.step(DT, { fire: true });
  assert.deepEqual([sim.tally.shots, sim.tally.hits], [1, 0]);
  const near = add(sim, 'guard', 0, 6);
  near.heading = Math.PI;
  near.health = near.maxHealth = 1e6;
  for (let i = 0; i < 40 && !sim.tally.hits; i++) { near.x = player.x; near.z = player.z - 5; near.y = player.y; sim.step(DT, { fire: true }); }
  assert.ok(sim.tally.hits >= 1 && sim.tally.hits < sim.tally.shots);
  sim.damageNode(sim.nodes[1], 35);
  sim.nodes[1].health = 100;
  assert.equal(sim.tally.lowest, 65, 'mended tissue still counts at its worst');
  const drill = new Simulation('artery', { tutorial: true });
  drill.start();
  assert.equal(drill.tutorial, 'observe');
  drill.step(DT, { fire: true });
  assert.equal(drill.tally.shots, 0);
  // Nor does the time it takes: however long the lesson, the grade's clock starts when it is over.
  for (let t = 0; t < 30; t += DT) drill.step(DT, {});
  drill.tutorial = 'repair';
  drill.enemies = [];
  for (const node of drill.nodes) node.health = 100;
  drill.step(DT, {});
  assert.equal(drill.tutorial, null);
  assert.ok(drill.clock > 30);
  assert.equal(gradeMission({ area: 'artery', tally: drill.tally, clock: drill.clock + 200, player: {} }).parts[1].value, 200);
  drill.beginWave();
  assert.equal(knownTally(JSON.parse(JSON.stringify(drill.checkpoint)).tally).from, drill.tally.from);
});

test('a retry carries the tally on and counts as a loss, each time', () => {
  let sim = quiet();
  Object.assign(sim.tally, { shots: 40, hits: 30, lowest: 70 });
  sim.player.bestChain = 9;
  sim.beginWave();
  for (let lost = 1; lost <= 2; lost++) {
    const checkpoint = JSON.parse(JSON.stringify(sim.checkpoint));
    sim = new Simulation('artery', { boosts: false });
    sim.start(checkpoint);
    assert.deepEqual({ ...sim.tally }, { ...freshTally(), shots: 40, hits: 30, lowest: 70, downs: lost });
    assert.equal(sim.player.bestChain, 9);
  }
  // A checkpoint from before there was a tally.
  const old = JSON.parse(JSON.stringify(sim.checkpoint));
  delete old.tally;
  const later = new Simulation('artery', { boosts: false });
  later.start(old);
  assert.deepEqual({ ...later.tally }, { ...freshTally(), downs: 1 });
  assert.deepEqual(knownTally({ shots: 'many', lowest: 40, hits: -3 }), { ...freshTally(), lowest: 40, hits: 0 });
});

const perfect = { shots: 100, hits: 90, lowest: 100, downs: 0, secured: null };
test('a grade adds up its parts, and names the one with most to gain', () => {
  assert.equal(Object.values(GRADE_PARTS).reduce((a, b) => a + b), 100);
  for (const area of CAMPAIGN_AREAS) {
    const best = gradeMission({ area, tally: perfect, clock: 60, player: { bestChain: 60 } });
    assert.deepEqual([best.letter, best.points, best.improve], ['S', 100, null], area);
    const worst = gradeMission({ area, tally: { ...freshTally(), shots: 9, lowest: 0, downs: 9 }, clock: 4000, player: { bestChain: 0 } });
    assert.deepEqual([worst.letter, worst.points, worst.improve], ['C', 0, 'tissue'], area);
  }
  const wild = gradeMission({ area: 'lungs', tally: { ...perfect, hits: 25 }, clock: 60, player: { bestChain: 60 } });
  assert.deepEqual([wild.points, wild.improve], [80, 'accuracy']);
  assert.equal(wild.letter, 'A');
  assert.equal(wild.parts.reduce((sum, part) => sum + part.points, 0), wild.points);
  // Overtime costs no time: the clock stops where the mission could have been left.
  const stayed = gradeMission({ area: 'junction', tally: { ...perfect, secured: 100 }, clock: 900, player: { bestChain: 60 } });
  assert.equal(stayed.points, 100);
  // A squad's chain is its longest.
  assert.equal(gradeMission({ area: 'lungs', tally: perfect, clock: 60, player: { bestChain: 0 }, players: [{ bestChain: 60 }, {}] }).points, 100);
  // Nothing to grade: a server too old to send a tally, an arena this build does not know.
  assert.equal(gradeMission({ area: 'lungs', clock: 60, player: {} }), null);
  assert.equal(gradeMission({ area: 'spleen', tally: perfect, clock: 60, player: {} }), null);
});

test('saved grades keep the best for each arena and difficulty, and whatever cannot be read is dropped', () => {
  let kept = recordGrade({}, { area: 'lungs', difficulty: 'medium', letter: 'B', points: 61 });
  assert.ok(kept.best && !kept.previous);
  kept = recordGrade(kept.grades, { area: 'lungs', difficulty: 'hard', letter: 'C', points: 30 });
  assert.deepEqual(kept.grades, { lungs: { medium: { letter: 'B', points: 61 }, hard: { letter: 'C', points: 30 } } });
  const worse = recordGrade(kept.grades, { area: 'lungs', difficulty: 'medium', letter: 'C', points: 40 });
  assert.equal(worse.best, false);
  assert.equal(worse.grades, kept.grades);
  assert.equal(worse.previous.letter, 'B');
  const better = recordGrade(kept.grades, { area: 'lungs', difficulty: 'medium', letter: 'S', points: 97 });
  assert.deepEqual([better.best, better.previous.letter, better.grades.lungs.medium.letter, better.grades.lungs.hard.letter], [true, 'B', 'S', 'C']);
  assert.deepEqual(parseGrades(JSON.stringify(better.grades), CAMPAIGN_AREAS), better.grades);
  for (const raw of [null, '', 'nonsense', '[]', '7', 'null', '{"lungs":4}', '{"lungs":{"medium":null}}', '{"lungs":{"medium":{"letter":"Z","points":3}}}', '{"spleen":{"medium":{"letter":"S","points":90}}}']) assert.deepEqual(parseGrades(raw, CAMPAIGN_AREAS), {}, raw);
  assert.equal(parseGrades('{"ear":{"easy":{"letter":"S","points":400}}}', CAMPAIGN_AREAS).ear.easy.points, 100);
  assert.deepEqual(GRADE_LINES.map(([letter]) => letter), ['S', 'A', 'B', 'C']);
});

test('what a mission was lost to is whatever did most of the late harm to what fell', () => {
  const ledger = [], node = { id: 'left' }, suit = {};
  noteHarm(ledger, { type: 'spore' }, { player: suit, amount: 90, clock: 0 });
  noteHarm(ledger, { type: 'virus' }, { player: suit, amount: 20, clock: HARM_SECONDS + 1 });
  noteHarm(ledger, { type: 'virus', fragment: true }, { player: suit, amount: 15, clock: HARM_SECONDS + 2 });
  noteHarm(ledger, { type: 'virus', fragment: true }, { player: suit, amount: 15, clock: HARM_SECONDS + 2 });
  noteHarm(ledger, { type: 'bacillus' }, { node, amount: 99, clock: HARM_SECONDS + 2 });
  assert.equal(ledger.length, 4, 'and what is long past is forgotten');
  assert.equal(causeOfLoss(ledger, null, HARM_SECONDS + 2), 'splitter');
  assert.equal(causeOfLoss(ledger, 'left', HARM_SECONDS + 2), 'bacillus');
  assert.equal(causeOfLoss(ledger, 'right', HARM_SECONDS + 2), null);
});

test('a lost mission names its cause: a pathogen, a boss, the organ itself, or nothing', () => {
  const lose = (sim, harm) => { harm(sim); sim.step(DT, {}); assert.equal(sim.phase, 'lost'); return sim.downfall; };
  assert.equal(lose(quiet('lungs'), sim => sim.damageTarget(add(sim, 'filovirus', 0, 4), 'tissue', 1e5, undefined, undefined, sim.nodes[0])), 'filovirus');
  assert.equal(lose(quiet('lungs'), sim => sim.damageTarget(add(sim, 'virus', 0, 4), 'player', 1e5)), 'virus');
  assert.equal(lose(quiet('lungs'), sim => sim.damageTarget({ ...add(sim, 'virus', 0, 4), boss: 'bloom' }, 'player', 1e5)), 'boss:bloom');
  assert.equal(lose(quiet('stomach'), sim => sim.damageTarget(sim.player, 'player', 1e5, sim.player)), 'hazard');
  assert.equal(lose(quiet('lungs'), sim => sim.damageNode(sim.nodes[0], 1e5)), null);
});

test('co-op grades the squad, counts suits down, and sends either only with the result', () => {
  const sim = applyDifficulty(new CoopSimulation([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'lungs'), 'medium');
  sim.start();
  sim.spawnIndex = 1e6;
  sim.enemies = [];
  const [first, second] = sim.activeSuits();
  fell(sim, add(sim, 'virus', 0, 0), 'grenade', second);
  assert.equal(sim.events.findLast(event => event.type === 'kill').playerId, 'b', 'a grenade is its thrower\'s');
  assert.deepEqual([first.player.bestChain, second.player.bestChain], [0, 1]);
  const thrown = [];
  for (let t = 0; t < 4 && !thrown.length; t += DT) { sim.step(DT, t ? {} : { b: { stun: true } }); thrown.push(...sim.events.filter(event => event.type === 'stun')); }
  assert.equal(thrown[0]?.playerId, 'b', 'and so is a stun charge');
  first.player.health = 0;
  sim.step(DT, {});
  assert.equal(sim.tally.downs, 1);
  assert.ok(!('tally' in sim.snapshotFor('a')) && !('downfall' in sim.snapshotFor('a')));
  sim.endMission('won');
  const view = sim.snapshotFor('a');
  assert.equal(view.tally.downs, 1);
  assert.equal(view.players.find(player => player.id === 'b').bestChain, 1);
  assert.deepEqual(gradeMission(view), gradeMission(sim), 'the client grades as the server does');
});
