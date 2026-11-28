import test from 'node:test';
import assert from 'node:assert/strict';
import { CoopSimulation, PING } from '../dist/coop-simulation.mjs';
import { KEY_ACTIONS, PAD_ACTIONS } from '../dist/keybinds.mjs';

const squad = () => {
  const sim = new CoopSimulation([{ id: 'a', name: 'Alpha', suit: 'wraith' }, { id: 'b', name: 'Bravo' }], 'artery');
  sim.start();
  sim.spawnIndex = 1e6;
  sim.enemies = [];
  Object.assign(sim.players[0], { x: 0, z: 0, yaw: 0, pitch: 0 });
  return sim;
};
const pings = sim => sim.events.filter(event => event.type === 'ping');

test('a ping marks the pathogen under the crosshair and follows it until it dies', () => {
  const sim = squad();
  const virus = sim.createEnemy('virus', 0, -12, sim.nodes[0]);
  Object.assign(virus, { y: sim.players[0].y, speed: 0 });
  sim.enemies = [virus];
  sim.step(1 / 30, { a: { ping: true } });
  const [ping] = pings(sim);
  assert.equal(ping.kind, 'enemy');
  assert.equal(ping.enemyId, virus.id);
  assert.equal(ping.enemyType, 'virus');
  assert.equal(ping.suit, 'wraith');
  const shared = sim.snapshotFor('b').pings;
  assert.equal(shared.length, 1, 'the teammate sees it');
  virus.x = 5;
  sim.step(1 / 30, {});
  assert.equal(sim.snapshotFor('b').pings[0].x, virus.x, 'it rides on the pathogen');
  assert.ok(Math.abs(virus.x - 5) < .2);
  sim.enemies = [];
  sim.step(1 / 30, {});
  assert.equal(sim.snapshotFor('b').pings.length, 0, 'and goes when the pathogen does');
});

test('aiming at the floor pings a spot, near a node pings the node, and each player keeps one', () => {
  const sim = squad();
  const node = sim.nodes[0];
  sim.players[0].pitch = -.35;
  sim.step(1 / 30, { a: { ping: true } });
  const [spot] = pings(sim);
  assert.equal(spot.kind, 'location');
  assert.ok(spot.z < -2, 'ahead of the suit');
  // Standing near a node and aiming at its foot pings the node.
  Object.assign(sim.players[0], { x: node.x, z: node.z + 6, pitch: -.3 });
  for (let t = 0; t < PING.cooldown * 30 + 1; t++) sim.step(1 / 30, {});
  sim.step(1 / 30, { a: { ping: true } });
  const [defend] = pings(sim);
  assert.equal(defend.kind, 'node');
  assert.equal(defend.nodeId, node.id);
  assert.equal(sim.pings.length, 1, 'a new ping replaces the player\'s last one');
  // Pressing again inside the cooldown does nothing; aiming at the open sky pings nothing.
  sim.step(1 / 30, { a: { ping: true } });
  assert.equal(pings(sim).length, 0);
  for (let t = 0; t < PING.seconds * 30 + 1; t++) sim.step(1 / 30, {});
  assert.equal(sim.pings.length, 0, 'pings run out');
  sim.players[0].pitch = 1.2;
  sim.step(1 / 30, { a: { ping: true } });
  assert.equal(pings(sim).length, 0);
});

test('ping has a key and a controller button of its own', () => {
  const key = KEY_ACTIONS.find(([action]) => action === 'ping');
  const pad = PAD_ACTIONS.find(([action]) => action === 'ping');
  assert.equal(key[2], 'KeyZ');
  assert.equal(pad[2], 15);
  assert.equal(KEY_ACTIONS.filter(([, , code]) => code === 'KeyZ').length, 1);
  assert.equal(PAD_ACTIONS.filter(([, , button]) => button === 15).length, 1);
});
