import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { drawnFloor, layGround, SHEET } from '../dist/ground-sheet.mjs';
import { colony, crater, films, morphing, papillae, rooted, spreadPlatelet, swell, turned } from '../dist/ground-growth.mjs';
import { fingerGeometry } from '../dist/level-props.mjs';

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

// How far a mesh, bent all the way, stands off the next level's surface, at its corners and at the
// middles of its faces.
function offNext(geometry, next) {
  const { position } = geometry.attributes, [moved] = geometry.morphAttributes.position;
  const corners = Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i).add(new THREE.Vector3().fromBufferAttribute(moved, i)));
  const index = geometry.index.array, face = new THREE.Triangle(), near = new THREE.Vector3(), least = new THREE.Vector3();
  const faces = Array.from({ length: next.index.count / 3 }, (_, i) => new THREE.Triangle().setFromAttributeAndIndices(next.attributes.position, ...next.index.array.slice(i * 3, i * 3 + 3))).filter(triangle => triangle.getArea() > 1e-9);
  const off = point => Math.min(...faces.map(triangle => triangle.closestPointToPoint(point, near).distanceTo(point)));
  let most = 0;
  for (const corner of corners) most = Math.max(most, off(corner));
  for (let i = 0; i < index.length; i += 3) most = Math.max(most, off(face.set(corners[index[i]], corners[index[i + 1]], corners[index[i + 2]]).getMidpoint(least)));
  return most;
}

test('each level of detail can be bent exactly onto the next, so a switch between them shows nothing', () => {
  const finger = (rows, radial) => turned(fingerGeometry(rows, radial), radial, rows);
  const shapes = {
    follicle: [colony('follicle', 14, 1.7), colony('follicle', 7, 1.7)],
    gyri: [colony('gyri', 8, 1.7), colony('gyri', 4, 1.7)],
    swelling: [swell(8, { seed: 9, lumps: .26 }), swell(4, { seed: 9, lumps: .26 })],
    pit: [crater(8), crater(4), crater(2)],
    villus: [finger(16, 14), finger(8, 7)],
  };
  for (const [name, list] of Object.entries(shapes)) {
    const levels = morphing(list.map(geometry => [geometry, 0]));
    for (let k = 0; k < list.length - 1; k++) assert.ok(offNext(list[k], list[k + 1]) < 2e-3, `${name} ${k}: ${offNext(list[k], list[k + 1])}`);
    assert.ok(list.at(-1).morphAttributes.position[0].array.every(value => !value), name + ' has nowhere to go from its last level');
    assert.ok(levels.every(([geometry]) => Object.keys(geometry.attributes).join() === Object.keys(list[0].attributes).join()), name + ' keeps one shader program');
  }
});

test('a plainer tuft for further off keeps its fingers where the whole one has them', () => {
  const tips = geometry => {
    const { position, root } = geometry.attributes, list = [];
    for (let i = 0; i < position.count; i++) if (root.getY(i) === 1) list.push(new THREE.Vector3().fromBufferAttribute(position, i));
    return list;
  };
  const whole = tips(papillae({ count: 8, sides: 8, rows: 6 }));
  assert.equal(whole.length, 8);
  for (const options of [{ count: 8, sides: 4, rows: 3 }, { count: 6, of: 8, sides: 3, rows: 2, mound: 0 }]) {
    tips(papillae(options)).forEach((tip, i) => assert.ok(tip.distanceTo(whole[i]) < 1e-6, `finger ${i}`));
  }
});
