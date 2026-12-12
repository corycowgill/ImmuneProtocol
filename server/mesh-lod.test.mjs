import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../dist/vendor/three.module.js';
import { buildLods, chooseLod, lodsReady, useLods } from '../dist/mesh-lod.mjs';

const lods = [{ start: 0, count: 300, error: 0, below: Infinity }, { start: 300, count: 150, error: .005, below: 90 }, { start: 450, count: 60, error: .05, below: 45 }];

test('a model close up is drawn whole, and one far off with fewer triangles', () => {
  assert.equal(chooseLod(lods, 400), lods[0]);
  assert.equal(chooseLod(lods, 80), lods[1]);
  assert.equal(chooseLod(lods, 10), lods[2]);
});

test('a coarser version is never drawn where its outline would be out by a pixel', () => {
  // Small enough for the coarsest by size, but its error there is 2 pixels.
  assert.equal(chooseLod(lods, 40), lods[1]);
  assert.equal(chooseLod([{ error: 0 }], 1).error, 0);
});

test('coarser versions share the model\'s vertices and leave the whole model the default', async () => {
  assert.ok(await lodsReady);
  const geometry = new THREE.IcosahedronGeometry(1, 1);
  const sphere = new THREE.SphereGeometry(1, 80, 60);
  const vertices = sphere.attributes.position.count, whole = [...sphere.index.array];
  buildLods(sphere);
  const { lods: made } = sphere.userData;
  assert.ok(made.length > 1);
  assert.equal(sphere.attributes.position.count, vertices);
  assert.deepEqual([...sphere.index.array.slice(0, whole.length)], whole, 'the full model keeps its triangles, in order');
  assert.deepEqual([sphere.drawRange.start, sphere.drawRange.count], [0, whole.length]);
  for (const { start, count, error } of made.slice(1)) {
    assert.equal(count % 3, 0);
    assert.ok(error < .2);
    assert.ok(start + count <= sphere.index.count);
    for (let i = start; i < start + count; i++) assert.ok(sphere.index.array[i] < vertices);
  }
  const before = sphere.index;
  buildLods(sphere);
  assert.equal(sphere.index, before, 'building twice does nothing');
  buildLods(geometry);
  assert.equal(geometry.userData.lods, undefined, 'simple shapes are left alone');
});

test('drawing a placed model picks its version and then puts the whole one back', async () => {
  await lodsReady;
  const geometry = new THREE.SphereGeometry(1, 80, 60), full = geometry.index.count;
  buildLods(geometry);
  const mesh = new THREE.Mesh(geometry), camera = new THREE.PerspectiveCamera(80, 16 / 9, .1, 200);
  useLods(mesh);
  const renderer = { getRenderTarget: () => ({ height: 1080 }) };
  const drawn = distance => {
    mesh.position.z = -distance;
    mesh.updateMatrixWorld();
    camera.updateMatrixWorld();
    mesh.onBeforeRender(renderer, null, camera, geometry);
    const { count } = geometry.drawRange;
    mesh.onAfterRender(renderer, null, camera, geometry);
    assert.deepEqual([geometry.drawRange.start, geometry.drawRange.count], [0, full]);
    return count;
  };
  assert.equal(drawn(3), full);
  assert.equal(drawn(.5), full, 'the camera inside the model');
  assert.ok(drawn(60) < full / 2);
});

// On Windows a plain texture2D inside a branch or loop makes Direct3D's compiler flatten it, so
// the reflection march ran for every pixel (post-fx.mjs): 5 ms a frame. Keep it out.
test('the full-screen passes with branches name their mip level', () => {
  const source = readFileSync(new URL('../dist/post-fx.mjs', import.meta.url), 'utf8');
  for (const pass of ['air', 'combine', 'finish']) {
    const start = source.indexOf(`this.${pass} = shader(`);
    assert.ok(start > 0, pass);
    const glsl = source.slice(start, source.indexOf('`, {', start));
    assert.ok(!/texture2D\(|texture\(/.test(glsl), `${pass} reads textures with textureLod or texelFetch`);
  }
});
