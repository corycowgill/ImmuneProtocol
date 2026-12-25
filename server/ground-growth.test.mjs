import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { drawnFloor, layGround, SHEET } from '../dist/ground-sheet.mjs';
import { crater, films, papillae, rooted, spreadPlatelet, swell } from '../dist/ground-growth.mjs';

const hills = (x, z) => .2 * Math.sin(x * .7) * Math.cos(z * .5) + .05 * Math.sin(x * 2.8 + z);

function floor() {
  const geometry = new THREE.PlaneGeometry(40, 30, 38, 29);
  geometry.rotateX(-Math.PI / 2);
  const { position } = geometry.attributes;
  for (let i = 0; i < position.count; i++) position.setY(i, hills(position.getX(i), position.getZ(i)));
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x804020 }));
}

test('the drawn floor height is the height of the mesh itself, not of the formula behind it', () => {
  const mesh = floor(), height = drawnFloor(mesh.geometry, () => 99);
  mesh.updateMatrixWorld();
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
  let off = 0;
  for (let i = 0; i < 200; i++) {
    const x = Math.sin(i * 12.9) * 19.9, z = Math.cos(i * 7.3) * 14.9;
    ray.set(new THREE.Vector3(x, 5, z), down);
    assert.ok(Math.abs(ray.intersectObject(mesh)[0].point.y - height(x, z)) < 1e-4, `at ${x}, ${z}`);
    off = Math.max(off, Math.abs(height(x, z) - hills(x, z)));
  }
  assert.ok(off > .01, 'the mesh does differ from the formula');
  assert.equal(height(25, 0), 99, 'outside the mesh the fallback answers');
});

test('laying a floor hands on its heights, its paint and its colour', () => {
  const mesh = floor();
  layGround(mesh);
  const { image } = SHEET.groundSheet.value;
  assert.deepEqual([image.width, image.height], [39, 30]);
  assert.ok(Math.abs(image.data[(7 * 39 + 5) * 4 + 3] - mesh.geometry.attributes.position.getY(7 * 39 + 5)) < 1e-6);
  assert.equal(SHEET.sheetOn.value, 1);
  assert.ok(SHEET.sheetColor.value.equals(mesh.material.color));
});

test('everything that grows from the floor ends in the floor, in one skin with no cracks', () => {
  const shapes = { swell: swell(5), coarse: swell(2), papillae: papillae(), few: papillae({ count: 5, sides: 3, rows: 2, mound: 0 }),
    platelet: spreadPlatelet(4), crater: crater(6), film: films([{ x: 2, z: 3, radius: 2, stretch: .7, turn: 1, thick: .1, color: [1, 1, 1] }], () => 0) };
  // A platelet's arms set off from inside its body.
  const hidden = { platelet: (x, y, z) => y < .42 * Math.cos(Math.hypot(x, z) * Math.PI / 2) ** .8 };
  for (const [name, geometry] of Object.entries(shapes)) {
    const { position, root, normal } = geometry.attributes, { array } = geometry.index;
    assert.ok([...position.array, ...normal.array, ...root.array].every(Number.isFinite), name);
    // Every open edge must be at the foot: buried, or faded into the floor by rooted().
    const edges = new Map();
    for (let i = 0; i < array.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const from = array[i + a], to = array[i + b];
      assert.ok(!edges.has(from + ':' + to), name + ' has two faces on one side of an edge');
      edges.set(from + ':' + to, [from, to]);
    }
    for (const [, [from, to]] of edges) {
      if (edges.has(to + ':' + from)) continue;
      for (const corner of [from, to]) {
        const at = [position.getX(corner), position.getY(corner), position.getZ(corner)];
        assert.ok(root.getX(corner) > .9 || at[1] < 0 || hidden[name]?.(...at), `${name} is open at ${at}`);
      }
    }
  }
});

test('a rooted material finds every hook it needs, swaying or not', () => {
  for (const [options, Kind, lib] of [[{}, THREE.MeshStandardMaterial, 'standard'], [{ sway: .2 }, THREE.MeshPhysicalMaterial, 'physical']]) {
    const material = rooted(new Kind(), options);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib[lib].vertexShader, fragmentShader: THREE.ShaderLib[lib].fragmentShader };
    material.onBeforeCompile(shader);
    assert.match(shader.vertexShader, /vRootTone = floorTone/);
    assert.equal(/rootPush\.w \*/.test(shader.vertexShader), !!options.sway);
    for (const hook of [/rootFoot = vRoot\.x/, /roughnessFactor = mix\(/, /normal = normalize\(mix\(/]) assert.match(shader.fragmentShader, hook);
    assert.ok(shader.uniforms.groundSheet === SHEET.groundSheet, 'it follows the arena that is laid');
  }
});
