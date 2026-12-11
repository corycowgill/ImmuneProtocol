import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { createLevelProps } from '../dist/level-props.mjs';
import { roofHeight, roofScale } from '../dist/landmarks.mjs';
import { ORGAN_MISSIONS } from '../dist/organs.mjs';

const AREAS = ['artery', 'junction', 'heart', 'lungs', 'stomach', 'intestines', 'colon', 'lymph', 'ear', 'brain'];

test('every arena builds its landmarks and animates them', () => {
  for (const area of AREAS) {
    const props = createLevelProps(area, { glow: null, floorHeight: () => 0 });
    const group = props.root.getObjectByName('landmarks-' + area);
    assert.ok(group?.children.length, `${area} has landmarks`);
    for (let t = 1; t < 30; t += 2.5) props.update({ player: { x: 0, z: 0 } }, t, 1 / 60, false);
    props.react(0, 1, 0, 5);
    props.update({ player: { x: 0, z: 0 } }, 31, 1 / 60, false);
  }
});

test('the roof the landmarks hang from is squashed as each arena squashes it', () => {
  assert.equal(roofScale('artery'), 1);
  assert.ok(roofScale('heart') < .7 && roofScale('junction') < .7 && roofScale('brain') < 1);
  assert.ok(roofHeight(0, 0) > 18);
});

test('a blast scatters a swarm, which drifts back', () => {
  const props = createLevelProps('lymph', { glow: null, floorHeight: () => 0 });
  const swarm = props.root.getObjectByName('landmarks-lymph').children.find(child => child.isInstancedMesh && child.count >= 60);
  const at = new THREE.Vector3(), before = new THREE.Vector3(), matrix = new THREE.Matrix4();
  props.update({}, 3, 1 / 60, false);
  swarm.getMatrixAt(0, matrix); before.setFromMatrixPosition(matrix);
  props.react(before.x + 2, before.y, before.z, 6);
  props.update({}, 3.4, 1 / 60, false);
  swarm.getMatrixAt(0, matrix); at.setFromMatrixPosition(matrix);
  assert.ok(before.x - at.x > 1.5, 'thrown away from the blast');
  // Long after, it is back where an undisturbed swarm would be.
  const calm = createLevelProps('lymph', { glow: null, floorHeight: () => 0 });
  const reference = calm.root.getObjectByName('landmarks-lymph').children.find(child => child.isInstancedMesh && child.count >= 60);
  props.update({}, 9, 1 / 60, false);
  calm.update({}, 9, 1 / 60, false);
  swarm.getMatrixAt(0, matrix); at.setFromMatrixPosition(matrix);
  reference.getMatrixAt(0, matrix); before.setFromMatrixPosition(matrix);
  assert.ok(at.distanceTo(before) < .01, 'and drifts back');
});

test('the bronchiole trees breathe in step with the exhale, and hold still for reduced motion', () => {
  const props = createLevelProps('lungs', { glow: null, floorHeight: () => 0 });
  let breath = null;
  props.root.traverse(object => { if (object.material?.userData?.breath) breath = object.material.userData.breath; });
  assert.ok(breath, 'the trees have a breath');
  const hazard = ORGAN_MISSIONS.lungs.hazard, next = { recovery: 'warning', warning: 'active', active: 'recovery' };
  const cycle = hazard.recovery + hazard.warning + hazard.active;
  // Start well out of step, part way through an exhale.
  const sim = { player: { x: 0, z: 0 }, organ: { phase: 'active', remaining: 1.2 } };
  const dt = 1 / 30;
  let clock = 0;
  const step = () => {
    sim.organ.remaining -= dt;
    if (sim.organ.remaining <= 1e-9) sim.organ = { phase: next[sim.organ.phase], remaining: hazard[next[sim.organ.phase]] };
    props.update(sim, clock += dt, dt, false);
  };
  while (clock < cycle * 4) step();
  // Settled: the inhale tops out as the warning ends and the exhale empties the trees.
  const misses = [];
  for (const [phase, at] of [['active', (hazard.recovery + hazard.warning) / cycle], ['recovery', 0]]) {
    while (!(sim.organ.phase === phase && sim.organ.remaining > hazard[phase] - dt * 1.5)) step();
    misses.push(Math.abs(((breath.value - at) % 1 + 1.5) % 1 - .5));
  }
  assert.ok(Math.max(...misses) < .02, `in step with the hazard (${misses.map(miss => miss.toFixed(3))})`);
  const held = breath.value;
  for (let i = 0; i < 60; i++) props.update(sim, 0, 1 / 60, true);
  assert.equal(breath.value, held);
});
