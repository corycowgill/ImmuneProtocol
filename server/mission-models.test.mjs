// A deployment loads the models of its own mission only (world-preparation.mjs areaModels). A
// species left out would be met as a bare sphere, so whole missions are played here, every way there
// is to play them, and everything they put in the arena must be on the list.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CAMPAIGN_AREAS } from '../dist/coop-protocol.mjs';
import { CoopSimulation } from '../dist/coop-simulation.mjs';
import { DIFFICULTIES, applyDifficulty } from '../dist/difficulty.mjs';
import { ENDLESS_AREAS, applyEndless } from '../dist/endless.mjs';
import { LEVEL_BOSSES } from '../dist/level-bosses.mjs';
import { Simulation } from '../dist/simulation.mjs';
import { areaModels } from '../dist/world-preparation.mjs';

const STEP = 1 / 20;
// Built from parts that carry no model of their own (nanobot-boss.mjs).
const BUILT = new Set(['nanobot-part']);

// Plays on until the mission is over or `until` says so, with a squad that cannot lose and that
// kills whatever has been about for `life` seconds. Long enough a life and nests hatch.
function playThrough(sim, { life = 1.5, until = () => false, limit = 60 * 20 * 14 } = {}) {
  const seen = { types: new Set(), stages: new Set(), kinds: new Set() };
  // What is made, not only what is standing when we look.
  const { createEnemy } = sim;
  sim.createEnemy = function (...args) {
    const enemy = createEnemy.apply(this, args);
    seen.types.add(enemy.type);
    return enemy;
  };
  sim.start();
  for (let i = 0; i < limit && ['combat', 'intermission'].includes(sim.phase) && !until(sim); i++) {
    sim.step(STEP, {});
    for (const event of sim.events) if (event.stage) seen.stages.add(event.type + ':' + event.stage);
    for (const enemy of [...sim.enemies]) {
      seen.types.add(enemy.type);
      if (enemy.nest) seen.kinds.add('nest');
      if (enemy.fragment) seen.kinds.add('fragment');
      if (enemy.boss) seen.kinds.add('boss');
      if (enemy.elite) seen.kinds.add('elite');
      enemy.testAge = (enemy.testAge ?? 0) + STEP;
      if (enemy.testAge < (enemy.nest ? life * 8 : life) || !sim.enemies.includes(enemy)) continue;
      enemy.hidden = false;
      enemy.damageScale = 1;
      sim.hitEnemy(enemy, 1e9, false, enemy, 'player', sim.suits?.[0] ?? sim, true);
    }
    if (sim.boss?.state === 'exposed') sim.boss.health = 0, sim.boss.phase = 3, sim.boss.state = 'defeated', sim.boss.remaining = 0;
    if (sim.gastric?.stage === 'intake' || sim.gastric?.stage === 'drain') {
      const valve = sim.gastric[sim.gastric.stage];
      valve.points = sim.gastric.sealPoints;
      sim.gastric.stage = sim.gastric.stage === 'intake' ? 'drain' : 'draining';
      if (sim.gastric.stage === 'draining') sim.gastric.remaining = 2;
    }
    for (const port of sim.airway?.ports ?? []) port.open = true;
    if (sim.extractionPending) { seen.stages.add('overtime'); sim.chooseExtraction('stay'); }
    for (const suit of sim.suits ?? [sim]) { suit.player.health = 100; suit.player.downed = false; }
    for (const node of sim.nodes) node.health = 100;
  }
  return seen;
}

function check(area, seen, how) {
  const listed = new Set(areaModels(area));
  for (const type of seen.types) if (!BUILT.has(type)) assert.ok(listed.has(type), `${area}, ${how}: ${type} is met but not loaded`);
}

for (const area of CAMPAIGN_AREAS) {
  test('every pathogen met is loaded for its mission: ' + area, () => {
    const levels = Object.keys(DIFFICULTIES), all = { kinds: new Set(), stages: new Set() };
    const play = (how, sim, options) => {
      const seen = playThrough(sim, options);
      check(area, seen, how);
      for (const key of ['kinds', 'stages']) for (const item of seen[key]) all[key].add(item);
    };
    for (const level of [levels[0], levels.at(-1)]) play(level, applyDifficulty(new Simulation(area), level));
    // Slowly, so that nests hatch and elites have time to act.
    play('slowly', new Simulation(area), { life: 9 });
    const squad = ['a', 'b', 'c'].map(id => ({ id, name: id }));
    play('co-op', new CoopSimulation(squad, area));
    if (area === 'brain') play('boss practice', new Simulation(area, { bossPractice: true }));
    if (area === 'artery') play('training', new Simulation(area, { tutorial: true }));
    if (ENDLESS_AREAS.includes(area)) {
      play('endless', applyDifficulty(applyEndless(new Simulation(area)), levels.at(-1)), { until: sim => sim.wave > 10, limit: 60 * 20 * 20 });
      play('co-op endless', applyEndless(new CoopSimulation(squad, area)), { until: sim => sim.wave > 6, limit: 60 * 20 * 20 });
    }
    // The ways a mission can surprise: this has to have met them, or it proves nothing.
    // (Nests keep to the arenas of plain waves: field-objectives.mjs.)
    if (!['junction', 'heart', 'stomach'].includes(area)) assert.ok(all.kinds.has('nest'), 'a nest took root');
    if (LEVEL_BOSSES[area]) assert.ok(all.kinds.has('boss'), 'its boss came');
    if (area === 'junction') assert.ok(all.stages.has('overtime'), 'overtime was played');
    if (area === 'lungs') assert.ok(all.stages.has('airway:reinforcements'), 'the airway was attacked');
    if (area === 'stomach') assert.ok([...all.stages].some(stage => /counterattack-arrival/.test(stage)) && [...all.stages].some(stage => /flank/.test(stage)), 'the valves were attacked');
  });
}
