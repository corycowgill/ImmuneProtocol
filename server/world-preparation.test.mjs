import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { CAMPAIGN_AREAS } from '../dist/coop-protocol.mjs';
import { wearSkin } from '../dist/death-debris.mjs';
import { LEVEL_BOSSES } from '../dist/level-bosses.mjs';
import { Simulation } from '../dist/simulation.mjs';
import { prepareArea, prepareGround, prepareMission } from '../dist/world-preparation.mjs';

// A world that draws nothing and remembers every pathogen it was asked to show.
function stage() {
  const shown = new Set(), nothing = () => {};
  const world = {
    shown, quality: 'low', post: null, scene: new THREE.Scene(), weaponScene: new THREE.Scene(), camera: null, weaponCamera: null,
    explosions: { clear: nothing }, tracers: { meshes: [] }, sprays: { meshes: [] }, teammateView: { update: nothing }, carbine: { flash: {} },
    warmTextures: async () => {}, setArea: nothing, setWeaponLoadout: nothing, syncLights: nothing, resize: nothing, drawFrame: nothing,
    render(sim) { for (const enemy of sim.enemies) shown.add(enemy.boss ?? enemy.type); if (sim.boss?.state === 'exposed') shown.add('mega virus'); },
    renderer: { getRenderTarget: () => null, setRenderTarget: nothing, compileAsync: async () => {}, render: nothing, setPixelRatio: nothing, setSize: nothing, getContext: () => ({}) },
  };
  world.prepareArea = (...args) => prepareArea(world, ...args);
  return world;
}

test('the loading screen rehearses every pathogen and boss a mission can field, so none is met cold', async () => {
  globalThis.requestAnimationFrame ??= callback => setTimeout(callback, 0);
  for (const area of CAMPAIGN_AREAS) {
    const world = stage(), sim = new Simulation(area);
    sim.start();
    await prepareMission(world, sim);
    const fielded = new Set(sim.missions.flatMap(mission => [...mission.species ?? [], ...(mission.arrivals ?? []).map(arrival => arrival.type ?? arrival.species)]).filter(Boolean));
    for (const type of fielded) assert.ok(world.shown.has(type), `${area}: ${type}`);
    if (LEVEL_BOSSES[area]) assert.ok(world.shown.has(LEVEL_BOSSES[area].id), `${area}: ${LEVEL_BOSSES[area].id}`);
    if (area === 'brain') assert.ok(world.shown.has('mega virus') && world.shown.has('nanobot'), 'both of the finale\'s bosses');
  }
});

test('while the pathogens are on their way the arena is lit and handed to the driver without them', async () => {
  globalThis.requestAnimationFrame ??= callback => setTimeout(callback, 0);
  for (const area of ['artery', 'stomach', 'brain']) {
    const world = stage(), laid = [], lit = [], sizes = [];
    Object.assign(world, { setArea: name => laid.push(name), syncLights: () => lit.push(true), resize: force => sizes.push(force) });
    const seen = new Set();
    const { render } = world;
    world.render = sim => { render(sim); if (sim.boss) seen.add('the boss that brings its own lamps'); if (sim.gastric) seen.add(sim.gastric.stage); };
    await prepareGround(world, { area });
    assert.deepEqual([...world.shown].filter(shown => shown !== 'mega virus'), [], area + ': no pathogen has a stand-in made for it');
    assert.deepEqual([laid, lit.length, sizes], [[area], 1, [true]]);
    if (area === 'brain') assert.ok(world.shown.has('mega virus'), 'the finale\'s lamps are in the light set');
    if (area === 'stomach') assert.ok(seen.has('drained') && seen.has('draining'));
  }
});

test('a torn piece needs the same shader whichever skin it wears', () => {
  // Pooled pieces change skins, and three.js only looks at which maps a material has when it is first drawn.
  const map = () => new THREE.Texture();
  const flesh = { map: map(), normalMap: map(), roughnessMap: map(), metalnessMap: map(), emissiveMap: map() }, shield = { map: map(), normalMap: map() };
  const piece = new THREE.MeshStandardMaterial(), kinds = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap'];
  const has = () => kinds.map(kind => !!piece[kind]);
  wearSkin(piece, flesh);
  const first = has();
  wearSkin(piece, shield);
  assert.deepEqual(has(), first);
  assert.notEqual(piece.emissiveMap, flesh.emissiveMap, 'and nothing of the last one stays on');
});
