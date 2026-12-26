import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { arteryMouthSteps, openWall } from '../dist/artery-mouth.mjs';
import { ARTERY_MOUTH, mouthPlace, mouthRadius } from '../dist/artery-vessels.mjs';
import { floorHeight, setTerrainArea, setVesselBeat, wallMargin } from '../dist/arena-scene.mjs';
import { ImpactFX } from '../dist/impact-fx.mjs';
import { createLevelProps } from '../dist/level-props.mjs';
import { ARENA } from '../dist/simulation.mjs';

function build() {
  const root = new THREE.Group(), steps = arteryMouthSteps(root);
  let step = steps.next();
  while (!step.done) step = steps.next();
  root.updateMatrixWorld(true);
  return { root, mouth: step.value };
}
const { root, mouth } = build(), named = name => root.getObjectByName(name);
// A point of the arena from the mouth's frame: metres outside the opening's edge, and in front of its plane.
const place = (angle, out, front) => named('artery-mouth').localToWorld(new THREE.Vector3(Math.cos(angle) * (mouthRadius(angle) + out), Math.sin(angle) * (mouthRadius(angle) + out), front));
const angles = Array.from({ length: 72 }, (_, i) => (i + .31) / 72 * Math.PI * 2);

test('the great mouth\'s own frame is the one it is drawn in', () => {
  for (const [angle, out, front] of [[.3, 2, 1], [2.4, 5, -3], [4.6, 1, 0], [5.9, -2, -5]]) {
    const at = place(angle, out, front), found = mouthPlace(at.x, at.y, at.z);
    assert.ok(Math.abs(Math.sin(found.angle - angle)) < 1e-6 && Math.abs(found.out - out) < 1e-6 && Math.abs(found.front - front) < 1e-6);
  }
});

test('the lips close round the opening and run into the wall without a gap', () => {
  const ray = new THREE.Raycaster(), lips = named('mouth-lips'), from = new THREE.Vector3(), way = new THREE.Vector3();
  for (const angle of angles) for (const out of [.4, 1.5, 3, 4.4]) {
    const target = place(angle, out, 0);
    if (target.y < floorHeight(target.x, target.z) + .5) continue;
    from.copy(place(angle, out, 16));
    if (wallMargin(from.x, from.y, from.z) < .02) from.copy(place(angle, out, 6));
    ray.set(from, way.copy(target).sub(from).normalize());
    assert.ok(ray.intersectObject(lips).length, `a hole ${out} m outside the opening at ${angle.toFixed(2)}`);
  }
  // Everything past the lips' last fold is under the chamber's wall, its roof or its floor.
  let shown = 0, asked = 0;
  for (const angle of angles) { asked++; const at = place(angle, 9.6, 0); if (at.y > 0 && mouth.at(at.x, at.y, at.z) === 'flesh' && wallMargin(at.x, at.y, at.z) > .1 && at.y < 14) shown++; }
  assert.ok(shown < asked * .1, `${shown} of ${asked}`);
});

test('no part of the great mouth stands over the floor a suit or a pathogen walks', () => {
  const at = new THREE.Vector3();
  for (const name of ['mouth-lips', 'mouth-leaflets']) {
    const mesh = named(name), { position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      mesh.localToWorld(at.fromBufferAttribute(position, i));
      const rim = Math.hypot(at.x / ARENA.x, at.z / ARENA.z);
      assert.ok(rim > 1 || at.y > 5 || at.y < .3, `${name} at ${at.toArray().map(value => value.toFixed(1))}`);
    }
  }
});

test('a shot at the lips marks the lips where it meets them, and one into the light behind them marks nothing', () => {
  setTerrainArea('artery');
  const props = createLevelProps('artery', { glow: null, floorHeight: () => 0, nodes: [], obstacles: [] });
  const impacts = new ImpactFX({ scene: new THREE.Scene(), obstacles: [], props, burst() {}, explosions: null, deaths: null });
  const eye = new THREE.Vector3(0, 1.7, -52), way = new THREE.Vector3(), aim = at => way.copy(at).sub(eye).normalize();
  props.root.updateMatrixWorld(true);
  const lips = props.root.getObjectByName('mouth-lips'), ray = new THREE.Raycaster();
  let marked = 0, missed = 0;
  for (const angle of angles) for (const out of [.6, 1.6, 2.8, 4]) {
    const target = props.root.getObjectByName('artery-mouth').localToWorld(new THREE.Vector3(Math.cos(angle) * (mouthRadius(angle) + out), Math.sin(angle) * (mouthRadius(angle) + out), .5));
    if (target.y < 2) continue;
    ray.set(eye, aim(target));
    const [drawn] = ray.intersectObject(lips), hit = impacts.surfaceHit(eye, way, 90);
    if (!drawn) continue;
    if (hit?.kind !== 'mouth') { missed++; continue; }
    marked++;
    assert.ok(hit.point.distanceTo(drawn.point) < 1.2, `${hit.point.distanceTo(drawn.point).toFixed(2)} m off the lips`);
    assert.ok(hit.normal.dot(way) < .35, 'and its mark lies the way the flesh faces');
  }
  assert.ok(marked > 150 && missed < marked * .06, `${marked} shots marked the lips and ${missed} something else`);
  assert.equal(impacts.surfaceHit(eye, aim(new THREE.Vector3(ARTERY_MOUTH.x, ARTERY_MOUTH.y, ARTERY_MOUTH.z)), 90), null);
  // The wall away from it is hit as before.
  assert.equal(impacts.surfaceHit(new THREE.Vector3(0, 2, 30), new THREE.Vector3(1, 0, 0), 120).kind, 'wall');
});

test('the wall is cut away for the mouth in the artery only, and is whole again in the next arena', () => {
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(120, 40, 60, 20)), { geometry } = wall;
  geometry.translate(0, 15, -80);
  const whole = geometry.index.count;
  openWall([wall], true);
  const cut = geometry.index.count, { position } = geometry.attributes, { x, y, z } = ARTERY_MOUTH;
  assert.ok(cut < whole * .95 && cut > whole * .6, `${cut} of ${whole}`);
  const ray = new THREE.Raycaster(new THREE.Vector3(x, y, -40), new THREE.Vector3(0, 0, -1));
  assert.equal(ray.intersectObject(wall).length, 0, 'nothing hangs in the opening');
  openWall([wall], false);
  assert.equal(geometry.index.count, whole);
  assert.equal(ray.intersectObject(wall).length, 1);
  openWall([wall], true);
  assert.equal(geometry.index.count, cut, 'and it is cut once, not worked out each time');
  assert.ok(position.count > 0 && z < 0);
});

test('its leaflets open on the heart\'s beat, and its light sickens with the arterial core and gets well with it', () => {
  const light = root.children.find(child => child.isPointLight), leaflets = named('mouth-leaflets'), { mouthWarm } = named('mouth-passage').material.uniforms;
  const at = (clock, health) => { setVesselBeat(clock); mouth.update(clock, 0, health); return { open: leaflets.morphTargetInfluences[0], light: light.intensity, red: mouthWarm.value.x, blue: mouthWarm.value.z }; };
  const beat = at(.08, 100), rest = at(.75, 100);
  assert.ok(beat.open > .9 && rest.open < .3, `${beat.open} ${rest.open}`);
  assert.ok(beat.light > rest.light);
  const sick = at(.08, 5);
  assert.ok(sick.light < beat.light * .6 && sick.red < beat.red * .5 && sick.blue > sick.red * .4, 'dim, and gone from gold to violet');
  assert.deepEqual(at(.08, 100), beat);
  // It takes its time over it: no flash when the core is hit.
  setVesselBeat(.08);
  mouth.update(.08, 1 / 60, 5);
  assert.ok(light.intensity > beat.light * .97);
  mouth.update(.08, 0, 100);
});

test('on Low the light in the air is left out and the blood is thinned', () => {
  const cells = () => named('blood-stream').children.reduce((sum, { geometry }) => sum + geometry.instanceCount, 0);
  mouth.setQuality(true);
  const many = cells();
  assert.equal(named('mouth-shafts').visible, true);
  mouth.setQuality(false);
  assert.equal(named('mouth-shafts').visible, false);
  assert.ok(cells() < many * .3);
  mouth.setQuality(true);
  const drawn = ['mouth-lips', 'mouth-leaflets', 'mouth-passage', 'mouth-shafts'].reduce((sum, name) => sum + named(name).geometry.index.count / 3, 0);
  assert.ok(drawn + many * named('blood-stream').children[0].geometry.index.count / 3 < 105_000, 'and all of it keeps to its price');
});

test('a player who looks away from the mouth does not draw the flood that pours out of it', () => {
  const camera = new THREE.PerspectiveCamera(61, 16 / 9, .1, 400), frustum = new THREE.Frustum();
  const drawn = (z, yaw) => {
    camera.position.set(0, 1.7, z); camera.rotation.set(0, yaw, 0); camera.updateMatrixWorld(true);
    frustum.setFromProjectionMatrix(camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse));
    return named('blood-stream').children.filter(mesh => frustum.intersectsObject(mesh)).length;
  };
  assert.equal(drawn(33, 0), 2);
  assert.equal(drawn(34, Math.PI), 1, 'only what is overhead and beyond');
});
