import test from 'node:test';
import assert from 'node:assert/strict';
import { cyclePose, reloadPose, RELOAD_STYLES, scalePose } from '../dist/reload-motion.mjs';

const WEAPONS = Object.keys(RELOAD_STYLES);
const flat = pose => [...Object.entries(pose.gun), ...Object.entries(pose.hand).map(([k, v]) => ['hand.' + k, v]), ['bolt', pose.bolt]]
  .filter(([, v]) => typeof v === 'number');

test('every weapon has its own reload and is at rest outside it', () => {
  assert.deepEqual(new Set(Object.values(RELOAD_STYLES)), new Set(['rifle', 'pistol', 'shotgun', 'launcher']));
  for (const weapon of WEAPONS) for (const t of [0, 1]) {
    for (const [key, value] of flat(reloadPose(weapon, t))) assert.equal(value, 0, `${weapon} ${key} at ${t}`);
  }
});

test('reloads move smoothly: no part jumps between frames', () => {
  // A 120 fps frame at each weapon's fastest reload (light magazine and reload buffs).
  const fastest = { carbine: .9, sniper: 1.6, pistol: .4, shotgun: 1.5, launcher: 2.8 };
  for (const weapon of WEAPONS) {
    const step = 1 / 120 / fastest[weapon];
    let previous = flat(reloadPose(weapon, 0));
    for (let t = step; t <= 1 + step; t += step) {
      const current = flat(reloadPose(weapon, Math.min(1, t)));
      for (const [index, [key, value]] of current.entries()) {
        const jump = Math.abs(value - previous[index][1]);
        // Hands cross the frame in about a tenth of a second; the gun and action move less.
        const limit = key.startsWith('hand.') ? .45 : key === 'bolt' ? .04 : /^r/.test(key) ? .2 : .06;
        assert.ok(jump < limit, `${weapon} ${key} jumps ${jump.toFixed(3)} at ${t.toFixed(3)}`);
      }
      previous = current;
    }
  }
});

test('the gun is back near its ready pose before the reload completes', () => {
  for (const weapon of WEAPONS) {
    const pose = reloadPose(weapon, .97);
    for (const [key, value] of Object.entries(pose.gun)) assert.ok(Math.abs(value) < .02, `${weapon} gun.${key} = ${value}`);
  }
});

test('the magazine actually leaves and comes back on magazine-fed weapons', () => {
  for (const weapon of ['carbine', 'sniper', 'pistol']) {
    const lowest = Math.min(...Array.from({ length: 100 }, (_, i) => reloadPose(weapon, i / 100).mag.y));
    assert.ok(lowest < -.2, weapon);
    assert.ok(Math.abs(reloadPose(weapon, .9).mag.y) < 1e-6, weapon);
  }
  assert.ok(reloadPose('shotgun', .8).bolt > .03, 'shotgun racks its pump');
  assert.equal(Math.abs(scalePose(reloadPose('carbine', .5), 0).gun.rz), 0);
});

test('the pump and the bolt are open as the case leaves, and shut well before the next shot', () => {
  const at = (weapon, t) => ({ ...cyclePose(weapon, t, {}) });
  for (const [weapon, leaves, next] of [['shotgun', .24, .78], ['sniper', .34, 1.05]]) {
    assert.ok(at(weapon, leaves).bolt > .07, `${weapon} is open when its case is thrown`);
    for (const t of [0, next - .05, 9]) for (const [key, value] of Object.entries(at(weapon, t))) assert.equal(Math.abs(value), 0, `${weapon} ${key} at ${t}`);
    let previous = at(weapon, 0);
    for (let t = 1 / 120; t < next; t += 1 / 120) {
      const now = at(weapon, t);
      assert.ok(Math.abs(now.bolt - previous.bolt) < .025 && Math.abs(now.hand - previous.hand) < .25, `${weapon} at ${t.toFixed(3)}`);
      previous = now;
    }
  }
  assert.ok(at('sniper', .34).hand === 1 && at('sniper', .5).hand === 1, 'the hand is on the bolt while it moves');
  assert.equal(at('carbine', .1).bolt, 0);
});
