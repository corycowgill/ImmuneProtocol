// Getting the renderer ready before play. A mission needs its species' models (areaModels), its
// arena built, and every shader and texture it can show on the graphics card, so that nothing stalls
// once it starts: rehearseMission puts the arena, its hazards, effects, bosses and the carried
// weapons on a throwaway fixture, draws them, and waits for the GPU; prepareMission adds the first
// frame at the display's resolution. game-loading.mjs decides when each is done: in the background
// from the menu, behind a briefing, or behind a loading screen. Called through World's methods.
import { loadWeaponModels, prepareWeaponCosmetics } from './arsenal-models.mjs';
import { COOP_SUITS, loadSuitModels, needRiggedSuit, savedSuit } from './suits.mjs';
import { COOP_MAX_PLAYERS } from './coop-protocol.mjs';
import { DEFAULT_WEAPON_LOADOUT, WEAPON_ORDER, WEAPON_SLOTS, loadoutWithWeapon } from './weapon-mods.mjs';
import { Simulation, JUNCTION_GASH_SITES, SPECIES, speciesHabitats } from './simulation.mjs';
import { NEST } from './field-objectives.mjs';
import { LEVEL_BOSSES, spawnLevelBoss } from './level-bosses.mjs';
import { NANOBOT } from './nanobot-boss.mjs';
import { floorHeight } from './arena-scene.mjs';
import { LOW_MEMORY } from './asset-loading.mjs';
import { bitByBit, nextTask, rest } from './background-work.mjs';
import { gpuIdle } from './gpu-idle.mjs';

const PRELOAD_INPUT = Object.freeze({ moveX: 0, moveZ: 0, lookX: 0, lookY: 0 });

// The models a mission in this arena can put on screen: the species of its waves, overtime,
// counterattacks and patrols (simulation.mjs keeps the list for the disease guide), its boss, the
// nests, and the viruses a Burster, a dying elite or a nest lets loose. (server/mission-models.test.mjs
// plays whole missions to prove that nothing else turns up.)
export function areaModels(area) {
  const habitats = speciesHabitats();
  return [...new Set([
    ...Object.keys(habitats).filter(type => habitats[type].includes(area)), 'virus', NEST.model,
    LEVEL_BOSSES[area]?.model, area === 'brain' && NANOBOT.model,
  ].filter(Boolean))];
}

// The main thread is handed back between pieces (background-work.mjs). `turn` is how: it throws when
// something more urgent wants the renderer, so nothing here may be left half done across one.
let turn = rest;
const settled = world => gpuIdle(world.renderer, nextTask);
// Before a call that has to wait for the graphics card: let it finish what it already has.
async function breathe(world) {
  await settled(world);
  await turn();
}

// Texture uploads (texImage2D) are synchronous. Waiting for the GPU once before the batch keeps
// them from stalling on earlier work. (A GPU wait per texture cost about 50 ms each, far more than
// the uploads.) Each is sent once.
export async function warmTextures(world, scene) {
  const sent = world.sentTextures ??= new WeakSet(), pending = new Set();
  scene.traverse(object => {
    for (const material of object.material ? [object.material].flat() : []) {
      for (const texture of Object.values(material)) if (texture?.isTexture && !sent.has(texture)) pending.add(texture);
    }
  });
  if (!pending.size) return;
  await breathe(world);
  for (const texture of pending) {
    world.renderer.initTexture(texture);
    sent.add(texture);
    await turn();
  }
}

// Shaders bake in whether they draw to the screen (tone mapped there) or into an HDR target, so
// they are compiled against the target the game will actually draw into: the post-processing
// pipeline's on High quality, the screen on Low.
// kind 'screen' compiles for the screen whatever the quality (Low draws there), a target for that target.
function into(world, kind, work) {
  const post = world.post && world.quality !== 'low' && kind !== 'screen' && !kind.isRenderTarget ? world.post : null;
  if (post && post.width < 2) post.setSize(160, 90);
  const previous = world.renderer.getRenderTarget();
  world.renderer.setRenderTarget(kind.isRenderTarget ? kind : post ? (kind === 'weapon' ? post.weaponTarget : post.sceneTarget) : null);
  try {
    return work();
  } finally {
    world.renderer.setRenderTarget(previous);
  }
}

// Compiles every shader a scene needs, hidden objects' included, a few objects at a time: the source
// of each is put together on this thread. Then the driver is left to finish, and only then is each
// program asked for its uniforms, which is where the page would otherwise stand still.
const BATCH = 12, linked = new WeakSet();
async function compileFor(world, scene, camera, kind) {
  const { renderer } = world, drawn = [];
  scene.traverse(object => { if (object.material && (object.isMesh || object.isPoints || object.isLine || object.isSprite)) drawn.push(object); });
  // What renderer.compile() asks of an object: the lights come from the scene itself.
  const some = objects => ({ traverse: visit => objects.forEach(visit), traverseVisible() {} });
  for (let i = 0; i < drawn.length; i += BATCH) {
    into(world, kind, () => renderer.compile(some(drawn.slice(i, i + BATCH)), camera, scene));
    await turn();
  }
  await breathe(world);
  for (const program of [...renderer.info?.programs ?? []]) {
    if (linked.has(program)) continue;
    // (nextTask in a background tab, where a timer takes a second and there are hundreds of these.)
    while (!program.isReady()) await (globalThis.document?.hidden ? nextTask() : new Promise(resolve => setTimeout(resolve, 4)));
    program.getUniforms();
    linked.add(program);
    await turn();
  }
}

// The same for a picture taken into a target of its own (the armory's).
export async function compileOnto(world, scene, camera, target, pause = rest) {
  turn = pause;
  try { await compileFor(world, scene, camera, target); } finally { turn = rest; }
}

// Draws into that same target. Drawing to the screen instead would build a second, unused set
// of shaders (tone mapped, sRGB output) for every material on High quality.
const drawFor = (world, scene, camera, kind) => into(world, kind, () => world.renderer.render(scene, camera));

// A mesh's vertices go to the graphics card the first time it is drawn, so an arena's first picture
// would send thousands at once: they are drawn a few at a time first, picked out by a layer of their own.
const FEW = 12, LAYER = 30;
async function sendShapes(world, scene, camera, kind) {
  if (!world.sentTextures || !camera) return;
  const sent = world.sentShapes ??= new WeakSet(), waiting = [], lights = [];
  // Only what this camera sees: another set of lights would mean another set of programs.
  scene.traverseVisible(object => {
    if (!object.layers.test(camera.layers)) return;
    if (object.isLight) lights.push(object);
    else if (object.geometry && !sent.has(object.geometry)) { sent.add(object.geometry); waiting.push(object); }
  });
  const { mask } = camera.layers, { shadowMap } = world.renderer, { autoUpdate } = shadowMap;
  for (let i = 0; i < waiting.length; i += FEW) {
    const few = waiting.slice(i, i + FEW), culled = few.map(object => object.frustumCulled);
    try {
      for (const light of lights) light.layers.enable(LAYER);
      for (const object of few) { object.layers.enable(LAYER); object.frustumCulled = false; }
      camera.layers.set(LAYER);
      shadowMap.autoUpdate = false;
      into(world, kind, () => world.renderer.render(scene, camera));
    } finally {
      shadowMap.autoUpdate = autoUpdate;
      camera.layers.mask = mask;
      for (const light of lights) light.layers.disable(LAYER);
      few.forEach((object, index) => { object.layers.disable(LAYER); object.frustumCulled = culled[index]; });
    }
    await breathe(world);
  }
}

// Updates a frame without drawing it, compiles its programs, then draws it. Drawing first would make
// the renderer compile and link every new program at once.
async function rehearse(world, sim, dt, extras = []) {
  await introduce(world, sim);
  world.render(sim, dt, PRELOAD_INPUT, false, false, false);
  for (const object of extras) object.visible = true;
  try {
    await turn();
    await warmTextures(world, world.scene);
    await warmTextures(world, world.weaponScene);
    await compileFor(world, world.scene, world.camera, 'scene');
    await compileFor(world, world.weaponScene, world.weaponCamera, 'weapon');
  } finally {
    // Compiled only: drawn, they would end up in the arena's reflection capture.
    for (const object of extras) object.visible = false;
  }
  await sendShapes(world, world.scene, world.camera, 'scene');
  await sendShapes(world, world.weaponScene, world.weaponCamera, 'weapon');
  await breathe(world);
  if (world.captureReflections) await bitByBit(world.captureReflections(), rest);
  world.drawFrame(false);
  await breathe(world);
}

// A body is put together the first time its pathogen is shown: one species at a time.
async function introduce(world, sim) {
  for (let count = 1; world.updateEnemies && count < sim.enemies.length; count++) {
    if (world.enemyViews.has(sim.enemies[count - 1].id)) continue;
    world.updateEnemies(sim.enemies.slice(0, count), 0, false);
    await turn();
  }
}

// Laying out an arena runs to its end: half an arena is no use to whatever comes next.
async function layOut(world, area) {
  if (world.layArea) await bitByBit(world.layArea(area), rest);
  else world.setArea(area);
}

// Loads everything there is and rehearses these arenas, for the pages in tools/ that look at all of it.
export function prepareAll(world, areas = [world.area], onProgress = () => {}) {
  world.preparation ??= prepareScenes(world, areas, onProgress).catch(error => {
    world.preparation = null;
    throw error;
  });
  return world.preparation;
}

async function prepareScenes(world, areas, onProgress) {
  const startArea = world.area, total = areas.length + 2;
  onProgress(0, total, 'Downloading and decoding weapons, pathogens, suits and sound');
  await Promise.all([world.textureReady, world.enemyModelsReady, loadWeaponModels(), loadSuitModels(), world.droneModelReady, world.armsReady]);
  onProgress(1, total, 'Uploading textures and preparing weapon shaders');
  if (!LOW_MEMORY) for (const _ of prepareWeaponCosmetics(world.renderer)) await rest();
  // Every part of every weapon, a set at a time.
  const slots = Object.entries(WEAPON_SLOTS).map(([slot, { options }]) => [slot, Object.keys(options)]);
  const builds = WEAPON_ORDER.flatMap(weapon => Array.from({ length: Math.max(...slots.map(([, options]) => options.length)) }, (_, index) => ({
    ...loadoutWithWeapon(DEFAULT_WEAPON_LOADOUT, 'primary', weapon), weapon,
    ...Object.fromEntries(slots.map(([slot, options]) => [slot, options[index] ?? 'standard'])),
  })));
  world.renderer.setPixelRatio(1);
  world.renderer.setSize(160, 90, false);
  try {
    await rehearseWeapons(world, LOW_MEMORY ? [DEFAULT_WEAPON_LOADOUT] : builds);
    onProgress(2, total, 'Building the arenas and combat effects');
    for (const [index, area] of areas.entries()) {
      await rehearseMission(world, { area, online: !LOW_MEMORY });
      onProgress(index + 3, total, 'Arena ready: ' + area.replaceAll('-', ' '));
    }
  } finally {
    world.setWeaponLoadout(DEFAULT_WEAPON_LOADOUT);
    world.setArea(startArea);
    world.resize(true);
  }
}

// Draws each of these builds. `otherQuality`: also as the other quality draws them (Low has no
// shadows and draws to the screen), for a switch in the middle of a mission.
export async function rehearseWeapons(world, loadouts, { otherQuality = !LOW_MEMORY, pause = turn } = {}) {
  const { shadowMap } = world.renderer, shadows = shadowMap?.enabled;
  const light = on => { if (otherQuality) shadowMap.enabled = world.weaponKey.castShadow = on; };
  turn = pause;
  world.carbine.flash.visible = true;
  try {
    for (const enabled of otherQuality ? [!shadows, shadows] : [shadows]) {
      light(enabled);
      const kind = enabled || !otherQuality ? 'weapon' : 'screen';
      for (const loadout of loadouts) {
        world.setWeaponLoadout(loadout);
        await warmTextures(world, world.weaponScene);
        await compileFor(world, world.weaponScene, world.weaponCamera, kind);
        drawFor(world, world.weaponScene, world.weaponCamera, kind);
        await breathe(world);
      }
    }
  } finally {
    turn = rest;
    light(shadows);
    world.carbine.flash.visible = false;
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
export async function prepareArea(world, fixtures, online = false) {
  fixtures = [].concat(fixtures);
  await lightArea(world, fixtures, online);
  for (const _ of world.deaths?.skins() ?? []) await turn();
  let first = true;
  for (const makeFixture of fixtures) await rehearseArea(world, makeFixture(), online, () => {
    const extras = first ? [...world.tracers.meshes, ...world.sprays.meshes] : [];
    first = false;
    return extras;
  });
}

// `empty`: without the pathogens, whose models have not come. (No light is theirs.)
async function lightArea(world, fixtures, online, empty = false) {
  for (const makeFixture of fixtures) {
    await stageArea(world, makeFixture(), online, async (sim, dt) => {
      if (empty) sim.enemies = [];
      else await introduce(world, sim);
      world.render(sim, dt, PRELOAD_INPUT, false, false, false);
      await turn();
    });
  }
  if (!empty) world.deaths?.warm(true, { x: 0, y: 0, z: 0 });
  world.impacts?.warm(true, { x: 0, y: 0, z: 0 });
  world.abilityFx?.warm(true, { x: 0, y: 1, z: 0 });
  world.bossFx?.breaches.warm(true, { x: 0, z: 0 });
  world.syncLights();
  if (!empty) world.deaths?.warm(false);
  world.impacts?.warm(false);
  world.abilityFx?.warm(false);
  world.bossFx?.breaches.warm(false);
  world.explosions.clear();
}

async function rehearseArea(world, sim, online, takeExtras) {
  await stageArea(world, sim, online, async (fixture, dt) => {
    // Tracers and spray are compiled along with the arena's first rehearsal.
    await rehearse(world, fixture, dt, takeExtras());
  });
  const start = sim.player;
  // The effects, and the player's own body: it is seen in third person and in a lost mission's
  // closing shot. Online, the teammates in every suit they may turn up in.
  const show = () => {
    world.deaths?.warm(true, { x: start.x, y: 0, z: start.z - 6 });
    world.impacts?.warm(true, { x: start.x, y: 0, z: start.z - 5 });
    world.abilityFx?.warm(true, { x: start.x, y: 1, z: start.z - 4 });
    world.bossFx?.breaches.warm(true, { x: start.x, z: start.z - 6 });
    world.showOwnBody?.(sim, { x: start.x + 1, z: start.z - 6 });
  };
  try {
    for (const suit of online ? COOP_SUITS : [null]) {
      show();
      for (const teammate of sim.players.slice(1)) teammate.suit = suit;
      world.teammateView.update(sim.players, start.id, floorHeight, 0, false);
      await turn();
      await warmTextures(world, world.scene);
      world.syncLights();
      await compileFor(world, world.scene, world.camera, 'scene');
      drawFor(world, world.scene, world.camera, 'scene');
      await breathe(world);
    }
  } finally {
    world.showOwnBody?.(null);
    world.deaths?.warm(false);
    world.impacts?.warm(false);
    world.abilityFx?.warm(false);
    world.bossFx?.breaches.warm(false);
    world.explosions.clear();
  }
}

// Puts the fixture through every state the mission can show, calling `step(sim, dt)` at each.
async function stageArea(world, sim, online, step) {
  const start = sim.player;
  let offset = -5;
  for (const type of areaModels(sim.area)) {
    if (type === 'colony' || !SPECIES[type]) continue;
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
  sim.players = [start, ...Array.from({ length: online ? COOP_MAX_PLAYERS - 1 : 0 }, (_, index) => ({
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

// Simulations to exercise a mission's own hazards and effects on, without advancing the live one.
// The brain also rehearses its finale: the lamps of the opened Mega Virus join the light set, and
// both bosses' shaders are ready.
function fixturesOf(area, weaponLoadout, bossPractice) {
  const makeFixture = () => {
    const fixture = new Simulation(area, { weaponLoadout, bossPractice });
    fixture.start();
    return fixture;
  };
  return area === 'brain' ? [makeFixture, () => brainFinale({ weaponLoadout })] : [makeFixture];
}

// The part of a rehearsal that needs no pathogens, while their models are still on the way: the
// arena laid out and lit, the shaders of everything in it built by the graphics driver, and its shapes
// sent to the card. rehearseMission does all of it again and finds it done.
export async function prepareGround(world, { area, weaponLoadout = DEFAULT_WEAPON_LOADOUT, bossPractice = false, online = false }, pause = rest) {
  turn = pause;
  world.renderer.setPixelRatio(1);
  world.renderer.setSize(160, 90, false);
  try {
    await layOut(world, area);
    await turn();
    await lightArea(world, fixturesOf(area, weaponLoadout, bossPractice), online, true);
    await warmTextures(world, world.scene);
    await compileFor(world, world.scene, world.camera, 'scene');
    await sendShapes(world, world.scene, world.camera, 'scene');
  } finally {
    turn = rest;
    // A new canvas size makes the page stand still until the card has done all it was given.
    await settled(world).catch(() => {});
    world.resize(true);
  }
}

// What a mission will show, on a fixture: its arena, its species, its bosses, and both carried
// weapons. `online`: other suits can join it. Leaves the arena laid out.
export async function rehearseMission(world, { area, weaponLoadout = DEFAULT_WEAPON_LOADOUT, bossPractice = false, online = false },
  onProgress = () => {}, pause = rest) {
  turn = pause;
  world.renderer.setPixelRatio(1);
  world.renderer.setSize(160, 90, false);
  try {
    onProgress(5, 'Setting up the insertion site');
    if (world.scene.environment) world.renderer.initTexture(world.scene.environment);
    world.ensureDroneViews?.();
    if (online && world.teammateView.muster) {
      await bitByBit(world.teammateView.muster(), rest);
      await loadWeaponModels();
    }
    await layOut(world, area);
    onProgress(20, 'Preparing pathogens, props, hazards and explosions');
    await turn();
    await prepareArea(world, fixturesOf(area, weaponLoadout, bossPractice), online);
    onProgress(65, 'Checking primary and secondary weapons');
    // Training starts with the standard rifle and hands the player's own weapons over later.
    const training = { ...DEFAULT_WEAPON_LOADOUT, finish: weaponLoadout.finish, accent: weaponLoadout.accent };
    await rehearseWeapons(world, [{ ...weaponLoadout, slot: 'primary' }, { ...weaponLoadout, slot: 'secondary' },
      ...area === 'artery' ? [training] : []], { otherQuality: false, pause });
    onProgress(90, 'Preparing the first frame at your display resolution');
  } finally {
    turn = rest;
    await settled(world).catch(() => {});
    world.setArea(area);
    world.resize(true);
  }
}

// The mission's own first frame, drawn at the display's resolution behind the loading screen.
export async function firstFrame(world, sim) {
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  await layOut(world, sim.area);
  world.resize(true);
  // The pathogens' routes, worked out here rather than when the first soldier or crawler moves.
  // (In co-op the server moves them, and `sim` is only a snapshot.)
  sim.prepareRoutes?.();
  await nextFrame();
  world.render(sim, 0, PRELOAD_INPUT, false, true, false);
  await compileFor(world, world.scene, world.camera, 'scene');
  await compileFor(world, world.weaponScene, world.weaponCamera, 'weapon');
  await nextFrame();
  world.drawFrame(false);
  // Wait for the pre-rendered frame and uploads to actually finish on the GPU.
  await gpuIdle(world.renderer, nextFrame);
  // At display size, once: what the card can hold here (World.measureSpeed; safe to leave out).
  await world.measureSpeed?.();
}

// Both, for a mission whose models are in.
export async function prepareMission(world, sim, onProgress = () => {}) {
  await rehearseMission(world, { area: sim.area, weaponLoadout: sim.weaponLoadout, bossPractice: !!sim.boss, online: (sim.players?.length ?? 0) > 1 }, onProgress);
  await firstFrame(world, sim);
  onProgress(100, 'Insertion site ready');
}
