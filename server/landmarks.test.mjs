import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { createLevelProps, lumpySphere, mergeGeometries, patrolSolids, placeOnRing, rodGeometry, stalk, strand } from '../dist/level-props.mjs';
import { behindStands, crystalShard, roofHeight, roofScale, sweepClear } from '../dist/landmarks.mjs';
import { createOrganEnvironment } from '../dist/organ-world.mjs';
import { floorHeight } from '../dist/arena-scene.mjs';
import { RIM, grow } from '../dist/arena-scale.mjs';
import { ORGAN_MISSIONS } from '../dist/organs.mjs';
import { cullDecor } from '../dist/decor-chunks.mjs';
import { Simulation, arenaObstacles } from '../dist/simulation.mjs';
import { edgeDistance, terrainFootprints, terrainFor } from '../dist/terrain.mjs';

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

// How a solid is put together: how many edges have only one face, whether any face looks the other
// way from its own normals, and its volume.
function anatomyOf(geometry) {
  const { position, normal } = geometry.attributes;
  const index = geometry.index?.array ?? Uint32Array.from({ length: position.count }, (_, i) => i);
  const spot = i => [position.getX(i), position.getY(i), position.getZ(i)].map(v => Math.round(v * 1e4)).join();
  const edges = new Map(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  let inside = 0, volume = 0;
  for (let i = 0; i < index.length; i += 3) {
    const corners = [index[i], index[i + 1], index[i + 2]], spots = corners.map(spot);
    if (new Set(spots).size < 3) continue;
    for (let k = 0; k < 3; k++) {
      const key = [spots[k], spots[(k + 1) % 3]].sort().join('|');
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(position, corners[k]));
    volume += a.dot(n.copy(b).cross(c)) / 6;
    const face = b.sub(a).cross(c.sub(a));
    n.set(0, 0, 0);
    for (const corner of corners) n.add(a.fromBufferAttribute(normal, corner));
    if (face.dot(n) < 0) inside++;
  }
  return { open: [...edges.values()].filter(count => count === 1).length, inside, volume };
}

test('strands are closed at the ends, face outward and carry their texture by the metre', () => {
  const path = [[0, 0, 0], [1, 3, 0], [0, 6, 2], [2, 9, 1]];
  const closed = anatomyOf(strand(path, { radius: .4, ends: [.4, 1.5] }));
  assert.equal(closed.open, 0, 'no hole at either end');
  assert.equal(closed.inside, 0);
  assert.ok(closed.volume > 3, `a solid (${closed.volume.toFixed(2)})`);
  assert.ok(anatomyOf(strand(path, { radius: .4 })).open > 0, 'left open only when asked');

  // Twice as long is twice the tiles; the pulses along it are given in metres too.
  const tiles = metres => {
    const geometry = strand([[0, 0, 0], [0, metres / 2, 0], [0, metres, 0]], { radius: .5, tile: 2, along: [5, 5 + metres] });
    const { uv, along } = geometry.attributes, last = uv.count - 1;
    assert.ok(Math.abs(along.getX(0) - 5) < 1e-4 && Math.abs(along.getX(last) - 5 - metres) < 1e-3);
    assert.ok(Math.abs(along.getY(last) - .5) < 1e-4, 'and its thickness there');
    return uv.getX(last);
  };
  assert.ok(Math.abs(tiles(10) - 5) < .01 && Math.abs(tiles(20) - 10) < .02);
});

test('a strand that thins to nothing at its end holds only real numbers, whatever its length', () => {
  for (let i = 0; i < 400; i++) {
    const metres = 3 + i * .0371;
    const { position, normal } = strand([[0, 0, 0], [metres * .3, metres * .5, 1], [metres, 0, 0]],
      { radius: t => .2 * (1 - t) ** 1.2 + .02, segments: 24, radial: 3 }).attributes;
    assert.ok(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite), `${metres} m`);
  }
});

test('lumpy bodies are closed and evenly faceted, with nothing pinched at a pole', () => {
  for (const detail of [0, 1, 2, 3]) {
    const geometry = lumpySphere(detail, .15, 7), body = anatomyOf(geometry);
    assert.equal(body.open, 0);
    assert.equal(body.inside, 0);
    const { position } = geometry.attributes, areas = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < geometry.index.count; i += 3) {
      [a, b, c].forEach((v, k) => v.fromBufferAttribute(position, geometry.index.array[i + k]));
      areas.push(b.sub(a).cross(c.sub(a)).length());
    }
    assert.ok(Math.min(...areas) > Math.max(...areas) * .12, `detail ${detail}: faces of a size`);
  }
});

test('the texture on a lumpy body meets itself at every edge between its patches', () => {
  for (const detail of [-1 / 3, 0, 1, 4]) {
    const { position, uv } = lumpySphere(detail, .2, 9).attributes, places = new Map();
    let shared = 0;
    for (let i = 0; i < position.count; i++) {
      const place = [position.getX(i), position.getY(i), position.getZ(i)].map(value => value.toFixed(4) * 1 || 0).join();
      const there = places.get(place);
      if (!there) { places.set(place, [uv.getX(i), uv.getY(i)]); continue; }
      shared++;
      assert.ok(Math.hypot(uv.getX(i) - there[0], uv.getY(i) - there[1]) < 1e-6, `at ${place} one patch shows ${there}, the next ${uv.getX(i)}, ${uv.getY(i)}`);
    }
    assert.ok(shared > 12 * Math.round(3 + detail * 3), 'the edges were found');
  }
});

test('a rod carries its texture evenly over shaft and caps', () => {
  for (const [radius, length, cap, sides] of [[.16, .62, 2, 7], [.16, .62, 1, 4], [.32, 1.3, 6, 12]]) {
    const { position, uv } = rodGeometry(radius, length, cap, sides).attributes, rings = new Map();
    for (let i = 0; i < position.count; i++) rings.set(uv.getY(i).toFixed(3), [uv.getY(i), position.getY(i), Math.hypot(position.getX(i), position.getZ(i))]);
    const path = [...rings.values()].sort((a, b) => a[0] - b[0]);
    assert.ok(Math.abs(path[0][0]) < 1e-3 && Math.abs(path.at(-1)[0] - 1) < 1e-3, 'one tile from end to end');
    const pace = path.slice(1).map(([v, y, r], i) => (v - path[i][0]) / Math.hypot(y - path[i][1], r - path[i][2]));
    assert.ok(Math.max(...pace) < Math.min(...pace) * 1.13, `it runs at ${Math.min(...pace).toFixed(2)} to ${Math.max(...pace).toFixed(2)} tiles a metre`);
  }
});

test('merged parts share vertices and keep every attribute', () => {
  const ball = lumpySphere(0, .1, 1), limb = strand([[0, 0, 0], [0, 2, 0], [0, 4, 1]], { along: [1, 5] });
  const vertices = ball.attributes.position.count + limb.attributes.position.count, corners = ball.index.count + limb.index.count;
  const merged = mergeGeometries([ball, limb]);
  assert.equal(merged.attributes.position.count, vertices);
  assert.equal(merged.index.count, corners);
  assert.equal(merged.attributes.along.count, vertices);
  assert.equal(merged.attributes.along.getX(0), 0, 'zero where a part has none');
  assert.ok(Math.max(...merged.index.array) === vertices - 1);
});

test('a crystal is a solid prism with a point, and knows how far each spot lies from an edge', () => {
  let seed = 5;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const { position, edge, grow } = crystalShard(random, 5, .6).attributes;
  let top = -1;
  for (let i = 0; i < position.count; i++) top = Math.max(top, position.getY(i));
  assert.equal(top, 5);
  for (let i = 0; i < edge.count; i++) {
    const gaps = [edge.getX(i), edge.getY(i), edge.getZ(i)];
    assert.ok(Math.min(...gaps) < 1e-4 || grow.getX(i) === 0, 'every corner is on an edge, but for the buried foot');
  }
});

// What a suit standing in the chamber draws of its dressing: the batches in view, less those the fog
// hides (cullDecor). Counted from where it starts, beside each tissue node and in the middle, all the
// way round. The number of meshes hung says little: most are patches of floor that are culled.
function drawnFrom(area) {
  const sim = new Simulation(area), scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0, .019);
  const { root } = createLevelProps(area, { glow: null, floorHeight: () => 0, obstacles: sim.obstacles, nodes: sim.nodes, keepOff: terrainFootprints(terrainFor(area)) });
  scene.add(root);
  scene.updateMatrixWorld(true);
  const camera = new THREE.PerspectiveCamera(74, 16 / 9, .05, 220), frustum = new THREE.Frustum(), matrix = new THREE.Matrix4();
  let draws = 0, triangles = 0;
  for (const { x, z } of [sim.player, ...sim.nodes.map(node => ({ x: node.x * .75, z: node.z * .75 })), { x: 0, z: 0 }]) for (let turn = 0; turn < 8; turn++) {
    camera.position.set(x, 1.6, z);
    camera.rotation.y = turn * Math.PI / 4;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    cullDecor(camera, scene.fog, 1080);
    let count = 0, faces = 0;
    scene.traverseVisible(object => {
      if (!(object.isMesh || object.isPoints) || object.count === 0 || object.frustumCulled && !frustum.intersectsObject(object)) return;
      count++;
      faces += object.isMesh ? (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3 * (object.count ?? 1) : 0;
    });
    draws = Math.max(draws, count);
    triangles = Math.max(triangles, faces);
  }
  scene.remove(root);
  return { root, draws, triangles };
}

test('each arena dresses itself in few draws, none of them empty', () => {
  // The busiest standing view: draws, and thousands of triangles. Measured 2026-12-25 plus about 5 %
  // and 12 %. (The dressing before that release took more of both in every arena: 15 to 75 % more
  // draws, 23 to 62 % more triangles.)
  const most = {
    artery: [272, 1310], junction: [217, 1220], heart: [180, 1250], lungs: [209, 1450], stomach: [252, 1000],
    intestines: [289, 1610], colon: [247, 1600], lymph: [212, 1250], ear: [204, 1100], brain: [198, 1340],
  };
  for (const area of AREAS) {
    const { root, draws, triangles } = drawnFrom(area), [mostDraws, mostTriangles] = most[area];
    root.traverse(object => {
      if (!object.isMesh) return;
      const { count, array } = object.geometry.attributes.position;
      assert.ok(count > 0, `${area}: ${object.name || 'a mesh'} has a shape`);
      assert.ok(array.every(Number.isFinite), `${area}: ${object.name || 'a mesh'} is made of numbers`);
    });
    assert.ok(draws <= mostDraws, `${area} draws ${draws} batches of dressing in one view (limit ${mostDraws})`);
    assert.ok(triangles <= mostTriangles * 1000, `${area} draws ${Math.round(triangles / 1000)}k triangles of dressing in one view (limit ${mostTriangles}k)`);
  }
});

test('the folds of the stomach pass behind its vents, wherever those stand', () => {
  const vents = createLevelProps('stomach', { glow: null, floorHeight: () => 0 }).root.getObjectByName('landmarks-stomach').userData.focus;
  assert.equal(vents.length, 6);
  for (const [x, , z] of vents) {
    const [backX, backZ] = behindStands(x, z, 2, 1.5);
    assert.ok(Math.hypot(backX, backZ) > Math.hypot(x, z) && Math.hypot(backX - x, backZ - z) > 2.4, `a fold crosses the vent at ${x}, ${z}`);
  }
  assert.deepEqual(behindStands(30, 0, 2, 1.5), [30, 0], 'one out over the floor stays where it is');
});

test('the lymph node\'s macrophage changes with its hazard over many frames, and stands at the hazard with reduced motion', () => {
  const build = () => {
    const { root, update } = createLevelProps('lymph', { glow: null, floorHeight: () => 0, obstacles: [], nodes: [] });
    let cell = null;
    root.traverse(object => { if (object.isPointLight && object.position.y === 2) cell = object.parent; });
    const light = cell.children.find(child => child.isPointLight), arms = cell.children.find(child => child.isMesh && child.geometry.attributes.position.count > 1000 && child.material.opacity === .7);
    return { update, cell, light, arms };
  };
  const { update, light, arms } = build(), organ = { phase: 'recovery', x: 0, z: -26 };
  let clock = 0;
  const seen = [];
  for (const phase of ['recovery', 'warning', 'active', 'recovery']) {
    organ.phase = phase;
    for (let i = 0; i < 120; i++) { update({ organ }, clock += 1 / 60, 1 / 60, false); seen.push([light.intensity, arms.scale.x, phase]); }
  }
  for (let i = 1; i < seen.length; i++) {
    assert.ok(Math.abs(seen[i][0] - seen[i - 1][0]) < 16, `light from ${seen[i - 1]} to ${seen[i]}`);
    assert.ok(Math.abs(seen[i][1] - seen[i - 1][1]) < .04, `arms from ${seen[i - 1]} to ${seen[i]}`);
  }
  assert.ok(Math.max(...seen.map(([shine]) => shine)) > 150 && seen.at(-1)[0] < 25, 'it still flares and dies down');
  const still = build();
  still.update({ organ: { phase: 'active', x: 12, z: 9 } }, 3, 1 / 60, true);
  assert.deepEqual([still.cell.position.x, still.cell.position.z, still.light.intensity], [12, 9, 160]);
});

test('the glow round a neuron keeps clear of the ceiling that would slice it', () => {
  const { root } = createLevelProps('brain', { glow: null, floorHeight: () => 0, obstacles: new Simulation('brain').obstacles, nodes: [] });
  const { at } = root.getObjectByName('halos').geometry.attributes;
  for (let i = 0; i < at.count; i++) assert.ok(at.getY(i) <= roofHeight(at.getX(i), at.getZ(i), roofScale('brain')) - 3.9);
});

// The sharpest turn a strand of a merged mesh makes from one ring of corners to the next, in degrees.
function sharpestTurn(mesh, strands) {
  const { position, uv } = mesh.geometry.attributes, size = position.count / strands;
  let ring = 1;
  while (Math.abs(uv.getX(ring) - uv.getX(0)) < 1e-6) ring++;
  let most = 0;
  for (let strand = 0; strand < strands; strand++) {
    const middles = Array.from({ length: size / ring }, (_, i) => {
      const middle = new THREE.Vector3(), corner = new THREE.Vector3();
      for (let k = 0; k < ring - 1; k++) middle.add(corner.fromBufferAttribute(position, strand * size + i * ring + k));
      return middle.divideScalar(ring - 1).applyMatrix4(mesh.matrixWorld);
    });
    // (The rings of the rounded ends lie too close together to tell.)
    for (let i = 5; i < middles.length - 5; i++) {
      most = Math.max(most, middles[i].clone().sub(middles[i - 1]).angleTo(middles[i + 1].clone().sub(middles[i])) * 180 / Math.PI);
    }
  }
  return most;
}
test('the folds of the stomach sweep round what stands in their way and never bend on the spot', () => {
  const organ = createOrganEnvironment('stomach', { membraneMaps: () => ({}), floorHeight, glow: null, nodes: [] });
  organ.root.updateMatrixWorld(true);
  const great = organ.root.children[0].children[0];
  assert.equal(great.geometry.attributes.position.count % 15, 0);
  assert.ok(sharpestTurn(great, 15) < 28, `a great fold turns ${sharpestTurn(great, 15).toFixed(0)} degrees`);
  const { root } = createLevelProps('stomach', { glow: null, floorHeight });
  root.traverse(object => {
    if (object.material?.color?.getHex() === 0xd47a60) assert.ok(sharpestTurn(object, 16) < 20, `a fold turns ${sharpestTurn(object, 16).toFixed(0)} degrees`);
  });
});

test('a fold moved out of the way starts early, is out as far as it must be, and comes back', () => {
  const line = Array.from({ length: 41 }, (_, i) => [i * 2 - 40, 3, 0]);
  const swept = sweepClear(line, (x, y, z) => [x, z + (Math.abs(x) < 6 ? 5 : 0)]);
  line.forEach(([x], i) => {
    assert.ok(swept[i][2] >= (Math.abs(x) < 6 ? 5 - 1e-9 : 0) && swept[i][1] === 3 && swept[i][0] === x);
    if (Math.abs(x) > 30) assert.equal(swept[i][2], 0);
    if (i) assert.ok(Math.abs(swept[i][2] - swept[i - 1][2]) < 1, 'and never more than a step in two metres');
  });
});

test('no crystal at the wall hangs where a suit can walk its eye into it, nor over a foot of the stent', () => {
  for (const area of ['artery', 'junction']) {
    const { root } = createLevelProps(area, { glow: null, floorHeight, obstacles: arenaObstacles(area) });
    const { position } = root.getObjectByName('cholesterol-crystals').geometry.attributes, a = new THREE.Vector3(), b = new THREE.Vector3(), at = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(position, i % 3 < 2 ? i + 1 : i - 2);
      for (let k = 0; k < 6; k++) {
        const { x, y, z } = at.lerpVectors(a, b, k / 6);
        if (y > .5 && y < 3.2) assert.ok(Math.hypot(x / RIM.x, z / RIM.z) > 1, `${area}: a plate at ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`);
      }
      if (area === 'junction') assert.ok(Math.hypot(Math.abs(a.x) - 52.8, Math.abs(a.z) - grow(17)) > 3, `a plate at the stent's foot at ${a.x.toFixed(1)}, ${a.z.toFixed(1)}`);
    }
  }
});

test('a ring of light on the floor dies away before the foot of raised ground', () => {
  for (const area of ['heart', 'ear', 'brain']) {
    const { root } = createLevelProps(area, { glow: null, floorHeight });
    const { position, clear } = root.getObjectByName('floor-ripples').geometry.attributes, raised = terrainFor(area).filter(piece => piece.kind !== 'mound');
    let whole = 0;
    for (let i = 0; i < position.count; i++) {
      const near = Math.min(...raised.map(piece => edgeDistance(piece, position.getX(i), position.getZ(i))));
      if (near < .5) assert.equal(clear.getX(i), 0);
      if (near > 2.2) { assert.equal(clear.getX(i), 1); whole++; }
    }
    assert.ok(whole > position.count * .7, `${area}: ${whole} of ${position.count}`);
  }
});

test('the heart\'s pacemaker shows the player no pole of its texture, where it is mirrored four ways', () => {
  const { root } = createLevelProps('heart', { glow: null, floorHeight });
  let node = null;
  root.traverse(object => { if (object.isMesh && object.material.customProgramCacheKey() === 'landmark-pacemaker') node = object; });
  const { normal, uv } = node.geometry.attributes;
  for (let i = 0; i < normal.count; i++) if (normal.getY(i) < -.9) assert.ok(uv.getY(i) > .12 && uv.getY(i) < .88);
});

test('a patrolling white cell goes round what stands in its way, never through it, and still reaches its prey', () => {
  for (const [area, ring] of [['artery', [.82, .96]], ['junction', [.82, .96]], ['heart', [.82, .96]], ['colon', [.85, .97]], ['lymph', [.8, .96]]]) {
    const nodes = new Simulation(area).nodes, solids = patrolSolids(area, { nodes, obstacles: arenaObstacles(area), keepOff: terrainFootprints(terrainFor(area)) });
    for (const radius of [3.1, 4.2]) {
      let seed = 5;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647, patrol = { radius, x: 0, z: 0 };
      assert.ok(placeOnRing(patrol, ring, 1, random, solids), `there is room for it in ${area}`);
      Object.assign(patrol, { x: patrol.preyX, z: patrol.preyZ });
      let caught = 0, waited = 0;
      placeOnRing(patrol, ring, patrol.angle + 1.4, random, solids);
      for (let t = 0; t < 300; t += 1 / 30) {
        stalk(patrol, solids, 2.4 / 30);
        for (const [x, z, reach] of solids) assert.ok(Math.hypot(patrol.x - x, patrol.z - z) >= reach + radius - 1e-3, `it is ${(reach + radius - Math.hypot(patrol.x - x, patrol.z - z)).toFixed(2)} m into something in ${area}`);
        waited += 1 / 30;
        const near = Math.hypot(patrol.preyX - patrol.x, patrol.preyZ - patrol.z) < radius * .7;
        if (near) caught++;
        if (near || waited > 40) { placeOnRing(patrol, ring, patrol.angle + 1.4 + random() * 2, random, solids); waited = 0; }
      }
      assert.ok(caught >= 3, `it caught ${caught} in five minutes in ${area}, ${radius} m across`);
    }
  }
});
