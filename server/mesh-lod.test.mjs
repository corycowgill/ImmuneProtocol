import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../dist/vendor/three.module.js';
import { buildLods, chooseLod, fuse, lodsReady, numbers, useLods } from '../dist/mesh-lod.mjs';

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

test('a model with a texture seam on every edge still has versions for far away', async () => {
  await lodsReady;
  // Every triangle its own island: no vertex is shared, so no edge can be moved without tearing.
  const torn = new THREE.SphereGeometry(1, 80, 60).toNonIndexed(), count = torn.attributes.position.count;
  torn.setIndex([...Array(count).keys()]);
  buildLods(torn);
  const { lods: made } = torn.userData;
  assert.ok(made?.length > 1, 'it has a coarser version');
  const far = made.at(-1);
  assert.ok(far.count < count * .3 && far.error < .1);
  assert.ok(made.slice(1).every(level => level.below <= 45), 'kept for where an island is a pixel or two');
  // Its triangles are the model's own vertices, closed up: the corners still lie on the sphere.
  const { position } = torn.attributes, corner = new THREE.Vector3();
  for (let i = far.start; i < far.start + far.count; i++) {
    corner.fromBufferAttribute(position, torn.index.getX(i));
    assert.ok(Math.abs(corner.length() - 1) < 1e-3);
  }
});

test('a model of many parts is fused into one mesh per material, standing where they stood', () => {
  const steel = new THREE.MeshStandardMaterial(), skin = new THREE.MeshStandardMaterial();
  const root = new THREE.Group(), arm = new THREE.Group();
  root.position.set(5, 0, 0);
  arm.position.set(0, 2, 0); arm.scale.set(-1, 1, 1);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const a = new THREE.Mesh(box, steel), b = new THREE.Mesh(box, steel), c = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), skin);
  const hidden = new THREE.Mesh(box, steel), lamp = new THREE.Mesh(box, steel);
  b.position.x = 3; hidden.visible = false; lamp.name = 'lamp'; a.castShadow = true;
  arm.add(b); root.add(a, arm, c, hidden, lamp);
  const parts = fuse(root, part => part.name === 'lamp');
  assert.equal(parts.length, 2);
  const [metal] = parts;
  assert.equal(metal.material, steel);
  assert.equal(metal.castShadow, true);
  assert.equal(metal.geometry.index.count, box.index.count * 2, 'the hidden part and the one kept out are not in it');
  metal.geometry.computeBoundingBox();
  const { min, max } = metal.geometry.boundingBox;
  assert.deepEqual([min.x, max.x, max.y], [-3.5, .5, 2.5], 'in the model\'s own space');
  // The mirrored part still faces out: every triangle's winding agrees with its normal.
  const { position, normal } = metal.geometry.attributes, index = metal.geometry.index;
  const p = [0, 1, 2].map(() => new THREE.Vector3()), n = new THREE.Vector3();
  for (let i = 0; i < index.count; i += 3) {
    p.forEach((v, k) => v.fromBufferAttribute(position, index.getX(i + k)));
    n.fromBufferAttribute(normal, index.getX(i));
    assert.ok(p[1].sub(p[0]).cross(p[2].sub(p[0])).dot(n) > 0);
  }
});

test('a packed model is read as three.js reads it', () => {
  const packed = new THREE.InterleavedBuffer(Int16Array.from([-32768, 32767, 5, 0, -7, 12345, 900, 0, 1, 2, 3, 0]), 4);
  for (const attribute of [new THREE.InterleavedBufferAttribute(packed, 3, 0, true), new THREE.InterleavedBufferAttribute(packed, 2, 1),
    new THREE.BufferAttribute(Uint16Array.from([65535, 1, 2, 3]), 2, true), new THREE.Float32BufferAttribute([.1, -2.5, 7, 9], 2)]) {
    const read = numbers(attribute, 0, 2), one = numbers(attribute, 1, 1);
    for (let i = 0; i < attribute.count; i++) {
      assert.deepEqual([read[i * 2], read[i * 2 + 1], one[i]], [attribute.getX(i), attribute.getY(i), attribute.getY(i)].map(Math.fround));
    }
  }
});
