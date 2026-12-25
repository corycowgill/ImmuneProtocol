import test from 'node:test';
import assert from 'node:assert/strict';
import { thirdPersonPose, THIRD_PERSON } from '../dist/third-person.mjs';
import { cameraSolids, suitSolids } from '../dist/solids.mjs';
import { arenaObstacles } from '../dist/simulation.mjs';
import { defaultSettings, OPTIONS } from '../dist/game-settings.mjs';

const suit = { x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 };

test('first person is the default camera view, third person is offered', () => {
  assert.equal(defaultSettings()['camera-view'], 'first');
  const option = OPTIONS.find(item => item.id === 'camera-view');
  assert.deepEqual(option.options.map(([value]) => value), ['first', 'third']);
});

test('the third-person camera sits behind and right of the suit and converges on its aim', () => {
  const pose = thirdPersonPose(suit, 0, [], () => 0);
  // Facing -z at yaw 0: behind is +z, right is +x.
  assert.ok(pose.z > 2 && pose.x > .4 && pose.y > suit.y);
  assert.ok(Math.abs(pose.reach - pose.full) < 1e-9);
  assert.ok(pose.target.z < -20 && Math.abs(pose.target.x) < 1e-9);
  // Aiming pulls the camera in over the shoulder.
  assert.ok(thirdPersonPose(suit, 1, [], () => 0).reach < pose.reach);
});

test('scenery behind the suit pulls the camera in front of it', () => {
  const pillar = { x: .4, z: 2.2, r: .6, c: 1.5, half: 3 };
  const pose = thirdPersonPose(suit, 0, [pillar], () => 0);
  assert.ok(pose.reach < pose.full - .5, `reach ${pose.reach}`);
  assert.ok(pose.reach >= Math.min(THIRD_PERSON.minimum, pose.full) - 1e-9);
});

test('the camera never drops into the floor', () => {
  const pose = thirdPersonPose({ ...suit, pitch: .9 }, 0, [], () => 1.2);
  assert.ok(pose.y >= 1.2 + .35 - 1e-9);
});

test('with its back to a clot the suit is not hidden by the cells that stand out of it', () => {
  const solids = suitSolids('artery', arenaObstacles('artery')), seen = cameraSolids(solids, 'artery');
  assert.equal(cameraSolids(solids, 'artery'), seen, 'worked out once');
  assert.ok(solids.every(solid => seen.includes(solid)), 'and what a suit is stopped by still stops the camera');
  assert.equal(cameraSolids(solids, 'colon'), solids);
  // At the foot of a clot, looking straight away from it, the camera comes in to the shoulder instead
  // of standing behind the outer cells.
  for (const { x, z, r } of solids.filter(solid => solid.kind === 'dome')) {
    const back = { ...suit, x, z: z - r - .5 }, reach = scenery => thirdPersonPose(back, 0, scenery, () => 0).reach;
    assert.ok(reach(seen) < 1, `it stands ${reach(seen).toFixed(2)} m off`);
    assert.ok(reach(solids) > 2);
  }
});
