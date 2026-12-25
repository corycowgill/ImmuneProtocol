import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../dist/vendor/three.module.js';
import { palmTo, turnHand } from '../dist/first-person-arms.mjs';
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

test('a hand told to close on something has it in its palm, however the hand is turned', () => {
  const frame = { wrist: new THREE.Vector3(-.1, -.16, -.12), finger: new THREE.Vector3(.4, .1, -.9).normalize(), size: .09 };
  frame.palm = new THREE.Vector3(.3, 1, 0).addScaledVector(frame.finger, -new THREE.Vector3(.3, 1, 0).dot(frame.finger)).normalize();
  const set = { frames: { Left: frame }, supportRest: new THREE.Vector3(-.07, -.08, -.2) };
  const at = new THREE.Vector3(-.03, -.2, -.05), finger = new THREE.Vector3(0, .55, -.83), palm = new THREE.Vector3(1, 0, -.1);
  const turn = turnHand(frame, finger, palm);
  assert.ok(frame.palm.clone().applyQuaternion(turn).angleTo(palm) < 1e-6, 'the palm faces as asked');
  assert.ok(frame.finger.clone().applyQuaternion(turn).angleTo(finger) < .1, 'and the fingers point nearly as asked');
  const anchor = palmTo(set, 'Left', at, turn, .2);
  // The rig moves the wrist by the anchor's move from its rest and turns the hand about it.
  const wrist = frame.wrist.clone().add(anchor).sub(set.supportRest), off = at.clone().sub(wrist);
  assert.ok(off.dot(frame.palm.clone().applyQuaternion(turn)) > .02, 'it lies against the palm side');
  assert.ok(Math.abs(off.dot(frame.finger.clone().applyQuaternion(turn)) - .09) < 1e-6, 'as far out as the knuckles');
  assert.deepEqual(palmTo(set, 'Left', at.clone(), turn, .2, at).toArray(), anchor.toArray(), 'the answer may replace the question');
});
