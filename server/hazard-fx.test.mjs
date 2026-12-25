import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { createHazardFX, HAZARD_AREAS } from '../dist/hazard-fx.mjs';
import { ORGAN_MISSIONS } from '../dist/organs.mjs';
import { floorHeight } from '../dist/arena-scene.mjs';
import { groundHeight, terrainFor } from '../dist/terrain.mjs';

// Words GLSL ES 3.0 reserves; using one as an identifier stops the whole shader compiling.
const RESERVED = ['active', 'input', 'output', 'filter', 'sample', 'common', 'partition', 'superp', 'fixed', 'half', 'cast',
  'namespace', 'using', 'external', 'interface', 'union', 'enum', 'typedef', 'template', 'this', 'packed', 'goto', 'inline',
  'noinline', 'volatile', 'public', 'static', 'extern', 'long', 'short', 'double', 'unsigned', 'class', 'resource', 'buffer'];

function shaders(root) {
  const sources = [];
  root.traverse(object => {
    if (object.material?.isShaderMaterial) sources.push(object.material.vertexShader, object.material.fragmentShader);
  });
  return sources;
}

test('every organ hazard has an effect, and its shaders use no reserved GLSL words', () => {
  assert.deepEqual([...HAZARD_AREAS].sort(), Object.keys(ORGAN_MISSIONS).sort());
  for (const area of HAZARD_AREAS) {
    const root = new THREE.Group();
    createHazardFX(area, root, floorHeight);
    const sources = shaders(root);
    assert.ok(sources.length >= 4, area + ' builds shader effects');
    for (const source of sources) {
      for (const word of RESERVED) {
        assert.ok(!new RegExp(`(float|vec[234]|int|bool|mat[234])\\s+([\\w\\s,=.()+*-]*[\\s,])?${word}\\b`).test(source),
          `${area} declares the reserved word "${word}"`);
      }
    }
  }
});

test('a hazard warns, strikes, fades out and holds its zone while fading', () => {
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 2, 10);
  for (const area of HAZARD_AREAS) {
    const root = new THREE.Group();
    const update = createHazardFX(area, root, floorHeight);
    const group = root.children[0];
    const hazard = ORGAN_MISSIONS[area].hazard;
    const state = phase => ({ phase, x: hazard.x ?? 4, z: hazard.z ?? -3, radius: hazard.radius, width: hazard.width, depth: hazard.depth, remaining: 1 });
    update(state('recovery'), 0, false, null, camera);
    assert.equal(group.visible, false, area + ' is hidden while recovering');
    let time = 0;
    for (let i = 0; i < 60; i++) update(state('warning'), time += 1 / 30, false, null, camera);
    assert.equal(group.visible, true, area + ' shows its warning');
    for (let i = 0; i < 60; i++) update(state('active'), time += 1 / 30, false, null, camera);
    const light = group.children.find(child => child.isPointLight);
    // Wind casts no light; every other hazard glows.
    if (area !== 'lungs') assert.ok(light.intensity > 0, area + ' lights the zone while active');
    // Recovery: the zone moves on in the simulation, but the fading effect stays where it was.
    const moved = { ...state('recovery'), x: 99, z: 99 };
    update(moved, time += 1 / 30, false, null, camera);
    assert.equal(group.visible, true, area + ' fades out rather than vanishing');
    for (let i = 0; i < 90; i++) update(moved, time += 1 / 30, false, null, camera);
    assert.equal(group.visible, false, area + ' is gone once faded');
  }
});

test('the stomach acid rises with the hazard and swirls down while draining', () => {
  const root = new THREE.Group();
  const update = createHazardFX('stomach', root, floorHeight);
  const surface = root.children[0].children.find(child => child.material?.uniforms?.level);
  const { level, swirl } = surface.material.uniforms;
  const state = { phase: 'active', x: 0, z: -6, radius: 11 };
  let time = 0;
  for (let i = 0; i < 90; i++) update(state, time += 1 / 30, false, { stage: 'flooded', level: 1 });
  assert.ok(level.value > .25, 'the acid covers the basin floor');
  update({ ...state, phase: 'recovery', radius: 5 }, time += 1 / 30, false, { stage: 'draining', level: .2 });
  assert.equal(swirl.value, 1);
  assert.ok(level.value < .1, 'a draining basin sinks');
});

test('a sweeping squeeze leans the way it is going, and says so before it sets off', () => {
  for (const area of ['intestines', 'colon']) {
    const root = new THREE.Group(), update = createHazardFX(area, root, floorHeight);
    const { travel } = root.children[0].children.find(child => child.material?.uniforms?.travel).material.uniforms;
    const { hazard } = ORGAN_MISSIONS[area], along = hazard.endX !== undefined ? 'x' : 'z';
    for (const way of [1, -1]) {
      const state = (phase, at) => ({ phase, x: 0, z: 0, [along]: at, width: hazard.width, depth: hazard.depth, remaining: 1 });
      update(state('warning', -40 * way), 0, false, null, null);
      assert.equal(travel.value, way, area + ' warns of its direction');
      for (let i = 0; i < 20; i++) {
        update(state('active', way * (-40 + i * .5)), i / 60, false, null, null);
        assert.equal(travel.value, way);
      }
      update(state('recovery', 0), 1, false, null, null);
    }
  }
});

test('the skin of a squeeze faces up out of the floor, whichever way it lies and travels', () => {
  for (const area of ['intestines', 'colon']) {
    const root = new THREE.Group();
    createHazardFX(area, root, floorHeight);
    const source = shaders(root).find(text => text.includes('vec3 roll(vec2 l'));
    // The shader's own words for where a point of the flat roll lies, and for its normal.
    const place = source.match(/vec2 w = vec2\((.+), (.+)\);/), sign = source.match(/vNormal = normalize\(cross\(over, beside\)\) \* (-?travel);/);
    assert.ok(place && sign, area);
    const at = new Function('l', 'travel', `const halfSize = { x: 5, y: 5 }, forward = travel * l.y; return [${place[1]}, ${place[2]}];`);
    for (const travel of [1, -1]) {
      const step = (x, y) => { const [u, v] = at({ x, y }, travel); return new THREE.Vector3(u, 0, v); };
      const normal = step(0, .03).cross(step(.004, 0)).multiplyScalar(new Function('travel', `return ${sign[1]};`)(travel));
      assert.ok(normal.y > 0, `${area}, travelling ${travel}: the normal points ${normal.y > 0 ? 'up' : 'down'}`);
    }
  }
});

test('the acid seeps up through the warning rather than arriving all at once', () => {
  const root = new THREE.Group(), update = createHazardFX('stomach', root, floorHeight);
  const { level } = root.children[0].children.find(child => child.material?.uniforms?.level).material.uniforms;
  const levels = [];
  for (let i = 0; i <= 36; i++) {
    update({ phase: 'warning', x: 0, z: -6, radius: 90, remaining: 3.6 - i * .1 }, i * .1, false, null, null);
    levels.push(level.value);
  }
  assert.ok(levels.at(-1) > levels[10] + .05 && levels.at(-1) < 0, `rises from ${levels[10]} to ${levels.at(-1)}, below the flood`);
});

test('a round curtain thins out where it is seen edge on, and no shader squares a signed number with pow()', () => {
  for (const area of HAZARD_AREAS) {
    const root = new THREE.Group();
    createHazardFX(area, root, floorHeight);
    const sources = shaders(root);
    for (const source of sources) assert.ok(!/exp\(-pow\((?!abs)/.test(source), area);
    const walls = sources.filter(source => source.includes('varying vec2 vLocal, vWorld; varying float vV, vAngle;') && source.includes('gl_FragColor'));
    assert.ok(walls.length, area + ' raises a curtain');
    if (['stomach', 'ear', 'brain', 'lymph'].includes(area)) for (const wall of walls) assert.match(wall, /alpha \*= smoothstep\(\.05, \.85, abs\(dot\(normalize\(vLocal\)/, area);
  }
});

test('a hazard\'s light passes well over a terrace, and rises to it without a jump', () => {
  const root = new THREE.Group(), update = createHazardFX('intestines', root, floorHeight), camera = new THREE.PerspectiveCamera();
  const light = root.children[0].children.find(child => child.isPointLight), raised = terrainFor('intestines').filter(piece => piece.kind !== 'mound');
  const { width, depth } = ORGAN_MISSIONS.intestines.hazard;
  let time = 0, last = null, over = 0;
  for (let z = -60; z < 60; z += .2) {
    update({ phase: 'active', x: 0, z, width, depth, remaining: 1 }, time += 1 / 60, false, null, camera);
    const { x: atX, y, z: atZ } = light.position, ground = groundHeight(raised, atX, atZ);
    if (ground > 1.5) { over++; assert.ok(y - ground > 1.8, `${(y - ground).toFixed(2)} m over the terrace at ${atZ.toFixed(1)}`); }
    if (last !== null) assert.ok(Math.abs(y - last) < .25, `the light jumps ${(y - last).toFixed(2)} m at ${atZ.toFixed(1)}`);
    last = y;
  }
  assert.ok(over > 20, 'it does pass over some');
});
