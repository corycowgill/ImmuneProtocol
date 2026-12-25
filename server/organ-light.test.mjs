import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { createOrganEnvironment, organProfile } from '../dist/organ-world.mjs';
import { TISSUE_NODES } from '../dist/simulation.mjs';

const lightsOf = environment => {
  const lights = [];
  environment.root.traverse(object => { if (object.isPointLight) lights.push(object); });
  return lights;
};

test('the light deep in the lungs, stomach, gut and colon breathes, and holds still with reduced motion', () => {
  for (const area of ['lungs', 'stomach', 'intestines', 'colon']) {
    const environment = createOrganEnvironment(area, { membraneMaps: () => ({}), floorHeight: () => 0, glow: null, nodes: TISSUE_NODES[area] });
    const lights = lightsOf(environment), at = (time, reduced) => {
      environment.update({ phase: 'active', hazards: [] }, time, reduced, null, null);
      return lights.map(light => light.intensity);
    };
    const still = at(1, true);
    assert.deepEqual(at(9, true), still, area + ' holds still');
    const seen = [];
    for (let time = 0; time < 14; time += .1) seen.push(at(time, false));
    const swing = still.map((_, i) => seen.map(row => row[i])).map(row => [Math.min(...row), Math.max(...row)]);
    assert.ok(swing.filter(([low, high]) => high > low * 1.2).length >= 2, area + ' has two lights that swell and sink');
    // (A hazard's own lights rest at nothing; the organ's are never out.)
    assert.ok(swing.every(([low], i) => low > 0 || !still[i]), area + ' never goes dark');
  }
});

test('an organ with its own balance of light names only lights the arena has', () => {
  for (const area of ['lungs', 'stomach', 'intestines', 'colon']) {
    const { sky, sun, anatomy, ...strength } = organProfile(area).light;
    assert.deepEqual(Object.keys(strength).sort(), ['ambient', 'backlight', 'fill', 'side', 'warm'], area);
    assert.ok(Object.values(strength).every(value => value > 0));
    assert.ok(strength.backlight > strength.ambient, area + ' is lit from one side, so its forms keep a shadow');
  }
});

test('no organ jumps on the frame its hazard strikes or ends', () => {
  for (const area of ['lungs', 'stomach', 'intestines', 'colon', 'lymph', 'ear', 'brain']) {
    const environment = createOrganEnvironment(area, { membraneMaps: () => ({}), floorHeight: () => 0, glow: null, nodes: TISSUE_NODES[area] ?? organProfile(area).nodes ?? [] });
    const moving = [], matrix = new THREE.Matrix4();
    environment.root.children[0].traverse(object => moving.push(object));
    // Every place, size, instance and glow of the organ's own scenery (the first group: its hazard's effects come after).
    const state = () => moving.flatMap(object => {
      const list = [...object.position.toArray(), ...object.scale.toArray().map(size => size * 40), object.material?.emissiveIntensity ?? 0];
      if (object.isInstancedMesh && object.instanceMatrix.usage === THREE.DynamicDrawUsage) for (let i = 0; i < object.count; i++) { object.getMatrixAt(i, matrix); list.push(...matrix.elements.slice(12, 15)); }
      return list;
    });
    let time = 0, before = null, calm = 0;
    const step = phase => {
      environment.update({ phase, hazards: [] }, time += 1 / 60, false, null, null);
      const now = state(), most = before ? now.reduce((max, value, i) => { const by = Math.abs(value - before[i]); return by > max && by < 30 ? by : max; }, 0) : 0;
      before = now;
      return most;
    };
    for (let i = 0; i < 200; i++) calm = Math.max(calm, step('warning'));
    let struck = 0;
    for (const phase of ['active', 'recovery']) for (let i = 0; i < 3; i++) struck = Math.max(struck, step(phase));
    assert.ok(struck < calm * 1.6 + .03, `${area}: ${struck} on the frame it strikes, ${calm} otherwise`);
  }
});
