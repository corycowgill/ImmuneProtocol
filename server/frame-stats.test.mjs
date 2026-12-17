import assert from 'node:assert/strict';
import test from 'node:test';
import { frameStats, percentile } from '../tools/performance/frame-stats.mjs';

test('no GPU extension or disjoint measurements leave real frame intervals available', () => {
  const stats = frameStats([10, 10, 20, 60], [{ scene: 9 }], false);
  assert.equal(stats.gpu, null);
  assert.equal(stats.gpu95, null);
  assert.deepEqual(stats.passes, {});
  assert.equal(stats.fps, 40);
  assert.equal(stats.gap95, 60);
  assert.equal(stats.hitches, 1);
  assert.equal(frameStats([], [{}], true).fps, null);
  assert.equal(frameStats([], [{}], true).gpu, null);
});

test('reports nearest-rank percentiles and totals per frame', () => {
  assert.equal(percentile(Array.from({ length: 100 }, (_, i) => i + 1), .95), 95);
  const stats = frameStats([16, 16], [{ scene: 6 }, { scene: 3, weapon: 1 }, { scene: 5, weapon: 3 }], true);
  assert.equal(stats.gpu, 6);
  assert.equal(stats.gpu95, 8);
  assert.equal(stats.passes.weapon, 1);
});
