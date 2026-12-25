import assert from 'node:assert/strict';
import test from 'node:test';
import { Simulation, suitScenery, JUNCTION_INLETS, ARENA } from '../dist/simulation.mjs';
import { arteryVesselFootprints } from '../dist/artery-vessels.mjs';
import { planFieldObjectives, stepFieldObjectives } from '../dist/field-objectives.mjs';
import * as THREE from '../dist/vendor/three.module.js';
import { RIM, beyondRim } from '../dist/arena-scale.mjs';
import { floorHeight } from '../dist/arena-scene.mjs';
import { createLevelProps } from '../dist/level-props.mjs';
import { createOrganEnvironment } from '../dist/organ-world.mjs';
import { solidGround } from '../dist/solids.mjs';
import { groundHeight, terrainFootprints, terrainFor } from '../dist/terrain.mjs';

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

// Every spot a metre apart that a suit can stand on, and the edge all round, with its eye where it
// stands and where a jump takes it: counted by how many surfaces of a form lie over the eye facing
// up less those facing down, which is above zero only inside it.
test('no suit stands with its eye inside the scenery of an organ', () => {
  for (const area of ['lungs', 'stomach', 'intestines', 'colon']) {
    const sim = new Simulation(area, { ai: { seed: 1 } });
    sim.start(); sim.tutorial = null;
    const { nodes, obstacles } = sim, props = createLevelProps(area, { glow: null, floorHeight, nodes, obstacles, keepOff: terrainFootprints(terrainFor(area)) });
    const organ = createOrganEnvironment(area, { membraneMaps: () => ({}), floorHeight, glow: null, nodes });
    const cells = new Map(), corners = [0, 1, 2].map(() => new THREE.Vector3()), matrix = new THREE.Matrix4(), instance = new THREE.Matrix4();
    for (const root of [props.root, organ.root]) {
      root.updateMatrixWorld(true);
      root.traverse(mesh => {
        if (!mesh.isMesh || !mesh.visible || mesh.material.transparent || mesh.material.side !== THREE.FrontSide) return;
        const { index, attributes: { position } } = mesh.geometry;
        for (let copy = 0; copy < (mesh.isInstancedMesh ? mesh.count : 1); copy++) {
          matrix.copy(mesh.matrixWorld);
          if (mesh.isInstancedMesh) { mesh.getMatrixAt(copy, instance); matrix.multiply(instance); }
          for (let i = 0; i < (index?.count ?? position.count); i += 3) {
            const [a, b, c] = corners.map((corner, j) => corner.fromBufferAttribute(position, index ? index.getX(i + j) : i + j).applyMatrix4(matrix));
            if (Math.max(a.y, b.y, c.y) < 1.7) continue;
            const area2 = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
            if (Math.abs(area2) < 1e-9) continue;
            const flat = [a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, area2, mesh];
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
    const bad = [];
    let stood = 0;
    for (const [x, z] of spots) {
      const place = { x, z };
      sim.confineToArena(place, true);
      if (Math.hypot(place.x - x, place.z - z) > 1e-6) continue;
      stood++;
      const under = Math.max(groundHeight(sim.terrain, x, z, 0), solidGround(sim.solids, x, z, 9, .15), 0);
      for (const eye of [under + 1.7, under + 2.8]) {
        const inside = new Map();
        for (const [ax, ay, az, bx, by, bz, cx, cy, cz, area2, mesh] of cells.get(Math.floor(x / 2) * 1000 + Math.floor(z / 2)) ?? []) {
          const v = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / area2, w = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / area2;
          if (v < 0 || w < 0 || v + w > 1 || ay + (by - ay) * v + (cy - ay) * w < eye) continue;
          inside.set(mesh, (inside.get(mesh) ?? 0) - Math.sign(area2));
        }
        if ([...inside.values()].some(count => count > 0)) { bad.push(`${x.toFixed(1)}, ${z.toFixed(1)} up ${eye.toFixed(1)}`); break; }
      }
    }
    // A few are the legs of the colon's phages, a hand thick.
    assert.ok(stood > 10000 && bad.length <= 6, `${area}: ${bad.length} of ${stood} places, such as ${bad.slice(0, 6).join('; ')}`);
  }
});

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
