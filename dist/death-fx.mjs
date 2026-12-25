// How pathogens die. When the simulation reports a kill, the pathogen's pooled model is not
// hidden at once: it plays a death of its own species (a capsid that swells and ruptures, a
// sporangium that puffs apart, a bacterium that drops, convulses and melts into the floor, a
// drone that sparks, tumbles and blows apart, a nest that bursts sac by sac, a boss that
// convulses through a chain of ruptures before it explodes) and leaves gore, debris and a
// fading puddle behind. Every resource here is pooled; a saturated pool only drops decoration.
import * as THREE from './vendor/three.module.js';
import { baseFloorHeight, floorHeight } from './arena-scene.mjs';
import { FLOOR_GLSL } from './ground-ring.mjs';
import { BOSS_FLOATS } from './level-bosses.mjs';
import { CLENCH_LIMIT } from './boss-motion.mjs';
import { setClench } from './enemy-models.mjs';
import { bodyGlow, keepArmsLength } from './pathogen-views.mjs';
import { dieNanonaut } from './nanonaut-view.mjs';
import { fleshTextures, splatTextures, lumpGeometry, fragmentGeometry, skinOf, wearSkin, mapPatch } from './death-debris.mjs';
import { leavesCover } from './post-fx.mjs';

const TAU = Math.PI * 2;
const Y_AXIS = new THREE.Vector3(0, 1, 0), Z_AXIS = new THREE.Vector3(0, 0, 1);
const TMP = new THREE.Vector3();
const ROLL = new THREE.Quaternion();

function findMesh(object) {
  let mesh = null;
  object?.traverse(part => { mesh ??= part.isMesh ? part : null; });
  return mesh;
}
const GRAVITY = 17;
const CHUNKS = 120;
// Torn pieces of the pathogen's own body wall (death-debris.mjs).
const FRAGMENTS = 72;
const SPLATS = 32;
const CORPSE_LIMIT = 48;
// Kills are remembered briefly so an online client whose snapshot drops the pathogen a frame
// after the event still plays the death.
const KILL_MEMORY = 1.5;

// Each species' death: how its body comes apart and the colours it leaves.
export const DEATHS = Object.freeze({
  virus: { style: 'rupture', flash: 0xff9a6a, gore: 0xc8432c, chunk: 'blob', chunks: 8, swell: .34, time: .13, splat: 1.2 },
  phage: { style: 'rupture', flash: 0xd2b4ff, gore: 0x8a64d8, chunk: 'rod', chunks: 10, swell: .2, time: .11, splat: .8 },
  latcher: { style: 'rupture', flash: 0xd8ffb0, gore: 0x7fae3a, chunk: 'rod', chunks: 10, swell: .24, time: .12, splat: 1 },
  splitter: { style: 'rupture', flash: 0xf0a8ff, gore: 0x9b3fb4, chunk: 'blob', chunks: 6, swell: .26, time: .1, splat: 1 },
  blister: { style: 'rupture', flash: 0xffa080, gore: 0xd8362a, chunk: 'blob', chunks: 13, swell: .45, time: .16, splat: 2.1, splash: true },
  flagellate: { style: 'rupture', flash: 0xcfa8ff, gore: 0x7a3fd0, chunk: 'rod', chunks: 8, swell: .22, time: .3, splat: 1, spin: true },
  rogue: { style: 'rupture', flash: 0xff8a70, gore: 0xb3261e, chunk: 'blob', chunks: 12, swell: .3, time: .26, splat: 1.8, blebs: true },
  spore: { style: 'puff', flash: 0xffb0f4, gore: 0xd681b9, time: .32, splat: .7 },
  bacillus: { style: 'melt', flash: 0xffe0a0, gore: 0xc9a040, splat: 1.6, pose: 'lie' },
  filovirus: { style: 'melt', flash: 0xff8a70, gore: 0xb83a2a, splat: 1.5, pose: 'curl' },
  amoeba: { style: 'melt', flash: 0xd4d0ff, gore: 0x7f78d8, splat: 2.4, pose: 'slump' },
  guard: { style: 'melt', flash: 0x9ffff4, gore: 0x3a9c94, splat: 1.4, pose: 'lie', shell: 0x9ec9c0 },
  'rogue-bot': { style: 'crash', flash: 0xffc070, gore: 0x1a1414, splat: 2.2 },
  // The Crawler's legs curl in under it like a dead spider's as it shorts out on the floor.
  crawler: { style: 'crash', flash: 0xffb060, gore: 0x1a1414, splat: 1.6, curl: true },
  // The Nanonaut falls the way the killing shot pushed it (motion capture), its suit vents and bleeds,
  // and it lies there a while before the host's tissue takes it.
  nanonaut: { style: 'human', flash: 0xffc08a, gore: 0x5a0d0c, splat: 1.1, time: 9, lie: 6,
    // Seconds into a captured fall at which the body gives way: until then its actor is on his feet,
    // and a soldier shot dead stood with his arms out for as long.
    from: { MDeathBack: 1.35, MDeathBlown: .75 } },
  colony: { style: 'collapse', flash: 0xd8ff9a, gore: 0x7a9a3a, splat: 1.5, time: 1.5 },
  nest: { style: 'collapse', flash: 0xffd080, gore: 0xb0482a, splat: 1.5, time: 1.4 },
  segment: { style: 'rupture', flash: 0xfff0c0, gore: 0xc8a860, chunk: 'blob', chunks: 9, swell: .2, time: .12, splat: 1.2 },
  engulf: { style: 'engulf', flash: 0xc8a8ff, gore: 0x8060c0, time: .42 },
});

// Level bosses take the long death; each bleeds its own colour.
export const BOSS_GORE = Object.freeze({
  thrombus: 0xa8221c, leech: 0xc0902e, bloom: 0x4ac0a0, drill: 0xc8542e,
  tapeworm: 0xe0c890, colossus: 0x98a838, macrophage: 0x9070d8, screamer: 0x6a98e0,
  nanobot: 0x2a2e34,
});
export const BOSS_DEATH_TIME = 2;
// The Mega Nano Bot's end, in seconds: its brain overloads, the dome cracks, the thrusters cut
// out, it crashes into the cortex and burns, then its reactor goes. It ends inside the mission's
// outro (simulation WAVE_OUTRO_TIME), so the victory comes after the blast.
export const NANOBOT_DEATH = Object.freeze({ overload: .8, crack: 1.15, cutout: 1.55, burn: 3.6 });
const NANOBOT_RECIPE = Object.freeze({ style: 'nanobot', flash: 0x9fe8ff, gore: 0x1c1e22, time: NANOBOT_DEATH.burn, splat: 3 });

export function deathRecipe(enemy) {
  if (enemy.boss === 'nanobot') return NANOBOT_RECIPE;
  if (enemy.boss) return { style: 'boss', flash: 0xffd2a0, gore: BOSS_GORE[enemy.boss] ?? 0xb03a2a, time: BOSS_DEATH_TIME, splat: 3 };
  if (enemy.segmentOf) return DEATHS.segment;
  if (enemy.nest) return DEATHS.nest;
  return DEATHS[enemy.type] ?? DEATHS.virus;
}

// The shapes a chunk comes in, as DeathFX.chunkMeshes orders them.
const SHAPES = ['blob', 'shard', 'rod'], ROD = 2;

// `count` copies of a geometry in one draw, each with a colour and one more attribute of its own.
function instances(scene, geometry, material, count, name, width) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(count * width), width));
  for (const attribute of [mesh.instanceMatrix, mesh.instanceColor, geometry.attributes[name]]) attribute.setUsage(THREE.DynamicDrawUsage);
  mesh.userData.attributes = [mesh.instanceMatrix, mesh.instanceColor, geometry.attributes[name]];
  mesh.frustumCulled = mesh.visible = false;
  mesh.count = 0;
  scene.add(mesh);
  return mesh;
}

// Draws an instanced mesh's first `count` copies, sending only those to the GPU.
function show(mesh) {
  mesh.visible = mesh.count > 0;
  if (!mesh.count) return;
  for (const attribute of mesh.userData.attributes) {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, mesh.count * attribute.itemSize);
    attribute.needsUpdate = true;
  }
}

function chunkMaterial({ map, normalMap }) {
  const material = new THREE.MeshStandardMaterial({ map, normalMap });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 finish;\nvarying vec4 vFinish;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = finish;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vFinish;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.26, .38, vFinish.a);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = .75 * vFinish.a;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vFinish.rgb;');
  };
  material.customProgramCacheKey = () => 'debris';
  return material;
}

function puddleMaterial({ map, normalMap }) {
  const material = new THREE.MeshStandardMaterial({
    map, normalMap, normalScale: new THREE.Vector2(1.4, 1.4), transparent: true, depthWrite: false, roughness: .1, metalness: .08,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  leavesCover(material);
  material.onBeforeCompile = shader => {
    // A puddle lies in the floor's own dips and over its rises: flat, a boss's was cut to a
    // polygon by them.
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float soak;\nvarying float vSoak;\n' + FLOOR_GLSL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSoak = soak;')
      .replace('#include <project_vertex>', `
        vec4 mvPosition = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
          mvPosition.y += layFloor(mvPosition.xz) - layFloor(instanceMatrix[3].xz);
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSoak;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vSoak;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vColor * .1;');
  };
  material.customProgramCacheKey = () => 'puddles';
  return material;
}

export class DeathFX {
  constructor(world) {
    this.world = world;
    this.scene = world.scene;
    this.killed = new Map();
    this.corpses = [];
    this.chunks = [];
    this.splats = [];
    this.clock = 0;
    this.lastEvents = null;
    this.push = new THREE.Vector3();
    this.color = new THREE.Color();
    this.white = new THREE.Color(0xffffff);
    this.black = new THREE.Color(0);
    this.restQuat = new THREE.Quaternion();
    this.restEuler = new THREE.Euler();
    // Wet tissue with veins and mottling, tinted per chunk; machine scrap wears it as grime.
    const flesh = fleshTextures();
    // Lumps, shards and rods: one draw per shape however many fly. `finish` is what each chunk
    // glows with, and whether it is metal.
    const lump = chunkMaterial(flesh);
    this.chunkMeshes = Object.entries({
      blob: lumpGeometry(),
      shard: new THREE.TetrahedronGeometry(.55, 0),
      rod: new THREE.CylinderGeometry(.13, .1, 1, 6, 3),
    }).map(([shape, geometry]) => {
      const mesh = instances(this.scene, geometry, lump, CHUNKS, 'finish', 4);
      mesh.name = 'debris-' + shape;
      return mesh;
    });
    this.chunkPool = Array.from({ length: CHUNKS }, () => ({
      mesh: new THREE.Object3D(), // Its pose only: the instances above are what is drawn.
      shape: 0, tint: new THREE.Color(), glow: new THREE.Color(), metal: 0,
      velocity: new THREE.Vector3(), spin: new THREE.Vector3(), size: new THREE.Vector3(),
      from: new THREE.Quaternion(), to: new THREE.Quaternion(),
    }));
    // Each fragment owns its geometry (its skin UVs are remapped per spawn) and two materials:
    // the species' skin outside, raw tissue inside and along the tear.
    const shapes = [
      ...[11, 23, 37].map(seed => fragmentGeometry(seed)),
      fragmentGeometry(51, { curl: .7, thick: .24 }),
      fragmentGeometry(67, { aspect: 2.4, curl: .3, thick: .16, segments: 13 }),
      fragmentGeometry(83, { aspect: 1.8, curl: .55, thick: .18 }),
    ];
    this.fragmentPool = Array.from({ length: FRAGMENTS }, (_, i) => {
      const shape = shapes[i % shapes.length];
      const geometry = new THREE.BufferGeometry();
      for (const name of ['position', 'normal']) geometry.setAttribute(name, shape.attributes[name]);
      geometry.setAttribute('uv', shape.attributes.uv.clone());
      geometry.setIndex(shape.index);
      for (const group of shape.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
      geometry.userData = shape.userData;
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.4);
      const skin = new THREE.MeshStandardMaterial({ roughness: .5 });
      const inner = new THREE.MeshStandardMaterial({ roughness: .22, map: flesh.map, normalMap: flesh.normalMap, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geometry, [skin, inner]);
      mesh.visible = false;
      this.scene.add(mesh);
      return { mesh, skin, inner, fragment: true, velocity: new THREE.Vector3(), spin: new THREE.Vector3(), size: new THREE.Vector3(), glow: new THREE.Color(), hot: new THREE.Color(),
        from: new THREE.Quaternion(), to: new THREE.Quaternion() };
    });
    for (const item of this.fragmentPool) item.pool = this.fragmentPool;
    this.splatMesh = instances(this.scene, new THREE.PlaneGeometry(1, 1, 8, 8), puddleMaterial(splatTextures()), SPLATS, 'soak', 1);
    this.splatMesh.name = 'puddles';
    this.splatMesh.renderOrder = 1;
    this.splatPool = Array.from({ length: SPLATS }, () => ({
      position: new THREE.Vector3(), turn: new THREE.Quaternion(), color: new THREE.Color(),
    }));
    this.matrix = new THREE.Matrix4();
    this.scale = new THREE.Vector3();
  }

  get fx() { return this.world.explosions; }
  get low() { return this.world.quality === 'low'; }

  random() { return this.world.random ? this.world.random() : Math.random(); }

  // What a body or a piece of one at (x, y, z) falls onto: the floor, a shelf or a low clot, but
  // not the top of an arch it is passing under.
  ground(x, z, y) { return this.world.groundUnder?.(x, z, y) ?? floorHeight(x, z); }

  // Remembers this step's kills (and pathogens a boss devoured) for the views that vanish.
  note(events, viewer) {
    if (viewer) this.viewer = viewer;
    if (events === this.lastEvents) return;
    this.lastEvents = events;
    for (const event of events ?? []) {
      if (event.type === 'kill') this.killed.set(event.id, { at: this.clock });
      else if (event.type === 'levelBoss' && event.stage === 'ability' && event.prey != null) {
        this.killed.set(event.prey, { at: this.clock, devour: { x: event.x, y: event.y, z: event.z } });
      }
    }
  }

  // Called for a view whose pathogen has left the field. True when it died and now plays out.
  claim(id, view) {
    const enemy = view.enemy;
    if (!enemy) return false;
    let kill = this.killed.get(id);
    let delay = 0;
    if (!kill && enemy.segmentOf != null && this.killed.has(enemy.segmentOf)) {
      // A tapeworm's segments burst one after another down the chain when the head dies.
      kill = this.killed.get(enemy.segmentOf);
      delay = .12 + (enemy.order ?? 1) * .13;
    }
    if (!kill) return false;
    this.killed.delete(id);
    if (this.corpses.length >= CORPSE_LIMIT) this.finish(this.corpses.shift());
    const recipe = kill.devour ? DEATHS.engulf : deathRecipe(enemy);
    const { model } = view;
    const radius = enemy.radius || .9;
    const scale = enemy.boss || enemy.nest || enemy.segmentOf ? enemy.scale ?? 1 : 1;
    // The corpse lurches away from the suit that watched it die.
    const viewer = this.viewer;
    this.push.set(model.position.x - (viewer?.x ?? model.position.x), 0, model.position.z - (viewer?.z ?? model.position.z + 1));
    if (this.push.lengthSq() < 1e-6) this.push.set(0, 0, -1);
    this.push.normalize();
    const corpse = {
      id, view, enemy, dir: this.push.clone(), recipe, radius, scale, delay, t: 0, fired: 0, landed: false, tick: 0,
      kind: enemy.type,
      position: model.position.clone(), rotation: model.rotation.clone(), size: model.scale.clone(),
      floor: this.ground(model.position.x, model.position.z, model.position.y),
      velocity: new THREE.Vector3(this.push.x, 0, this.push.z).multiplyScalar(recipe.style === 'crash' ? 2.6 : 1.1),
      spin: new THREE.Vector3((this.random() - .5) * 7, (this.random() - .5) * 4, (this.random() - .5) * 7),
      devour: kill.devour,
      floats: enemy.boss && BOSS_FLOATS.includes(enemy.boss),
      skin: view.rig ? null : skinOf(model.getObjectByName('attack-membrane')),
      // The Shellback's carapace breaks off in pieces of its own armour.
      shell: view.guard ? skinOf(findMesh(view.guard)) : null,
    };
    view.dying = true;
    this.corpses.push(corpse);
    this.start(corpse);
    return true;
  }

  // Shows one of each piece of debris and a puddle (or hides them again) so their shaders compile
  // while the arena is being prepared rather than on the first kill.
  warm(on, at = { x: 0, y: 0, z: 0 }) {
    // The light of an elite or a wind-up, which none of the rehearsal's pathogens gives off.
    if (!this.warmGlow) this.world.scene.add(this.warmGlow = bodyGlow(this.world));
    this.warmGlow.visible = on;
    this.warmGlow.position.set(at.x, at.y + 1, at.z);
    if (!on) { this.clear(); this.fragmentPool[0].mesh.visible = false; return; }
    ['blob', 'shard', 'rod'].forEach((shape, i) => this.chunk({ x: at.x + i * .5, y: at.y + 1, z: at.z }, 0x803020, { shape, stain: false }));
    this.splat(at.x, at.z, 0x803020, 1);
    this.updateChunks(1 / 60);
    this.updateSplats(1 / 60);
    // A fragment dressed in any loaded species' skin compiles the fragment shaders too.
    const fragment = this.fragmentPool[0];
    let skin = null;
    for (const template of this.world.enemyModels?.values?.() ?? []) skin ??= skinOf(template.getObjectByName('attack-membrane'));
    fragment.mesh.visible = !!skin;
    if (!skin) return;
    wearSkin(fragment.skin, skin.material);
    fragment.mesh.position.set(at.x + .5, at.y + .4, at.z);
    fragment.mesh.scale.setScalar(.3);
  }

  // Works out where a species' skin lies on its texture, 4 to 40 ms that its first death would
  // otherwise wait for. A generator, so preparation can take a breath between species.
  * skins() {
    for (const template of this.world.enemyModels?.values?.() ?? []) yield skinOf(template.getObjectByName('attack-membrane'));
  }

  dying(id) {
    return this.corpses.some(corpse => corpse.id === id);
  }

  // ----- Pooled decoration -----

  chunk(origin, color, { shape = 'blob', size = .3, speed = 4, up = 4, metal = false, glow = 0, life = 1.8, stain = true } = {}) {
    const item = this.chunkPool.pop();
    if (!item) return;
    const { mesh, velocity, spin } = item;
    item.shape = SHAPES.indexOf(shape);
    item.tint.setHex(color);
    // Wet tissue catches the arena light: a little self-glow keeps red chunks readable on a red floor.
    item.glow.setHex(glow || color).multiplyScalar(glow ? 1.4 : .45);
    item.metal = metal ? 1 : 0;
    const angle = this.random() * TAU;
    const out = speed * (.45 + this.random() * .75);
    velocity.set(Math.cos(angle) * out + this.push.x * speed * .35, up * (.5 + this.random() * .8), Math.sin(angle) * out + this.push.z * speed * .35);
    spin.set((this.random() - .5) * 14, (this.random() - .5) * 14, (this.random() - .5) * 14);
    const s = size * (.6 + this.random() * .8);
    if (shape === 'rod') item.size.set(s * 1.1, s * (2.4 + this.random() * 2), s * 1.1);
    else if (shape === 'shard') item.size.set(s * 1.3, s * .35, s * 1.1);
    else item.size.set(s * (1 + this.random() * .5), s * (.6 + this.random() * .5), s);
    mesh.scale.copy(item.size);
    mesh.position.set(origin.x + (this.random() - .5) * size, origin.y + (this.random() - .2) * size, origin.z + (this.random() - .5) * size);
    mesh.rotation.set(this.random() * TAU, this.random() * TAU, this.random() * TAU);
    mesh.visible = true;
    Object.assign(item, { life, remaining: life, color, stain: stain && !metal, resting: false, stained: false, squash: 1, settle: 0, lift: shape === 'rod' ? item.size.x * .11 : item.size.y * .3 });
    this.chunks.push(item);
  }

  // A torn piece of the pathogen itself: its own skin outside, raw tissue in its colour inside.
  // Flies glowing with the death flash and cools as it falls. Without a skin (a placeholder
  // model), a wet chunk stands in.
  fragment(origin, skin, gore, { size = .4, speed = 4, up = 4, life = 2.6, heat = 0xffffff, from = null } = {}) {
    if (!skin) return this.chunk(origin, gore, { size: size * .7, speed, up, life });
    const item = this.fragmentPool.pop();
    if (!item) return this.chunk(origin, gore, { size: size * .7, speed, up, life });
    const { mesh, velocity, spin } = item;
    const s = size * (.7 + this.random() * .6);
    wearSkin(item.skin, skin.material);
    item.glow.copy(skin.material.emissive ?? this.black);
    item.glowIntensity = skin.material.emissiveIntensity ?? .7;
    item.skin.emissive.copy(item.glow);
    item.hot.setHex(heat);
    mapPatch(item, skin, s, () => this.random());
    // The torn inside is darker, wet tissue of the species' gore colour.
    item.inner.color.setHex(gore).multiplyScalar(.62);
    item.inner.emissive.setHex(gore);
    item.inner.emissiveIntensity = .14;
    const angle = this.random() * TAU;
    const radial = speed * (.45 + this.random() * .75);
    const dx = Math.cos(angle), dz = Math.sin(angle);
    velocity.set(dx * radial + this.push.x * speed * .35, up * (.55 + this.random() * .8), dz * radial + this.push.z * speed * .35);
    // Thin plates tumble slower than lumps.
    spin.set((this.random() - .5) * 9, (this.random() - .5) * 9, (this.random() - .5) * 9);
    item.size.set(s, s, s);
    mesh.scale.copy(item.size);
    // `from`: metres from the middle it tears off at, anywhere over the body.
    const rise = from == null ? .2 : this.random() * 1.5 - .6, level = from == null ? size * .6 : from * Math.sqrt(1 - Math.min(1, rise * rise));
    mesh.position.set(origin.x + dx * level, origin.y + rise * (from ?? size * .6), origin.z + dz * level);
    // Skin side facing out of the body it was torn from.
    this.restEuler.set(0, 0, this.random() * TAU);
    mesh.quaternion.setFromEuler(this.restEuler);
    this.restQuat.setFromUnitVectors(Z_AXIS, TMP.set(dx, .3 + this.random() * .5, dz).normalize());
    mesh.quaternion.premultiply(this.restQuat);
    mesh.visible = true;
    Object.assign(item, { life, remaining: life, color: gore, stain: true, resting: false, stained: false, squash: 1, heat: 1, settle: 0, lift: s * .14 });
    item.flip = this.random() < .7 ? -1 : 1; // most land skin side up
    this.chunks.push(item);
  }

  // A burst of fragments of the corpse's body (or of its shell).
  tear(point, corpse, count, options = {}) {
    if (this.low) count = Math.ceil(count / 2);
    const skin = options.shell ? corpse.shell : corpse.skin;
    for (let i = 0; i < count; i++) this.fragment(point, skin, options.gore ?? corpse.recipe.gore, { heat: corpse.recipe.flash, ...options });
  }

  splat(x, z, color, size, { grow = .22, life = 7, opacity = .92, from = this.ground(x, z) + 1.2 } = {}) {
    let item = this.splatPool.pop();
    if (!item) {
      item = this.splats.shift();
      if (!item) return null;
    }
    item.color.setHex(color);
    const y = this.ground(x, z, from);
    item.position.set(x, y + .035 + this.random() * .01, z);
    // On top of a shelf it stops short of the lip, instead of hanging out over it.
    const rise = (px, pz) => this.ground(px, pz, y) - baseFloorHeight(px, pz), here = rise(x, z);
    for (let i = 0, reach = size * .5; i < 8 && here > .3; i++) {
      const angle = i / 8 * TAU, ex = Math.cos(angle), ez = Math.sin(angle);
      while (reach > .12 && here - rise(x + ex * reach, z + ez * reach) > .25) size = 2 * (reach *= .8);
    }
    // Laid to the slope of the mound it lies on (the floor's own swells are the shader's), so a
    // wide puddle neither floats nor dives under a rise; over a ledge it stays level.
    const reach = Math.max(.15, size * .35);
    const dx = rise(x + reach, z) - rise(x - reach, z), dz = rise(x, z + reach) - rise(x, z - reach);
    if (Math.hypot(dx, dz) < reach * 1.2) TMP.set(-dx, reach * 2, -dz).normalize();
    else TMP.set(0, 1, 0);
    item.turn.setFromUnitVectors(Z_AXIS, TMP).multiply(ROLL.setFromAxisAngle(Z_AXIS, this.random() * TAU));
    Object.assign(item, { size, aspect: .75 + this.random() * .5, grow, life, remaining: life, opacity });
    this.splats.push(item);
    return item;
  }

  // With reduced motion it is a dim swell of the colour, with no white in it: a boss's death alone
  // sets off a dozen, one after another.
  // `wide`: how wide it starts, in sizes.
  flash(point, color, size, life = .2, wide = 1.2) {
    const calm = this.reduceMotion;
    this.fx?.sprite(this.fx.glow, point, { size: size * wide, grow: size * (calm ? 3 : 9), life: calm ? life * 2 : life, color, opacity: calm ? .3 : 1, fadeIn: calm ? .08 : 0 });
    if (!calm) this.fx?.sprite(this.fx.flare, point, { size: size * wide * .67, grow: size * 5, life: life * .7, color: 0xffffff, opacity: .9 });
  }

  mist(point, color, size, count, { rise = .5, life = 1.2, opacity = .5 } = {}) {
    if (!this.fx) return;
    for (let i = 0; i < count; i++) {
      const angle = this.random() * TAU;
      const spread = this.random() * size * .5;
      this.fx.sprite(this.fx.smoke, { x: point.x + Math.cos(angle) * spread, y: point.y + (this.random() - .3) * size * .4, z: point.z + Math.sin(angle) * spread }, {
        size: size * .5, to: size * (.9 + this.random() * .7), snap: 5, life: life * (.55 + this.random() * .4), opacity: opacity * .8, wisp: .38,
        color, power: .6, fadeIn: .08, vx: Math.cos(angle) * size * .6, vy: rise * (.5 + this.random()), vz: Math.sin(angle) * size * .6,
      });
    }
  }

  // Body chunks thrown out in a burst, with a puddle where they fall.
  gore(point, recipe, size, count, options = {}) {
    if (this.low) count = Math.ceil(count / 2);
    for (let i = 0; i < count; i++) {
      this.chunk(point, i % 3 === 2 ? recipe.flash : recipe.gore, {
        shape: options.shape ?? recipe.chunk ?? 'blob', size: (options.chunkSize ?? .26) * size, speed: (options.speed ?? 3.6) * Math.sqrt(size),
        up: (options.up ?? 4.2) * Math.sqrt(size), life: 1.4 + this.random() * 1.1, metal: options.metal,
      });
    }
  }

  // ----- Corpses -----

  start(corpse) {
    const { recipe, radius, scale } = corpse;
    const size = radius * Math.sqrt(scale);
    corpse.size0 = size;
    corpse.duration = recipe.time ?? 1;
    if (recipe.style === 'melt') corpse.duration = 1.7;
    if (recipe.style === 'crash') corpse.duration = .92;
    if (corpse.delay > 0) return;
    this.open(corpse);
  }

  // The moment of death: a bright snap of the species' colour.
  open(corpse) {
    corpse.opened = true;
    const { recipe, position, view } = corpse;
    const size = corpse.size0;
    const reduce = this.reduceMotion;
    switch (recipe.style) {
      case 'puff':
        this.flash(position, recipe.flash, size * .9, .16);
        this.mist(position, recipe.gore, size * 2.4, reduce ? 4 : this.low ? 6 : 11, { rise: .45, life: 2.1, opacity: .42 });
        this.world.burst(position.x, position.y, position.z, recipe.flash, reduce ? 10 : 32, 2.2);
        break;
      case 'melt':
        this.flash(position, recipe.flash, size * .6, .14);
        this.world.burst(position.x, position.y, position.z, recipe.gore, reduce ? 8 : 22, 2.6);
        if (recipe.shell) {
          // The Shellback's armour cracks off before the body inside drops.
          if (view.guard) view.guard.visible = false;
          if (corpse.shell) this.tear(position, corpse, 8, { shell: true, gore: recipe.gore, size: .42 * size, speed: 5, up: 4.5, life: 2.6 });
          else for (let i = 0; i < (this.low ? 5 : 10); i++) {
            this.chunk(position, recipe.shell, { shape: 'shard', size: .34 * size, speed: 5, up: 4.5, life: 2.2, stain: false });
          }
          this.world.burst(position.x, position.y, position.z, 0xfce5a9, reduce ? 8 : 26, 3.4);
        }
        break;
      case 'crash':
        this.world.burst(position.x, position.y, position.z, 0xffd27a, reduce ? 10 : 34, 3.2);
        this.world.burst(position.x, position.y, position.z, 0x9fdcff, reduce ? 4 : 14, 2.2);
        this.flash(position, 0xffb060, size * .6, .12);
        break;
      case 'collapse':
        this.flash(position, recipe.flash, size * .7, .2);
        corpse.puddle = this.splat(position.x, position.z, recipe.gore, recipe.splat * size, { grow: 1.1, life: 9, from: position.y });
        break;
      case 'boss':
        this.flash(position, recipe.flash, size * .5, .24);
        if (this.fx && !reduce) this.fx.shake = Math.min(1, this.fx.shake + .3);
        break;
      case 'engulf':
        this.world.burst(position.x, position.y, position.z, recipe.flash, reduce ? 4 : 12, 1.4);
        break;
      case 'human':
        // The suit is breached: a spray of its fluid and a few sparks from the rig.
        this.world.burst(position.x, position.y + .35, position.z, recipe.gore, reduce ? 6 : 18, 2.2);
        this.world.burst(position.x, position.y + .5, position.z, 0xffd27a, reduce ? 3 : 8, 2.8);
        break;
      case 'nanobot':
        // The killing blow lands in the brain: a white-blue snap from the dome.
        this.flash({ x: position.x, y: position.y + size * .35, z: position.z }, 0xbff4ff, size * .35, .3);
        this.world.burst(position.x, position.y + size * .35, position.z, 0x9fe8ff, reduce ? 12 : 40, 4);
        if (this.fx && !reduce) this.fx.shake = Math.min(1, this.fx.shake + .35);
        break;
    }
  }

  update(dt, reduceMotion = false) {
    this.reduceMotion = reduceMotion;
    this.clock += dt;
    for (const [id, kill] of this.killed) if (this.clock - kill.at > KILL_MEMORY) this.killed.delete(id);
    let count = 0;
    for (const corpse of this.corpses) {
      if (corpse.delay > 0) {
        corpse.delay -= dt;
        if (corpse.delay > 0) { this.corpses[count++] = corpse; continue; }
        this.push.copy(corpse.dir);
        this.open(corpse);
      }
      this.push.copy(corpse.dir);
      corpse.t += dt;
      if (this.pose(corpse, dt, reduceMotion) === false || corpse.t >= corpse.duration) {
        this.end(corpse);
        this.finish(corpse);
        continue;
      }
      this.corpses[count++] = corpse;
    }
    this.corpses.length = count;
    // Whatever else throws chunks from here on (shots, blasts) throws them every way.
    this.push.set(0, 0, 0);
    this.updateChunks(dt);
    this.updateSplats(dt);
  }

  // Poses the dying model for this frame.
  pose(corpse, dt, reduceMotion) {
    const { view, recipe, position, rotation, size } = corpse;
    const { model } = view;
    const k = Math.min(1, corpse.t / corpse.duration);
    const motion = reduceMotion ? .4 : 1;
    const membrane = view.attackMembrane;
    let clench = 0, lying = null;
    switch (recipe.style) {
      case 'rupture': {
        // Swells unevenly, flares its spikes and glows white-hot, then pops.
        const swell = 1 + recipe.swell * k * k * (1 + .4 * motion);
        const wobble = reduceMotion ? 0 : Math.sin(corpse.t * 70) * .07 * k;
        model.position.copy(position).addScaledVector(corpse.velocity, corpse.t * .6);
        model.scale.set(size.x * (swell + wobble), size.y * (swell - wobble), size.z * (swell + wobble * .5));
        if (recipe.spin) model.rotation.set(rotation.x, rotation.y + corpse.t * corpse.t * 70 * motion, rotation.z + Math.sin(corpse.t * 40) * .4 * motion);
        else model.rotation.set(rotation.x + corpse.spin.x * corpse.t * .05, rotation.y, rotation.z + corpse.spin.z * corpse.t * .05);
        if (recipe.blebs && !reduceMotion && (corpse.tick -= dt) <= 0) {
          corpse.tick = .07;
          const angle = this.random() * TAU;
          this.world.burst(position.x + Math.cos(angle) * corpse.size0 * .7, position.y + (this.random() - .3) * corpse.size0,
            position.z + Math.sin(angle) * corpse.size0 * .7, recipe.gore, 6, 1.4);
        }
        clench = -k;
        this.glow(membrane, view, recipe.flash, k * 2.8);
        break;
      }
      case 'puff': {
        // Spins down to nothing as its spores scatter.
        const shrink = Math.max(.02, (1 - k) ** .7);
        model.position.copy(position);
        model.position.y += k * .4;
        model.scale.copy(size).multiplyScalar(shrink * (1 + .25 * Math.sin(k * Math.PI)));
        model.rotation.set(rotation.x, rotation.y + k * 9 * motion, rotation.z);
        if (view.fringe) view.fringe.scale.setScalar(1 + .6 * k);
        clench = -1;
        this.glow(membrane, view, recipe.flash, 1.6 * (1 - k));
        if (!reduceMotion && (corpse.tick -= dt) <= 0) {
          corpse.tick = .06;
          this.fx?.sprite(this.fx.glow, model.position, { size: .2, grow: .5, life: .6, color: recipe.flash, opacity: .7,
            vx: (this.random() - .5) * 2.4, vy: .4 + this.random(), vz: (this.random() - .5) * 2.4 });
        }
        break;
      }
      case 'melt': clench = this.poseMelt(corpse, dt, reduceMotion); break;
      case 'crash': clench = this.poseCrash(corpse, dt, reduceMotion); break;
      case 'human': {
        if (!view.rig) break;
        const shot = !corpse.humanDeath;
        lying = dieNanonaut(view.rig, model, corpse, dt, (x, z) => this.ground(x, z, corpse.position.y + .3));
        if (shot && view.rig.actions[corpse.humanDeath]) view.rig.actions[corpse.humanDeath].time = recipe.from[corpse.humanDeath] ?? 0;
        // Once down, a pool spreads under it; after lying still it sinks into the tissue.
        if (!corpse.puddle && (lying.still && corpse.t > .8 || corpse.t > 2.5)) corpse.puddle = this.splat(lying.x, lying.z, recipe.gore, recipe.splat, { grow: .5, life: recipe.time, from: corpse.position.y + .3 });
        const sink = Math.max(0, corpse.t - recipe.lie) / Math.max(.1, recipe.time - recipe.lie);
        model.position.y -= sink * sink * .5;
        break;
      }
      case 'collapse': clench = this.poseCollapse(corpse, dt, reduceMotion); break;
      case 'boss': clench = this.poseBoss(corpse, dt, reduceMotion); break;
      case 'nanobot': clench = this.poseNanobot(corpse, dt, reduceMotion); break;
      case 'engulf': {
        // Dragged into the macrophage and swallowed.
        const pull = k * k;
        model.position.copy(position).lerp(corpse.devour, pull);
        model.scale.copy(size).multiplyScalar(Math.max(.02, 1 - pull));
        model.rotation.set(rotation.x, rotation.y + k * 12 * motion, rotation.z);
        clench = k;
        this.glow(membrane, view, recipe.flash, k * 1.5);
        break;
      }
    }
    if (view.motion && !reduceMotion) {
      view.motion.mixer.update(dt * 2.4);
      setClench(view.motion, clench * (CLENCH_LIMIT[corpse.enemy.boss] ?? 1));
    }
    // An elite's halo goes out with it.
    if (view.eliteHalo?.visible) view.eliteHalo.material.opacity *= Math.exp(-dt * 5);
    const shadow = view.shadow;
    if (lying) {
      // A fallen soldier's shadow lies under its body, not where it stood, and as long as it is.
      shadow.position.set(lying.x + Math.sin(lying.yaw) * .1, this.ground(lying.x, lying.z, corpse.position.y + .3) + .06, lying.z + Math.cos(lying.yaw) * .1);
      const down = Math.min(1, corpse.t / 1.4);
      shadow.rotation.z = lying.yaw;
      shadow.scale.set(1.05 - .15 * down, 1.05 + 1.05 * down, 1);
      return true;
    }
    shadow.position.set(model.position.x, this.ground(model.position.x, model.position.z, model.position.y) + .1, model.position.z);
    shadow.scale.setScalar(Math.max(.01, corpse.radius * 1.4 * (model.scale.x / Math.max(.001, size.x))) * (corpse.scale > 1 ? 1.3 : 1));
    // One shot at arm's length swells to twice its size, white-hot: it is thrown back as it does.
    if (recipe.style !== 'engulf') keepArmsLength(this.world, corpse.enemy, view, dt);
    return true;
  }

  glow(membrane, view, color, amount) {
    if (!membrane) return;
    membrane.emissive.copy(view.membraneGlow ?? this.black).lerp(this.color.setHex(color), Math.min(1, amount * .5));
    membrane.emissiveIntensity = (view.membraneIntensity ?? .7) + amount;
  }

  darken(membrane, view, amount) {
    if (!membrane) return;
    membrane.emissive.copy(view.membraneGlow ?? this.black).lerp(this.black, amount);
    membrane.emissiveIntensity = (view.membraneIntensity ?? .7) * (1 - amount);
  }

  // Drops to the floor, convulses, then melts into a spreading puddle.
  poseMelt(corpse, dt, reduceMotion) {
    const { view, recipe, size, rotation } = corpse;
    const { model } = view;
    const motion = reduceMotion ? .4 : 1;
    const rest = corpse.floor + corpse.radius * (recipe.pose === 'slump' ? .5 : .38);
    if (!corpse.landed) {
      if (corpse.y === undefined) corpse.y = corpse.position.y, corpse.vy = 1.2;
      corpse.vy -= GRAVITY * dt;
      corpse.y += corpse.vy * dt;
      corpse.position.addScaledVector(corpse.velocity, dt);
      corpse.velocity.multiplyScalar(Math.exp(-dt * 3));
      if (corpse.y <= rest) {
        corpse.y = rest;
        corpse.landed = corpse.t;
        const point = { x: corpse.position.x, y: rest, z: corpse.position.z };
        this.world.burst(point.x, point.y, point.z, recipe.gore, reduceMotion ? 8 : 26, 2.8);
        this.gore(point, recipe, corpse.size0, 3, { speed: 2.4, up: 3 });
        this.tear(point, corpse, 3, { size: .3 * corpse.size0, speed: 2.2, up: 2.6 });
        corpse.puddle = this.splat(point.x, point.z, recipe.gore, recipe.splat * corpse.size0, { grow: 1.3, life: 8, from: point.y });
      }
    }
    const fall = Math.min(1, corpse.t / .38);
    model.position.set(corpse.position.x, corpse.y, corpse.position.z);
    let sx = size.x, sy = size.y, sz = size.z;
    if (recipe.pose === 'lie') model.rotation.set(rotation.x + fall * 1.35 * Math.sign(corpse.spin.x || 1), rotation.y, rotation.z + fall * .3);
    else if (recipe.pose === 'curl') {
      model.rotation.set(rotation.x + fall * 1.2, rotation.y + corpse.t * 3 * motion, rotation.z + fall * 1.8);
      sx *= 1 - .25 * fall; sz *= 1 + .2 * fall;
    } else model.rotation.set(rotation.x * (1 - fall), rotation.y, rotation.z * (1 - fall));
    let clench = 0;
    if (corpse.landed) {
      const since = corpse.t - corpse.landed;
      // Convulsions that fade, then the body dissolves into the floor.
      const spasm = Math.exp(-since * 3.2);
      clench = reduceMotion ? .5 : Math.sin(since * 34) * spasm;
      const jolt = reduceMotion ? 0 : Math.sin(since * 41) * .05 * spasm;
      const melt = Math.max(0, Math.min(1, (corpse.t - (corpse.duration - .85)) / .85));
      const ease = melt * melt * (3 - 2 * melt);
      // It flattens along whichever of its own axes stands up now, not along its height in life: one
      // lying on its side was drawn up into a spike instead.
      const [ux, uy, uz] = this.upright(model.rotation);
      sx *= 1 + jolt + ease * (.45 - 1.3 * ux); sz *= 1 - jolt + ease * (.45 - 1.3 * uz); sy *= 1 - jolt + ease * (.45 - 1.3 * uy);
      model.position.y -= corpse.radius * .55 * ease;
      this.darken(view.attackMembrane, view, .2 + .8 * ease);
      if (!reduceMotion && melt > 0 && (corpse.tick -= dt) <= 0) {
        corpse.tick = .09;
        const angle = this.random() * TAU, reach = this.random() * corpse.size0 * .8;
        this.fx?.sprite(this.fx.glow, { x: corpse.position.x + Math.cos(angle) * reach, y: corpse.floor + .1, z: corpse.position.z + Math.sin(angle) * reach },
          { size: .14, grow: .9, life: .45, color: recipe.gore, opacity: .55, vx: 0, vy: .5, vz: 0 });
      }
    } else this.glow(view.attackMembrane, view, recipe.flash, 1.4 * (1 - fall));
    model.scale.set(Math.max(.02, sx), Math.max(.02, sy), Math.max(.02, sz));
    return clench;
  }

  // How much each of a turned body's own axes stands upright, 0 to 1.
  upright(rotation) {
    TMP.copy(Y_AXIS).applyQuaternion(ROLL.setFromEuler(rotation).invert());
    const { smoothstep } = THREE.MathUtils;
    return [smoothstep(Math.abs(TMP.x), .1, .7), smoothstep(Math.abs(TMP.y), .1, .7), smoothstep(Math.abs(TMP.z), .1, .7)];
  }

  // A drone that loses power: it sparks, smokes and tumbles, then blows apart on the floor.
  poseCrash(corpse, dt, reduceMotion) {
    const { view, size, rotation, position } = corpse;
    const { model } = view;
    if (corpse.y === undefined) corpse.y = position.y, corpse.vy = corpse.recipe.curl ? 3.2 : 2.2;
    const rest = corpse.floor + corpse.radius * (corpse.recipe.curl ? .3 : .45);
    corpse.vy -= GRAVITY * dt;
    corpse.y += corpse.vy * dt;
    position.addScaledVector(corpse.velocity, dt);
    corpse.velocity.multiplyScalar(Math.exp(-dt * 1.5));
    if (corpse.y <= rest) {
      corpse.y = rest;
      if (corpse.vy < -2) {
        this.world.burst(position.x, rest, position.z, 0xffd27a, reduceMotion ? 6 : 20, 2.6);
        this.fx?.sprite(this.fx.smoke, { x: position.x, y: rest, z: position.z }, { size: 1, grow: 2.5, life: 1, opacity: .45, wisp: .3, color: 0x6a5a52, vx: 0, vy: .4, vz: 0 });
      }
      corpse.vy = Math.abs(corpse.vy) * .3;
      corpse.velocity.multiplyScalar(.5);
      corpse.spin.multiplyScalar(.5);
    }
    model.position.set(position.x, corpse.y, position.z);
    const tumble = reduceMotion ? .3 : 1;
    model.rotation.set(rotation.x + corpse.spin.x * corpse.t * .35 * tumble, rotation.y + corpse.spin.y * corpse.t * .2 * tumble, rotation.z + corpse.spin.z * corpse.t * .35 * tumble);
    model.scale.copy(size);
    if (view.laser) view.laser.visible = false;
    if (corpse.recipe.curl && view.legs) {
      const curl = Math.min(1, corpse.t / .5);
      for (const leg of view.legs) {
        const twitch = reduceMotion ? 0 : Math.sin(corpse.t * 40 + leg.node.position.z * 9) * .25 * (1 - curl);
        leg.node.rotation.set(0, twitch * leg.side, leg.side * (.9 * curl + twitch));
      }
    }
    // Flickering power: the eye stutters between dark and overloaded.
    const flicker = this.random() < .35 ? 3 : 0;
    this.glow(view.attackMembrane, view, 0xff6a3a, flicker);
    if (!reduceMotion && (corpse.tick -= dt) <= 0) {
      corpse.tick = .07;
      this.world.burst(model.position.x, model.position.y + .2, model.position.z, this.random() < .5 ? 0xffd27a : 0x9fdcff, 7, 2.2);
      this.fx?.sprite(this.fx.smoke, model.position, { size: .45, grow: 1.6, life: 1.1, opacity: .5, color: 0x2a2422, vx: (this.random() - .5) * .4, vy: .9, vz: (this.random() - .5) * .4 });
    }
    return flicker ? .8 : -.4;
  }

  // A rooted mass that bursts sac by sac and sags into the floor.
  poseCollapse(corpse, dt, reduceMotion) {
    const { view, recipe, size, rotation, position } = corpse;
    const { model } = view;
    const k = Math.min(1, corpse.t / corpse.duration);
    const ease = k * k * (3 - 2 * k);
    const shake = reduceMotion ? 0 : .08 * corpse.size0 * (1 - k * .5);
    model.position.set(position.x + (this.random() - .5) * shake, position.y - corpse.size0 * .9 * ease, position.z + (this.random() - .5) * shake);
    model.scale.set(size.x * (1 + .2 * ease), size.y * Math.max(.05, 1 - .8 * ease), size.z * (1 + .2 * ease));
    model.rotation.copy(rotation);
    if ((corpse.tick -= dt) <= 0) {
      corpse.tick = reduceMotion ? .3 : .15;
      const angle = this.random() * TAU;
      const reach = corpse.size0 * (.3 + this.random() * .4);
      const point = { x: position.x + Math.cos(angle) * reach, y: model.position.y + corpse.size0 * (.2 + this.random() * .5), z: position.z + Math.sin(angle) * reach };
      this.flash(point, recipe.flash, .6, .14);
      this.world.burst(point.x, point.y, point.z, recipe.gore, reduceMotion ? 5 : 16, 2.4);
      this.fragment(point, corpse.skin, recipe.gore, { size: .45, speed: 3, up: 4, life: 2.2, heat: recipe.flash });
    }
    if (corpse.puddle) corpse.puddle.size = recipe.splat * corpse.size0 * (1 + .2 * ease);
    this.glow(view.attackMembrane, view, recipe.flash, (1 - k) * (1 + (reduceMotion ? 0 : Math.sin(corpse.t * 22))) * 1.2);
    if (k > .7) this.darken(view.attackMembrane, view, (k - .7) / .3);
    return reduceMotion ? 0 : Math.sin(corpse.t * 26) * (1 - k);
  }

  // A boss convulses through a chain of ruptures, falls if it was airborne, then explodes.
  poseBoss(corpse, dt, reduceMotion) {
    const { view, recipe, size, rotation, position } = corpse;
    const { model } = view;
    const k = Math.min(1, corpse.t / corpse.duration);
    const r = corpse.size0 / Math.sqrt(corpse.scale);
    if (corpse.y === undefined) corpse.y = position.y, corpse.vy = 0;
    const rest = corpse.floor + (corpse.floats ? r * .9 : position.y - corpse.floor);
    if (corpse.y > rest + .01) {
      corpse.vy -= GRAVITY * .55 * dt;
      corpse.y = Math.max(rest, corpse.y + corpse.vy * dt);
      if (corpse.y === rest) {
        this.world.burst(position.x, corpse.floor + .2, position.z, 0xc9a07a, reduceMotion ? 10 : 50, 6);
        this.mist({ x: position.x, y: corpse.floor + .4, z: position.z }, 0x5a4038, r * 2.5, reduceMotion ? 3 : 8, { rise: .4, life: 1.6, opacity: .45 });
        if (this.fx && !reduceMotion) this.fx.shake = Math.min(1, this.fx.shake + .5);
      }
    }
    const shake = reduceMotion ? 0 : r * .09 * (.4 + k);
    model.position.set(position.x + (this.random() - .5) * shake, corpse.y + (this.random() - .5) * shake * .5, position.z + (this.random() - .5) * shake);
    const throb = reduceMotion ? 0 : Math.sin(corpse.t * (14 + 26 * k)) * (.03 + .07 * k);
    const sag = corpse.floats ? 0 : .12 * k * k;
    model.scale.set(size.x * (1 + throb + .1 * k), size.y * (1 - throb - sag), size.z * (1 + throb + .1 * k));
    model.rotation.set(rotation.x + (reduceMotion ? 0 : Math.sin(corpse.t * 9) * .08 * k), rotation.y, rotation.z + (reduceMotion ? 0 : Math.cos(corpse.t * 7) * .1 * k));
    if ((corpse.tick -= dt) <= 0) {
      corpse.tick = reduceMotion ? .35 : .17 - .08 * k;
      const angle = this.random() * TAU;
      const point = {
        x: model.position.x + Math.cos(angle) * corpse.size0 * .55,
        y: model.position.y + corpse.size0 * (this.random() * .6 - .1),
        z: model.position.z + Math.sin(angle) * corpse.size0 * .55,
      };
      this.flash(point, recipe.flash, 1.1 + k, .18);
      this.world.burst(point.x, point.y, point.z, recipe.gore, reduceMotion ? 8 : 24, 4);
      this.gore(point, recipe, 2.2, 1, { speed: 3, up: 4 });
      this.fragment(point, corpse.skin, recipe.gore, { size: .7 + .4 * k, speed: 3.4, up: 4.4, life: 2.8, heat: recipe.flash });
      if (this.random() < .4) this.mist(point, recipe.gore, 1.6, 2, { rise: .6, life: 1.2, opacity: .45 });
    }
    const beat = reduceMotion ? 0 : Math.sin(corpse.t * 30);
    this.glow(view.attackMembrane, view, recipe.flash, (.8 + Math.max(0, beat)) * (1 + k * 2));
    return beat;
  }

  // The Mega Nano Bot comes down: the brain flares and flickers out, the dome bursts, the
  // thrusters sputter and cut, it hits the cortex nose-first and burns until the reactor goes.
  poseNanobot(corpse, dt, reduceMotion) {
    const { view, position, rotation, size } = corpse;
    const { model } = view;
    const { overload, crack, cutout } = NANOBOT_DEATH;
    const t = corpse.t, motion = reduceMotion ? 0 : 1;
    const parts = corpse.nano ??= {
      y: position.y, vy: 0, landed: false, cracked: false, popped: 0, tick: 0,
      dome: model.getObjectByName('nanobot-dome'),
      pods: ['nanobot-pod-L', 'nanobot-pod-R'].map(name => model.getObjectByName(name)).filter(Boolean),
    };
    const at = (object, out = new THREE.Vector3()) => object ? object.getWorldPosition(out) : out.copy(model.position);
    const rest = corpse.floor + size.y * .75;

    // Height: it holds, sags as the thrusters sputter, then drops.
    if (!parts.landed) {
      if (t < overload) parts.vy = 0;
      else if (t < cutout) {
        // Each sputter catches it for a moment, a little less each time.
        const sputter = Math.sin((t - overload) * 22) > .3;
        parts.vy = sputter ? Math.max(parts.vy, -.6) : parts.vy - GRAVITY * .35 * dt;
      } else parts.vy -= GRAVITY * .7 * dt;
      parts.y = Math.max(rest, parts.y + parts.vy * dt);
      if (parts.y === rest && t > overload) {
        parts.landed = t;
        const ground = { x: model.position.x, y: corpse.floor + .3, z: model.position.z };
        this.world.burst(ground.x, ground.y, ground.z, 0xc9a07a, reduceMotion ? 16 : 70, 7);
        this.world.burst(ground.x, ground.y, ground.z, 0xffb060, reduceMotion ? 8 : 30, 5);
        this.mist(ground, 0x3a3236, corpse.size0 * 2.2, reduceMotion ? 3 : this.low ? 5 : 10, { rise: .5, life: 2, opacity: .5 });
        this.splat(ground.x, ground.z, 0x14161a, corpse.size0 * 1.1, { grow: .6, life: 14, opacity: .8, from: ground.y + .3 });
        for (let i = 0; i < (this.low ? 4 : 8); i++) {
          this.chunk(ground, i % 3 ? 0x8a9098 : 0x3a2a24, { shape: i % 2 ? 'shard' : 'rod', size: .3, speed: 7, up: 6, metal: true, glow: i % 3 ? 0 : 0xff5a20, life: 2.4 });
        }
        this.tear(ground, corpse, 6, { gore: 0x2a2220, heat: 0xff7a30, size: .9, speed: 7, up: 6, life: 3 });
        if (this.fx && !reduceMotion) this.fx.shake = Math.min(1, this.fx.shake + .7);
      }
    }
    // Nose-down and rolling as it falls; settled at a broken angle once down.
    const fall = Math.min(1, Math.max(0, (t - overload) / (cutout + .6 - overload)));
    const jitter = reduceMotion ? 0 : (this.random() - .5) * .05 * (1 - fall * .5);
    model.position.set(position.x + jitter * size.x, parts.y + jitter * size.y, position.z + jitter * size.z);
    model.rotation.set(rotation.x + .32 * fall + (parts.landed ? 0 : Math.sin(t * 9) * .05 * motion * fall),
      rotation.y + .25 * fall * fall, rotation.z + .2 * fall + Math.sin(t * 6.5) * .06 * motion * (1 - fall));

    // The brain overloads white-hot, then flickers out.
    const brain = view.nanobot?.brainGlow;
    if (brain) {
      let level;
      if (t < overload) level = 1 + 5 * (t / overload);
      else {
        const fade = Math.max(0, 1 - (t - overload) / (NANOBOT_DEATH.burn - overload));
        const on = reduceMotion || this.random() < .25 + .6 * fade;
        level = on ? 3.5 * fade : .05;
      }
      brain.material.emissiveIntensity = brain.base * level;
    }

    // The dome bursts: glass, fluid and a blue flash.
    if (!parts.cracked && t >= crack) {
      parts.cracked = true;
      if (parts.dome) parts.dome.visible = false;
      const top = at(parts.dome);
      this.flash(top, 0x9fe8ff, corpse.size0 * .25, .22);
      this.world.burst(top.x, top.y, top.z, 0xbff4ff, reduceMotion ? 10 : 36, 5);
      this.mist(top, 0xd88aa8, corpse.size0 * .7, reduceMotion ? 2 : 5, { rise: .3, life: 1.4, opacity: .45 });
      for (let i = 0; i < (this.low ? 8 : 16); i++) {
        this.chunk(top, 0x9fe8ff, { shape: 'shard', size: .28, speed: 6, up: 5, glow: 0x4fc8ff, life: 2.2, stain: false });
      }
    }

    // Its missile pods cook off, one then the other.
    for (const [index, pod] of parts.pods.entries()) {
      if (parts.popped > index || t < .45 + index * .6) continue;
      parts.popped = index + 1;
      const point = at(pod);
      this.fx?.explode(point.x, point.y, point.z, 2.4, reduceMotion);
      pod.visible = false;
    }

    // Sparks and smoke while it falls; fire once it is down.
    if ((parts.tick -= dt) <= 0) {
      parts.tick = reduceMotion ? .3 : parts.landed ? .11 : .08;
      const angle = this.random() * TAU;
      const point = {
        x: model.position.x + Math.cos(angle) * corpse.size0 * .4,
        y: model.position.y + corpse.size0 * (this.random() * .3 - .1),
        z: model.position.z + Math.sin(angle) * corpse.size0 * .4,
      };
      this.world.burst(point.x, point.y, point.z, parts.landed ? 0xff7a30 : 0xffd27a, reduceMotion ? 4 : 12, parts.landed ? 2.4 : 3.4);
      if (this.random() < (parts.landed ? .6 : .35)) this.mist(point, 0x26262a, 1.8, 1, { rise: 1.1, life: 1.8, opacity: .5 });
    }

    // The hull glows hot through its seams and darkens as it dies.
    const heat = parts.landed ? 1 - Math.min(1, (t - parts.landed) / (NANOBOT_DEATH.burn - parts.landed)) * .7 : 1;
    this.glow(view.attackMembrane, view, 0xff5a20, (.6 + (reduceMotion ? .3 : this.random() * .6)) * heat);
    return parts.landed ? 1 : Math.sin(t * 17) * .6;
  }

  // The last moment: the model is gone and its remains fly.
  end(corpse) {
    const { recipe, view } = corpse;
    const model = view.model;
    const point = { x: model.position.x, y: model.position.y, z: model.position.z };
    const size = corpse.size0;
    const reduce = this.reduceMotion;
    switch (recipe.style) {
      case 'rupture': {
        // The flash takes over at the width the body had swollen to, and its skin flies from where it was.
        this.flash(point, recipe.flash, size, .2, 3.6);
        this.world.burst(point.x, point.y, point.z, recipe.gore, reduce ? 14 : 48, 4 * Math.sqrt(size));
        this.world.burst(point.x, point.y, point.z, recipe.flash, reduce ? 6 : 16, 2.4 * Math.sqrt(size));
        // Mostly torn body wall, with wet lumps from inside.
        this.tear(point, corpse, Math.ceil(recipe.chunks * .8), { from: size * 1.05, size: .42 * size, speed: (recipe.splash ? 5 : 4) * Math.sqrt(size), up: 4.4 * Math.sqrt(size) });
        this.gore(point, recipe, size, Math.ceil(recipe.chunks * .5), { speed: recipe.splash ? 5 : 4 });
        this.mist(point, recipe.gore, size * 1.8, reduce ? 2 : this.low ? 3 : 6, { rise: .35, life: 1.1, opacity: .55 });
        this.splat(point.x, point.z, recipe.gore, recipe.splat * size, { from: point.y });
        if (recipe.splash) {
          for (let i = 0; i < 4; i++) {
            const angle = i / 4 * TAU + this.random();
            const reach = size * (1.2 + this.random() * 1.2);
            this.splat(point.x + Math.cos(angle) * reach, point.z + Math.sin(angle) * reach, recipe.gore, size * (.4 + this.random() * .4), { grow: .4, from: point.y });
          }
        }
        break;
      }
      case 'puff':
        this.tear(point, corpse, 4, { size: .26 * size, speed: 2.6, up: 2.6, life: 2 });
        this.splat(point.x, point.z, recipe.gore, recipe.splat * size, { opacity: .6, from: point.y });
        break;
      case 'melt':
        this.world.burst(point.x, corpse.floor + .15, point.z, recipe.gore, reduce ? 4 : 12, 1.4);
        break;
      case 'crash': {
        const shake = this.fx?.shake ?? 0;
        this.fx?.explode(point.x, point.y, point.z, 2.6, reduce);
        if (this.fx) this.fx.shake = reduce ? 0 : Math.min(1, shake + .18);
        // Hull plating from its own body, scorched inside, and smaller scrap.
        this.tear(point, corpse, 7, { gore: 0x2a2220, heat: 0xff7a30, size: .34, speed: 6, up: 6, life: 2.6 });
        for (let i = 0; i < (this.low ? 3 : 6); i++) {
          const hot = i % 3 === 0;
          this.chunk(point, hot ? 0x3a2a24 : 0x8a9098, {
            shape: i % 2 ? 'shard' : 'rod', size: .16, speed: 6, up: 6, metal: true, glow: hot ? 0xff5a20 : 0, life: 2,
          });
        }
        this.splat(point.x, point.z, recipe.gore, recipe.splat, { opacity: .7, grow: .15, from: point.y });
        break;
      }
      case 'collapse':
        this.flash(point, recipe.flash, size * .9, .26);
        this.world.burst(point.x, corpse.floor + size * .3, point.z, recipe.gore, reduce ? 16 : 70, 5);
        this.gore(point, recipe, size * .6, 6, { speed: 4, up: 5 });
        this.tear(point, corpse, 9, { size: .3 * size, speed: 4.4, up: 5 });
        if (!this.low) this.mist(point, recipe.gore, size * 1.5, reduce ? 3 : 7, { rise: .5, life: 1.6, opacity: .5 });
        break;
      case 'boss': {
        const shake = this.fx?.shake ?? 0;
        this.fx?.explode(point.x, point.y, point.z, 9, reduce);
        if (this.fx && reduce) this.fx.shake = shake;
        this.world.burst(point.x, point.y, point.z, recipe.gore, reduce ? 30 : 120, 9);
        this.gore(point, recipe, 3, 14, { speed: 6, up: 7, chunkSize: .2 });
        // The boss's hide comes apart in big curved slabs, glowing from the blast.
        this.tear(point, corpse, 18, { size: .2 * size, speed: 7, up: 7.5, life: 3.4 });
        this.mist(point, recipe.gore, size * 1.2, reduce ? 3 : 9, { rise: .7, life: 2.2, opacity: .55 });
        this.splat(point.x, point.z, recipe.gore, size * 1.7, { grow: .5, life: 12, from: point.y });
        for (let i = 0; i < 6; i++) {
          const angle = i / 6 * TAU + this.random();
          const reach = size * (1.4 + this.random() * 1.6);
          this.splat(point.x + Math.cos(angle) * reach, point.z + Math.sin(angle) * reach, recipe.gore, size * (.25 + this.random() * .3), { grow: .5, life: 10, from: point.y });
        }
        break;
      }
      case 'engulf':
        break;
      case 'nanobot': {
        // The reactor goes: a huge blast, burning scrap and the last of the brain.
        const shake = this.fx?.shake ?? 0;
        this.fx?.explode(point.x, point.y, point.z, 11, reduce);
        if (this.fx && reduce) this.fx.shake = shake;
        this.flash(point, 0xffd2a0, size * .6, .35);
        this.world.burst(point.x, point.y, point.z, 0xffb060, reduce ? 30 : 140, 10);
        this.world.burst(point.x, point.y + size * .3, point.z, 0x9fe8ff, reduce ? 10 : 40, 6);
        this.tear(point, corpse, 14, { gore: 0x2a2220, heat: 0xffa040, size: 1.1, speed: 9, up: 9, life: 3.2 });
        for (let i = 0; i < (this.low ? 10 : 20); i++) {
          const hot = i % 4 === 0;
          this.chunk(point, hot ? 0x3a2a24 : i % 3 ? 0x8a9098 : 0xd8d4cc, {
            shape: i % 2 ? 'shard' : 'rod', size: .45, speed: 9, up: 9, metal: true, glow: hot ? 0xff5a20 : 0, life: 2.8,
          });
        }
        for (let i = 0; i < (this.low ? 4 : 8); i++) this.chunk(point, 0xd88a9a, { shape: 'blob', size: .35, speed: 5, up: 7, life: 2.4 });
        this.mist(point, 0x26262a, size * 1.4, reduce ? 3 : this.low ? 5 : 10, { rise: .9, life: 2.6, opacity: .55 });
        this.splat(point.x, point.z, 0x14161a, size * 1.5, { grow: .5, life: 14, opacity: .85, from: point.y });
        break;
      }
    }
  }

  // Hands the model back to the enemy pool, as it was before it died.
  finish(corpse) {
    if (!corpse) return;
    const { view } = corpse;
    view.dying = false;
    if (view.attackMembrane && view.membraneGlow) {
      view.attackMembrane.emissive.copy(view.membraneGlow);
      view.attackMembrane.emissiveIntensity = view.membraneIntensity;
    }
    if (view.guard) view.guard.visible = true;
    if (corpse.nano) {
      // The Mega Nano Bot's dome and pods come back, and its brain's glow, for the pooled model.
      if (corpse.nano.dome) corpse.nano.dome.visible = true;
      for (const pod of corpse.nano.pods) pod.visible = true;
      if (view.nanobot?.brainGlow) view.nanobot.brainGlow.material.emissiveIntensity = view.nanobot.brainGlow.base;
    }
    if (view.legs) for (const leg of view.legs) leg.node.rotation.set(0, 0, 0);
    if (view.fringe) view.fringe.scale.set(1, 1, 1);
    if (view.motion?.clench !== undefined) view.motion.influences[view.motion.clench] = 0;
    view.model.scale.set(1, 1, 1);
    view.model.rotation.set(0, 0, 0);
    view.enemy = null;
    this.world.releaseEnemyView(view);
  }

  updateChunks(dt) {
    let count = 0;
    for (const item of this.chunks) {
      item.remaining -= dt;
      if (item.remaining <= 0) {
        item.mesh.visible = false;
        (item.pool ?? this.chunkPool).push(item);
        continue;
      }
      const { mesh, velocity, spin } = item;
      if (item.fragment) this.coolFragment(item, dt);
      if (!item.resting) {
        velocity.y -= GRAVITY * dt;
        // Plates catch the fluid a little.
        if (item.fragment) velocity.multiplyScalar(Math.exp(-dt * .5));
        mesh.position.addScaledVector(velocity, dt);
        mesh.rotation.x += spin.x * dt;
        mesh.rotation.y += spin.y * dt;
        mesh.rotation.z += spin.z * dt;
        const ground = this.ground(mesh.position.x, mesh.position.z, mesh.position.y + .3);
        // A rod comes down on its end, not on its middle.
        const rod = !item.fragment && item.shape === ROD;
        if (rod) TMP.set(0, 1, 0).applyQuaternion(mesh.quaternion);
        const floor = ground + item.lift + (rod ? Math.abs(TMP.y) * item.size.y * .45 : 0);
        if (mesh.position.y <= floor) {
          mesh.position.y = floor;
          if (item.stain && !item.stained) {
            item.stained = true;
            if (this.random() < .35) this.splat(mesh.position.x, mesh.position.z, item.color, item.size.x * 2.2, { grow: .12, life: 5, opacity: .75, from: mesh.position.y + .3 });
          }
          if (Math.abs(velocity.y) < 1.2) {
            item.resting = true;
            item.stood = floor - ground;
            item.floor = ground;
            item.from.copy(mesh.quaternion);
            if (item.fragment) {
              // A torn plate lies flat on the floor, most often skin side up.
              item.to.setFromEuler(this.restEuler.set(item.flip * Math.PI / 2, 0, this.random() * TAU));
            } else if (rod) {
              // A rod topples the way it leans; left as it landed, it stood on its end.
              TMP.y = 0;
              if (TMP.lengthSq() < .001) TMP.set(1, 0, 0);
              item.to.setFromUnitVectors(Y_AXIS, TMP.normalize());
            } else {
              // Lumps and shards come down on their flat side, wet ones slumping.
              TMP.set(1, 0, 0).applyQuaternion(mesh.quaternion);
              item.to.setFromAxisAngle(Y_AXIS, Math.atan2(-TMP.z, TMP.x));
              if (item.stain) item.squash = .55;
            }
          } else {
            velocity.y = -velocity.y * .28;
            velocity.x *= .5;
            velocity.z *= .5;
            spin.multiplyScalar(.5);
          }
        }
      }
      if (item.resting && item.settle < 1) {
        item.settle = Math.min(1, item.settle + dt / .18);
        const k = item.settle * item.settle * (3 - 2 * item.settle);
        mesh.quaternion.slerpQuaternions(item.from, item.to, k);
        mesh.position.y = item.floor + item.stood + (item.lift - item.stood) * k;
        mesh.scale.y = item.size.y * (1 + (item.squash - 1) * k);
      }
      const fade = Math.min(1, item.remaining / .45);
      if (fade < 1) mesh.scale.set(item.size.x * fade, item.size.y * item.squash * fade, item.size.z * fade);
      this.chunks[count++] = item;
    }
    this.chunks.length = count;
    this.writeChunks();
  }

  // The live chunks, sorted into their shapes' instances.
  writeChunks() {
    for (const mesh of this.chunkMeshes) mesh.count = 0;
    for (const item of this.chunks) {
      if (item.fragment) continue;
      const mesh = this.chunkMeshes[item.shape], at = mesh.count++;
      item.mesh.updateMatrix();
      mesh.setMatrixAt(at, item.mesh.matrix);
      mesh.instanceColor.setXYZ(at, item.tint.r, item.tint.g, item.tint.b);
      mesh.geometry.attributes.finish.setXYZW(at, item.glow.r, item.glow.g, item.glow.b, item.metal);
    }
    for (const mesh of this.chunkMeshes) show(mesh);
  }

  // A fragment glows with the death flash as it flies, then cools to the species' own glow;
  // its torn inside stays wet and dims as it dries.
  coolFragment(item, dt) {
    item.heat = Math.max(0, item.heat - dt * 1.8);
    const heat = item.heat * item.heat;
    item.skin.emissive.copy(item.glow).lerp(item.hot, heat * .7);
    item.skin.emissiveIntensity = item.glowIntensity * (.6 + .4 * (1 - heat)) + heat * 1.6;
    item.inner.emissiveIntensity = .08 + heat * .9;
  }

  updateSplats(dt) {
    let count = 0;
    const { splatMesh } = this;
    for (const item of this.splats) {
      item.remaining -= dt;
      if (item.remaining <= 0) { this.splatPool.push(item); continue; }
      const age = item.life - item.remaining;
      const grown = Math.min(1, age / item.grow);
      const spread = item.size * (1 - (1 - grown) ** 3);
      splatMesh.setMatrixAt(count, this.matrix.compose(item.position, item.turn, this.scale.set(Math.max(.01, spread), Math.max(.01, spread * item.aspect), 1)));
      splatMesh.instanceColor.setXYZ(count, item.color.r, item.color.g, item.color.b);
      splatMesh.geometry.attributes.soak.setX(count, item.opacity * Math.min(1, item.remaining / 2));
      this.splats[count++] = item;
    }
    this.splats.length = splatMesh.count = count;
    show(splatMesh);
  }

  clear() {
    for (const corpse of this.corpses) this.finish(corpse);
    for (const item of this.chunks) { item.mesh.visible = false; (item.pool ?? this.chunkPool).push(item); }
    this.splatPool.push(...this.splats);
    this.corpses.length = this.chunks.length = this.splats.length = 0;
    this.writeChunks();
    this.updateSplats(0);
    this.killed.clear();
    this.lastEvents = null;
  }
}
