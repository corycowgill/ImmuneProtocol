import assert from 'node:assert/strict';
import test from 'node:test';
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
