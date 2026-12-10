import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { createLevelProps } from '../dist/level-props.mjs';
import { roofHeight, roofScale } from '../dist/landmarks.mjs';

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
