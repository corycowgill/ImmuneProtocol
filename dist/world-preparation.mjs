// Getting the renderer ready before play: the game's startup prepares the insertion site's arena
// (mobile also defers the co-op lab). Both upload textures and compile shaders,
// and each deployment rehearses its own arena, hazards, effects and both carried
// weapons on a throwaway fixture, then waits for the GPU (prepareMission), so nothing stalls
// once the mission starts. Called through World's methods of the same names.
import { weaponModelsReady, prepareWeaponCosmetics } from './arsenal-models.mjs';
import { COOP_SUITS, loadSuitModels } from './suits.mjs';
import { COOP_MAX_PLAYERS } from './coop-protocol.mjs';
import { DEFAULT_WEAPON_LOADOUT, WEAPON_ORDER, WEAPON_SLOTS, loadoutWithWeapon } from './weapon-mods.mjs';
import { Simulation, JUNCTION_GASH_SITES, SPECIES } from './simulation.mjs';
import { ENEMY_MODELS } from './enemy-models.mjs';
import { NEST } from './field-objectives.mjs';
import { LEVEL_BOSSES, spawnLevelBoss } from './level-bosses.mjs';
import { NANOBOT } from './nanobot-boss.mjs';
import { droneModelReady } from './drone.mjs';
import { floorHeight } from './arena-scene.mjs';
import { LOW_MEMORY } from './asset-loading.mjs';
import { gpuIdle } from './gpu-idle.mjs';

const PRELOAD_INPUT = Object.freeze({ moveX: 0, moveZ: 0, lookX: 0, lookY: 0 });

// Preparation hands the main thread back between pieces of GPU work, so the loading screen,
// the intro and the browser itself keep responding. A task should stay near one frame.
const SLICE_MS = 12;
const yieldTask = () => new Promise(resolve => setTimeout(resolve, 0));
let sliceStart = performance.now();
let gpu = null;
// `force` also lets the GPU drain queued uploads, compiles and draws before the next sync call.
async function breathe(force = false) {
  if (!force && performance.now() - sliceStart < SLICE_MS) return;
  if (force && gpu) await gpuIdle(gpu, yieldTask);
  else await yieldTask();
  sliceStart = performance.now();
}

// Texture uploads (texImage2D) are synchronous. Waiting for the GPU once before the batch keeps
// them from stalling on earlier work; between uploads, yielding once per slice keeps the page
// responsive. (A GPU wait per texture cost about 50 ms each, far more than the uploads.)
async function uploadTextures(world, textures, scene) {
  const pending = [];
  scene.traverse(object => {
    if (!object.material) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      for (const texture of Object.values(material)) {
        if (!texture?.isTexture || textures.has(texture)) continue;
        textures.add(texture);
        pending.push(texture);
      }
    }
  });
  gpu = world.renderer;
  if (!pending.length) return;
  await breathe(true);
  for (const texture of pending) {
    await breathe();
    world.renderer.initTexture(texture);
  }
}

// Updates a frame without drawing it, compiles its programs with compileAsync (which links them
// off the main thread where KHR_parallel_shader_compile is available), then draws it. Drawing
// first would make the renderer compile and link every new program synchronously.
async function rehearse(world, sim, dt, extras = []) {
  world.render(sim, dt, PRELOAD_INPUT, false, false, false);
  for (const object of extras) object.visible = true;
  await world.warmTextures(world.scene);
  await world.warmTextures(world.weaponScene);
  await compileFor(world, world.scene, world.camera, 'scene');
  await compileFor(world, world.weaponScene, world.weaponCamera, 'weapon');
  // Compiled only: drawn, they would end up in the arena's reflection capture.
  for (const object of extras) object.visible = false;
  await breathe(true);
  world.drawFrame(false);
  await breathe(true);
}

// Shaders bake in whether they draw to the screen (tone mapped there) or into an HDR target, so
// they are compiled against the target the game will actually draw into: the post-processing
// pipeline's on High quality, the screen on Low.
// kind 'screen' compiles for the screen whatever the quality (Low draws there).
async function compileFor(world, scene, camera, kind) {
  const post = world.post && world.quality !== 'low' && kind !== 'screen' ? world.post : null;
  if (post && post.width < 2) post.setSize(160, 90);
  const previous = world.renderer.getRenderTarget();
  world.renderer.setRenderTarget(post ? (kind === 'weapon' ? post.weaponTarget : post.sceneTarget) : null);
  try {
    await world.renderer.compileAsync(scene, camera);
  } finally {
    world.renderer.setRenderTarget(previous);
  }
}

// Draws into that same target. Drawing to the screen instead would build a second, unused set
// of shaders (tone mapped, sRGB output) for every material on High quality.
function drawFor(world, scene, camera, kind) {
  const post = world.post && world.quality !== 'low' && kind !== 'screen' ? world.post : null;
  if (post && post.width < 2) post.setSize(160, 90);
  const previous = world.renderer.getRenderTarget();
  world.renderer.setRenderTarget(post ? (kind === 'weapon' ? post.weaponTarget : post.sceneTarget) : null);
  try {
    world.renderer.render(scene, camera);
  } finally {
    world.renderer.setRenderTarget(previous);
  }
}

export function prepareAll(world, areas, onProgress = () => {}) {
  if (!world.preparation) {
    world.preparation = world.prepareScenes(areas, onProgress).catch(error => {
      world.preparation = null;
      throw error;
    });
  }
  return world.preparation;
}

export async function prepareScenes(world, areas, onProgress) {
  const startArea = world.area;
  // Mobile prepares the insertion site, then other arenas at their deployment gate.
  if (LOW_MEMORY) areas = [startArea];
  const shadows = world.renderer.shadowMap.enabled;
  const total = areas.length + 2;
  const textures = new Set();
  const nextTask = yieldTask;
  const warmTextures = scene => uploadTextures(world, textures, scene);

  onProgress(0, total, LOW_MEMORY ? 'Loading compact weapons, pathogens and sound' : 'Downloading and decoding weapons, pathogens, suits and sound');
  world.warmTextures = warmTextures;
  const [, , weapons, suits, drone] = await Promise.all([world.textureReady, world.enemyModelsReady, weaponModelsReady,
    LOW_MEMORY ? Promise.resolve([]) : loadSuitModels(), droneModelReady, world.armsReady]);
  if (weapons.size !== WEAPON_ORDER.length || world.enemyModels.size !== Object.keys(ENEMY_MODELS).length || suits.some(suit => !suit) || !drone) {
    throw new Error('Required weapon, pathogen, suit or drone models are missing');
  }
  world.ensureDroneViews();
  if (!LOW_MEMORY) prepareWeaponCosmetics(world.renderer);
  onProgress(1, total, 'Uploading textures and preparing weapon shaders');
  // Prime GPU programs and texture uploads on the actual renderer using a small frame.
  world.renderer.setPixelRatio(1);
  world.renderer.setSize(160, 90, false);
  world.renderer.initTexture(world.scene.environment);
  try {
    // The arena scene is compiled per arena below (shaders depend on its light count), tracers
    // and spray included; compiling it here as well would build a set no arena uses.
    await warmTextures(world.weaponScene);
    const armory = new Simulation('artery');
    armory.start();
    world.updateWeapon(armory, 0, PRELOAD_INPUT, false, true);
    // Cycle slots together to upload each component without rendering every possible build.
    const slotVariants = Object.entries(WEAPON_SLOTS).map(([slot, { options }]) => [slot, Object.keys(options)]);
    const variantCount = Math.max(...slotVariants.map(([, options]) => options.length));
    const warmupBuilds = WEAPON_ORDER.flatMap(weapon => Array.from({ length: variantCount }, (_, index) => ({
      ...loadoutWithWeapon(DEFAULT_WEAPON_LOADOUT, 'primary', weapon),
      weapon,
      ...Object.fromEntries(slotVariants.map(([slot, options]) => [slot, options[index] ?? 'standard'])),
    })));
    world.carbine.flash.visible = true;
    // Prime both weapon shadow variants before preparing the arena scenes: the current quality's,
    // and the other quality's (Low has no shadows and draws to the screen) for a switch mid-game.
    for (const enabled of LOW_MEMORY ? [shadows] : [!shadows, shadows]) {
      world.renderer.shadowMap.enabled = enabled;
      world.weaponKey.castShadow = enabled;
      const kind = enabled ? 'weapon' : 'screen';
      for (const loadout of LOW_MEMORY ? [DEFAULT_WEAPON_LOADOUT] : warmupBuilds) {
        world.setWeaponLoadout(loadout);
        await warmTextures(world.weaponScene);
        await compileFor(world, world.weaponScene, world.weaponCamera, kind);
        await breathe(true);
        drawFor(world, world.weaponScene, world.weaponCamera, kind);
        await breathe(true);
      }
    }
    world.carbine.flash.visible = false;
    onProgress(2, total, 'Building the arenas and combat effects');
    for (let index = 0; index < areas.length; index++) {
      await nextTask();
      const area = areas[index];
      world.setArea(area);
      await nextTask();
      const fixtures = [() => {
        const fixture = new Simulation(area);
        fixture.start();
        return fixture;
      }];
      if (area === 'brain') fixtures.push(() => brainFinale());
      await world.prepareArea(fixtures, warmTextures);
      onProgress(index + 3, total, 'Arena ready: ' + area.replaceAll('-', ' '));
    }
  } finally {
    world.renderer.shadowMap.enabled = world.weaponKey.castShadow = shadows;
    world.carbine.flash.visible = false;
    world.setWeaponLoadout(DEFAULT_WEAPON_LOADOUT);
    world.setArea(startArea);
    world.resize(true);
  }
}

// The brain's finale: the Mega Virus exposed, its lamps lit, and the Mega Nano Bot that follows it,
// with its shield up.
function brainFinale(options = {}) {
  const finale = new Simulation('brain', { ...options, bossPractice: true });
  finale.start();
  finale.boss.state = 'exposed';
  finale.boss.openness = 1;
  Object.assign(spawnLevelBoss(finale, NANOBOT), { x: finale.player.x - 4, z: finale.player.z - 18 });
  return finale;
}

// `fixtures`: one or more functions, each returning a fresh, started Simulation of the arena. The
// arena is staged twice: first every fixture is shown without compiling, so every light the arena
// can light (a hazard's glow, an explosion's flash, a boss's lamps) has joined its light set; then
// each is rehearsed for real. Shaders are built for an exact light count, so compiling before the
// set is complete would build every material's shaders twice.
export async function prepareArea(world, fixtures, warmTextures) {
  fixtures = [].concat(fixtures);
  for (const makeFixture of fixtures) {
    await stageArea(world, makeFixture(), async (sim, dt) => {
      world.render(sim, dt, PRELOAD_INPUT, false, false, false);
    });
  }
  world.deaths?.warm(true, { x: 0, y: 0, z: 0 });
  world.impacts?.warm(true, { x: 0, y: 0, z: 0 });
  world.abilityFx?.warm(true, { x: 0, y: 1, z: 0 });
  world.syncLights();
  world.deaths?.warm(false);
  world.impacts?.warm(false);
  world.abilityFx?.warm(false);
  world.explosions.clear();
  for (const _ of world.deaths?.skins() ?? []) await breathe();
  let first = true;
  for (const makeFixture of fixtures) await rehearseArea(world, makeFixture(), warmTextures, () => {
    const extras = first ? [...world.tracers.meshes, ...world.sprays.meshes] : [];
    first = false;
    return extras;
  });
}

async function rehearseArea(world, sim, warmTextures, takeExtras) {
  await stageArea(world, sim, async (fixture, dt) => {
    // Tracers and spray are compiled along with the arena's first rehearsal.
    await rehearse(world, fixture, dt, takeExtras());
  });
  const start = sim.player;
  world.deaths?.warm(true, { x: start.x, y: 0, z: start.z - 6 });
  world.impacts?.warm(true, { x: start.x, y: 0, z: start.z - 5 });
  world.abilityFx?.warm(true, { x: start.x, y: 1, z: start.z - 4 });
  for (const suit of LOW_MEMORY ? [null] : COOP_SUITS) {
    for (const teammate of sim.players.slice(1)) teammate.suit = suit;
    world.teammateView.update(sim.players, start.id, floorHeight, 0, false);
    await warmTextures(world.scene);
    world.syncLights();
    await compileFor(world, world.scene, world.camera, 'scene');
    await breathe(true);
    drawFor(world, world.scene, world.camera, 'scene');
    await breathe(true);
  }
  world.deaths?.warm(false);
  world.impacts?.warm(false);
  world.abilityFx?.warm(false);
  world.explosions.clear();
}

// Puts the fixture through every state the mission can show, calling `step(sim, dt)` at each.
async function stageArea(world, sim, step) {
  const start = sim.player;
  let offset = -5;
  for (const type of Object.keys(SPECIES)) {
    if (type === 'colony') continue;
    const enemy = sim.createEnemy(type, start.x + offset, start.z - 11);
    if (enemy.behavior === 'bacillus') enemy.latched = true;
    sim.enemies.push(enemy);
    offset += 2;
  }
  sim.nodes[0].health = 66;
  sim.turret = { x: start.x + 2, y: 0, z: start.z - 4, yaw: Math.PI, pitch: 0 };
  // A medic drone mending the damaged node, so its materials and beam are compiled too.
  sim.drone = { ownerId: 'warmup', x: start.x - 2, y: 2.1, z: start.z - 5, yaw: 0, build: null, targetKind: 'node',
    targetId: sim.nodes[0].id, targetX: sim.nodes[0].x, targetY: 1.25, targetZ: sim.nodes[0].z, jammed: false };
  sim.projectiles.push({ id: 0, x: start.x, y: 1, z: start.z - 8, vx: .2, vy: 0, vz: 1, radius: .25 });
  // The arena's boss, so its model, textures and shader are ready before it arrives.
  const design = LEVEL_BOSSES[sim.area];
  if (design) {
    const boss = sim.createEnemy(design.model, start.x + 9, start.z - 16, sim.nodes[0], design);
    sim.enemies.push(Object.assign(boss, { boss: design.id, behavior: 'boss', scale: design.scale, warning: '', damageScale: 1 }));
  }
  const nest = sim.createEnemy(NEST.model, start.x - 9, start.z - 14, sim.nodes[0], NEST);
  sim.enemies.push(Object.assign(nest, { nest: true, behavior: 'nest', scale: NEST.scale }));
  sim.pickups = [{ id: 0, kind: 'cache', x: start.x + 3, y: 1.3, z: start.z - 6, remaining: 30 }];
  if (sim.organ) sim.organ.phase = 'active';
  if (sim.area === 'junction') {
    sim.gash = { ...JUNCTION_GASH_SITES.left, branch: 'left', sealRemaining: 36, sealRequired: 36 };
    sim.reinforcement = { branch: 'right', remaining: 3 };
  }
  if (sim.area === 'stomach') {
    sim.gastric.stage = 'drained';
    sim.gastric.intake.progress = 1;
    sim.gastric.drain.progress = 1;
  }
  const shot = { type: 'shot', x: start.x, y: 1, z: start.z - 10, hit: true };
  const fire = { type: 'turret', stage: 'fire', x: sim.turret.x, y: 1, z: sim.turret.z,
    impact: { x: start.x - 2, y: 1, z: start.z - 13 } };
  start.id = 'warmup-local';
  sim.players = [start, ...Array.from({ length: LOW_MEMORY ? 0 : COOP_MAX_PLAYERS - 1 }, (_, index) => ({
    ...start, id: 'warmup-teammate-' + index, name: 'Teammate ' + (index + 1),
    x: start.x + (index ? 2.2 : -2.2), z: start.z - 9,
  }))];
  sim.events = [shot, fire, ...sim.players.slice(1).map(player => ({ ...shot, playerId: player.id })),
    { ...shot, rocket: true, travel: .8 },
    { type: 'explosion', x: start.x, y: 1, z: start.z - 7, radius: 5 }];
  await step(sim, .02);
  // Keep both the healthy tissue's and recovery objective's lighting variants compiled.
  if (sim.area === 'lungs') {
    sim.startAirwayObjective();
    for (const port of sim.airway.ports) {
      port.open = true;
      port.progress = 1;
    }
    await step(sim, .2);
  }
  if (sim.area === 'stomach') {
    sim.gastric.stage = 'draining';
    sim.gastric.level = .5;
    await step(sim, .05);
  }
  sim.repairing = true;
  sim.repairTarget = sim.nodes[0];
  for (const teammate of sim.players.slice(1)) teammate.repairing = true;
  await step(sim, .24);
}

export async function prepareMission(world, sim, onProgress = () => {}) {
  const nextTask = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  onProgress(5, 'Setting up the insertion site');
  await nextTask();
  world.setArea(sim.area);
  // The pathogens' routes, worked out here rather than when the first soldier or crawler moves.
  // (In co-op the server moves them, and `sim` is only a snapshot.)
  sim.prepareRoutes?.();
  // Exercise mission-specific hazards and effects without advancing the live simulation.
  const makeFixture = () => {
    const fixture = new Simulation(sim.area, { weaponLoadout: sim.weaponLoadout, bossPractice: !!sim.boss });
    fixture.start();
    return fixture;
  };
  world.renderer.setPixelRatio(1);
  world.renderer.setSize(160, 90, false);
  try {
    onProgress(20, 'Preparing pathogens, props, hazards and explosions');
    await nextTask();
    // Startup prepares only the insertion site, so a brain deployment also rehearses its finale:
    // the lamps of the opened Mega Virus join the light set, and both bosses' shaders are ready.
    const fixtures = sim.area === 'brain'
      ? [makeFixture, () => brainFinale({ weaponLoadout: sim.weaponLoadout })] : makeFixture;
    await world.prepareArea(fixtures, world.warmTextures);
    onProgress(65, 'Checking primary and secondary weapons');
    for (const slot of ['primary', 'secondary']) {
      world.setWeaponLoadout({ ...sim.weaponLoadout, slot });
      world.carbine.flash.visible = true;
      await world.warmTextures(world.weaponScene);
      await compileFor(world, world.weaponScene, world.weaponCamera, 'weapon');
      drawFor(world, world.weaponScene, world.weaponCamera, 'weapon');
      await nextTask();
    }
    onProgress(90, 'Preparing the first frame at your display resolution');
  } finally {
    world.carbine.flash.visible = false;
    world.setArea(sim.area);
    world.resize(true);
  }
  world.render(sim, 0, PRELOAD_INPUT, false, true, false);
  await compileFor(world, world.scene, world.camera, 'scene');
  await compileFor(world, world.weaponScene, world.weaponCamera, 'weapon');
  await nextTask();
  world.drawFrame(false);
  // Wait for the pre-rendered frame and uploads to actually finish on the GPU.
  await gpuIdle(world.renderer, nextTask);
  // At display size, once: what the card can hold here (World.measureSpeed; safe to leave out).
  await world.measureSpeed?.();
  onProgress(100, 'Insertion site ready');
}
