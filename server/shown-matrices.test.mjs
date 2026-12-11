import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../dist/vendor/three.module.js';
import { updateShownMatrices } from '../dist/shown-matrices.mjs';

function place(object, x, y, z, turn = 0, size = 1) {
  object.position.set(x, y, z);
  object.rotation.set(turn * .3, turn, turn * .5);
  object.scale.setScalar(size);
  return object;
}

// A scene with a moving rig, a hidden pool, a hidden branch inside a shown one, a frozen object
// (matrixAutoUpdate off) and a camera.
function build() {
  const scene = new THREE.Scene();
  const rig = place(new THREE.Group(), 1, 2, 3, .4, 1.5);
  const arm = place(new THREE.Object3D(), 0, 1, 0, .2);
  const hand = place(new THREE.Mesh(), 0, .5, .2, .7, .8);
  rig.add(arm); arm.add(hand);
  const pool = place(new THREE.Group(), -4, 0, 2, 1.1);
  pool.visible = false;
  const pooled = place(new THREE.Mesh(), 1, 1, 1, .3);
  pool.add(pooled);
  const tucked = place(new THREE.Group(), 2, 0, 0, .5);
  tucked.visible = false;
  const tuckedLeaf = place(new THREE.Mesh(), 0, 2, 0, .9, 2);
  tucked.add(tuckedLeaf);
  rig.add(tucked);
  const frozen = place(new THREE.Mesh(), 3, 0, -1, .6);
  frozen.matrixAutoUpdate = false;
  frozen.updateMatrix();
  rig.add(frozen);
  const camera = place(new THREE.PerspectiveCamera(), 0, 1.6, 5, .1);
  scene.add(rig, pool, camera);
  return { scene, rig, arm, hand, pool, pooled, tucked, tuckedLeaf, frozen, camera };
}

// What three.js's own full pass gives for the same scene.
function reference(scene) {
  const copy = scene.clone(true);
  copy.updateMatrixWorld(true);
  const byName = new Map();
  let i = 0;
  scene.traverse(object => { object.userData.slot = i++; });
  i = 0;
  copy.traverse(object => { byName.set(i++, object); });
  return object => byName.get(object.userData.slot).matrixWorld;
}

const close = (a, b, label) => a.elements.forEach((value, i) => assert.ok(Math.abs(value - b.elements[i]) < 1e-9, `${label}: element ${i} ${value} != ${b.elements[i]}`));

test('shown objects get exactly the matrices three.js would give them', () => {
  const parts = build();
  updateShownMatrices(parts.scene);
  const expected = reference(parts.scene);
  for (const name of ['rig', 'arm', 'hand', 'frozen', 'camera']) close(parts[name].matrixWorld, expected(parts[name]), name);
  close(parts.camera.matrixWorldInverse, expected(parts.camera).clone().invert(), 'camera inverse');
});

test('hidden branches are skipped, then catch up the frame they are shown', () => {
  const parts = build();
  updateShownMatrices(parts.scene);
  assert.ok(parts.pooled.matrixWorld.equals(new THREE.Matrix4()), 'a hidden pool is not walked');
  // The rig moves while its hidden branch is skipped; the frozen object rides along with it.
  place(parts.rig, -2, 5, 1, 1.3, .7);
  updateShownMatrices(parts.scene);
  parts.tucked.visible = true;
  parts.pool.visible = true;
  updateShownMatrices(parts.scene);
  const expected = reference(parts.scene);
  for (const name of ['tucked', 'tuckedLeaf', 'pool', 'pooled', 'frozen', 'hand']) close(parts[name].matrixWorld, expected(parts[name]), name);
});

test('a frozen object hidden while its parent moved is brought up to date when shown', () => {
  const parts = build();
  updateShownMatrices(parts.scene);
  parts.frozen.visible = false;
  place(parts.rig, 6, -1, 2, 2.2, 1.2);
  updateShownMatrices(parts.scene);
  updateShownMatrices(parts.scene);
  parts.frozen.visible = true;
  updateShownMatrices(parts.scene);
  close(parts.frozen.matrixWorld, reference(parts.scene)(parts.frozen), 'frozen');
});

test('objects that decide their visibility after the pass stay current while hidden', () => {
  const parts = build();
  parts.hand.visible = false;
  const always = object => object === parts.hand;
  updateShownMatrices(parts.scene, false, always);
  place(parts.rig, 3, 3, 3, .9);
  updateShownMatrices(parts.scene, false, always);
  close(parts.hand.matrixWorld, reference(parts.scene)(parts.hand), 'hand');
});
