import { MANTLE } from './abilities.mjs';
import * as THREE from './vendor/three.module.js';
import { arsenalSteps, prepareWeaponCosmetics } from './arsenal-models.mjs';
import { wearSuit } from './first-person-arms.mjs';
import { ExplosionFX } from './explosions.mjs';
import { DeathFX, DEATHS, BOSS_GORE, deathRecipe } from './death-fx.mjs';
import { PostFX } from './post-fx.mjs';
import { ImpactFX } from './impact-fx.mjs';
import { bakeShellNoise, groundSteps, patchGround, patchShell, SHELL_TIME } from './ground-fx.mjs';
import { Infection, infect, prepareInfection } from './infection.mjs';
import { createRepairTool } from './repair-tool.mjs';
import { createDroneView, loadDroneModel } from './drone.mjs';
import { createHeartValve } from './heart-valve.mjs';
import { HEART_VALVES } from './heart-chamber.mjs';
import { createTerrainView } from './terrain-view.mjs';
import { KEY_LIGHT, keyDirection, tissueLight } from './tissue-light.mjs';
// How strongly the captured arena lights and reflects in its own surfaces.
const ENVIRONMENT_LIGHT = .9;
// Helmet lamp strength per arena (candela): brighter where the walls are dark or far. Its light
// falls off more gently than a bare bulb's, as a focused beam does: a pathogen at arm's length
// keeps its colours instead of bleaching, and the far tissue still catches some.
const HEADLAMP = { artery: 5.7, junction: 5.7, heart: 4.9, lungs: 4.6, stomach: 5.7, intestines: 5.7, colon: 6.5, lymph: 5.7, ear: 6.1, brain: 6.5 };
const HEADLAMP_DECAY = 1.2;
// Light and air of the three bloodstream arenas, which share one shell (the organs have theirs in
// organ-world.mjs). Nothing casts a shadow on the chamber, so what keeps its far side dark is the
// tissue itself: walls and roof are darker and more violet than the floor, and the haze is a deep
// violet the distance sinks into. Key light is warm, everything that fills its shadows is cool.
const BLOOD = {
  artery: {
    background: 0x12060f, fog: 0x2c1030, density: .019, wall: 0xc48890, roof: 0x805060,
    sky: 0xc09ab8, ground: 0x3a2244, ambient: .88, fill: 0x8f9cf4, fillLight: .88, back: 0xffbd9e, backLight: 1.2, warm: 74, warmAt: [-7, 4, 25],
  },
  junction: {
    background: 0x0c060f, fog: 0x24102e, density: .020, wall: 0xa87c98, roof: 0x6a4460,
    sky: 0xb09ac0, ground: 0x32224a, ambient: .75, fill: 0x8f9cf4, fillLight: .8, back: 0xf0b49e, backLight: 1.15, warm: 64,
  },
  heart: {
    background: 0x12060c, fog: 0x280e24, density: .018, wall: 0xa87488, roof: 0x6c4054,
    sky: 0xb890b0, ground: 0x3a2238, ambient: .8, fill: 0x8f8cf0, fillLight: .95, back: 0xffb9a0, backLight: 1, warm: 55, warmAt: [-7, 4, -3],
  },
};
import { terrainFor, terrainFootprints } from './terrain.mjs';
import { cameraSolids, climbable, suitSolids, surfaceUnder } from './solids.mjs';
import { groundLevel } from './arena-scene.mjs';
import { openWall } from './artery-mouth.mjs';
import { AbilityFX } from './ability-fx.mjs';
import { createTurret } from './turret.mjs';
import { createOrganEnvironment, organProfile } from './organ-world.mjs';
import { createMegaVirus } from './mega-virus.mjs';
import { bioSurface, levelPropSteps } from './level-props.mjs';
import { prepareBioTextures } from './bio-textures.mjs';
import { prepareSprites } from './fx-sprites.mjs';
import { prepareDebris } from './death-debris.mjs';
import { TISSUE_ANISOTROPY } from './bio-textures.mjs';
import { ORGAN_MISSIONS } from './organs.mjs';
import { createSquadView } from './squad-view.mjs';
import { teammateSteps } from './teammate.mjs';
import { allAtOnce, bitByBit, rest } from './background-work.mjs';
import { prepareSoldierCarbine } from './nanonaut-view.mjs';
import { thirdPersonPose } from './third-person.mjs';
import { savedSuit } from './suits.mjs';
import { COOP_MAX_PLAYERS } from './coop-protocol.mjs';
import { DEFAULT_WEAPON_LOADOUT, WEAPON_ORDER, WEAPON_SLOTS, loadoutWithWeapon } from './weapon-mods.mjs';
import { Simulation, arenaObstacles, JUNCTION_GASH_SITES, JUNCTION_INLETS, OBJECTIVE, SPECIES, TISSUE_NODES } from './simulation.mjs';
import { ENEMY_MODELS, animatePathogen, needEnemyModel, pathogenMotion, rimOnRot, setMachineGrime, setPathogenRim } from './enemy-models.mjs';

// The rim light per arena, on pathogens and on the weapon in hand: a colour neither the arena's lit
// ground nor its shadow has, so both outlines stand clear of whatever is behind them. Ice in the
// red and amber organs, lilac in the green colon, candlelight in the blue ones. The number is its
// strength on pathogens; the last, how much of the outline at range is their own colour, where the tissue
// is as warm, or as cold, as half of them (setPathogenRim).
const RIM_LIGHTS = {
  artery: [0xc8e4ff, .72], junction: [0xc8e4ff, .72], heart: [0xc8e4ff, .65], lungs: [0xc8f0ff, .7], stomach: [0xa8e8ff, .85, .2],
  intestines: [0xa8e8ff, .95, .2], colon: [0xd8c8ff, .75], lymph: [0xffd09c, .85, .25], ear: [0xffd0a0, .9, .25], brain: [0xffdca4, .9, .25],
};
import { PHONE_START, phone, plans, presets, qualityFor } from './graphics-presets.mjs';
import { RenderScale, readPicture, screenRate } from './render-scale.mjs';
import { pictureKey, readSetting, writeSetting } from './settings-store.mjs';
import { LOW_MEMORY, loadTexture } from './asset-loading.mjs';
import { ARENA_GROWTH } from './arena-scale.mjs';
import { NEST } from './field-objectives.mjs';
import { BOSS_FLOATS, LEVEL_BOSSES } from './level-bosses.mjs';
import { chunkInstances, cullDecor, isDecorPatch } from './decor-chunks.mjs';
import { drawnFloor, layGround } from './ground-sheet.mjs';
import { updateShownMatrices } from './shown-matrices.mjs';
import { ScreenMultisample } from './screen-multisample.mjs';
import { randomSource, configureTile, glowTexture, contactShadowTexture, fallbackTissue, normalFromImage, normalSteps, replaceTexture, membraneMaps, reflectionTexture } from './arena-textures.mjs';
import { TAU, UP, floorHeight, baseFloorHeight, floorTint, setTerrainArea, floorSteps, texturedLobe, redCellGeometry, sprite, addMesh, roomSteps, makeAtmosphere, makeTissue, makeJunctionField, biologicalMaterial, setVesselRim, setVesselBeat, shadeRoofline } from './arena-scene.mjs';
import { firstFrame, prepareAll as prepareAllOf, prepareGround, prepareMission as prepareMissionOf, rehearseMission } from './world-preparation.mjs';
import { BossFX } from './boss-fx.mjs';
import { GroundShadowMaterial, shadowGrid } from './ground-ring.mjs';
import { roofScale } from './landmarks.mjs';
import { noteBossEvent, noteNanobotEvent } from './boss-motion.mjs';
import { enemyTemplate as enemyTemplateOf, dressGuardModel as dressGuardModelOf, updateEnemies as updateEnemiesOf, releaseEnemyView as releaseEnemyViewOf, poseEnemyAttack as poseEnemyAttackOf, updateTethers as updateTethersOf, updateProjectiles as updateProjectilesOf, blockShot, skinPoint, turnsShot, woundView, STRIKE_TIME } from './pathogen-views.mjs';
import { setWoundDetail } from './wounds.mjs';
import { fireNanonaut, flinchNanonaut } from './nanonaut-view.mjs';
import { CasingPool, MuzzleHeat, TracerPool } from './shot-fx.mjs';
import { spectatePose } from './spectate.mjs';
import { createThrowArm } from './throw-arm.mjs';
import { BASH_TIME, SWAP_AT, bashPose } from './weapon-view.mjs';
import { VisorGoo, VisorCracks, createVisorOverlay } from './visor-fx.mjs';
import { updateWeapon as updateWeaponOf, updateRepairTool as updateRepairToolOf, addShot as addShotOf, addTracer as addTracerOf, addTeammateShot as addTeammateShotOf, addTurretShot as addTurretShotOf, fromWeapon } from './weapon-view.mjs';

// Every lit pixel walks all of the arena's point lights, and most of them are out of range of
// it or switched off (muzzle flash, explosion pool, indicators). Their contribution is exactly
// zero, so skipping the reflectance maths for them changes no pixel and saves most of the loop.
if (!THREE.ShaderChunk.lights_fragment_begin.includes('directLight.visible ) RE_Direct')) {
  THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin
    .replaceAll('RE_Direct( directLight,', 'if ( directLight.visible ) RE_Direct( directLight,');
}

// A point light can only enter a scene through add() or attach() (of itself or of a group that
// holds it). Counting the calls that carry one lets World.syncLights skip its walk over the whole
// scene, thousands of objects, on every frame where none did. The light stand-ins themselves are
// not counted. A count that goes up without a new light only costs one extra walk.
let pointLightAdds = 0;
function carriesPointLight(object) {
  if (!object?.isObject3D) return false;
  if (object.isPointLight && !object.userData.standIn) return true;
  const children = object.children;
  for (let i = 0; i < children.length; i++) if (carriesPointLight(children[i])) return true;
  return false;
}
for (const method of ['add', 'attach']) {
  const original = THREE.Object3D.prototype[method];
  THREE.Object3D.prototype[method] = function () {
    for (let i = 0; i < arguments.length; i++) {
      if (carriesPointLight(arguments[i])) { pointLightAdds++; break; }
    }
    return original.apply(this, arguments);
  };
}

// Opaque draw order. three.js groups everything by material, so a wall can be fully shaded and
// then painted over. Here things draw in three bands, nearest first (metres from the camera), so
// what stands in front hides the rest before it is shaded; within a band they still group by
// material, which keeps state changes down. The floor, walls and canopy, the costliest surfaces
// and behind everything, go last (SHELL_ORDER). The depth buffer makes the picture the same.
const SHELL_ORDER = .5;
const depthBand = z => z < 9 ? 0 : z < 24 ? 1 : 2;
function drawOrder(a, b) {
  return a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || depthBand(a.z) - depthBand(b.z) ||
    a.material.id - b.material.id || a.z - b.z || a.id - b.id;
}

const MAX_PARTICLES = 288;
// The view kick's three springs: [offset, velocity] keys of World.feel.
const VIEW_KICKS = [['kickP', 'kickPV'], ['kickY', 'kickYV'], ['kickR', 'kickRV']];
const SPECIES_COLORS = {
  virus: 0xff6d4a, bacillus: 0xffd078, spore: 0xf384ff, colony: 0xa8e07a, guard: 0x6fd8cf, splitter: 0xc96bdc,
  phage: 0xb98cff, flagellate: 0xa678ff, blister: 0xff7a5c, filovirus: 0xff5a46, amoeba: 0xb7b2ff, rogue: 0xff6650,
  'rogue-bot': 0xff4838, crawler: 0xff5a30, latcher: 0xa8f070, nanonaut: 0xd8322a,
};
const HEALTHY = new THREE.Color(0xffc6ad);
const HEALTHY_FLANK = new THREE.Color(0xf1c1d5);
const INJURED = new THREE.Color(0xff795d);
const REPAIR_LIGHT = new THREE.Color(0x9bf4c4);

// True while a pathogen that pounced is still on the suit: it has landed and not yet pulled
// away, or another is right on top of it, so the goo it left cannot be wiped yet.
function pathogenOnSuit(sim) {
  const { player } = sim;
  // The Rogue Macrophage dragging this suit in holds it too.
  if (sim.enemies.some(enemy => enemy.boss === 'macrophage' && enemy.state === 'pull' && (enemy.victim ?? null) === (player.id ?? null))) return true;
  return sim.enemies.some(enemy => enemy.behavior === 'virus' && !enemy.boss && enemy.health > 0 && enemy.actionTarget === 'player' &&
    (enemy.actionPlayerId == null || enemy.actionPlayerId === player.id) &&
    (enemy.action === 'virus-recover' || enemy.action === 'virus-pounce' || enemy.action === 'cling') &&
    Math.hypot(enemy.x - player.x, enemy.z - player.z) < (enemy.radius ?? 1) + .9);
}
// Each node's floor ring wears its HUD colour (styles.css .node-row), and turns red when critical.
const NODE_RING = [0xc8f794, 0x8fe4dd, 0xe7b4ff, 0xffd58a].map(hex => new THREE.Color(hex));
const NODE_RING_CRITICAL = new THREE.Color(0xff4d3d);
// The HUD marks a node critical at this integrity (hud.mjs).
const NODE_CRITICAL = 32;

// CubeCamera.update(), one side at a time.
function* cubeSteps(camera, renderer, scene) {
  if (camera.coordinateSystem !== renderer.coordinateSystem) {
    camera.coordinateSystem = renderer.coordinateSystem;
    camera.updateCoordinateSystem();
  }
  camera.updateMatrixWorld();
  const { texture } = camera.renderTarget, mipmaps = texture.generateMipmaps;
  for (const [side, lens] of camera.children.entries()) {
    const target = renderer.getRenderTarget();
    texture.generateMipmaps = mipmaps && side === 5;
    renderer.setRenderTarget(camera.renderTarget, side);
    try { renderer.render(scene, lens); } finally {
      renderer.setRenderTarget(target);
      texture.generateMipmaps = mipmaps;
    }
    yield;
  }
  texture.needsPMREMUpdate = true;
}

export class World {
  // Builds everything at once; World.create does the same in short pieces.
  constructor(canvas, area = 'artery', whole = true) {
    this.canvas = canvas;
    this.building = this.build(area, !whole);
    if (whole) allAtOnce(this.building);
  }

  // Building the world is seconds of work on the main thread, so the game, whose menu is up by
  // then, has it done in pieces with rests between them. The WebGL context is made before the first
  // rest: a browser without one is known at once.
  static async create(canvas, area, pause = rest) {
    const world = new World(canvas, area, false);
    await bitByBit(world.building, pause);
    return world;
  }

  // `later`: the weapons' modelled bodies are fitted by loadWeaponModels(), in pieces of their own.
  * build(area, later) {
    const { canvas } = this, painted = later ? Promise.all([prepareBioTextures(), prepareInfection()]) : null;
    // (Its download runs while the rest is built.)
    const photo = loadTexture(new URL('./assets/tissue.webp', import.meta.url).href);
    photo.catch(() => {});
    // Low draws straight to the canvas on a desktop, and through ScreenMultisample on a phone, as
    // High does there. Other presets multisample offscreen where supported, so the canvas itself
    // never needs MSAA.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.screenSamples = LOW_MEMORY ? new ScreenMultisample(this.renderer, 1e6) : null;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.setOpaqueSort(drawOrder);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    yield;
    bakeShellNoise(this.renderer);
    yield;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x230f11);
    this.scene.fog = new THREE.FogExp2(0x462524, .036);
    // Prefiltered up front, the same kind of map as the arena captures that replace it.
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    yield;
    this.studioEnvironment = this.pmrem.fromEquirectangular(reflectionTexture()).texture;
    this.scene.environment = this.studioEnvironment;
    this.scene.environmentIntensity = .51;

    yield;
    this.camera = new THREE.PerspectiveCamera(61, 1, .063, 240);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.set(0, 1.7, 18);
    this.clock = 0;
    this.random = randomSource(880129);
    this.transform = new THREE.Object3D();
    this.tempPosition = new THREE.Vector3();
    this.palette = new THREE.Color();
    this.glow = glowTexture();
    this.enemyViews = new Map();
    this.enemyPool = new Map();
    this.projectileViews = new Map();
    this.teammateView = createSquadView(this.glow);
    this.teammateMuzzle = new THREE.Vector3();
    this.scene.add(this.teammateView.root);
    // The player's own suit, drawn only in the third-person camera view.
    this.selfView = yield* teammateSteps(this.glow, { hd: true, later });
    yield;
    // Yaw first, so the body's lean (pitch and roll) is in its own frame.
    this.selfView.root.rotation.order = 'YXZ';
    this.thirdPivot = new THREE.Vector3();
    this.selfMuzzle = new THREE.Vector3();
    this.scene.add(this.selfView.root);
    this.cameraView = 'first';
    this.particles = [];
    this.lastEvents = null;

    const ambient = new THREE.HemisphereLight(0xf6d4ba, 0x5c3c4e, .93);
    this.scene.add(ambient);
    const backlight = new THREE.DirectionalLight(0xffbd9e, 1.4);
    this.scene.add(backlight);
    const fill = new THREE.DirectionalLight(0xb3c9e3, .77);
    this.scene.add(fill);
    const warm = new THREE.PointLight(0xff8969, 72, 24, 2);
    // Well above any head: a suit or a creature right beside a lamp this strong burns out to white.
    warm.position.set(-9, 8, 9);
    this.scene.add(warm);
    const side = new THREE.PointLight(0xff7561, 53, 24, 2);
    side.position.set(11, 4.6, -11);
    this.scene.add(side);
    // The muzzle flash lights the tissue around the suit.
    // Reaches the floor and walls around the suit, not pathogens across the room (they strobed).
    this.shotLight = new THREE.PointLight(0xffc48a, 0, 7, 2);
    this.scene.add(this.shotLight);
    // The suit's helmet lamp: the light a camera inside the body actually carries. Near tissue
    // catches it in hard wet glints and falls off into the dark beyond, the endoscope look. It
    // sits a hand above and right of the eye so folds throw short shadows toward the view.
    this.headlamp = new THREE.SpotLight(0xfff1e2, 0, 42, .66, .9, HEADLAMP_DECAY);
    this.headlampOffset = new THREE.Vector3(.18, .2, .05);
    this.headlampAim = new THREE.Vector3();
    this.scene.add(this.headlamp, this.headlamp.target);
    // What small things in the air come down on (see groundUnder), and one hot fleck of a blast.
    const ground = (x, z, y) => this.groundUnder(x, z, y);
    const spark = this.spark = (...args) => this.tracers.spark(...args);
    yield;
    yield* prepareSprites();
    this.explosions = new ExplosionFX(this.scene, {
      floorHeight: ground, burst: (...args) => this.burst(...args), spark,
      // Clods of the arena's own tissue, torn up by the blast.
      debris: (point, scale) => this.deaths.chunk(point, this.impacts.wound, { size: .17 * scale, speed: 5.5 * scale, up: 6.5 * scale, life: 1.6, stain: false }),
    });
    yield;
    yield* prepareDebris();
    this.deaths = new DeathFX(this);
    yield;
    this.impacts = new ImpactFX(this);
    yield;
    // The HDR finishing pipeline (bloom, mist, grade); Medium and above.
    this.post = LOW_MEMORY ? null : new PostFX(this.renderer);

    yield;
    this.weaponScene = new THREE.Scene();
    this.weaponScene.environment = this.scene.environment;
    this.weaponScene.environmentIntensity = .83;
    this.weaponCamera = new THREE.PerspectiveCamera(55, 1, .026, 5);
    // The arsenal view holds the gloves and all five weapons; only the equipped one is visible.
    this.carbine = yield* arsenalSteps({ later });
    yield;
    this.weaponScene.add(this.carbine.model);
    // Plasm on the visor after swimming through a white blood cell (visor-fx.mjs).
    this.visor = new VisorGoo();
    // Cracks in the visor glass as the suit loses integrity, drawn by the same overlay.
    this.cracks = new VisorCracks();
    this.visorOverlay = createVisorOverlay(Object.assign(this.visor.uniforms, this.cracks.uniforms));
    this.weaponScene.add(this.visorOverlay);
    yield;
    this.repairTool = createRepairTool(this.carbine.supportHand);
    this.weaponScene.add(this.repairTool.model);
    // The off hand that throws grenades and stun charges in first person (throw-arm.mjs).
    this.throwArm = createThrowArm(this.weaponScene);
    yield;
    // The first-person gloves and arms wear the operator's suit (Lifeline unless they picked one).
    this.armsReady = wearSuit();
    this.carbine.model.traverse(part => {
      if (part.isMesh && !part.material.transparent && !part.material.isMeshBasicMaterial) {
        part.castShadow = true;
        part.receiveShadow = true;
      }
    });
    this.weaponAmbient = new THREE.HemisphereLight(0xf9ded4, 0x66313b, 1.55);
    this.weaponScene.add(this.weaponAmbient);
    this.weaponKey = new THREE.DirectionalLight(0xffcfb4, 1.72);
    this.weaponKey.castShadow = true;
    this.weaponKey.target.position.set(.13, -.2, -.82);
    this.weaponKey.shadow.mapSize.set(1024, 1024);
    this.weaponKey.shadow.camera = new THREE.OrthographicCamera(-.87, .87, .87, -.87, .05, 5);
    this.weaponKey.shadow.bias = -.00025;
    this.weaponKey.shadow.normalBias = .003;
    // The rim draws the bright line along the top of the weapon; setArea gives it the arena's rim colour.
    this.weaponRim = new THREE.DirectionalLight(0xaed5db, 4.5);
    this.weaponRim.position.set(.7, .8, -.6);
    const weaponBounce = this.weaponBounce = new THREE.DirectionalLight(0xffd8c7, 1.24);
    weaponBounce.position.set(-.95, .28, .8);
    this.weaponFlash = new THREE.PointLight(0xffc776, 0, 2.3, 2);
    // A soft fill from the eye, so faces turned toward the camera (the back of the receiver in
    // aim-down-sights) read as gunmetal instead of black.
    const weaponFill = new THREE.DirectionalLight(0xdfe6ea, 1.1);
    weaponFill.position.set(.1, .25, 1);
    this.weaponScene.add(this.weaponKey, this.weaponKey.target, this.weaponRim, weaponBounce, weaponFill, this.weaponFlash);
    this.weaponPose = {
      sim: null, stride: 0, movement: 0, aim: 0, recoil: 0, flash: 0, lowered: 0,
      swayX: 0, swayY: 0, swap: 0,
    };
    this.weaponLightRotation = new THREE.Quaternion();
    this.weaponSight = this.carbine.sight.getWorldPosition(new THREE.Vector3());
    this.magazineRest = this.carbine.magazine.position.clone();
    this.magazineHandPosition = new THREE.Vector3();
    this.supportRest = this.carbine.supportHand.position.clone();

    const anisotropy = Math.min(TISSUE_ANISOTROPY, this.renderer.capabilities.getMaxAnisotropy());
    const tile = configureTile(fallbackTissue(), anisotropy, true);
    yield;
    const normal = normalFromImage(tile.image, anisotropy);
    yield;
    this.room = yield* roomSteps(this.scene, tile, normal, this.glow, this.random);
    for (const mesh of [this.room.floor, this.room.wall, this.room.canopy]) mesh.renderOrder = SHELL_ORDER;
    yield;
    this.areaLights = { ambient, backlight, fill, warm, side };
    this.atmosphere = makeAtmosphere(this.scene, this.glow, this.random);
    yield;
    this.cellColors = this.atmosphere.cells.instanceColor.clone();
    this.cellFrustum = new THREE.Frustum();
    this.cellProjection = new THREE.Matrix4();
    this.cellBounds = new THREE.Sphere();
    this.organEnvironments = new Map();
    this.levelProps = new Map();
    this.baseShellMaterials = [this.room.floor.material, this.room.wall.material, this.room.canopy.material];
    // The bloodstream arenas share the base floor; each organ gets its own patched clone below.
    this.surfaceTime = { value: 0 };
    // Close-range ground detail and the second blended tissue; off on Low quality.
    this.groundDetail = { value: LOW_MEMORY ? 0 : 1 };
    this.causticFloors = new Map();
    this.infection = new Infection();
    this.tissueViews = [];
    for (const seed of [null, 327113, 551903, 718231]) {
      yield;
      this.tissueViews.push(makeTissue(this.scene, this.glow, normal, seed ? randomSource(seed) : this.random, !!seed));
    }
    yield;
    this.junctionField = makeJunctionField(this.room.junctionDetails, this.tissueViews[0], this.glow);
    // One turret view per suit in the largest squad: every suit can place its own turret.
    this.turretViews = [];
    for (let i = 0; i < COOP_MAX_PLAYERS; i++) { yield; this.turretViews.push(createTurret(this.glow)); }
    yield;
    this.turretView = this.turretViews[0];
    this.abilityFx = new AbilityFX(this.scene, this.explosions, this.random, spark);
    this.bossFx = new BossFX(this);
    yield;
    this.terrainViews = new Map();
    // How the suit's own moves feel through the camera and the weapon (see applyFeel).
    this.feel = { rush: 0, side: 0, forward: 0, dip: 0, dipV: 0, focus: 0, bash: 0, throw: 0, climb: 0, climbTime: .4, slide: 0, crouch: 0,
      kickP: 0, kickPV: 0, kickY: 0, kickYV: 0, kickR: 0, kickRV: 0 };
    for (const view of this.turretViews) this.scene.add(view.model);
    // Medic drones, one per suit in the largest squad, built once their model has loaded.
    this.droneViews = null;
    this.turretMuzzle = new THREE.Vector3();
    this.leakTime = 0;
    this.toolStream = addMesh(this.scene, new THREE.CylinderGeometry(.014, .005, 1, 9, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xafffd2, transparent: true, opacity: .43, depthWrite: false,
        blending: THREE.AdditiveBlending,
      }));
    this.toolStream.visible = false;
    this.toolStart = new THREE.Vector3();
    this.toolTarget = new THREE.Vector3();
    this.toolDirection = new THREE.Vector3();
    this.tetherGeometry = new THREE.CylinderGeometry(.016, .027, 1, 7, 1);
    this.tetherMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xa05844, emissive: 0x361a0c, emissiveIntensity: .15, roughness: .49,
      clearcoat: .55, clearcoatRoughness: .29,
    });
    this.tetherStart = new THREE.Vector3();
    this.tetherEnd = new THREE.Vector3();
    this.tetherDirection = new THREE.Vector3();
    // Every pathogen is a scanned model, loaded for the missions that field it (needModels).
    this.enemyModels = new Map();
    yield;
    this.sporeDroplet = texturedLobe(1, 30, 20, .16);
    this.sporeTrail = new THREE.SphereGeometry(1, 9, 6);
    this.sporeDropletMaterial = biologicalMaterial(0x8f2f6c, normal, {
      emissive: 0xe02a9a, emissiveIntensity: 1, clearcoat: .96,
      roughness: .3, clearcoatRoughness: .16,
    });
    // A globule of venom, not a painted ball: light gathers at its thin edge and in its hot
    // heart, and the folds between stay dark enough to show its shape.
    this.sporeDropletMaterial.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
        float facing = saturate(dot(normal, normalize(vViewPosition)));
        totalEmissiveRadiance *= .05 + 1.5 * pow(1. - facing, 3.) + .3 * pow(facing, 14.);`);
    };
    this.sporeDropletMaterial.customProgramCacheKey = () => 'spore-globule';
    this.sporeTrailMaterial = new THREE.MeshBasicMaterial({
      color: 0xe280bd, transparent: true, opacity: .25,
      depthWrite: false,
    });
    this.sporeHaloMaterial = new THREE.SpriteMaterial({
      map: this.glow, color: new THREE.Color(0xff5fbf).multiplyScalar(1.6), transparent: true, opacity: .7,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.sporeTrailMaterial.color.multiplyScalar(1.8);
    this.sporeTrailMaterial.blending = THREE.AdditiveBlending;
    this.projectileDirection = new THREE.Vector3();
    this.makeHeart = () => {
      const maps = membraneMaps(26701, [238, 181, 170]);
      return createHeartValve(this.scene, maps, redCellGeometry(), randomSource(9468));
    };
    yield;
    this.capturedEnvironments = new Map();
    this.textureReady = photo.then(async asset => {
      configureTile(asset, anisotropy, true);
      replaceTexture(tile, asset);
      replaceTexture(normal, await bitByBit(normalSteps(asset.image, anisotropy, LOW_MEMORY ? 512 : 1024)));
    }).catch(() => {
      // The generated tissue stays in use if the photo texture cannot be loaded.
    });
    this.textureReady.finally(() => { this.textureSettled = true; });

    // Contact shadows under pathogens, laid over the uneven floor (ground-ring.mjs). Each view
    // clones the material and fades its copy with hover height.
    this.shadowGeometry = shadowGrid(2);
    this.shadowMaterial = new GroundShadowMaterial({ map: contactShadowTexture(), opacity: .95 });

    this.particlePositions = new Float32Array(MAX_PARTICLES * 3);
    this.particleColors = new Float32Array(MAX_PARTICLES * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.particleColors, 3).setUsage(THREE.DynamicDrawUsage));
    // Each droplet has its own size, shrinking as it fades (see updateParticles).
    this.particleSizes = new Float32Array(MAX_PARTICLES);
    geometry.setAttribute('pSize', new THREE.BufferAttribute(this.particleSizes, 1).setUsage(THREE.DynamicDrawUsage));
    geometry.setDrawRange(0, 0);
    const particleMaterial = new THREE.PointsMaterial({
      map: this.glow, vertexColors: true, size: .16, opacity: .95,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    particleMaterial.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'attribute float pSize;\nvoid main() {')
        .replace('gl_PointSize = size;', 'gl_PointSize = size * pSize;');
    };
    particleMaterial.customProgramCacheKey = () => 'sized-particles';
    this.particleCloud = new THREE.Points(geometry, particleMaterial);
    this.particleCloud.frustumCulled = false;
    this.scene.add(this.particleCloud);

    // Tracer streaks for the suit's own fire, a teammate's and the turret's (shot-fx.mjs).
    this.tracers = new TracerPool(this.scene, 96, 4.5, false, ground);
    this.casings = new CasingPool(this.scene, ground);
    this.muzzleHeat = new MuzzleHeat();
    this.muzzlePoint = new THREE.Vector3();
    // Short stretched spurts of a pathogen's fluid when it is hit (impact-fx.mjs).
    this.sprays = new TracerPool(this.scene, 128, 1, true);
    this.shotMaterial = 0xd6ffc4;
    this.teammateShotMaterial = 0xbcefff;
    this.turretShotMaterial = 0xffc27e;
    // A Nanonaut's carbine rounds: hot orange-red, so a suit can tell incoming fire from its own.
    this.enemyShotMaterial = 0xff7a3c;
    this.width = this.height = 0;
    this.renderScale = new RenderScale({ onSettle: () => this.keepPicture() });
    this.lean = this.unwatched = 0;
    this.lastRender = 0;
    this.lightProxies = new Map();
    this.lightMembers = new Map();
    yield;
    yield painted;
    yield* this.layArea(area);
    this.setQuality(LOW_MEMORY ? 'low' : 'high');
    if (LOW_MEMORY) {
      // A page that is being left was not killed for want of memory (planPicture).
      const leaving = () => { if (this.picture?.trying) this.keepPicture(); };
      addEventListener('pagehide', leaving);
      document.addEventListener('visibilitychange', leaving);
      // Losing the card is the milder form of it.
      canvas.addEventListener('webglcontextlost', () => { if (this.picture?.trying) this.planPicture(); });
    }
  }

  // Has these pathogens' models ready to be placed (world-preparation.mjs areaModels lists an
  // arena's). Throws MissingAsset when one cannot be fetched; asking again tries again.
  async needModels(types) {
    await Promise.all([...types.filter(type => !this.enemyModels.has(type)).map(async type => {
      const model = await needEnemyModel(type);
      if (this.enemyModels.has(type)) return;
      this.enemyModels.set(type, model);
      if (type === 'guard') this.dressGuardModel();
    }), types.includes('nanonaut') && prepareSoldierCarbine()]);
  }

  // Every species, and the drone, for the tools that look at all of them. The game loads what a mission needs.
  get enemyModelsReady() {
    return (this.everyModel ??= this.needModels(Object.keys(ENEMY_MODELS)));
  }
  get droneModelReady() {
    return loadDroneModel().then(() => this.ensureDroneViews());
  }

  prepareAll(...args) {
    return prepareAllOf(this, ...args);
  }

  async prepareMission(...args) {
    return prepareMissionOf(this, ...args);
  }

  // The same in its two halves: what can be done ahead of a mission, and its own first picture.
  rehearseMission(...args) { return rehearseMission(this, ...args); }
  prepareGround(...args) { return prepareGround(this, ...args); }
  firstFrame(sim) { return firstFrame(this, sim); }

  ensureDroneViews() {
    if (this.droneViews) return this.droneViews;
    this.droneViews = Array.from({ length: COOP_MAX_PLAYERS }, () => createDroneView(this.glow));
    for (const view of this.droneViews) {
      view.reset();
      this.scene.add(view.model, view.beam);
    }
    return this.droneViews;
  }

  setWeaponLoadout(loadout) {
    this.weaponSource = null;
    this.carbine.setLoadout(loadout);
    // Each weapon has its own sight line, magazine and support-hand position.
    this.weaponSight.copy(this.carbine.sight.position);
    this.magazineRest.copy(this.carbine.magazine.position);
    this.supportRest.copy(this.carbine.supportRest);
  }

  // Whether the eye is inside a white blood cell, and the goo that leaves on the visor.
  updateVisor(sim, dt, reduceMotion) {
    const { depth, cell } = this.props?.immersion?.(this.camera.position) ?? { depth: 0, cell: null };
    this.visor.update(dt, depth, cell, reduceMotion, pathogenOnSuit(sim));
    // A fresh mission starts with whole glass rather than sealing the last one's cracks.
    if (this.cracksFor !== sim) {
      this.cracksFor = sim;
      this.cracks.reset();
    }
    this.cracks.update(dt, sim.player.health);
    // The visor's goo and cracks are on the glass in front of the player's eyes: a third-person
    // camera is outside the suit, so it sees none of it (the visor keeps its state for first person).
    this.visorOverlay.visible = (this.visor.active || this.cracks.active) && !this.thirdPerson && !this.outro;
    const u = this.visor.uniforms;
    u.gooAspect.value = this.camera.aspect;
    u.gooTime.value = reduceMotion ? 0 : this.clock;
  }

  // A pathogen's attack landed on this suit: its fluid splats across the visor. A pounce lands
  // the whole body on the glass; a spat glob leaves less. Machines' lasers leave nothing.
  splatVisor(type, amount) {
    const gore = DEATHS[type]?.gore ?? BOSS_GORE[type];
    if (gore == null || type === 'rogue-bot' || type === 'crawler' || type === 'nanonaut') return;
    const fluid = new THREE.Color(gore);
    const colour = new THREE.Color(0xeadcd0).lerp(fluid, .55);
    this.visor.splat(colour, fluid.multiplyScalar(.6), amount ?? ((SPECIES[type]?.behavior ?? type) === 'virus' ? 1 : .6));
  }

  // Sound cues the view raised this frame (the visor's splat and wipe), for the audio engine.
  takeCues() {
    const outro = this.outroCues ?? [];
    this.outroCues = [];
    return [...this.visor.takeCues(), ...this.cracks.takeCues(), ...outro];
  }

  // Lays out an arena: its shell, growth, props, terrain and lights, built the first time.
  setArea(area) {
    allAtOnce(this.layArea(area));
  }

  * layArea(area) {
    this.visor.reset();
    this.cracks.reset();
    this.cracksFor = null;
    this.visorOverlay.visible = false;
    this.teammateView.hide();
    this.explosions?.clear();
    this.megaVirus?.update(null, 0, 0, true);
    const junction = area === 'junction';
    const heart = area === 'heart';
    const profile = organProfile(area);
    this.area = heart || junction || profile ? area : 'artery';
    const blood = BLOOD[this.area];
    // Raised ground: the shared floor takes this arena's plaque mounds; shelves and ridges are
    // their own meshes. Set before any decor is placed, since placement reads floorHeight.
    if (this.terrainArea !== this.area) {
      this.terrainArea = this.area;
      setTerrainArea(this.area);
      yield* floorSteps(this.room.floor.geometry);
    }
    const { arteryDetails, junctionDetails, heartDetails, floor, wall, canopy, tinyVessels } = this.room;
    arteryDetails.visible = this.area === 'artery';
    junctionDetails.visible = junction;
    heartDetails.visible = heart;
    // The bloodstream's own wall vessels; every organ dresses itself.
    tinyVessels.visible = !profile;
    yield;
    if (heart && !this.heart) this.heart = this.makeHeart();
    yield;
    if (this.heart) this.heart.group.visible = heart;
    if (profile && !this.organEnvironments.has(area)) {
      const environment = createOrganEnvironment(area, {
        membraneMaps, floorHeight, glow: this.glow, nodes: TISSUE_NODES[area], detail: this.groundDetail,
      });
      yield;
      environment.shell = [];
      for (const [index, source] of this.baseShellMaterials.entries()) {
        yield;
        const material = source.clone();
        Object.assign(material, environment.maps);
        if (profile.surfaces) Object.assign(material, bioSurface(profile.surfaces[index]));
        material.color.setHex([profile.floor, profile.wall, profile.ceiling][index]);
        material.normalScale.setScalar(index === 0 ? .32 : .53);
        material.roughness = index === 0 ? .83 : .76;
        material.clearcoat = index === 0 ? .29 : .37;
        if (index === 0) { environment.shell.push(yield* this.dressGround(material, area)); continue; }
        const sheenTint = new THREE.Color(profile.back ?? profile.accent).lerp(new THREE.Color(0xffffff), .5);
        environment.shell.push(patchShell(material, { area, kind: index === 1 ? 'wall' : 'canopy', detail: this.groundDetail, sheenTint, sheenStrength: index === 1 ? .2 : .15 }));
      }
      this.organEnvironments.set(area, environment);
    }
    yield;
    if (area === 'brain' && !this.megaVirus) {
      this.megaVirus = createMegaVirus(membraneMaps, this.glow, {
        burst: (...args) => this.burst(...args),
        shockwave: (...args) => this.bossFx.shockwave(...args),
        jolt: (...args) => this.bossFx.jolt(...args),
        explode: (x, y, z, radius) => { this.explosions.explode(x, y, z, radius, this.deaths?.reduceMotion ?? false); this.props?.react(x, y, z, radius); },
      });
      this.scene.add(this.megaVirus.root);
    }
    yield;
    if (!this.levelProps.has(this.area)) {
      const props = yield* levelPropSteps(this.area, {
        glow: this.glow, floorHeight: drawnFloor(this.room.floor.geometry, floorHeight), nodes: TISSUE_NODES[this.area], obstacles: arenaObstacles(this.area),
        keepOff: terrainFootprints(terrainFor(this.area)), shell: { skin: this.baseShellMaterials[1], detail: this.groundDetail },
      });
      props.setQuality(this.quality !== 'low', this.decorShare);
      this.levelProps.set(this.area, props);
    }
    yield;
    this.props?.root.removeFromParent();
    this.props = this.levelProps.get(this.area);
    this.scene.add(this.props.root);
    this.organEnvironment?.root.removeFromParent();
    this.organEnvironment = this.organEnvironments.get(this.area);
    if (this.organEnvironment) this.scene.add(this.organEnvironment.root);
    [floor.material, wall.material, canopy.material] = this.organEnvironment?.shell ?? this.baseShellMaterials;
    if (!this.organEnvironment) {
      // Artery, junction and heart share the base shell's look, each with its own ground, vessels and caustics.
      if (!this.causticFloors.has(this.area)) {
        yield;
        const [baseFloor, baseWall, baseCanopy] = this.baseShellMaterials;
        this.causticFloors.set(this.area, [
          yield* this.dressGround(baseFloor.clone(), this.area),
          patchShell(Object.assign(baseWall.clone(), { color: new THREE.Color(blood.wall) }), { area: this.area, kind: 'wall', detail: this.groundDetail, sheenStrength: .2 }),
          patchShell(Object.assign(baseCanopy.clone(), { color: new THREE.Color(blood.roof) }), { area: this.area, kind: 'canopy', detail: this.groundDetail, sheenStrength: .15 }),
        ]);
        // The heart's ridges and pillars and the junction's lips are the wall's own muscle.
        for (const root of heart ? [heartDetails] : junction ? [junctionDetails] : []) root.traverse(({ material }) => {
          if (material?.userData.flesh && !material.userData.shell) patchShell(material, { area: this.area, kind: 'wall', detail: this.groundDetail, sheenStrength: .2, foot: .9 });
        });
      }
      [floor.material, wall.material, canopy.material] = this.causticFloors.get(this.area);
    }
    // What grows on the floor, and the hazards that lie on it, read its shape and paint from here.
    yield;
    layGround(floor);
    yield;
    // Shelves and ridges wear this arena's floor, so they are built once its material is chosen.
    this.terrainView?.removeFromParent();
    this.terrainView = this.terrainViews.get(this.area) ??
      createTerrainView(terrainFor(this.area), baseFloorHeight, this.area, floor.material, floorTint);
    this.terrainViews.set(this.area, this.terrainView);
    this.scene.add(this.terrainView);
    yield;
    canopy.scale.y = roofScale(this.area);
    openWall([wall, canopy, tinyVessels], this.area === 'artery');
    shadeRoofline(wall.geometry, canopy.geometry, roofScale(this.area));
    // Nothing healthy stands on dead ground: whatever the floor's and the walls' own shaders do not
    // cover takes the infection from where it stands.
    this.infection.paint(Math.min(TISSUE_ANISOTROPY, this.renderer.capabilities.getMaxAnisotropy()));
    this.infection.setArea(this.area);
    infect(arteryDetails, junctionDetails, heartDetails, tinyVessels, this.heart?.group, this.props?.root, this.organEnvironment?.root, this.terrainView);
    // Flesh scatters light: every soft surface of this arena gets the subsurface terms.
    for (const root of [this.room.floor, this.room.wall, this.room.canopy, arteryDetails, junctionDetails, heartDetails, tinyVessels, this.heart?.group, this.props?.root, this.organEnvironment?.root, this.terrainView]) tissueLight(root);
    yield;
    this.scene.background.setHex(profile?.background ?? blood.background);
    this.scene.fog.color.setHex(profile?.fog ?? blood.fog);
    // Larger arenas need thinner haze so the far side of the chamber still reads.
    this.scene.fog.density = profile ? profile.density * .64 : blood.density;

    const { ambient, backlight, fill, warm, side } = this.areaLights;
    ambient.color.setHex(profile?.back ?? blood.sky);
    ambient.groundColor.setHex(profile?.low ?? blood.ground);
    ambient.intensity = blood?.ambient ?? .93;
    fill.color.setHex(profile?.key ?? blood.fill);
    fill.intensity = blood?.fillLight ?? .77;
    backlight.color.setHex(profile?.back ?? blood.back);
    backlight.intensity = blood?.backLight ?? 1.4;
    setVesselRim(backlight.color);
    warm.color.setHex(profile?.accent ?? 0xff8969);
    warm.intensity = blood?.warm ?? 93;
    // Lower in the first three arenas, or it would scorch the vessel that runs overhead; and where the
    // key light stands straight ahead, behind the gun, by the starting point: it lays the wet shine
    // on the ground beside the suit there.
    warm.position.set(...(blood?.warmAt ?? [-9, blood ? 4.6 : 8, 9]));
    side.visible = !junction && !heart;
    side.color.setHex(profile?.key ?? 0xff7561);
    side.intensity = 53;
    const { cells, motes } = this.atmosphere;
    cells.visible = !profile;
    motes.material.color.setHex(profile?.atmosphere ?? 0xffffff);
    if (profile?.light) {
      const { sky, sun, ...strength } = profile.light;
      if (sky != null) ambient.color.setHex(sky);
      if (sun != null) backlight.color.setHex(sun);
      for (const name in this.areaLights) this.areaLights[name].intensity = strength[name] ?? this.areaLights[name].intensity;
    }
    // Every arena is lit from its own side: low over the first node (KEY_LIGHT), with the cool fill
    // across from it, high enough that its sheen breaks up on the relief instead of lying on the wet
    // floor like ice.
    keyDirection(this.area, backlight.position).multiplyScalar(22);
    backlight.intensity *= KEY_LIGHT[this.area][2];
    keyDirection(this.area, fill.position).multiplyScalar(-15).setY(9);
    this.deaths?.clear();
    this.post?.setArea(this.area);
    this.renderScale?.newScene();
    const [rimColor, rimStrength, rimShare] = RIM_LIGHTS[this.area] ?? RIM_LIGHTS.artery;
    setPathogenRim(rimColor, rimStrength, backlight, rimShare);
    this.weaponRim.color.setHex(rimColor);
    // Drone grime takes on the arena's own fluid: a darker, more saturated cut of its fog.
    { const fog = this.scene.fog.color, hsl = {}; fog.getHSL(hsl); setMachineGrime(new THREE.Color().setHSL(hsl.h, Math.min(1, hsl.s * 1.4 + .15), .1).getHex()); }
    // The weapon picks up the arena: sky from its mist, ground and bounce from its fog and floor,
    // so the gun sits in the world instead of in a neutral studio.
    const mist = new THREE.Color().setRGB(...(this.post?.look.mist ?? [.62, .3, .28]));
    // (Its hue only: the bloodstream's mist is dim, which must not darken the gun.)
    mist.multiplyScalar(Math.max(1, .5 / Math.max(mist.r, mist.g, mist.b)));
    this.weaponAmbient.color.setHex(0xf9ded4).lerp(mist, .4);
    this.weaponAmbient.groundColor.copy(this.scene.fog.color).multiplyScalar(1.6);
    this.weaponBounce.color.copy(this.scene.fog.color).lerp(new THREE.Color(0xffd8c7), .45);
    this.weaponBounce.intensity = 1.5;
    this.obstacles = arenaObstacles(this.area);
    this.lowSolids = suitSolids(this.area, this.obstacles).filter(climbable);
    this.impacts?.setArea(this.area);
    this.updateEnemies([], 0);
    this.updateProjectiles([], false);
    this.tracers.clear();
    this.sprays.clear();
    this.casings.clear();
    this.muzzleHeat.reset();
    this.particles.length = 0;
    this.shotLight.intensity = 0;
    this.lastEvents = null;
    this.clock = 0;
    this.leakTime = 0;
    for (const branch of ['left', 'right']) {
      const { wound, tear, sheen } = this.junctionField.gashes[branch];
      this.junctionField.gashes[branch].opening = 0;
      wound.reshape(0);
      tear.visible = false;
      sheen.visible = false;
      this.junctionField.supports[branch].support.visible = false;
    }
    yield;
    this.nodes = TISSUE_NODES[this.area];
    for (let i = 0; i < this.tissueViews.length; i++) {
      const view = this.tissueViews[i];
      const node = this.nodes[i];
      view.root.visible = !!node;
      if (!node) continue;
      view.root.position.set(node.x, node.y + floorHeight(node.x, node.z), node.z);
      // A heart wound turns its face to the valve it sits in front of.
      view.root.rotation.y = junction ? (i === 0 ? .31 : -.31)
        : node.valveIndex != null ? HEART_VALVES[node.valveIndex].yaw : [0, -.49, .62, .2][i];
      view.ring.lay(view.root);
      view.opening = 0;
      view.wound.reshape(0);
      view.channel.visible = false;
    }
    this.toolStream.visible = false;
    for (const view of this.turretViews) view.reset();
    for (const view of this.droneViews ?? []) view.reset();
    this.abilityFx.reset();
    this.bossFx?.reset();
    Object.assign(this.feel, { rush: 0, side: 0, forward: 0, dip: 0, dipV: 0, focus: 0, bash: 0, throw: 0 });
    this.camera.fov = 61;
    this.camera.updateProjectionMatrix();
    this.syncLights();
  }

  // Shaders are compiled for an exact number of lights. A light that drops out of the scene
  // because its owner is hidden (a tissue node during training, a closed valve, a stowed turret)
  // would force every material to recompile mid-mission, freezing the game for seconds. So each
  // light is drawn through a stand-in that stays in the scene and merely goes dark. A light joins
  // an arena's set the first time it is seen lit there, which the loading screen's rehearsal
  // triggers, so lights that belong to other arenas add no cost.
  syncLights() {
    let members = this.lightMembers.get(this.area);
    if (!members) this.lightMembers.set(this.area, members = new Set());
    // Every point light in the scene got its stand-in on the last walk; only a light added since
    // (see pointLightAdds) can be missing one.
    const found = [];
    if (this.lightScan !== pointLightAdds) {
      this.lightScan = pointLightAdds;
      this.scene.traverse(object => {
        if (object.isPointLight && !object.userData.standIn && !this.lightProxies.has(object)) found.push(object);
      });
    }
    for (const light of found) {
      const proxy = new THREE.PointLight();
      proxy.userData.standIn = true;
      light.layers.disableAll(); // The renderer skips the original; game code keeps driving it.
      this.lightProxies.set(light, proxy);
      this.scene.add(proxy);
    }
    for (const [light, proxy] of this.lightProxies) {
      let shown = light.visible;
      let node = light.parent;
      while (node && node !== this.scene) {
        shown &&= node.visible;
        node = node.parent;
      }
      // Lights of another arena leave with it; that only happens behind a loading screen.
      const attached = node === this.scene;
      if (attached && shown) members.add(light);
      proxy.visible = attached && members.has(light);
      if (!proxy.visible) continue;
      proxy.intensity = shown ? light.intensity : 0;
      proxy.color.copy(light.color);
      proxy.distance = light.distance;
      proxy.decay = light.decay;
      light.getWorldPosition(proxy.position);
    }
  }

  // Gives an arena's floor its unique painted ground, blended tissue, wetness and caustics.
  * dressGround(material, area) {
    const maps = yield* groundSteps(area, { nodes: TISSUE_NODES[area] ?? [], obstacles: arenaObstacles(area), pieces: terrainFor(area), size: LOW_MEMORY ? 1024 : 2048 });
    if (maps) for (const texture of [maps.macro, maps.mask]) texture.anisotropy = Math.min(TISSUE_ANISOTROPY, this.renderer.capabilities.getMaxAnisotropy());
    return patchGround(material, { time: this.surfaceTime, area, maps, detail: this.groundDetail });
  }

  // Over the shoulder: the camera eases in behind cover quickly and back out gently, and the aim
  // blend follows the aim button.
  // A lost mission plays out before the report. The camera leaves the suit and finds what
  // failed (the tissue node bursting apart, or the suit falling), then circles the scene.
  // target: { kind: 'node', index } or { kind: 'suit' }.
  startOutro(target, sim) {
    const focus = new THREE.Vector3();
    let radius, height;
    if (target.kind === 'node' && this.tissueViews[target.index]) {
      this.tissueViews[target.index].root.getWorldPosition(focus);
      focus.y += .9;
      radius = 5.6;
      height = 2.1;
    } else {
      const { x, z } = sim.player;
      focus.set(x, Math.max(floorHeight(x, z), sim.player.feet ?? 0) + .55, z);
      radius = 3.1;
      height = 1.4;
    }
    // Start the circle on the side the camera already looks from, so the move reads as one shot.
    const angle = Math.atan2(this.camera.position.x - focus.x, this.camera.position.z - focus.z);
    this.outro = {
      ...target, focus, radius, height, angle, t: 0, bursts: 0,
      fromPosition: this.camera.position.clone(), fromQuaternion: this.camera.quaternion.clone(),
    };
    this.outroCues = [];
  }

  endOutro() {
    this.outro = null;
  }

  updateOutroCamera(sim, dt, reduceMotion) {
    const o = this.outro;
    o.t += dt;
    const { smoothstep } = THREE.MathUtils;
    // About a second and a half to swing over, then a slow circle that widens as it goes.
    const arrive = smoothstep(o.t, 0, 1.6);
    const orbit = reduceMotion ? 0 : Math.max(0, o.t - .6) * .3 * smoothstep(o.t, .6, 2.4);
    const angle = o.angle + orbit;
    const radius = o.radius * (1 + (reduceMotion ? 0 : .12 * smoothstep(o.t, 1.5, 7)));
    const x = o.focus.x + Math.sin(angle) * radius, z = o.focus.z + Math.cos(angle) * radius;
    const y = Math.max(o.focus.y + o.height, floorHeight(x, z) + 1.2);
    this.outroPoint ??= new THREE.Vector3();
    this.camera.position.lerpVectors(o.fromPosition, this.outroPoint.set(x, y, z), arrive);
    // Look at the target from wherever the swing has reached, blending from the suit's own view.
    // A camera, not a plain Object3D: lookAt turns cameras' -Z (their view) toward the target.
    this.outroLook ??= new THREE.PerspectiveCamera();
    this.outroLook.position.copy(this.camera.position);
    this.outroLook.lookAt(o.focus);
    this.camera.quaternion.slerpQuaternions(o.fromQuaternion, this.outroLook.quaternion, smoothstep(o.t, 0, 1.1));
  }

  // The failed node's last moments: it flares, bursts in a chain of blasts and slumps, dark.
  updateDyingNode(dt, reduceMotion) {
    const o = this.outro;
    const view = o?.kind === 'node' ? this.tissueViews[o.index] : null;
    if (!view) return;
    const { smoothstep } = THREE.MathUtils;
    const flare = smoothstep(o.t, 0, .5) * (1 - smoothstep(o.t, .7, 2.6));
    // After the flare it smoulders: a dull red glow that pulses weaker and slower as it dies.
    const embers = smoothstep(o.t, 1.2, 2.6) * (.6 + .4 * Math.sin(o.t * (reduceMotion ? 0 : 2.2)) * Math.exp(-o.t * .15));
    view.light.intensity = 5 + flare * 38 + embers * 4;
    view.light.color.setRGB(1, .3 + .45 * flare, .22 + .1 * flare);
    view.core.material.emissive.setRGB(1, .25 + .4 * flare, .15);
    view.core.material.emissiveIntensity = .05 + flare * .9 + embers * .22;
    view.fiber.emissive.setRGB(1, .3 + .4 * flare, .18);
    view.fiber.emissiveIntensity = .05 + flare * 1.2 + embers * .3;
    // It swells against the blasts, then caves in and sags.
    const swell = smoothstep(o.t, .2, .6) * (1 - smoothstep(o.t, .6, 1));
    const sag = smoothstep(o.t, .7, 2.4);
    const shudder = reduceMotion ? 0 : Math.sin(o.t * 47) * .03 * (1 - sag);
    view.organ.scale.set(1 + swell * .18 - sag * .42 + shudder, 1 + swell * .12 - sag * .62, 1 + swell * .18 - sag * .42 - shudder);
    view.ring.uniforms.ringFill.value = 0;
    const center = new THREE.Vector3();
    view.root.getWorldPosition(center);
    const times = [.55, .95, 1.4, 1.9];
    while (o.bursts < times.length && o.t >= times[o.bursts]) {
      const k = o.bursts++;
      const a = k * 2.4, r = k ? 1.4 : 0;
      const x = center.x + Math.cos(a) * r, y = center.y + 1 + k * .25, z = center.z + Math.sin(a) * r;
      const size = k ? 2.6 : 4.2;
      this.explosions.explode(x, y, z, size, reduceMotion);
      this.impacts.blast(new THREE.Vector3(x, y, z), size);
      this.props?.react(x, y, z, size + 2);
      this.outroCues.push({ type: 'explosion', x, y, z, distance: this.camera.position.distanceTo(center) });
    }
  }

  updateThirdPersonCamera(sim, input, dt, feel, reduceMotion) {
    const { player } = sim;
    const { damp } = THREE.MathUtils;
    const aiming = input.aim && !sim.reloading && !sim.repairing ? 1 : 0;
    this.thirdAim = reduceMotion ? aiming : damp(this.thirdAim ?? 0, aiming, 12, dt);
    // The camera follows a pivot that trails the suit a touch (tighter while aiming), so starts,
    // stops, dashes and landings have weight; turning stays immediate, the aim is never late.
    const pivot = this.thirdPivot;
    const target = { x: player.x, y: player.y + feel.dip, z: player.z };
    if (reduceMotion || !this.thirdFollowing || pivot.distanceTo(target) > 4) pivot.set(target.x, target.y, target.z);
    else {
      const rate = 14 + 16 * this.thirdAim;
      pivot.set(damp(pivot.x, target.x, rate, dt), damp(pivot.y, target.y, rate * .7, dt), damp(pivot.z, target.z, rate, dt));
    }
    this.thirdFollowing = true;
    const pose = thirdPersonPose({ ...player, x: pivot.x, y: pivot.y, z: pivot.z }, this.thirdAim, cameraSolids(sim.solids, sim.area), floorHeight);
    const previous = this.thirdReach ?? pose.reach;
    this.thirdReach = pose.reach < previous || reduceMotion ? pose.reach : damp(previous, pose.reach, 5, dt);
    const scale = pose.reach > 1e-3 ? this.thirdReach / pose.reach : 1;
    // A light bob with the suit's stride, less while aiming.
    const stride = this.weaponPose.stride ?? 0, moving = this.weaponPose.movement ?? 0;
    const bob = reduceMotion ? 0 : Math.sin(stride * 2) * .025 * moving * (1 - this.thirdAim * .7);
    this.camera.position.set(
      pivot.x + (pose.x - pivot.x) * scale,
      Math.max(pose.y, pivot.y + (pose.y - pivot.y) * scale) + bob,
      pivot.z + (pose.z - pivot.z) * scale);
    this.camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
    // A sideways dash rolls the view into it, as in first person but gentler.
    if (!reduceMotion) this.camera.rotateZ(-feel.side * .05 * Math.sin(Math.min(1, feel.rush) * Math.PI * .5));
  }

  // The player's own suit body: shown only in third person, posed like a teammate's.
  // Stands the player's own body somewhere in view, while the loading screen rehearses the arena.
  showOwnBody(sim, at) {
    const player = sim && { ...sim.player, ...at, id: 'self', name: '', linked: true, suit: sim.player.suit ?? savedSuit(), weaponLoadout: sim.weaponLoadout };
    this.selfView.update(player, player ? floorHeight(at.x, at.z) : 0, 0, true);
  }

  updateSelfView(sim, input, dt, reduceMotion) {
    const player = sim.player;
    // In the closing shot the body is drawn once the camera has pulled clear of the helmet.
    const inHelmet = this.outro && Math.hypot(this.camera.position.x - player.x, this.camera.position.y - player.y, this.camera.position.z - player.z) < 1.4;
    if ((!this.thirdPerson && !this.outro) || inHelmet || !player) { this.selfView.update(null, 0, dt, reduceMotion); this.thirdFollowing = false; return; }
    const self = {
      ...player, id: 'self', name: '', linked: true,
      // Its fall when the suit itself failed (the same fall a downed co-op teammate takes).
      ...(this.outro?.kind === 'suit' ? { downed: true, aiming: false } : {}),
      suit: player.suit ?? savedSuit(),
      aiming: !this.outro && !!(input.aim && !sim.reloading && !sim.repairing),
      repairing: !!sim.repairing && !this.outro,
      reloadProgress: sim.reloading ? sim.reloadProgress ?? 0 : 0,
      weaponLoadout: sim.weaponLoadout ?? player.weaponLoadout,
    };
    const ground = Math.max(floorHeight(player.x, player.z), player.feet ?? 0);
    this.selfView.update(self, ground, dt, reduceMotion);
    this.leanSelf(dt, reduceMotion);
  }

  // The suit's body answers its moves the way the first-person weapon does: it leans into a dash,
  // drops into a slide, sinks on a landing, twists into a rifle-butt bash and dips for a throw.
  leanSelf(dt, reduceMotion) {
    const root = this.selfView.root, feel = this.feel;
    if (reduceMotion) {
      root.rotation.x = root.rotation.z = 0;
      if (this.selfTwist && this.selfView.upper) { this.selfView.upper.rotation.x -= this.selfTwist.x; this.selfView.upper.rotation.y -= this.selfTwist.y; this.selfTwist = null; }
      return;
    }
    const rush = Math.sin(Math.min(1, feel.rush) * Math.PI * .5);
    const { wind, strike } = bashPose(feel.bash, this.selfBash ??= {});
    const toss = feel.throw > 0 ? Math.sin((1 - feel.throw) * Math.PI) : 0;
    // Pitch: forward into a dash, a bash and a throw; back into a slide. Roll: into a side dash.
    root.rotation.x = -(rush * Math.max(0, feel.forward) * .22 + strike * .18 + toss * .12) + feel.slide * .12;
    root.rotation.z = -feel.side * rush * .2;
    // A landing sinks the body; a bash lunges it forward along its facing.
    root.position.y += feel.dip * .5;
    const lunge = strike * .32 - wind * .1;
    root.position.x -= Math.sin(root.rotation.y) * lunge;
    root.position.z -= Math.cos(root.rotation.y) * lunge;
    // The bash itself: the chest winds up and twists the rifle butt through.
    const bones = this.selfView.bones();
    const twist = wind * .45 - strike * .9, chop = -wind * .2 + strike * .35;
    // The skinned rig rewrites its chest every frame; the jointed body's torso keeps its rotation,
    // so last frame's twist comes off before this frame's goes on.
    if (bones?.chest) { bones.chest.rotation.y += twist; bones.chest.rotation.x += chop; }
    else if (this.selfView.upper) {
      const upper = this.selfView.upper, last = this.selfTwist ??= { x: 0, y: 0 };
      upper.rotation.y += twist - last.y;
      upper.rotation.x += chop - last.x;
      last.x = chop; last.y = twist;
    }
  }

  // Player options from the settings menu (game-settings.mjs).
  applyOptions(options) {
    if (!options) return;
    this.renderer.toneMappingExposure = 1.14 * options.brightness;
    this.fieldOfView = options['field-of-view'];
    this.cameraView = options['camera-view'] ?? 'first';
    const limit = Number(options['frame-limit']) || Infinity, target = limit < Infinity ? limit : 60;
    const retarget = target !== (this.renderScale.target ?? 60);
    this.renderScale.setTarget(target, limit);
    if (retarget) this.resize(true);
    const fixed = options['resolution-scale'] === 'auto' ? null : Number(options['resolution-scale']);
    if (fixed !== this.fixedScale) {
      this.fixedScale = fixed;
      this.renderScale.enabled = fixed == null;
      this.renderScale.reset();
      this.resize(true);
    }
    this.explosions.shakeScale = options['camera-shake'];
    if (this.post) this.post.options = {
      bloom: options.bloom, ao: options['ambient-occlusion'], vignette: options.vignette,
      grain: options['film-grain'], aberration: options['chromatic-aberration'], dof: options['depth-of-field'], reflections: options.reflections,
    };
  }

  // Reads this suit's dash, jump, landing, dodge, bash and throw events once per simulation step
  // and eases the camera and weapon responses: lean, FOV punch, landing dip, dodge focus.
  applyFeel(sim, dt, reduceMotion) {
    const feel = this.feel;
    const id = sim.player.id;
    if (sim.events !== this.feelEvents) {
      this.feelEvents = sim.events;
      for (const event of sim.events) {
        if (event.playerId != null && event.playerId !== id) continue;
        if (event.type === 'dash') Object.assign(feel, { rush: 1, side: event.side, forward: event.forward });
        if (event.type === 'jump') feel.dipV -= .35;
        if (event.type === 'land') feel.dipV -= Math.min(2.6, .35 + event.speed * .3);
        if (event.type === 'dodge') feel.focus = 1;
        // Grabbing a ledge: the weapon swings aside while the hands pull the suit up.
        if (event.type === 'mantle') Object.assign(feel, { climb: 1, climbTime: MANTLE.time + (event.rise ?? 1) * MANTLE.perMetre });
        // A slide: a rush of speed and a lean into it.
        if (event.type === 'slide') Object.assign(feel, { slide: 1, rush: Math.max(feel.rush, .7), side: 0, forward: 1 });
        if (event.type === 'melee') {
          if (event.stage === 'swing') feel.bash = 1;
          // The butt lands (a tenth of a second after the press): the view jolts down and over with it.
          if (event.hits && !reduceMotion) {
            this.explosions.shake = Math.min(1, this.explosions.shake + .2);
            feel.kickPV -= .8;
            feel.kickRV += .7;
          }
        }
        if (event.type === 'throw' && event.stage === 'windup') { feel.throw = 1; feel.throwKind = event.kind; }
        // Camera recoil: each of the player's own shots kicks the view up (and a little to a
        // side), springing back with a slight overshoot, as Call of Duty's view kick does; the
        // weapon's own recoil (weapon-view.mjs) rides on top. The aim itself is not moved.
        if (event.type === 'shot' && !event.echo && !reduceMotion) {
          const kick = sim.weapon?.recoil ?? 1;
          feel.kickPV += .55 * kick;
          feel.kickYV += (Math.random() - .5) * .35 * kick;
        }
        // A blast's pressure wave shoves the view away from it, less the further off it was.
        if (event.type === 'explosion' && !reduceMotion && event.x != null) {
          const dx = event.x - sim.player.x, dz = event.z - sim.player.z;
          const push = (event.radius ?? 5) / 5 * (1 - THREE.MathUtils.smoothstep(Math.hypot(dx, dz), 3, 26));
          const toward = Math.atan2(dx, dz) - sim.player.yaw;
          feel.kickPV += -Math.cos(toward) * 1.1 * push;
          feel.kickRV += -Math.sin(toward) * .9 * push;
        }
        // A hit on the suit jolts the view away from where it came from.
        if (event.type === 'damage' && event.target === 'player' && !reduceMotion && event.x != null) {
          const toward = Math.atan2(event.x - sim.player.x, event.z - sim.player.z) - sim.player.yaw;
          const amount = Math.min(1, .35 + (event.amount ?? 10) / 25);
          feel.kickRV += -Math.sin(toward) * .9 * amount;
          feel.kickPV += -Math.cos(toward) * .5 * amount;
        }
      }
    }
    // The view kick's springs (stiff, a touch under-damped).
    for (const [p, v] of VIEW_KICKS) {
      const step = Math.min(dt, .033);
      feel[v] += (-feel[p] * 220 - feel[v] * 26) * step;
      feel[p] = THREE.MathUtils.clamp(feel[p] + feel[v] * step, -.06, .06);
    }
    feel.rush = Math.max(0, feel.rush - dt * 4.2);
    feel.focus = Math.max(0, feel.focus - dt * 1.5);
    feel.bash = Math.max(0, feel.bash - dt / BASH_TIME);
    feel.throw = Math.max(0, feel.throw - dt / .5);
    feel.climb = Math.max(0, feel.climb - dt / feel.climbTime);
    feel.slide = sim.player.sliding ? Math.min(1, feel.slide + dt * 8) : Math.max(0, feel.slide - dt * 4);
    feel.crouch += ((sim.player.crouched ? 1 : 0) - feel.crouch) * Math.min(1, dt * 10);
    // The landing dip is a stiff spring back to eye height.
    const step = Math.min(dt, .05);
    feel.dipV += (-feel.dip * 110 - feel.dipV * 15) * step;
    feel.dip = reduceMotion ? 0 : THREE.MathUtils.clamp(feel.dip + feel.dipV * step, -.32, .1);
    if (this.post) {
      this.post.rush = feel.rush;
      this.post.focus = reduceMotion ? feel.focus * .4 : feel.focus;
    }
    return feel;
  }

  // 'auto': High (Low on a phone), and the governor may trade detail for speed (fadeDetail). A
  // quality chosen by hand is kept.
  setQuality(quality) {
    let next = qualityFor(quality, LOW_MEMORY);
    this.auto = quality === 'auto' && !LOW_MEMORY;
    // A card that the last visit found too slow for any of it begins this one on Low. Only this
    // one: Low draws straight to the screen, with shaders of its own, so it must not come mid-visit.
    this.tooSlow ??= !!readPicture(readSetting(pictureKey))?.low;
    if (this.auto && this.tooSlow) next = 'low';
    const automatic = this.auto && next === 'high';
    if (next === this.quality && automatic === this.automatic) return;
    const low = next === 'low';
    this.automatic = automatic;
    this.quality = next;
    const preset = this.preset = LOW_MEMORY && low ? phone : presets[next];
    this.planPicture();
    const shadow = this.weaponKey.shadow;
    if (!preset.shadow || shadow.mapSize.width !== preset.shadow) {
      shadow.map?.dispose();
      shadow.map = null;
      if (preset.shadow) shadow.mapSize.setScalar(preset.shadow);
    }
    if (this.post) this.screenSamples?.release();
    this.explosions.low = low;
    this.renderer.shadowMap.enabled = !low;
    setWoundDetail(!low);
    this.weaponKey.castShadow = !low;
    this.weaponKey.shadow.needsUpdate = !low;
    const { cells, cellPath, motes } = this.atmosphere;
    this.cellBudget = low ? 35 : Math.round(cellPath.length * preset.particles);
    cells.count = this.cellBudget;
    motes.geometry.setDrawRange(0, low ? 280 : Math.round(motes.geometry.attributes.position.count * preset.particles));
    this.lean = NaN;
    this.fadeDetail();
    this.resize(true);
  }

  // Moves the detail toward the governor's step (graphics-presets.mjs plans.automatic) over a
  // second and a half each, so that no frame shows a switch: `lean` runs from 0 (all of the
  // preset's detail) through 1 (Medium's pipeline) to 2 (no close-up tissue or contact shading,
  // and the dressing thinned as on Low). Nothing here needs a shader that is not already built.
  fadeDetail(dt = Infinity) {
    const step = this.automatic ? this.renderScale.step : 0;
    if (step === this.lean) return;
    this.lean = dt < Infinity ? this.lean + THREE.MathUtils.clamp(step - this.lean, -dt / 1.5, dt / 1.5) : step;
    const { lean, quality, preset, post } = this, low = quality === 'low', bare = Math.max(0, lean - 1);
    if (post) {
      post.setQuality(lean >= 1 ? 'medium' : quality);
      post.finery = 1 - Math.min(1, lean);
      post.contact = 1 - bare;
    }
    this.groundDetail.value = low ? 0 : 1 - bare;
    this.particleBudget = Math.round(MAX_PARTICLES * (lean >= 1 ? presets.medium : preset).particles);
    const pool = this.particlePool ??= [];
    while (this.particles.length > this.particleBudget) pool.push(this.particles.pop());
    // Thinned in small steps: each one is a walk over every patch.
    const share = Math.round((preset.detail + (presets.low.detail - preset.detail) * bare) * 20) / 20;
    if (share === this.decorShare && low === this.decorLow) return;
    this.decorShare = share;
    this.decorLow = low;
    for (const props of this.levelProps.values()) props.setQuality(!low, share);
  }

  // The canvas's pixels per CSS pixel at full scale.
  fullRatio(width, height) {
    const { pixels, dpr } = this.preset;
    return Math.min(window.devicePixelRatio || 1, dpr, Math.sqrt(pixels / (width * height)));
  }

  viewSize() {
    return [Math.max(1, this.canvas.clientWidth || window.innerWidth), Math.max(1, this.canvas.clientHeight || window.innerHeight)];
  }

  resize(force = false) {
    const [width, height] = this.viewSize();
    if (!force && width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    const top = this.fullRatio(width, height);
    // A phone's limits are pixels, whatever share of the screen they are once it is turned.
    if (this.preset === phone) this.renderScale.plan = plans.phone(top);
    const pixelRatio = top * (this.fixedScale ?? this.renderScale.scale);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    // How far the canvas is stretched to fill the screen: the finish pass sharpens to match.
    if (this.post) this.post.stretch = (window.devicePixelRatio || 1) / pixelRatio;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.weaponCamera.aspect = width / height;
    this.weaponCamera.updateProjectionMatrix();
  }

  // Tells the governor what it may do at this quality and, where the choice is its own, to begin
  // at what this device was last found to hold.
  planPicture() {
    const { automatic, preset } = this, [width, height] = this.viewSize();
    const own = automatic || preset === phone, top = this.fullRatio(width, height);
    const plan = preset === phone ? plans.phone(top) : automatic ? plans.automatic : plans.chosen;
    const picture = this.picture = own ? readPicture(readSetting(pictureKey)) : null;
    const share = pixels => Math.min(1, Math.sqrt(pixels / (width * height)) / top);
    const start = preset === phone ? PHONE_START : 1;
    if (picture?.trying) {
      // The page died while it was trying a larger canvas than it had ever carried: never again.
      picture.lid = Math.max(picture.proven ?? 0, width * height * (top * start) ** 2);
      delete picture.trying;
      writeSetting(pictureKey, JSON.stringify(picture));
    }
    this.renderScale.configure({ plan, start: picture ? share(picture.pixels) : start, step: picture?.step, lid: picture?.lid ? share(Math.max(picture.lid, picture.proven ?? 0)) : 1 });
  }

  // Saves what the device is holding. trying: a phone has just been given a larger canvas than
  // it is known to carry. Old ones close the page when memory runs out, without a word.
  keepPicture(trying = false) {
    if (!this.renderScale.enabled || !this.automatic && this.preset !== phone) return;
    const pixels = this.canvas.width * this.canvas.height, { proven = 0, lid, low } = this.picture ?? {};
    if (trying && pixels <= proven) return;
    this.picture = trying ? { ...this.picture, pixels: this.picture?.pixels ?? pixels, trying } : { pixels, step: this.renderScale.step, lid, low };
    if (this.preset === phone && !trying) this.picture.proven = Math.max(proven, pixels);
    writeSetting(pictureKey, JSON.stringify(this.picture));
  }

  project(x, y, z) {
    const ndc = this.tempPosition.set(x, y, z).project(this.camera);
    return { x: (ndc.x * .5 + .5) * this.width, y: (.5 - ndc.y * .5) * this.height,
      visible: Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1 && ndc.z > -1 && ndc.z < 1 };
  }

  updateAtmosphere(dt) {
    this.clock += dt;
    const { cells, cellPath, motes } = this.atmosphere;
    // Compact only visible instances. Keep the original colours indexed by path
    // so turning the camera never changes a cell's tint.
    this.cellFrustum.setFromProjectionMatrix(this.cellProjection.multiplyMatrices(
      this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    let visible = 0;
    for (let i = 0; cells.visible && i < this.cellBudget; i++) {
      const { x, y, z, radius, phase, spin } = cellPath[i];
      const angle = phase + this.clock * .47;
      this.tempPosition.set(x + Math.sin(angle) * .86, y + Math.sin(angle * .61) * .58, z + Math.cos(angle * .72) * .79);
      this.cellBounds.set(this.tempPosition, radius * 1.5);
      if (!this.cellFrustum.intersectsSphere(this.cellBounds)) continue;
      this.transform.rotation.set(phase + this.clock * spin, phase * 1.7, phase * .3 + this.clock * spin * .58);
      // A cell drifting into the lens shrinks away instead of filling the frame with a blurry blob.
      const near = THREE.MathUtils.smoothstep(this.tempPosition.distanceTo(this.camera.position), 1.2 + radius, 2.6 + radius * 2);
      const size = radius * near;
      // setInstance, without a scale array per cell per frame.
      this.transform.position.copy(this.tempPosition);
      this.transform.scale.set(size, size, size * (1 + Math.sin(phase) * .14));
      this.transform.updateMatrix();
      cells.instanceColor.copyAt(visible, this.cellColors, i);
      cells.setMatrixAt(visible++, this.transform.matrix);
    }
    cells.count = visible;
    if (visible) {
      cells.instanceMatrix.needsUpdate = true;
      cells.instanceColor.needsUpdate = true;
    }
    motes.position.x = Math.sin(this.clock * .15) * .43;
    motes.position.y = Math.sin(this.clock * .22) * .28;
  }

  updateTissue(sim, dt, reduceMotion) {
    this.infection.update(sim, dt, reduceMotion);
    this.infection.shed(sim.player, dt, this.random, (x, z) => this.burst(x, floorHeight(x, z) + .08, z, this.infection.healColor, 1, 2.4));
    for (let i = 0; i < sim.nodes.length; i++) {
      const node = sim.nodes[i];
      const view = this.tissueViews[i];
      const state = THREE.MathUtils.clamp(node.health / 100, 0, 1);
      const { organ, core, fiber, glowOrb, light, channel, wound } = view;
      view.root.visible = !sim.airway && (!sim.tutorial || i === 0);
      const healing = sim.repairing && sim.repairTarget === node;
      const residualDamage = Math.max(0, 100 - node.health - (healing ? sim.repairProgress * 10 : 0));
      const target = Math.min(1, Math.sqrt(residualDamage / 43));
      const open = THREE.MathUtils.damp(view.opening, target, healing ? 11 : 8, dt);
      view.opening = open < .004 && target === 0 ? 0 : open;
      wound.reshape(view.opening);
      channel.visible = view.opening > .004;
      this.palette.copy(INJURED).lerp(i === 0 ? HEALTHY : HEALTHY_FLANK, state);
      if (healing) this.palette.lerp(REPAIR_LIGHT, .42);
      light.color.copy(this.palette);
      light.intensity = 5.2 + state * 1.1 + (healing ? 2.2 : 0);
      glowOrb.material.color.copy(healing ? REPAIR_LIGHT : this.palette);
      glowOrb.material.opacity = healing ? .10 : node.underAttack ? .049 : .017;
      // The node's own tissue dies with it: its lobes darken toward the arena's rot, roots first.
      const dying = Math.round((1 - state) * 50) / 50;
      if (view.dying !== dying || view.dyingIn !== this.area) {
        view.dying = dying; view.dyingIn = this.area;
        view.healthy ??= [[core.material, .55], [view.membrane, .7], [fiber, .8], [view.shell, 1]].map(([material, most]) => [material, material.color.clone(), most]);
        for (const [material, color, most] of view.healthy) this.infection.deaden(material.color.copy(color), Math.min(1, dying * 1.35) * most * .85);
      }
      const beat = reduceMotion ? 0 : Math.max(0, Math.sin(this.clock * 3.7 + i * .73)) ** 3;
      organ.scale.set(1 + beat * .027, 1 + beat * .044, 1 + beat * .026);
      core.material.emissive.copy(this.palette);
      core.material.emissiveIntensity = .025 + beat * .015 + (healing ? .04 : 0);
      fiber.emissive.copy(this.palette);
      fiber.emissiveIntensity = .033 + beat * .022 + (healing ? .13 : 0);
      const ring = view.ring.uniforms;
      const critical = node.health <= NODE_CRITICAL;
      ring.ringFill.value = state;
      ring.ringColor.value.copy(critical ? NODE_RING_CRITICAL : NODE_RING[i] ?? NODE_RING[0]);
      if (healing) ring.ringColor.value.lerp(REPAIR_LIGHT, .35);
      const alarm = critical && !reduceMotion ? .55 + .45 * Math.sin(this.clock * 7.5) : 1;
      ring.ringStrength.value = alarm * (node.underAttack ? 1.25 : 1);
    }
  }

  updateJunctionField(sim, dt, reduceMotion) {
    const { gashes, supports, meshWire } = this.junctionField;
    const { gash, reinforcement } = sim;
    const sealing = gash && sim.repairTarget === gash;
    for (const branch of ['left', 'right']) {
      const site = gashes[branch];
      const torn = gash?.branch === branch;
      const remaining = torn ? gash.sealRemaining - (sealing ? sim.repairProgress * sim.repairAmount * .75 : 0) : 0;
      const target = torn ? Math.max(.10, remaining / gash.sealRequired) : 0;
      const open = THREE.MathUtils.damp(site.opening, target, torn && !sealing ? 13 : 10, dt);
      site.opening = !torn && open < .012 ? 0 : open;
      site.wound.reshape(site.opening);
      site.tear.visible = site.opening > 0;
      site.sheen.visible = site.tear.visible;
      if (site.sheen.visible) {
        site.sheen.material.color.setHex(sealing && torn ? 0x7af0ac : 0xff5d30);
        site.sheen.material.opacity = site.opening * (sealing && torn ? .16 : .11);
      }

      const { support, edge } = supports[branch];
      support.visible = reinforcement?.branch === branch;
      if (support.visible) {
        const strength = Math.min(1, reinforcement.remaining / 2.1);
        edge.material.opacity = .10 + strength * .24;
        meshWire.emissiveIntensity = .18 + strength * .72;
      }
    }
    this.leakTime -= dt;
    if (gash && !reduceMotion && this.leakTime <= 0) {
      const low = this.quality === 'low';
      this.leakTime = low ? .36 : .20;
      this.burst(gash.x, gash.y + .04, gash.z + .43, 0xe04b31, low ? 1 : 3, .85);
    }
  }

  // The species' scanned model. If one failed to download, a plain membrane sphere keeps the
  // pathogen visible and shootable.
  enemyTemplate(...args) {
    return enemyTemplateOf(this, ...args);
  }

  // The Shellback's armored front is a gameplay tell, so the scanned capsid wears
  // the procedural carapace on the side that blocks shots.
  dressGuardModel(...args) {
    return dressGuardModelOf(this, ...args);
  }

  updateEnemies(...args) {
    return updateEnemiesOf(this, ...args);
  }

  releaseEnemyView(...args) {
    return releaseEnemyViewOf(this, ...args);
  }

  poseEnemyAttack(...args) {
    return poseEnemyAttackOf(this, ...args);
  }

  updateTethers(...args) {
    return updateTethersOf(this, ...args);
  }

  updateProjectiles(...args) {
    return updateProjectilesOf(this, ...args);
  }

  // Antibody caches: a bright teal mote with a halo, bobbing where a suit can walk into it.
  updatePickups(pickups, reduceMotion) {
    this.pickupViews ??= Array.from({ length: 3 }, () => {
      const group = new THREE.Group();
      const core = sprite(this.glow, 0x2fe0b0, 1.3, .8);
      const halo = sprite(this.glow, 0x1c9f84, 4.6, .34);
      group.add(halo, core);
      group.visible = false;
      this.scene.add(group);
      return { group, core, halo };
    });
    this.pickupViews.forEach((view, index) => {
      const pickup = pickups[index];
      view.group.visible = !!pickup;
      if (!pickup) return;
      const bob = reduceMotion ? 0 : Math.sin(this.clock * 2.3 + index) * .22;
      // A cache about to drift away flickers.
      const fading = pickup.remaining < 8 && !reduceMotion ? .55 + .45 * Math.sin(this.clock * 11) : 1;
      view.group.position.set(pickup.x, floorHeight(pickup.x, pickup.z) + pickup.y + bob, pickup.z);
      view.core.material.opacity = .8 * fading;
      view.halo.material.opacity = (.3 + (reduceMotion ? 0 : Math.sin(this.clock * 3.1) * .08)) * fading;
    });
  }

  burst(x, y, z, color, count, spread) {
    this.palette.set(color);
    // Spent particles are reused, so steady fire leaves no garbage behind.
    const pool = this.particlePool ??= [];
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= (this.particleBudget ?? MAX_PARTICLES)) pool.push(this.particles.shift());
      const speed = (.25 + this.random() * .9) * spread;
      const angle = this.random() * TAU;
      const life = .14 + this.random() * .37;
      const particle = pool.pop() ?? {};
      particle.x = x; particle.y = y; particle.z = z;
      particle.vx = Math.cos(angle) * speed;
      particle.vy = (.25 + this.random() * .66) * speed;
      particle.vz = Math.sin(angle) * speed;
      particle.r = this.palette.r; particle.g = this.palette.g; particle.b = this.palette.b;
      particle.life = life; particle.remaining = life;
      // A few large soft droplets among many fine ones; all start bright enough to bloom.
      particle.size = this.random() < .18 ? 1.5 + this.random() * .9 : .45 + this.random() * .7;
      this.particles.push(particle);
    }
  }

  updateParticles(dt) {
    let count = 0;
    // Fluid drag: the spray bursts out fast and hangs before it falls.
    const drag = Math.exp(-dt * 3.2);
    const pool = this.particlePool ??= [];
    for (const particle of this.particles) {
      particle.remaining -= dt;
      if (particle.remaining <= 0) { pool.push(particle); continue; }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.z += particle.vz * dt;
      particle.vy -= 2.4 * dt;
      particle.vx *= drag; particle.vz *= drag;
      const index = count * 3;
      const fade = particle.remaining / particle.life;
      this.particleSizes[count] = particle.size * (.35 + .65 * fade);
      this.particlePositions[index] = particle.x;
      this.particlePositions[index + 1] = particle.y;
      this.particlePositions[index + 2] = particle.z;
      const glow = fade * (1 + fade * .45);
      this.particleColors[index] = particle.r * glow;
      this.particleColors[index + 1] = particle.g * glow;
      this.particleColors[index + 2] = particle.b * glow;
      this.particles[count++] = particle;
    }
    this.particles.length = count;
    const geometry = this.particleCloud.geometry;
    geometry.setDrawRange(0, count);
    this.particleCloud.visible = count > 0;
    if (!count) return;
    this.particleAttributes ??= [geometry.attributes.position, geometry.attributes.color, geometry.attributes.pSize];
    for (const attribute of this.particleAttributes) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  updateWeapon(...args) {
    return updateWeaponOf(this, ...args);
  }

  updateRepairTool(...args) {
    return updateRepairToolOf(this, ...args);
  }

  // The smoke that curls off a hot barrel between bursts (first person: there is a barrel to see).
  updateMuzzle(dt, reduceMotion) {
    if (reduceMotion || this.quality === 'low' || this.thirdPerson || !this.carbine.model.visible) return;
    this.muzzleHeat.update(dt, this.explosions, () => fromWeapon(this, this.carbine.muzzle, this.muzzlePoint), this.weaponPose.aim);
  }

  addShot(...args) {
    return addShotOf(this, ...args);
  }

  addTracer(...args) {
    return addTracerOf(this, ...args);
  }

  addTeammateShot(...args) {
    return addTeammateShotOf(this, ...args);
  }

  addTurretShot(...args) {
    return addTurretShotOf(this, ...args);
  }

  // What something small at height y comes down on at a point: the floor, the ground raised on it
  // (moving with it), or the low scenery it is over but not what it is passing under. Without y,
  // the ground alone.
  groundUnder(x, z, y = -Infinity) {
    const base = baseFloorHeight(x, z);
    return Math.max(groundLevel(x, z, this.groundClock), base + surfaceUnder(this.lowSolids ?? [], x, z, y - base));
  }

  // Where a hit came from: the turret or the blast it followed, the teammate who fired, or the suit
  // whose eyes these are. (A blast is reported at the middle of each body it reached.)
  firedFrom(event, blast, turret, playerId) {
    if (event.source === 'turret' && turret) return turret;
    const body = blast && this.enemyViews.get(event.id)?.enemy;
    if (body && Math.hypot(event.x - blast.x, event.y - blast.y, event.z - blast.z) < (blast.radius ?? 5) + 4
      && Math.hypot(event.x - body.x, event.y - body.y, event.z - body.z) < (body.radius ?? .8) * .4) return blast;
    const mate = event.playerId != null && event.playerId !== playerId ? this.drawnSuits?.find(suit => suit.id === event.playerId) : null;
    return mate ?? this.deaths.viewer ?? this.camera.position;
  }

  processEvents(events, dt, reduceMotion, flashStrength, playerId) {
    // A shot fired this frame shows its light, tracer and spray at their full strength once
    // before they start to fade.
    this.shotLight.intensity *= Math.exp(-dt * 28);
    if (events !== this.lastEvents) {
      this.lastEvents = events;
      // The last blast and the last turret shot: the hits that follow them came from there.
      let blast = null, turret = null;
      for (const event of events) {
        if (event.type === 'explosion') blast = event;
        if (event.type === 'turret' && event.stage === 'fire') turret = event;
        if (event.type === 'enemyAttack' && event.stage === 'impact' && event.target === 'player' &&
          (event.targetPlayerId == null || event.targetPlayerId === playerId)) this.splatVisor(event.enemyType);
        // The Mega Nano Bot: a salvo's missiles fly from its pods to their circles (they burst on
        // the explosion events that land with them); an EMP sparks off every companion it downs.
        if (event.type === 'levelBoss' && event.boss === 'nanobot') {
          if (event.ability === 'salvo') {
            event.rings?.forEach((ring, index) => {
              const side = index % 2 ? 1 : -1;
              const start = new THREE.Vector3(event.x + side * 2.6, event.y + .6, event.z);
              const end = new THREE.Vector3(ring.x, floorHeight(ring.x, ring.z) + .2, ring.z);
              this.explosions.launch(start, end, Math.max(.4, (event.travel ?? 1.5) - .15), reduceMotion, event.id);
            });
          }
          // Its shield broken (or the machine itself), the salvo it was guiding falls apart in the air.
          if (event.ability === 'shield-down' || event.stage === 'defeated') {
            for (const at of this.explosions.breakUp(event.id)) this.burst(at.x, at.y, at.z, 0x9ff6ff, reduceMotion ? 3 : 9, 2.2);
          }
          if (event.ability === 'emp') {
            for (const item of event.downed ?? []) this.burst(item.x, (item.y ?? 1) + 1, item.z, 0x7fe8ff, reduceMotion ? 6 : 24, 3.4);
          }
        }
        // The Rogue Macrophage: its pull smears the visor, and an engulf puts the suit inside it.
        if (event.type === 'levelBoss' && event.boss === 'macrophage' && (event.playerId ?? null) === (playerId ?? null)) {
          if (event.ability === 'pulling') this.splatVisor('macrophage', .45);
          if (event.ability === 'engulf') this.visor.engulf(new THREE.Color(0xe8dcf0), new THREE.Color(BOSS_GORE.macrophage));
        }
        // A suit's moves play on its body: the player's own (third person) or a teammate's.
        const move = event.type === 'melee' && event.stage === 'swing' ? 'bash' : event.type === 'throw' && event.stage === 'windup' ? 'throw' : event.type === 'dash' ? 'dash' : null;
        // A hit on a suit rocks its body away from where it came from (third person and teammates).
        if (event.type === 'damage' && event.target === 'player' && event.x != null) {
          const hit = { x: event.x, z: event.z, heavy: (event.amount ?? 0) >= 15 };
          if (event.playerId == null || event.playerId === playerId) this.selfView.act('self', 'hit', hit);
          else this.teammateView.act(event.playerId, 'hit', hit);
        }
        if (move) {
          const detail = move === 'dash' ? { side: event.side ?? 0, forward: event.forward ?? 0 } : null;
          if (event.playerId == null || event.playerId === playerId) this.selfView.act('self', move, detail);
          else this.teammateView.act(event.playerId, move, detail);
        }
        if (event.type === 'shot') {
          if (event.echo) { /* Drawn when it was fired (coop-client.mjs predicts your shots). */ }
          else if (event.playerId == null || event.playerId === playerId) this.addShot(event, flashStrength, reduceMotion);
          else this.addTeammateShot(event, reduceMotion);
        }
        if (event.type === 'explosion') {
          this.explosions.explode(event.x, event.y, event.z, event.radius, reduceMotion, event.kind);
          this.impacts.blast(new THREE.Vector3(event.x, event.y, event.z), event.radius);
          this.props?.react(event.x, event.y, event.z, event.radius ?? 5);
        }
        if (['stun', 'melee', 'throw', 'boost'].includes(event.type)) this.abilityFx.note(event, reduceMotion);
        if (event.type === 'turret' && event.stage === 'fire') this.addTurretShot(event, reduceMotion);
        if (event.type === 'turret' && (event.stage === 'deployed' || event.stage === 'redeployed') && !reduceMotion) {
          this.burst(event.x, floorHeight(event.x, event.z) + .11, event.z, 0xb78079, 15, 1.2);
        }
        // A shot turned by a boss's shield makes the shield flare where it would have struck.
        if (event.type === 'hit' && event.blocked === 'shield') this.shieldPing = 1;
        if (event.type === 'hit') {
          // A lethal hit has already handed the pathogen's model to its death animation.
          const view = this.enemyViews.get(event.id) ?? this.deaths.corpses.find(corpse => corpse.id === event.id)?.view;
          const at = skinPoint(view, event, this.camera.position, this.hitPoint ??= new THREE.Vector3());
          if (view) {
            view.hit = 1;
            // Knocked back along the shot, harder by heavier rounds; bosses barely move.
            const push = Math.min(.42, (event.damage ?? 20) / 150) / (view.enemy?.boss || view.enemy?.nest ? 6 : 1);
            const dx = at.x - this.camera.position.x, dz = at.z - this.camera.position.z, length = Math.hypot(dx, dz) || 1;
            (view.knock ??= new THREE.Vector3()).add(this.tempPosition.set(dx / length * push, push * .2, dz / length * push));
            // A Nanonaut flinches away from the shot instead of being shoved.
            if (view.rig) flinchNanonaut(view.rig, this.camera.position, view.model, (event.damage ?? 20) > 40 || event.crit);
          }
          // What is sealed or shielded throws chips and sparks; only what the shot really hurt is torn
          // open and bleeds (wounds.mjs).
          if (Number.isFinite(event.x)) {
            if (turnsShot(view, event)) this.burst(at.x, at.y, at.z, event.blocked ? 0xbfe4ff : 0xd8b98a, reduceMotion ? 3 : 7, 3);
            else {
              if (view) woundView(view, event, at, this.firedFrom(event, blast, turret, playerId), view.enemy ? deathRecipe(view.enemy).gore : null);
              this.impacts.enemyHit(view, at, this.camera.position, event.damage ?? 20, event.crit, reduceMotion);
            }
          }
        }
        if (event.type === 'levelBoss') {
          // Mission bosses: the body's response (boss-motion.mjs) and the world's (boss-fx.mjs).
          noteBossEvent(this.enemyViews.get(event.id), event);
          noteNanobotEvent(this.enemyViews.get(event.id), event);
          this.bossFx.note(event, reduceMotion);
          const ground = floorHeight(event.x, event.z) + .2;
          if (event.stage === 'tremor') this.burst(event.x, ground, event.z, 0xc9a07a, reduceMotion ? 3 : 10, 2.6);
          if (event.stage === 'arrive' && event.boss === 'nanobot') this.burst(event.x, Math.min(event.y, 18), event.z, 0xffb38a, reduceMotion ? 20 : 70, 6);
          if (event.stage === 'ability') this.burst(event.x, event.y, event.z, 0xffd9a0, reduceMotion ? 8 : 26, 4);
          // A defeated boss's convulsions and final blast play out in death-fx.mjs.
        }
        if (event.type === 'nest' && event.stage === 'hatch') this.burst(event.x, event.y + .6, event.z, 0xe07a5a, 14, 2.4);
        if (event.type === 'cache' && event.stage === 'collect') this.burst(event.x, event.y, event.z, 0x8dffd9, 46, 3.6);
        // Pathogens that die out of view (no model was ever posed) still leave a spray.
        if (event.type === 'kill' && !this.deaths.dying(event.id)) this.burst(event.x, event.y, event.z, SPECIES_COLORS[event.enemyType] || 0xff9c60, 40, 4.9);
        if (event.type === 'repair') {
          this.burst(event.x, event.y + .15, event.z, 0x83ffca, event.complete ? 62 : 38, event.complete ? 4.8 : 3.6);
        }
        if (event.type === 'gash' && event.stage === 'open') this.burst(event.x, event.y + .12, event.z + .33, 0xff7555, 22, 2.6);
        // A hit on your own suit jolts the camera.
        if (event.type === 'damage' && event.target === 'player' && (event.playerId == null || event.playerId === playerId) && !reduceMotion) {
          this.explosions.shake = Math.min(1, this.explosions.shake + .22);
        }
        if (event.type === 'damage' && event.target === 'tissue') {
          const attacker = this.enemyViews.get(event.id);
          if (attacker) attacker.strike = STRIKE_TIME;
          const anchor = event.branch && this.area === 'junction' && event.anchor === 'gash'
            ? JUNCTION_GASH_SITES[event.branch] : this.nodes.find(node => node.id === event.nodeId) ?? OBJECTIVE;
          this.burst(THREE.MathUtils.lerp(anchor.x, event.x, .58), anchor.y + .03,
            THREE.MathUtils.lerp(anchor.z, event.z, .58), 0xf37337, 14, 2.4);
        }
        // A Nanonaut's round: a tracer from its muzzle, sparks where a miss strikes, and a flash.
        if (event.type === 'enemyAttack' && event.behavior === 'rifle' && event.stage === 'release' && event.to) {
          const view = this.enemyViews.get(event.id);
          const start = view?.rig ? fireNanonaut(view.rig, reduceMotion, this.tempPosition) : this.tempPosition.set(event.x, event.y, event.z);
          const end = new THREE.Vector3(event.to.x, event.to.y, event.to.z);
          this.addTracer(start.clone(), end, this.enemyShotMaterial, .09, .036, 8);
          if (!event.hit) this.impacts?.shotMiss(start.clone(), end, 'carbine', reduceMotion);
        }
        if (event.type === 'enemyAttack' && event.enemyType === 'spore') {
          if (event.stage === 'release') this.burst(event.x, event.y, event.z, 0xd279b1, 8, .9);
          if (event.stage === 'impact') this.burst(event.x, event.y, event.z, 0xe39bc8, 12, 1.7);
        }
        if (event.type === 'valve' && event.stage === 'blocked') {
          this.burst(event.x, event.y, event.z + .16, 0xdb806d, 7, 1.7);
        }
        if (event.type === 'guard' && event.stage === 'block') {
          const guard = this.enemyViews.get(event.id);
          if (guard) blockShot(guard, event, this.firedFrom(event, blast, turret, playerId));
          // Deflected rounds spark off the shell; kept small so sustained fire doesn't bleach it.
          this.burst(event.x, event.y, event.z, 0xc9a978, 4, 2.4);
        }
        if (event.type === 'boss') {
          this.megaVirus?.note(event);
          if (event.stage === 'block') this.burst(event.x, event.y, event.z, 0xe6dbbd, 7, 1.7);
          if (event.stage === 'hit') this.burst(event.x, event.y, event.z, 0xf8ad58, 11, 2.5);
          if (event.stage === 'spawn') this.burst(event.x, event.y, event.z, 0xc576ba, 24, 3.7);
          if (event.stage === 'defeated') this.burst(event.x, event.y, event.z, 0xfa9686, reduceMotion ? 18 : 85, 7.2);
        }
      }
    }
    this.tracers.update(dt, this.camera);
    this.sprays.update(dt, this.camera);
  }

  // `draw: false` updates every object for this frame without drawing it, so preparation can
  // compile the frame's shaders asynchronously (compileAsync) before the first draw links them.
  render(sim, dt, input, reduceMotion, resizeViewport = true, draw = true) {
    const now = performance.now();
    const rescaled = resizeViewport && this.renderScale.sample((now - this.lastRender) / 1000, !sim.boss && !sim.enemies.some(enemy => enemy.health > 0));
    this.lastRender = now;
    if (resizeViewport) {
      this.resize(rescaled);
      if (rescaled && this.preset === phone) this.keepPicture(true);
      this.fadeDetail(dt);
    }
    const { player } = sim;
    const feel = this.applyFeel(sim, dt, reduceMotion);
    // A downed co-op player watches a teammate from over their shoulder (spectate.mjs), with the
    // whole first-person layer (weapon, hands, visor) put away; the weapon view sets its own
    // models' visibility every frame, so the layer's scene is what is hidden.
    const watched = this.spectate ? sim.players?.find(mate => mate.id === this.spectate) : null;
    // Third person (Settings > Camera view): the suit is drawn and the camera rides its shoulder.
    this.thirdPerson = this.cameraView === 'third' && !watched && !this.outro;
    // weaponHidden: a review page (tools/performance) asks for the effects without the weapon.
    this.weaponScene.visible = !watched && !this.thirdPerson && !this.weaponHidden && !this.outro;
    if (this.outro) {
      this.spectateView = null;
      this.updateOutroCamera(sim, dt, reduceMotion);
    } else if (watched) {
      const pose = spectatePose(watched, floorHeight(watched.x, watched.z));
      const view = this.spectateView;
      if (!view || view.id !== watched.id && Math.hypot(view.x - pose.x, view.z - pose.z) > 30) this.spectateView = { id: watched.id, ...pose };
      else {
        const rate = reduceMotion ? 30 : 9, { damp } = THREE.MathUtils;
        for (const axis of ['x', 'y', 'z', 'pitch']) view[axis] = damp(view[axis], pose[axis], rate, dt);
        const turn = Math.atan2(Math.sin(pose.yaw - view.yaw), Math.cos(pose.yaw - view.yaw));
        view.yaw += turn * (1 - Math.exp(-rate * dt));
        view.id = watched.id;
      }
      this.camera.position.set(this.spectateView.x, this.spectateView.y, this.spectateView.z);
      this.camera.rotation.set(this.spectateView.pitch, this.spectateView.yaw, 0);
    } else if (this.thirdPerson) {
      this.spectateView = null;
      this.updateThirdPersonCamera(sim, input, dt, feel, reduceMotion);
    } else {
      this.spectateView = null;
      this.camera.position.set(player.x, player.y + feel.dip, player.z);
      // A sideways dash leans the view into it.
      // Climbing a ledge, the view dips toward the hands on the lip and rolls with the pull, easing
      // back level as the suit tops out.
      const climb = reduceMotion || feel.climb <= 0 ? 0 : Math.sin(Math.min(1, (1 - feel.climb) * 1.1) * Math.PI);
      this.camera.rotation.set(player.pitch + feel.kickP - climb * .11, player.yaw + feel.kickY,
        (reduceMotion ? 0 : -feel.side * .085 * Math.sin(Math.min(1, feel.rush) * Math.PI * .5)) + feel.kickR + climb * .05
        // A slide tilts the view a little into it.
        + (reduceMotion ? 0 : feel.slide * .06));
    }
    this.updateSelfView(sim, input, dt, reduceMotion);
    const aiming = input.aim && !sim.reloading && !sim.repairing;
    // Play is sharp from the suit's feet to the far side. Only the closing shot after a lost mission
    // is seen through a lens: the chamber softens behind what failed as the camera settles on it.
    if (this.post) this.post.lens = this.outro ? THREE.MathUtils.smoothstep(this.outro.t, .5, 2.2) : 0;
    // Each weapon and optic zooms by its own amount; the Lancet scope zooms furthest.
    // Aim zoom keeps each optic's magnification relative to the chosen field of view.
    const baseFov = this.fieldOfView ?? 80;
    // A dash punches the field of view out and lets it settle back.
    const dashFov = reduceMotion ? 0 : 11 * feel.rush * Math.max(.35, feel.forward + .6);
    // Sprinting forward widens the view a little, easing back when the suit stops.
    const sprinting = input.sprint && !aiming && !input.fire && (input.moveZ ?? 0) > .3 && !player.mantling;
    this.sprintFov = THREE.MathUtils.damp(this.sprintFov ?? 0, sprinting ? 1 : 0, sprinting ? 5 : 8, dt);
    const sprintFov = reduceMotion ? 0 : 7 * this.sprintFov;
    const targetFov = (aiming ? (sim.weapon.zoom ?? 48) * baseFov / 61 : baseFov + sprintFov) + dashFov;
    if (Math.abs(targetFov - this.camera.fov) > .04) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * (feel.rush > .5 ? 30 : 12)));
      this.camera.updateProjectionMatrix();
    }
    this.surfaceTime.value = reduceMotion ? 0 : this.clock;
    SHELL_TIME.value = this.surfaceTime.value;
    setVesselBeat(reduceMotion ? 0 : this.clock);
    this.groundClock = sim.clock ?? 0;
    this.explosions.update(dt, this.camera, !reduceMotion);
    this.camera.updateMatrixWorld();
    this.headlamp.position.copy(this.headlampOffset).applyMatrix4(this.camera.matrixWorld);
    this.headlamp.target.position.copy(this.headlampAim.set(0, -.08, -10)).applyMatrix4(this.camera.matrixWorld);
    this.headlamp.target.updateMatrixWorld();
    this.headlamp.intensity = HEADLAMP[this.area] ?? HEADLAMP.artery;
    this.updateAtmosphere(dt);
    this.organEnvironment?.update(sim.organ, this.clock, reduceMotion, sim.gastric, this.camera);
    this.organEnvironment?.updateAirways?.(sim, this.clock, dt, reduceMotion);
    this.organEnvironment?.updateGastric?.(sim, this.clock, dt, reduceMotion);
    this.megaVirus?.update(sim.boss, this.clock, dt, reduceMotion);
    this.props?.update(sim, this.clock, dt, reduceMotion);
    this.updateVisor(sim, dt, reduceMotion);
    if (sim.valve) this.heart.update(sim.valve, dt, reduceMotion, this.quality === 'low');
    this.updateTissue(sim, dt, reduceMotion);
    this.updateDyingNode(dt, reduceMotion);
    if (this.area === 'junction') this.updateJunctionField(sim, dt, reduceMotion);
    this.deaths.note(sim.events, player);
    // The suits on screen, which bodies are drawn clear of (pathogen-views.mjs keepArmsLength).
    const suits = this.drawnSuits ??= [];
    suits.length = 0;
    if (this.thirdPerson) suits.push(player);
    for (const mate of sim.players ?? []) if (mate.id !== player.id && mate.health > 0) suits.push(mate);
    this.updateEnemies(sim.enemies, dt, reduceMotion);
    for (const { skin, enemy } of this.enemyViews.values()) if (enemy) rimOnRot(skin?.material, this.infection.rottenAt(enemy.x, enemy.z));
    this.deaths.update(dt, reduceMotion);
    this.frameDelta = dt;
    this.impacts.update(dt);
    this.updateProjectiles(sim.projectiles ?? [], reduceMotion);
    this.updatePickups(sim.pickups ?? [], reduceMotion);
    this.teammateView.update(sim.players, player.id, floorHeight, dt, reduceMotion);
    // Every placed turret (one per suit that brought one). turret.y is the raised ground it
    // stands on; the floor's own undulation goes on top.
    const turrets = sim.turrets ?? (sim.turret ? [sim.turret] : []);
    this.turretViews.forEach((view, index) => {
      const turret = turrets[index] ?? null;
      view.ownerId = turret?.ownerId ?? null;
      view.update(turret, turret ? baseFloorHeight(turret.x, turret.z) : 0, dt, reduceMotion);
    });
    // Every medic drone in the squad, with its mending beam.
    const drones = sim.drones ?? (sim.drone ? [sim.drone] : []);
    (this.droneViews ?? []).forEach((view, index) => {
      const drone = drones[index] ?? null;
      view.update(drone, drone ? baseFloorHeight(drone.x, drone.z) : 0, dt, reduceMotion);
    });
    this.abilityFx.update(sim, this.camera, dt, reduceMotion, this.enemyViews);
    this.bossFx.update(sim, dt, reduceMotion);
    this.terrainView?.userData.update?.(sim.clock ?? 0);
    const { weaponLoadout, tutorial } = sim;
    // Switching weapons, the one in hand is put away first (weapon-view.mjs lowers it out of view);
    // the new one is taken out once that is done (SWAP_AT of the switch time) and rises into place.
    const puttingAway = sim.switching > 0 && (sim.switchProgress ?? 1) < SWAP_AT && this.weaponSource;
    if (!puttingAway && (weaponLoadout !== this.weaponSource || tutorial !== this.weaponTutorial)) {
      this.setWeaponLoadout(tutorial ? {
        ...DEFAULT_WEAPON_LOADOUT, finish: weaponLoadout.finish, accent: weaponLoadout.accent,
      } : weaponLoadout);
      this.weaponSource = weaponLoadout;
      this.weaponTutorial = tutorial;
      this.repairTool.setBuild(tutorial ? null : weaponLoadout.arsenal?.sealer);
    }
    this.updateWeapon(sim, dt, input, aiming, reduceMotion);
    this.throwArm?.update(this.feel, reduceMotion);
    this.processEvents(sim.events, dt, reduceMotion, sim.weapon.muzzleFlash, player.id);
    this.updateParticles(dt);
    this.updateMuzzle(dt, reduceMotion);
    this.casings.update(dt);
    this.abilityFx.crackle(sim, this.camera, dt, reduceMotion, this.enemyViews);
    this.explosions.draw(this.camera);
    // The light stand-ins move first (they read world positions themselves), so this one pass
    // leaves every shown object's matrix current and the draw below need not walk the scene
    // again. Hidden branches are skipped until they are shown (shown-matrices.mjs).
    this.syncLights();
    updateShownMatrices(this.scene, false, isDecorPatch);
    cullDecor(this.camera, this.scene.fog, this.canvas.height);
    if (draw) this.drawFrame(reduceMotion, true);
    if (draw && resizeViewport) this.watchCard(this.drawStart);
    return this.weaponPose.aim > .94;
  }

  // Real reflections: once an arena is dressed, a cube camera in the middle of the chamber
  // photographs it, and that capture (prefiltered for rough surfaces) replaces the generic studio
  // softboxes as the arena's environment. Wet tissue then mirrors its own glowing vessels, pools
  // and walls, and the ambient bounce takes on the chamber's own colour. Captured once per arena.
  captureEnvironment() {
    allAtOnce(this.captureReflections());
  }

  // One side of the cube at a time, for the loading screen's rehearsal.
  * captureReflections() {
    if (this.environmentArea === this.area || LOW_MEMORY || !this.textureSettled) return;
    this.environmentArea = this.area;
    let environment = this.capturedEnvironments.get(this.area);
    if (!environment) {
      this.environmentCube ??= new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
      this.environmentCamera ??= new THREE.CubeCamera(.3, 220, this.environmentCube);
      this.environmentCamera.position.set(0, 4.5, 0);
      // Motes and bubbles are left out: a point sprite is sized in pixels for the screen, so on the
      // cube's small faces each would be a blob metres wide, and everything wet would mirror
      // pale blue light that is nowhere in the arena.
      const hidden = [this.selfView.root].filter(object => object.visible);
      this.scene.traverse(object => { if (object.isPoints && object.visible) hidden.push(object); });
      // The headlamp goes dark rather than hidden: removing a light changes every material's
      // light count, which would compile a second set of programs just for this capture.
      for (const object of hidden) object.visible = false;
      const headlamp = this.headlamp.intensity;
      this.headlamp.intensity = 0;
      const target = this.renderer.getRenderTarget();
      try {
        yield* cubeSteps(this.environmentCamera, this.renderer, this.scene);
      } finally {
        this.renderer.setRenderTarget(target);
        for (const object of hidden) object.visible = true;
        this.headlamp.intensity = headlamp;
      }
      environment = this.pmrem.fromCubemap(this.environmentCube.texture).texture;
      this.capturedEnvironments.set(this.area, environment);
    }
    this.scene.environment = environment;
    this.scene.environmentIntensity = ENVIRONMENT_LIGHT;
  }

  // `fresh`: the scene's matrices were brought up to date this frame, so the renderer can skip
  // its own pass over them (thousands of objects).
  // drawTime: milliseconds this took on the main thread, for the performance overlay.
  drawFrame(reduceMotion = false, fresh = false) {
    const start = this.drawStart = performance.now();
    this.captureEnvironment();
    this.scene.matrixWorldAutoUpdate = !fresh;
    try {
      this.renderScene(reduceMotion);
    } finally {
      this.scene.matrixWorldAutoUpdate = true;
      this.drawTime = performance.now() - start;
    }
  }

  renderScene(reduceMotion) {
    if (this.post && this.quality !== 'low') {
      this.post.render(this.scene, this.camera, this.weaponScene, this.weaponCamera, this.clock, reduceMotion);
      return;
    }
    // A phone too weak for smoothed edges goes without: the last step of its plan, or a small fixed scale.
    const smooth = this.preset !== phone || (this.fixedScale == null ? this.renderScale.step === 0 : this.fixedScale > .6);
    if (this.screenSamples && smooth) this.screenSamples.draw(this.drawDirect ??= () => this.renderDirect());
    else {
      this.screenSamples?.release();
      this.renderDirect();
    }
  }

  // A few times a second, asks whether the card was done with a frame well before the next was
  // due, without waiting for it: a fence at the end of the frame, looked at from short timers. It
  // tells the governor whether fewer pixels could help at all.
  watchCard(start) {
    const gl = this.renderer.getContext();
    if (!this.renderScale.enabled || this.watching || ++this.unwatched < (this.renderScale.busy == null ? 3 : 8) || !gl.fenceSync) return;
    const sent = performance.now(), fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) return;
    gl.flush();
    this.unwatched = 0;
    this.watching = true;
    let atWork = 0;
    const look = () => {
      const state = gl.clientWaitSync(fence, 0, 0), now = performance.now();
      if (state === gl.TIMEOUT_EXPIRED && (atWork = now - start) < 150) {
        setTimeout(look, 1);
        return;
      }
      gl.deleteSync(fence);
      this.watching = false;
      // A first look that came late, because the thread was held up, says nothing.
      if (state !== gl.WAIT_FAILED && !gl.isContextLost() && (atWork || now - sent < 5)) this.renderScale.probe(atWork / 1000);
    };
    setTimeout(look, 0);
  }

  // Times the arena on the graphics card and chooses the resolution, and on Automatic the detail,
  // that a fight in it should run at, so that nothing has to change in the first minute. Preparation
  // calls it once, at display size with the arena's first frame drawn, while the loading screen
  // still covers the canvas. Skipping it is safe: the governor then finds out in play.
  async measureSpeed() {
    const { renderScale, renderer } = this, gl = renderer.getContext();
    if (!renderScale.enabled || document.hidden || !gl.fenceSync) return;
    // Behind a briefing the canvas may be small: that time would say nothing about the arena.
    const [width, height] = this.viewSize();
    if (this.canvas.width < width * this.fullRatio(width, height) * renderScale.scale - 2) return;
    try {
      const frame = () => new Promise(resolve => { requestAnimationFrame(resolve); setTimeout(resolve, 500, 0); });
      // A battery saver may have come on since; anything else about the screen stays.
      if (!(renderScale.screen > 58)) {
        const gaps = [];
        for (let last = await frame(), now; last && gaps.length < 9; last = now) {
          now = await frame();
          if (!now || now - last > 250) break; // Too busy to tell.
          gaps.push(now - last);
        }
        renderScale.setScreen(screenRate(gaps));
      }
      const { port1, port2 } = new MessageChannel(), next = () => new Promise(resolve => { port1.onmessage = resolve; port2.postMessage(0); });
      const giveUp = performance.now() + 2500, room = 1000 / 60 * .75;
      let least, most;
      for (let tries = 0; tries < 4 && performance.now() < giveUp; tries++) {
        // An idle card clocks down and takes a while to wake, so it is only called slow after half
        // a second of trying, and by its best frame. One that needs a second for it is slow.
        least = most = Infinity;
        const { atBest } = renderScale;
        for (let begun = performance.now(), frames = 0; performance.now() - begun < (least <= room ? 200 : 500);) {
          const start = performance.now();
          this.drawFrame(false, true);
          const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          const sent = performance.now();
          while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED && performance.now() - start < 1000) await next();
          gl.deleteSync(fence);
          if (gl.isContextLost()) return;
          const total = performance.now() - start, after = performance.now() - sent;
          // Done as soon as it was told: the processor was the slower of the two.
          least = Math.min(least, after < total * .15 ? after : (total + after) / 2);
          most = Math.min(most, total);
          if (++frames >= 8 || atBest && least <= room || total >= 1000) break;
        }
        if (!renderScale.fit(least, most, tries === 0)) break;
        this.fadeDetail();
        this.resize(true);
        this.drawFrame(false, true);
      }
      port1.close();
      this.keepPicture();
      if (this.auto) this.judgeCard(least, most);
    } catch (error) {
      console.warn('The graphics card could not be timed', error);
    }
  }

  // Automatic, after the arena was timed: whether the next visit should begin on Low, because the
  // leanest plan leaves an empty arena at twice what it may take, or can leave it, because Low
  // takes a small part of it.
  judgeCard(least, most) {
    const { renderScale } = this, room = 1000 / 60 * .75;
    const low = this.quality === 'low' ? !(least < room * .3 && most < room) : renderScale.step === renderScale.plan.length - 1 && renderScale.scale <= renderScale.floor && least > room * 2;
    const picture = readPicture(readSetting(pictureKey));
    if (!!picture?.low === low) return;
    this.picture = { pixels: this.canvas.width * this.canvas.height, step: 0, ...picture, low };
    writeSetting(pictureKey, JSON.stringify(this.picture));
  }

  // Low quality (and every quality on a phone): straight to the screen, with no post-processing.
  renderDirect() {
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
    if (!this.weaponScene.visible) return;
    // Give the close-up model its own depth buffer without clearing the artery.
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    this.renderer.render(this.weaponScene, this.weaponCamera);
    this.renderer.autoClear = true;
  }
}
