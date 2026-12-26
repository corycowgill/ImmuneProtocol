import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { Simulation } from '../dist/simulation.mjs';
import { TimeWarp, lastKill } from '../dist/time-warp.mjs';

const FRAME = 1000 / 60;
const kill = (x, z, source = 'player') => ({ type: 'kill', id: 1, source, x, y: 1, z });
const over = { type: 'outro', stage: 'start' };
const field = (extra = {}) => ({ phase: 'combat', remaining: 0, outro: null, obstacles: [], player: { x: 0, y: 1, z: 0, yaw: 0 }, ...extra });

test('time holds only for a last kill of the player\'s own, in front of them, near and in plain sight', () => {
  assert.ok(lastKill([kill(0, -20), over], field()));
  assert.ok(lastKill([kill(6, -20), over], field()));
  for (const source of ['melee', 'grenade', 'stun', 'boost']) assert.ok(lastKill([kill(0, -12, source), over], field()), source);
  for (const source of ['turret', 'immune', 'drone']) assert.equal(lastKill([kill(0, -12, source), over], field()), null, source);
  assert.equal(lastKill([kill(0, 20), over], field()), null, 'behind the player');
  assert.equal(lastKill([kill(20, -5), over], field()), null, 'at the edge of the eye');
  assert.equal(lastKill([kill(0, -70), over], field()), null, 'a speck far off');
  assert.ok(lastKill([kill(0, 1.2), over], field()), 'a bash at arm\'s length counts whichever way it fell');
  assert.equal(lastKill([kill(0, -20), over], field({ obstacles: [[0, -10, 2, 4]] })), null, 'behind a column');
  assert.equal(lastKill([over], field()), null);
});

test('it is the kill that counts, not the last enemy round still in the air; and one more to come means no', () => {
  assert.ok(lastKill([kill(0, -20)], field()));
  assert.equal(lastKill([kill(0, -20)], field({ remaining: 1 })), null);
  assert.equal(lastKill([kill(0, -20)], field({ boss: { remaining: 3 } })), null);
  assert.equal(lastKill([kill(0, -20)], field({ tutorial: 'observe' })), null, 'not in training');
  assert.equal(lastKill([kill(0, -20)], field({ phase: 'lost' })), null, 'not when the mission was lost in the same step');
  assert.equal(lastKill([kill(0, -20)], field({ outro: { remaining: 3 } })), null, 'the countdown is already running');
});

test('slowed time lasts about a third of a second, eases back without a jump and hands over to full speed', () => {
  for (const [final, hold, all] of [[false, 340, 700], [true, 460, 900]]) {
    const warp = new TimeWarp();
    assert.equal(warp.scale(0), 1);
    warp.note([kill(0, -9), over], kill(0, -9), 1000, final);
    let before = null, lost = 0;
    for (let now = 1000; now < 1000 + all + 200; now += FRAME) {
      const scale = warp.scale(now);
      assert.ok(scale > .1 && scale <= 1);
      if (now < 1000 + hold) assert.ok(scale < .3);
      if (before != null) assert.ok(scale >= before - 1e-9 && scale - before < .12, `a jump of ${scale - before}`);
      before = scale; lost += (1 - scale) * FRAME;
    }
    assert.equal(before, 1);
    assert.ok(lost < 650, `the fight runs ${Math.round(lost)} ms late in all`);
  }
});

test('a dodge and a bash slow time as they did, and a bash does not cut the longer ones short', () => {
  const warp = new TimeWarp();
  warp.note([{ type: 'dodge' }], null, 0);
  assert.equal(warp.scale(379), .3);
  warp.note([{ type: 'melee', hits: 1 }], null, 300);
  assert.equal(warp.scale(370), .3);
  assert.equal(warp.scale(381), 1);
  warp.note([{ type: 'melee', hits: 1 }], null, 500);
  assert.equal(warp.scale(559), .08);
  assert.equal(warp.scale(561), 1);
  warp.note([{ type: 'melee', hits: 1 }, kill(0, -1, 'melee')], kill(0, -1, 'melee'), 700);
  assert.ok(warp.scale(900) < .3, 'the bash that ends a wave holds as long as a shot that does');
});

test('co-op and reduced motion never slow time', async () => {
  // game.mjs needs a page, so its two rules are read from its text.
  const game = await readFile(new URL('../dist/game.mjs', import.meta.url), 'utf8');
  assert.match(game, /const simDt = dt \* \(session\.onlineRun \? 1 : timeWarp\.scale\(now\)\);/);
  const [, noted] = /if \(!session\.onlineRun\) \{([^]*?)\n      \}/.exec(game.slice(game.indexOf('session.sim.step(simDt, input)'))) ?? [];
  assert.match(noted, /if \(!session\.reduceMotion\) timeWarp\.note\(/);
  assert.equal(game.match(/timeWarp\.(?:note|start)\(/g).length, 1);
});

test('in a real wave the last pathogen is told once, in the step it dies', () => {
  const sim = new Simulation('artery', { encounterSeed: 3 });
  sim.start(); sim.tutorial = null; sim.obstacles = [];
  // One pathogen a step falls to the player, who looks straight at it from ten metres off.
  const act = sim.actSuits.bind(sim);
  let kills = 0;
  sim.actSuits = (dt, input) => {
    act(dt, input);
    const target = sim.enemies.find(enemy => !enemy.hidden);
    if (!target) return;
    Object.assign(sim.player, { x: target.x, z: target.z + 10, yaw: 0 });
    sim.hitEnemy(target, 1e4, false, { x: target.x, y: target.y, z: target.z }, 'player', sim);
    kills++;
  };
  const told = [];
  for (let i = 0; i < 60 * 200 && !(sim.outro?.remaining < 3); i++) {
    sim.step(1 / 60, {});
    sim.player.health = 100;
    if (lastKill(sim.events, sim)) told.push(kills);
  }
  assert.ok(kills > 3 && sim.outro);
  assert.deepEqual(told, [kills]);
});
