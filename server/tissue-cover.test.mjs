import assert from 'node:assert/strict';
import test from 'node:test';
import { Simulation, TISSUE_BLOCK_RADIUS } from '../dist/simulation.mjs';

// Aims the suit straight at a point and traces one perfectly accurate ray.
function shoot(sim, at) {
  const player = sim.player;
  const dx = at.x - player.x, dy = at.y - player.y, dz = at.z - player.z;
  const length = Math.hypot(dx, dy, dz);
  return sim.traceRay(player, { x: dx / length, y: dy / length, z: dz / length }, true, sim.weapon);
}

function field() {
  const sim = new Simulation('artery', { ai: { seed: 3 } });
  sim.start();
  sim.tutorial = null;
  sim.enemies = [];
  return sim;
}

test('a pathogen hiding behind a tissue node cannot be shot through it', () => {
  const sim = field();
  const node = sim.nodes[0];
  Object.assign(sim.player, { x: node.x, y: node.y, z: node.z + 12 });
  const enemy = sim.createEnemy('virus', node.x, node.z - 4, node);
  enemy.y = node.y;
  sim.enemies.push(enemy);
  const shot = shoot(sim, enemy);
  assert.equal(shot.target, undefined);
  assert.ok(Math.abs(shot.distance - (12 - TISSUE_BLOCK_RADIUS)) < 1e-6);
});

test('a clear line past the node still hits, and so does a pathogen in front of it', () => {
  const sim = field();
  const node = sim.nodes[0];
  Object.assign(sim.player, { x: node.x, y: node.y, z: node.z + 12 });
  const flanking = sim.createEnemy('virus', node.x + 4, node.z - 4, node);
  flanking.y = node.y;
  const front = sim.createEnemy('bacillus', node.x, node.z + 2.2, node);
  front.y = node.y;
  sim.enemies.push(flanking, front);
  assert.equal(shoot(sim, flanking).target, flanking);
  assert.equal(shoot(sim, front).target, front);
});

test('a suit repairing from inside a node can still shoot out of it', () => {
  const sim = field();
  const node = sim.nodes[0];
  Object.assign(sim.player, { x: node.x, y: node.y, z: node.z + .5 });
  const enemy = sim.createEnemy('virus', node.x, node.z - 6, node);
  enemy.y = node.y;
  sim.enemies.push(enemy);
  assert.equal(shoot(sim, enemy).target, enemy);
});

test('neither half of a splitter that dies against a node is left inside it, out of reach of every shot', () => {
  for (let k = 0; k < 24; k++) {
    const sim = field(), node = sim.nodes[k % sim.nodes.length];
    sim.player.health = 1e9; sim.spawnCountdown = 1e9; sim.encounter = null; sim.field = null;
    Object.assign(sim.player, { x: node.x, z: node.z + 30 });
    // As it strikes, 1.3 m from the node's centre, whichever way it happens to face.
    const bearing = k * 2.4, splitter = sim.createEnemy('splitter', node.x + Math.sin(bearing) * 1.3, node.z + Math.cos(bearing) * 1.3, node);
    splitter.heading = k / 24 * Math.PI * 2;
    sim.enemies.push(splitter);
    sim.hitEnemy(splitter, 1e4, false, splitter, 'player', sim);
    assert.equal(sim.enemies.length, 2);
    let inside = 0;
    for (let i = 0; i < 300; i++) {
      node.health = 100;
      sim.advanceEnemies(1 / 30);
      const swallowed = sim.enemies.some(half => ![0, 1, 2, 3, 4, 5, 6, 7].some(side => {
        Object.assign(sim.player, { x: half.x + Math.cos(side / 4 * Math.PI) * 6, y: 1.7, z: half.z + Math.sin(side / 4 * Math.PI) * 6 });
        const others = sim.enemies; sim.enemies = [half];
        const hit = shoot(sim, half).target === half;
        sim.enemies = others;
        return hit;
      }));
      Object.assign(sim.player, { x: node.x, z: node.z + 30 });
      inside = swallowed ? inside + 1 : 0;
      assert.ok(inside < 15, `half a second out of reach, facing ${k * 15} degrees`);
    }
  }
});

test('a pathogen that ends up inside a node comes back out as it strikes', () => {
  const sim = field(), node = sim.nodes[0];
  const enemy = sim.createEnemy('virus', node.x + .3, node.z - .2, node);
  sim.startEnemyAttack(enemy, node, 'tissue');
  const { attackPoint } = enemy;
  assert.ok(Math.abs(Math.hypot(attackPoint.x - node.x, attackPoint.z - node.z) - 1.3) < 1e-9);
  assert.ok(attackPoint.x > node.x && attackPoint.z < node.z, 'on the side it was on');
});
