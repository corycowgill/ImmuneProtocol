import assert from 'node:assert/strict';
import test from 'node:test';
import { launchModules, listedModules } from '../tools/performance/module-preload.mjs';

test('the page asks for every module of a launch at once, and for no other', () => {
  const needed = launchModules(), listed = listedModules();
  const advice = 'run: node tools/performance/module-preload.mjs --write';
  assert.ok(needed.length > 100, 'the walk finds the game');
  for (const path of ['game.mjs', 'intro/start.js', 'vendor/three.module.js', 'vendor/BufferGeometryUtils.js']) assert.ok(needed.includes(path), path);
  assert.deepEqual(needed.filter(path => !listed.includes(path)), [], 'missing from the list; ' + advice);
  assert.deepEqual(listed.filter(path => !needed.includes(path)), [], 'no longer part of a launch; ' + advice);
  assert.equal(new Set(listed).size, listed.length, 'each once');
});
