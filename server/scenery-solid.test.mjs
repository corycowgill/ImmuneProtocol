import assert from 'node:assert/strict';
import test from 'node:test';
import { Simulation, suitScenery, JUNCTION_INLETS, ARENA } from '../dist/simulation.mjs';
import { ARTERY_VALVE, ARTERY_VESSELS, ARTERY_VESSEL_SCALE, arteryVesselFootprints, curvePoint, vesselRadius } from '../dist/artery-vessels.mjs';
import { baseFloorHeight, setTerrainArea, wallMargin } from '../dist/arena-scene.mjs';
import { roofHeight } from '../dist/landmarks.mjs';
import { createLevelProps } from '../dist/level-props.mjs';
import { arenaObstacles } from '../dist/simulation.mjs';
import { solidGround } from '../dist/solids.mjs';
import { planFieldObjectives, stepFieldObjectives } from '../dist/field-objectives.mjs';

const DT = 1 / 60;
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
      const inValve = ARTERY_VALVE.rings.some(ring => Math.hypot(Math.hypot(end.x - ARTERY_VALVE.x, end.y - ARTERY_VALVE.y) - ring.radius, end.z - ARTERY_VALVE.z - ring.z) + wide < ring.tube);
      assert.ok(inFloor || inWall || inRoof || inVessel || inValve, `vessel ${index} ${name} hangs open at ${[end.x, end.y, end.z].map(value => value.toFixed(1))}`);
    }
  });
});

test('the great vessels pass clear of the overhead river and of the crystals at the wall', () => {
  const props = createLevelProps('artery', { glow: null, floorHeight: () => 0, nodes: [], obstacles: arenaObstacles('artery') });
  const courses = vesselCourses().map(course => course.filter(({ y, r }) => y + r * SY > 0));
  const { path, radius } = props.root.getObjectByName('river-sheath').geometry.parameters, stream = path.getSpacedPoints(200);
  courses.forEach((course, index) => {
    const gap = Math.min(...course.flatMap(({ x, y, z, r }) => stream.map(point => Math.hypot(point.x - x, point.y - y, point.z - z) - radius - r * SX)));
    assert.ok(gap > 0, `vessel ${index} cuts ${-gap.toFixed(2)} m into the river`);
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

test('a suit cannot walk into the feet of the artery\'s great valve', () => {
  const sim = new Simulation('artery', { ai: { seed: 2 } });
  sim.start(); sim.tutorial = null; sim.phase = 'combat'; sim.enemies = []; sim.spawnCountdown = 1e9;
  const inRing = ({ x, z }, y) => ARTERY_VALVE.rings.some(ring => Math.hypot(Math.hypot(x - ARTERY_VALVE.x, y - ARTERY_VALVE.y) - ring.radius, z - ARTERY_VALVE.z - ring.z) < ring.tube - .15);
  for (const side of [-1, 1]) for (const x of [4.6, 5.8, 7, 8.5]) {
    Object.assign(sim.player, { x: x * side, z: -66, yaw: 0, pitch: 0 });
    Object.assign(sim.ability ?? {}, { feet: 0, airborne: false, vy: 0, mantle: null });
    for (let i = 0; i < 150; i++) { sim.events = []; sim.clock += DT; sim.movePlayer(DT, { moveZ: 1 }); }
    const feet = sim.player.feet ?? 0;
    for (const height of [.4, 1, 1.7]) assert.ok(!inRing(sim.player, feet + height), `inside the ring at ${sim.player.x.toFixed(1)}, ${sim.player.z.toFixed(1)}`);
    assert.ok(sim.player.z < -70, 'and is let up to it');
  }
  // The way in from the insertion point, and past the valve to either side, stays open.
  for (let x = -40; x <= 40; x += 1) assert.equal(solidGround(sim.solids.filter(solid => solid.kind === 'tube' && Math.abs(solid.x) < 12 && solid.z < -70), x, -70, 0), 0);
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
