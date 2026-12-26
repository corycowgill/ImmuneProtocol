import assert from 'node:assert/strict';
import test from 'node:test';
import { Simulation, suitScenery, arenaObstacles, JUNCTION_INLETS, ARENA } from '../dist/simulation.mjs';
import { ARTERY_STREAM, ARTERY_VESSELS, ARTERY_VESSEL_SCALE, JUNCTION_VEIN, arteryVesselFootprints, curvePoint, vesselRadius } from '../dist/artery-vessels.mjs';
import { baseFloorHeight, floorHeight, roomSteps, setTerrainArea, wallMargin } from '../dist/arena-scene.mjs';
import { roofHeight } from '../dist/landmarks.mjs';
import { createLevelProps } from '../dist/level-props.mjs';
import { solidGround } from '../dist/solids.mjs';
import { NEST, planFieldObjectives, stepFieldObjectives } from '../dist/field-objectives.mjs';
import { GASTRIC_SOLIDS } from '../dist/gastric.mjs';
import * as THREE from '../dist/vendor/three.module.js';
import { RIM, beyondRim } from '../dist/arena-scale.mjs';
import { createOrganEnvironment } from '../dist/organ-world.mjs';
import { groundHeight, terrainFootprints, terrainFor } from '../dist/terrain.mjs';

const DT = 1 / 60;
// The artery's great mouth as it is drawn (artery-mouth.mjs): what a point of the arena is in.
let greatMouth = null;
const inLips = (x, y, z) => (greatMouth ??= createLevelProps('artery', { glow: null, floorHeight: () => 0, nodes: [], obstacles: [] }).root.userData.mouth).at(x, y, z) === 'flesh';
const inside = (circles, x, z, margin = 0) => circles.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r + margin);

test('the artery\'s great vessels are solid where they come down to the floor', () => {
  const circles = suitScenery('artery');
  assert.ok(circles.length > 20, 'the vessel bases become a chain of footprints');
  assert.deepEqual(circles, arteryVesselFootprints().map(([x, z, r]) => [x, z, r]));
  assert.deepEqual(suitScenery('lungs'), []);

  // Walk straight at the thick trunk on the right of the chamber.
  const sim = new Simulation('artery', { ai: { seed: 2 } });
  sim.start(); sim.tutorial = null; sim.phase = 'combat'; sim.enemies = []; sim.spawnCountdown = 1e9;
  const [x, z, r] = circles.reduce((big, circle) => circle[2] > big[2] ? circle : big);
  Object.assign(sim.player, { x: x - r - 5, z, yaw: -Math.PI / 2, pitch: 0 });
  for (let i = 0; i < 150; i++) { sim.events = []; sim.clock += DT; sim.movePlayer(DT, { moveZ: 1, sprint: true }); }
  assert.ok(!inside(circles, sim.player.x, sim.player.z, -1e-6), `the suit stood at ${sim.player.x.toFixed(2)}, ${sim.player.z.toFixed(2)}`);
  assert.ok(sim.player.x < x, 'it stopped on the near side');
});

test('nothing a suit must reach starts inside the vessels', () => {
  const circles = suitScenery('artery');
  const sim = new Simulation('artery', { ai: { seed: 3 } });
  sim.start();
  assert.ok(!inside(circles, sim.player.x, sim.player.z, .5), 'the insertion point is clear');
  for (const node of sim.nodes) assert.ok(!inside(circles, node.x, node.z, 5.4), `${node.id} can be sealed from every side`);
  for (const inlet of Object.values(JUNCTION_INLETS)) assert.ok(!inside(circles, inlet.x, inlet.z), 'inlets are clear');

  // Antibody caches over a whole campaign's worth of artery waves land clear of the vessels.
  let placed = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const run = new Simulation('artery', { ai: { seed }, encounterSeed: seed });
    run.start(); run.tutorial = null;
    for (let wave = 1; wave <= run.waves; wave++) {
      run.wave = wave;
      planFieldObjectives(run);
      if (!run.field) continue;
      // Every objective of the wave is due once its whole roster has arrived.
      run.phase = 'combat';
      run.spawnIndex = run.missions[wave - 1].species.length;
      stepFieldObjectives(run, DT, ARENA);
      placed += run.pickups.length + (run.field?.sites?.length ?? 0);
      for (const site of [...run.pickups, ...(run.field?.sites ?? [])]) assert.ok(!inside(circles, site.x, site.z, 1), `site at ${site.x.toFixed(1)}, ${site.z.toFixed(1)}`);
    }
  }
  assert.ok(placed > 0, 'some field objectives were placed');
});

// Every great vessel as points in the arena: { x, y, z, r }, r in the vessel group's own units.
const [SX, SY, SZ] = ARTERY_VESSEL_SCALE;
function vesselCourses() {
  return ARTERY_VESSELS.map(vessel => {
    const points = Array.from({ length: 301 }, (_, i) => curvePoint(vessel.points, i / 300)), along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(...points[i].map((value, k) => value - points[i - 1][k])));
    return points.map(([x, y, z], i) => ({ own: [x, y, z], x: x * SX, y: y * SY, z: z * SZ, r: vesselRadius(vessel, along[i] / along[300], along[300]) }));
  });
}

test('no great vessel shows a cut end: each comes out of something and runs into something', () => {
  setTerrainArea('artery');
  const courses = vesselCourses();
  courses.forEach((course, index) => {
    for (const [name, end] of [['start', course[0]], ['end', course[300]]]) {
      const wide = end.r * Math.max(SX, SZ);
      const inFloor = end.y + end.r * SY < baseFloorHeight(end.x, end.z) - .2;
      const inWall = -wallMargin(end.x, end.y, end.z) * 60 > wide;
      const inRoof = end.y - end.r * SY > roofHeight(end.x, end.z, 1);
      const inVessel = courses.some((other, k) => k !== index && other.some(point => Math.hypot(...point.own.map((value, axis) => value - end.own[axis])) + end.r <= point.r + .02));
      const inMouth = [[0, 0], [wide, 0], [-wide, 0], [0, wide], [0, -wide]].every(([dx, dy]) => inLips(end.x + dx, end.y + dy, end.z + wide * .5));
      assert.ok(inFloor || inWall || inRoof || inVessel || inMouth, `vessel ${index} ${name} hangs open at ${[end.x, end.y, end.z].map(value => value.toFixed(1))}`);
    }
  });
});

test('the great vessels pass clear of the blood that pours over the chamber and of the crystals at the wall', () => {
  const props = createLevelProps('artery', { glow: null, floorHeight: () => 0, nodes: [], obstacles: arenaObstacles('artery') });
  const courses = vesselCourses().map(course => course.filter(({ y, r }) => y + r * SY > 0));
  const { points, radius } = ARTERY_STREAM, stream = Array.from({ length: 401 }, (_, i) => curvePoint(points, i / 400));
  courses.forEach((course, index) => {
    const gap = Math.min(...course.flatMap(({ x, y, z, r }) => stream.map(point => Math.hypot(point[0] - x, point[1] - y, point[2] - z) - radius - r * SX)));
    assert.ok(gap > 0, `vessel ${index} cuts ${-gap.toFixed(2)} m into the stream`);
  });
  for (const name of ['cholesterol-crystals', 'cholesterol-plaques']) {
    const { position } = props.root.getObjectByName(name).geometry.attributes;
    let buried = 0;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      if (y > 0 && courses.some(course => course.some(point => Math.hypot((point.x - x) / SX, (point.y - y) / SY, (point.z - z) / SZ) < point.r))) buried++;
    }
    assert.equal(buried, 0, `${name}: ${buried} points stand inside a vessel`);
  }
});

test('the heart\'s river runs out of one wall and into the other', () => {
  const props = createLevelProps('heart', { glow: null, floorHeight: () => 0, nodes: [], obstacles: arenaObstacles('heart') });
  const { path, radius } = props.root.getObjectByName('river-sheath').geometry.parameters;
  for (const t of [0, 1]) {
    const { x, y, z } = path.getPointAt(t);
    assert.ok(-wallMargin(x, y, z) * 60 > radius, `end ${t} is lost in the wall`);
  }
});

test('the artery\'s great mouth stands beyond the floor: a suit walks up under it and never into its lips', () => {
  const sim = new Simulation('artery', { ai: { seed: 2 } });
  sim.start(); sim.tutorial = null; sim.phase = 'combat'; sim.enemies = []; sim.spawnCountdown = 1e9;
  for (let x = -24; x <= 24; x += 4) {
    Object.assign(sim.player, { x, z: -58, yaw: 0, pitch: 0 });
    Object.assign(sim.ability ?? {}, { feet: 0, airborne: false, vy: 0, mantle: null });
    for (let i = 0; i < 240; i++) { sim.events = []; sim.clock += DT; sim.movePlayer(DT, { moveZ: 1 }); }
    const feet = sim.player.feet ?? 0;
    for (const height of [.4, 1, 1.7, 2.4]) for (const near of [0, .5]) assert.ok(!inLips(sim.player.x, feet + height, sim.player.z - near), `inside the lips at ${sim.player.x.toFixed(1)}, ${sim.player.z.toFixed(1)}`);
    assert.ok(sim.player.z < -60, 'and is let up to it');
  }
  // Nothing on the floor before it stands in the way from the insertion point.
  for (let x = -14; x <= 14; x += 1) assert.equal(solidGround(sim.solids.filter(solid => solid.kind === 'tube' && Math.abs(solid.x) < 12 && solid.z < -70), x, -70, 0), 0);
});

test('a turret is never set down inside a great vessel', () => {
  const sim = new Simulation('artery', { ai: { seed: 2 } });
  sim.start(); sim.tutorial = null; sim.phase = 'combat';
  let clear = 0;
  for (const { x, z, r } of sim.solids.filter(solid => solid.kind === 'tube' && solid.c + solid.half > .3 && solid.c - solid.half < 1.4 && Math.hypot(solid.x / ARENA.x, solid.z / ARENA.z) < .97)) {
    assert.equal(sim.turretGround({ x, z: z + 2.2, yaw: 0 }), null, `at ${x.toFixed(1)}, ${z.toFixed(1)}`);
    const off = r + 1.5;
    if ([[off, 0], [-off, 0], [0, off], [0, -off]].some(([dx, dz]) => sim.turretGround({ x: x + dx, z: z + dz + 2.2, yaw: 0 }))) clear++;
  }
  assert.ok(clear > 10, 'and still goes down beside one');
});

// Walks a suit straight at a point from every side until it stops, then asks where its turret would go.
function turretBeside(sim, x, z) {
  const { player } = sim, gaps = [];
  for (let side = 0; side < 24; side++) {
    const angle = side / 24 * Math.PI * 2;
    Object.assign(player, { x: x + Math.cos(angle) * 9, z: z + Math.sin(angle) * 9, yaw: Math.atan2(Math.cos(angle), Math.sin(angle)) });
    sim.ability = undefined;
    for (let i = 0; i < 60; i++) sim.movePlayer(1 / 30, { moveZ: 1 });
    const point = sim.turretGround(player);
    gaps.push(point ? Math.hypot(point.x - x, point.z - z) : Infinity);
  }
  return gaps;
}

test('a turret is never set down inside a brood nest or the stomach\'s valves and passage', () => {
  const sim = new Simulation('stomach', { ai: { seed: 2 } });
  sim.start(); sim.tutorial = null; sim.phase = 'combat';
  for (const [x, z, radius] of GASTRIC_SOLIDS) for (const gap of turretBeside(sim, x, z)) assert.ok(gap >= radius, `${gap.toFixed(2)} m from a valve at ${x.toFixed(1)}, ${z.toFixed(1)}`);
  const field = new Simulation('colon', { ai: { seed: 2 } });
  field.start(); field.tutorial = null; field.phase = 'combat';
  const nest = field.createEnemy(NEST.model, 0, 0, field.nodes[0], NEST);
  field.enemies = [Object.assign(nest, { nest: true })];
  for (const gap of turretBeside(field, nest.x, nest.z)) assert.ok(gap >= NEST.solid, `${gap.toFixed(2)} m from a nest`);
  const onIt = { x: nest.x, z: nest.z + 2.2, yaw: 0 };
  assert.equal(field.turretGround(onIt), null);
  field.enemies = [];
  assert.ok(field.turretGround(onIt), 'and that ground is free again once the nest is gone');
});

test('scenery is moved clear of the edge a suit can walk to, straight out and no further than it must', () => {
  assert.deepEqual([RIM.x, RIM.z], [ARENA.x, ARENA.z]);
  for (let k = 0; k < 40; k++) {
    const angle = k / 40 * Math.PI * 2, x = Math.cos(angle) * 50, z = Math.sin(angle) * 70;
    const [outX, outZ] = beyondRim(x, z, 2);
    let nearest = Infinity;
    for (let i = 0; i < 3600; i++) nearest = Math.min(nearest, Math.hypot(Math.cos(i / 1800 * Math.PI) * RIM.x - outX, Math.sin(i / 1800 * Math.PI) * RIM.z - outZ));
    assert.ok(nearest > 1.99 && nearest < 2.2, `${nearest} m clear at ${angle}`);
    assert.deepEqual(beyondRim(outX * 1.2, outZ * 1.2, 2), [outX * 1.2, outZ * 1.2], 'what is clear already stays put');
  }
});

// The bloodstream's own scenery round its chambers (the organs' is organ-world.mjs).
function bloodstreamDetails(area) {
  const steps = roomSteps(new THREE.Scene(), new THREE.Texture(), new THREE.Texture(), null, () => .5);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value[area + 'Details'];
}
// How many times a form closes round a point: near 1 inside it and near 0 outside, whatever end it
// leaves open out of sight.
const turned = new THREE.Matrix4(), copyAt = new THREE.Matrix4(), corner = [0, 1, 2].map(() => new THREE.Vector3());
function closesRound({ mesh, copy }, x, y, z) {
  turned.copy(mesh.matrixWorld);
  if (mesh.isInstancedMesh) { mesh.getMatrixAt(copy, copyAt); turned.multiply(copyAt); }
  const { index, attributes: { position } } = mesh.geometry, [a, b, c] = corner;
  let sum = 0;
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    corner.forEach((point, j) => {
      point.fromBufferAttribute(position, index ? index.getX(i + j) : i + j).applyMatrix4(turned);
      point.x -= x; point.y -= y; point.z -= z;
    });
    const la = a.length(), lb = b.length(), lc = c.length();
    sum += Math.atan2(a.x * (b.y * c.z - b.z * c.y) - a.y * (b.x * c.z - b.z * c.x) + a.z * (b.x * c.y - b.y * c.x),
      la * lb * lc + a.dot(b) * lc + b.dot(c) * la + c.dot(a) * lb);
  }
  return sum / (2 * Math.PI);
}

// Every spot a metre apart that a suit can stand on, the edge all round, and up against everything
// that stops it, with its eye where it stands and where a jump takes it. A place is looked at closely
// where more surfaces of a form lie over the eye facing up than down.
for (const area of ['artery', 'junction', 'heart', 'lungs', 'stomach', 'intestines', 'colon', 'lymph', 'ear', 'brain']) {
  test(`no suit stands with its eye inside the scenery: ${area}`, () => {
    setTerrainArea(area);
    const sim = new Simulation(area, { ai: { seed: 1 } });
    sim.start(); sim.tutorial = null;
    const { nodes, obstacles } = sim, props = createLevelProps(area, { glow: null, floorHeight, nodes, obstacles, keepOff: terrainFootprints(terrainFor(area)) });
    const own = ['artery', 'junction', 'heart'].includes(area) ? bloodstreamDetails(area)
      : createOrganEnvironment(area, { membraneMaps: () => ({}), floorHeight, glow: null, nodes }).root;
    // (White blood cells drift through the arena, and a suit through them: World shows that.)
    const cellsAdrift = new Set((props.root.userData.leukocytes ?? []).map(({ body }) => body.parent));
    const cells = new Map(), corners = [0, 1, 2].map(() => new THREE.Vector3()), matrix = new THREE.Matrix4(), instance = new THREE.Matrix4();
    for (const root of [props.root, own]) {
      root.updateMatrixWorld(true);
      root.traverse(mesh => {
        if (!mesh.isMesh || !mesh.visible || mesh.material.transparent || mesh.material.side !== THREE.FrontSide || cellsAdrift.has(mesh.parent)) return;
        const { index, attributes: { position } } = mesh.geometry;
        for (let copy = 0; copy < (mesh.isInstancedMesh ? mesh.count : 1); copy++) {
          matrix.copy(mesh.matrixWorld);
          if (mesh.isInstancedMesh) { mesh.getMatrixAt(copy, instance); matrix.multiply(instance); }
          const form = { mesh, copy };
          for (let i = 0; i < (index?.count ?? position.count); i += 3) {
            const [a, b, c] = corners.map((corner, j) => corner.fromBufferAttribute(position, index ? index.getX(i + j) : i + j).applyMatrix4(matrix));
            if (Math.max(a.y, b.y, c.y) < 1.7) continue;
            const area2 = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
            if (Math.abs(area2) < 1e-9) continue;
            const flat = [a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, area2, form];
            for (let u = Math.floor(Math.min(a.x, b.x, c.x) / 2); u <= Math.max(a.x, b.x, c.x) / 2; u++) {
              for (let v = Math.floor(Math.min(a.z, b.z, c.z) / 2); v <= Math.max(a.z, b.z, c.z) / 2; v++) {
                const key = u * 1000 + v;
                if (Math.hypot(u * 2 / 57, v * 2 / 79) < 1.05) (cells.get(key) ?? cells.set(key, []).get(key)).push(flat);
              }
            }
          }
        }
      });
    }
    const spots = Array.from({ length: 360 }, (_, i) => [Math.cos(i / 180 * Math.PI) * ARENA.x * .9999, Math.sin(i / 180 * Math.PI) * ARENA.z * .9999]);
    for (let x = -54.5; x < 55; x++) for (let z = -76.5; z < 77; z++) if (Math.hypot(x / ARENA.x, z / ARENA.z) < 1) spots.push([x, z]);
    for (const [x, z, r] of obstacles) for (let i = 0; i < 24; i++) {
      const place = { x: x + Math.cos(i / 12 * Math.PI) * r * .9, z: z + Math.sin(i / 12 * Math.PI) * r * .9 };
      sim.confineToArena(place, true);
      spots.push([place.x, place.z]);
    }
    const bad = [];
    let stood = 0;
    for (const [x, z] of spots) {
      const place = { x, z };
      sim.confineToArena(place, true);
      if (Math.hypot(place.x - x, place.z - z) > 1e-3) continue;
      stood++;
      const under = Math.max(groundHeight(sim.terrain, x, z, 0), solidGround(sim.solids, x, z, 9, .15), 0);
      for (const eye of [under + 1.7, under + 2.8]) {
        const inside = new Map();
        for (const [ax, ay, az, bx, by, bz, cx, cy, cz, area2, form] of cells.get(Math.floor(x / 2) * 1000 + Math.floor(z / 2)) ?? []) {
          const v = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / area2, w = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / area2;
          if (v < 0 || w < 0 || v + w > 1 || ay + (by - ay) * v + (cy - ay) * w < eye) continue;
          inside.set(form, (inside.get(form) ?? 0) - Math.sign(area2));
        }
        if ([...inside].some(([form, count]) => count > 0 && closesRound(form, x, eye, z) > .5)) { bad.push(`${x.toFixed(1)}, ${z.toFixed(1)} up ${eye.toFixed(1)}`); break; }
      }
    }
    // A few are the legs of the colon's phages, a hair of the inner ear or a nerve fibre, a hand thick.
    assert.ok(stood > 10000 && bad.length <= 6, `${bad.length} of ${stood} places, such as ${bad.slice(0, 6).join('; ')}`);
  });
}

test("the colon's phages set their feet down past the edge a suit can walk to", () => {
  const { root } = createLevelProps('colon', { glow: null, floorHeight });
  const { position } = root.getObjectByName('phages').geometry.attributes;
  let low = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i), up = position.getY(i) - floorHeight(x, z);
    if (up < 0 || up > 2.2) continue;
    low++;
    const [outX, outZ] = beyondRim(x, z, 0);
    assert.ok(Math.hypot(outX - x, outZ - z) < .5, `a leg at ${x.toFixed(1)}, ${z.toFixed(1)} is ${Math.hypot(outX - x, outZ - z).toFixed(1)} m inside`);
  }
  assert.ok(low > 1000);
});

test('an organ swells into its hazard and out of it: nothing jumps as the phase turns', () => {
  for (const [area, reach] of [['lungs', 0], ['stomach', 0], ['colon', 31], ['brain', 0]]) {
    const organ = createOrganEnvironment(area, { membraneMaps: () => ({}), floorHeight, glow: null, nodes: [] });
    const before = new Map(), box = new THREE.Vector3();
    let most = 0, phase = 'recovery';
    for (let frame = 0; frame < 900; frame++) {
      if (frame % 150 === 100) phase = phase === 'active' ? 'recovery' : 'active';
      organ.update({ phase, x: 0, z: 0, width: 9, depth: 120, timer: 1 }, 40 + frame / 60, false, null, new THREE.PerspectiveCamera());
      organ.root.children[0].traverse(piece => {
        if (piece.parent !== organ.root.children[0]) return;
        // How far the piece carries what lies at its far end (in the anatomy's own units).
        const at = box.set(piece.scale.x * reach, piece.scale.y * 10, 0).add(piece.position).clone(), was = before.get(piece);
        if (was) most = Math.max(most, at.distanceTo(was));
        before.set(piece, at);
      });
    }
    assert.ok(most < .12, `${area}: a piece moved ${most.toFixed(2)} in a frame`);
  }
});

test('no walk, jump or climb takes a suit\'s eye into the lips of the artery\'s great mouth', () => {
  const sim = new Simulation('artery', { ai: { seed: 1 } });
  sim.start(); sim.tutorial = null; sim.phase = 'combat'; sim.enemies = []; sim.spawnCountdown = 1e9;
  let seed = 7, climbed = 0;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647, { player } = sim;
  for (let run = 0; run < 150; run++) {
    Object.assign(player, { x: (random() - .5) * 26, y: 1.7, z: -62 - random() * 4, feet: 0 });
    Object.assign(sim.ability ?? {}, { mantle: null, slide: null, feet: 0, airborne: false, vy: 0 });
    player.yaw = Math.atan2(player.x - (random() - .5) * 22, player.z + 75);
    for (let i = 0; i < 180; i++) {
      if (i % 25 === 24) player.yaw += (random() - .5) * 1.5;
      sim.events = []; sim.clock += 1 / 30;
      sim.movePlayer(1 / 30, { moveZ: 1, moveX: random() < .3 ? (random() - .5) * 2 : 0, jump: random() < .05 });
      climbed = Math.max(climbed, player.feet ?? 0);
      assert.ok(!inLips(player.x, player.y, player.z - .1), `inside the lips at ${[player.x, player.y, player.z].map(value => value.toFixed(1))}`);
    }
  }
  assert.ok(climbed > 1.5 && climbed < 4.5, `and it did jump there, to ${climbed.toFixed(1)} m`);
});

test('the vein that comes down beside each of the junction\'s tunnels stops a suit', () => {
  const sim = new Simulation('junction', { ai: { seed: 2 } });
  sim.start(); sim.tutorial = null; sim.phase = 'combat'; sim.enemies = []; sim.spawnCountdown = 1e9;
  const { points, radius } = JUNCTION_VEIN, course = Array.from({ length: 200 }, (_, i) => curvePoint(points, i / 200));
  for (const side of [-1, 1]) for (const [x, z] of [[44, -24], [44, -14], [51, -22]]) for (const aim of [-17, -18.3, -19.5]) for (const jump of [false, true]) {
    Object.assign(sim.player, { x: x * side, z, y: 1.7, feet: 0 });
    Object.assign(sim.ability ?? {}, { feet: 0, airborne: false, vy: 0, mantle: null });
    for (let i = 0; i < 180; i++) {
      sim.player.yaw = Math.atan2(sim.player.x - 48.2 * side, sim.player.z - aim);
      sim.events = []; sim.clock += DT;
      sim.movePlayer(DT, { moveZ: 1, jump: jump && i % 45 === 20 });
      const gap = Math.min(...course.map(([vx, vy, vz]) => Math.hypot(vx * side - sim.player.x, vy - sim.player.y, vz - sim.player.z)));
      assert.ok(gap > radius, `the eye is ${gap.toFixed(2)} m from the middle of the vein`);
    }
  }
  for (const node of sim.nodes) assert.ok(sim.solids.every(solid => Math.hypot(solid.x - node.x, solid.z - node.z) > 5.4 + solid.r), 'the nodes stay open on every side');
});

test('a suit that is dragged into a wall of the scenery stays on the floor and walks out', () => {
  for (const [area, x, z] of [['junction', 48.4, -17]]) {
    const sim = new Simulation(area, { ai: { seed: 2 } });
    sim.start(); sim.tutorial = null; sim.phase = 'combat'; sim.enemies = []; sim.spawnCountdown = 1e9;
    assert.ok(solidGround(sim.solids, x, z, 0) > 100, area + ': it is in there');
    Object.assign(sim.player, { x, z, y: 1.7, yaw: Math.atan2(x, z) });
    for (let i = 0; i < 60; i++) {
      sim.events = []; sim.clock += DT;
      sim.movePlayer(DT, { moveZ: 1 });
      assert.ok(sim.player.feet < 4.5, `${area}: on ${sim.player.feet} m`);
    }
    assert.ok(Math.hypot(sim.player.x - x, sim.player.z - z) > 4, area);
  }
});
