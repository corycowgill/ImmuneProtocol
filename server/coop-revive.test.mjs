import test from 'node:test';
import assert from 'node:assert/strict';
import { CoopSimulation, REVIVE } from '../dist/coop-simulation.mjs';
import { JUNCTION_GASH_SITES } from '../dist/simulation.mjs';

const downNear = () => {
  const sim = new CoopSimulation([{ id: 'alpha' }, { id: 'bravo' }]);
  sim.start();
  sim.enemies.length = 0;
  const [alpha, bravo] = sim.players;
  bravo.health = 0;
  sim.updateSuitStatus();
  alpha.x = bravo.x + 1.2; alpha.z = bravo.z;
  return { sim, alpha, bravo };
};

test('holding the sealer on a downed teammate for five seconds revives them at a third of their health', () => {
  const { sim, alpha, bravo } = downNear();
  assert.equal(bravo.downed, true);
  const step = 1 / 30;
  for (let t = 0; t < REVIVE.seconds - .5; t += step) sim.updateRepair(step, true, sim.suitsById.get('alpha'));
  assert.equal(bravo.downed, true);
  assert.ok(bravo.reviveProgress > .85);
  const snapshot = sim.snapshotFor('alpha');
  assert.equal(snapshot.revive.id, 'bravo');
  assert.equal(snapshot.repairing, true);
  assert.equal(snapshot.repairTargetId, 'bravo');
  assert.ok(sim.snapshotFor('bravo').player.reviveProgress > .85);
  for (let t = 0; t < .6; t += step) sim.updateRepair(step, true, sim.suitsById.get('alpha'));
  assert.equal(bravo.downed, false);
  assert.equal(bravo.health, 33);
  assert.equal(bravo.reviveProgress, 0);
  assert.ok(sim.events.some(event => event.type === 'suit' && event.stage === 'revive' && event.targetId === 'bravo'));
  assert.equal(sim.attackPlayer('bravo'), bravo);
});

test('letting go or walking away loses the revive; a teammate out of reach is not revived', () => {
  const { sim, alpha, bravo } = downNear();
  const suit = sim.suitsById.get('alpha');
  for (let tick = 0; tick < 60; tick++) sim.updateRepair(1 / 30, true, suit);
  sim.updateRepair(1 / 30, false, suit);
  assert.equal(bravo.reviveProgress, 0);
  for (let tick = 0; tick < 60; tick++) sim.updateRepair(1 / 30, true, suit);
  alpha.x = bravo.x + REVIVE.radius + 1;
  sim.updateRepair(1 / 30, true, suit);
  assert.equal(bravo.reviveProgress, 0);
  assert.equal(sim.snapshotFor('alpha').revive, null);
  for (let tick = 0; tick < 200; tick++) sim.updateRepair(1 / 30, true, suit);
  assert.equal(bravo.downed, true);
});

test('the revive runs through the normal step with the repair input', () => {
  const { sim, bravo } = downNear();
  for (let tick = 0; tick < 30 * (REVIVE.seconds + .2); tick++) sim.step(1 / 30, { alpha: { repair: true } });
  assert.equal(bravo.downed, false);
  assert.equal(bravo.health, REVIVE.health);
});

test('a client is told that the gash is what its suit is sealing', () => {
  const sim = new CoopSimulation([{ id: 'alpha' }, { id: 'bravo' }], 'junction');
  sim.start();
  // A rod on its site opens the gash the way a mission does.
  const node = sim.nodes[0], site = JUNCTION_GASH_SITES.left;
  const rod = { id: 900, type: 'bacillus', x: site.x, y: site.y, z: site.z, attackAnchor: site, branch: 'left',
    node, nodeId: node.id, latched: true, action: 'bacillus-windup', attackCooldown: 0 };
  sim.advanceBacillus(rod, 1 / 60, { period: 2, tissueDamage: 4, y: 1 }, 1);
  assert.ok(sim.gash);
  Object.assign(sim.players[0], { x: sim.gash.x, z: sim.gash.z });
  sim.updateRepair(1 / 30, true, sim.suitsById.get('alpha'));
  const snapshot = sim.snapshotFor('alpha');
  assert.equal(snapshot.repairing, true);
  assert.ok(snapshot.gash.id);
  assert.equal(snapshot.repairTargetId, snapshot.gash.id);
});

test('a suit that goes down in the middle of a move does not finish it when it is back up', () => {
  const step = 1 / 30;
  const down = (input, ticks) => {
    const sim = new CoopSimulation([{ id: 'alpha' }, { id: 'bravo' }]);
    sim.start();
    const [alpha, bravo] = sim.players, suit = sim.suitsById.get('bravo');
    const run = (inputs, count = 1) => {
      const events = [];
      for (let tick = 0; tick < count; tick++) { sim.enemies.length = 0; sim.step(step, inputs); events.push(...sim.events.filter(event => event.playerId === 'bravo')); }
      return events;
    };
    run({ bravo: input });
    run({ bravo: { moveZ: input.moveZ, sprint: input.sprint } }, ticks);
    bravo.health = 0;
    sim.updateSuitStatus();
    run({}, 45);
    const lift = suit.ability.feet, { x, z } = bravo;
    alpha.x = bravo.x + 1.2; alpha.z = bravo.z;
    const events = run({ alpha: { repair: true } }, Math.ceil((REVIVE.seconds + .7) / step)).map(event => event.type);
    assert.equal(bravo.downed, false);
    return { lift, moved: Math.hypot(bravo.x - x, bravo.z - z), events };
  };
  assert.ok(!down({ melee: true }, 1).events.includes('melee'), 'no bash out of nowhere');
  assert.ok(!down({ grenade: true }, 0).events.includes('throw'), 'no throw either');
  assert.ok(down({ dash: true, moveZ: 1 }, 1).moved < .01, 'the rest of the dash is lost');
  assert.ok(down({ sprint: true, moveZ: 1, crouch: true }, 2).moved < .01, 'and of the slide');
  assert.ok(down({ jump: true }, 6).lift < .01, 'shot down in the air, it falls to the ground');
});
