import * as THREE from './vendor/three.module.js';
import { versionQuery } from './asset-versions.mjs';
import { loadModel } from './asset-loading.mjs';
import { cloneSkinned, createNanonautDisplay } from './nanonaut-view.mjs';
import { buildLodsGently, lodsReady } from './mesh-lod.mjs';
import { rest } from './background-work.mjs';

// Photoreal pathogen models. Each one is a 3D scan that tools/enemies/process.py
// refines, retopologises, texture-bakes and animates in Blender
// (dist/assets/enemies/<species>.glb). The mesh is named attack-membrane so the
// renderer's attack glow lights the whole organism through its emissive map.
// Its Idle clip loops the Breathe and SwayA-C morph targets; the renderer
// drives the Clench target from each attack windup. Until a model arrives, or
// if it fails to load, world.mjs shows a plain placeholder.
// `flare`: how far Clench may be driven backwards (1 when not given). Thin parts flared past it turn
// inside out and show the dark or white backs of their skin. `closed`: a body whose skin has a second
// wall inside, drawn from the front only so that wall never shows through.
export const ENEMY_MODELS = Object.freeze({
  virus: { size: .9, glow: 0x4a160c },
  spore: { size: .82, glow: 0x3c1240 },
  // Brightened so its gold body holds up under the arenas' cooler fill and split toning.
  bacillus: { size: 1, glow: 0x4a3a0c, brighten: 1.45, flare: .4 },
  splitter: { size: 1, glow: 0x5a1a6a, brighten: 1.7 },
  guard: { size: 1.05, glow: 0x0c3434 },
  colony: { size: 1.4, glow: 0x1c2a0c, flare: .2 },
  phage: { size: .98, glow: 0x2c1648, flare: .4 },
  // The Grip Phage wears the phage's scan, stained a sickly green with longer, splayed fibres.
  latcher: { size: .92, glow: 0x1e3a0c, file: 'phage', tint: 0x9fe07a, flare: .4 },
  flagellate: { size: 1, glow: 0x24103c, flare: .4 },
  blister: { size: .92, glow: 0x461410, flare: .5 },
  filovirus: { size: 1.2, glow: 0x46100a },
  amoeba: { size: 1.12, glow: 0x24204a, flare: .3, closed: true },
  rogue: { size: 1.15, glow: 0x46120e, flare: .5 },
  // Hard-surface medical drone, built and texture-baked in Blender.
  'rogue-bot': { size: 1, glow: 0xffffff },
  // Its eight-legged ground sibling (tools/enemies/build_crawler.py); legs are separate nodes.
  crawler: { size: 1, glow: 0xffffff },
  // A human soldier: a skinned, motion-captured TRELLIS scan (tools/nanonaut/build_nanonaut.py), not
  // a morphing membrane, animated by nanonaut-view.mjs.
  nanonaut: { size: 1, glow: 0xffffff, humanoid: true },
  // The brood nest (field-objectives.mjs) is modelled in Blender by tools/enemies/build_nest.py.
  nest: { size: 1, glow: 0x4a1608 },
  // Level bosses (level-bosses.mjs), sculpted by tools/enemies/build_bosses.py.
  // Bodies whose feet the scan leaves above or below the floor are lifted onto it (in body lengths).
  'boss-thrombus': { size: .87, glow: 0x4a0c0a, lift: .077, flare: .3 },
  'boss-leech': { size: 1, glow: 0x3a2206, flare: .1 },
  'boss-bloom': { size: 1, glow: 0x0c3a30 },
  // Dark and cold against the stomach, which is every shade of red and orange, its tip in the floor.
  'boss-drill': { size: 1, glow: 0x2a1a3a, tint: 0x74688c, lift: -.09 },
  'boss-tapeworm': { size: 1, glow: 0x4a3a18, tint: 0xf0cf9c, flare: .3 },
  'boss-colossus': { size: 1, glow: 0x343a08, flare: .15 },
  'boss-macrophage': { size: 1, glow: 0x34204a, lift: -.06, flare: .3 },
  'boss-screamer': { size: 1, glow: 0x1c2e4a, flare: .3 },
  // The finale's second boss, a war machine built in Blender by tools/enemies/build_nanobot.py.
  'boss-nanobot': { size: 1, glow: 0xffffff },
});

// A fresnel rim light shared by every pathogen material, so silhouettes separate from tissue of
// the same hue, plus a faint shadow-side lift. world.mjs sets the colour and strength per arena (setPathogenRim).
// Both grow with distance: up close the body's own texture and light carry it, while at 20 m it is a
// few dozen pixels of dark red on dark red, and its outline is all there is to read.
const RIM = { pathogenRim: { value: new THREE.Color(0x9fd8ff) }, pathogenRimStrength: { value: .9 } };
// A boss is several times their size: it fills as much of the view at 40 m as they do at 12, so it
// needs far less of a rim, and too much of one turns it to glass.
export const PATHOGEN_RIM = Object.freeze({ range: [8, 22], far: 2.6, lift: [.05, .5], boss: Object.freeze({ strength: .3, size: 3.2 }) });
export function setPathogenRim(color, strength) {
  RIM.pathogenRim.value.setHex(color);
  RIM.pathogenRimStrength.value = strength;
}
export function addPathogenRim(material, boss = material?.userData.bossRim) {
  if (!material || material.userData.pathogenRim || !('emissive' in material)) return material;
  material.userData.pathogenRim = true;
  // The attack glow (pathogen-views.mjs), each body's own: light along its outline, so a wind-up
  // reads as a burning edge whatever the body's own colour.
  const attackHeat = material.attackHeat = { value: new THREE.Color(0, 0, 0) };
  // The heat inside it (boss-motion.mjs), seen down its deepest clefts, where no light reaches (the
  // baked occlusion), and through the splits sculpted to its core (the ORM map's spare blue channel).
  const coreHeat = material.coreHeat = { value: new THREE.Color(0, 0, 0) };
  material.userData.bossRim = !!boss;
  const rimBody = { value: new THREE.Vector2(...(boss ? [PATHOGEN_RIM.boss.strength, 1 / PATHOGEN_RIM.boss.size] : [1, 1])) };
  const { range, far, lift } = PATHOGEN_RIM;
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, RIM, { attackHeat, coreHeat, rimBody });
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 pathogenRim, attackHeat, coreHeat;\nuniform vec2 rimBody;\nuniform float pathogenRimStrength;\nvoid main() {')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float rimFacing = 1. - saturate(dot(normalize(normal), normalize(vViewPosition)));
        float rimFar = smoothstep(${range[0].toFixed(1)}, ${range[1].toFixed(1)}, length(vViewPosition) * rimBody.y);
        totalEmissiveRadiance += pathogenRim * pathogenRimStrength * rimBody.x * mix(1., ${far.toFixed(2)}, rimFar) * rimFacing * rimFacing * rimFacing;
        // Shadow-side lift: light scattered through the membrane, tinted by the rim colour, with an
        // albedo floor so dark-shelled species keep their form instead of crushing to black.
        totalEmissiveRadiance += max(diffuseColor.rgb, vec3(.03)) * pathogenRim * mix(${lift[0].toFixed(2)}, ${lift[1].toFixed(2)}, rimFar);
        totalEmissiveRadiance += attackHeat * (.06 + rimFacing * rimFacing);
        #if defined(USE_ROUGHNESSMAP) && defined(USE_METALNESSMAP)
          float core = max(texelMetalness.b, .8 * smoothstep(.45, .85, 1. - texelRoughness.r));
          totalEmissiveRadiance += coreHeat * core * core;
        #endif`);
  };
  const key = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (key ? key() : '') + '|pathogen-rim';
  return material;
}

// The Shellback's shield: seven overlapping scutes over exactly the front that turns shots
// (GUARD_FRONT_THRESHOLD in simulation.mjs, a cone of 57 degrees about +Z), so what is covered and
// what is not is plain from any side. One mesh: its skin is also what the dying body sheds.
const SHIELD = { radius: 1.13, ring: .6, scutes: 6 };
export function createGuardCarapace(membraneMaps) {
  // Rings from its middle out, and how far each lies below it: two terraces, as it has grown, and the rim.
  const RINGS = [[0, 0], [.25, .02], [.44, .05], [.49, .12], [.7, .16], [.75, .23], [.94, .29], [1, .36], [1, .36], [.97, .48]], AROUND = 24, EDGE = 7;
  const positions = [], uvs = [], index = [];
  const axis = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), point = new THREE.Vector3();
  const scute = (away, turn, width, height, lift, tip) => {
    // The scute's middle on the sphere, and its keel running outward from the shield's own middle.
    const cos = Math.cos(turn), sin = Math.sin(turn);
    axis.set(Math.sin(away) * cos, Math.sin(away) * sin, Math.cos(away));
    up.set(Math.cos(away) * cos, Math.cos(away) * sin, -Math.sin(away));
    side.crossVectors(up, axis);
    const first = positions.length / 3;
    for (const [r, sunk] of RINGS) {
      for (let k = 0; k < AROUND; k++) {
        const angle = k / AROUND * Math.PI * 2, x = Math.sin(angle), y = Math.cos(angle);
        // A rounded hexagon, drawn out to a blunt point at its outer end.
        const hexagon = 1 - .07 * Math.cos(angle * 6), out = Math.max(0, y) ** 3 * tip;
        const u = r * x * width * hexagon * (1 - out * .5), v = r * y * height * (hexagon + out), d = Math.hypot(u, v);
        // Domed, with a keel down its length, its outer end lifted clear.
        const keel = .055 * Math.max(0, 1 - Math.abs(r * x) / .3) * (1 - r * r);
        const rise = lift + .07 * (1 - r * r) + keel - sunk * .28 + .13 * tip * Math.max(0, r * y) ** 2;
        point.copy(axis).multiplyScalar(Math.cos(d));
        if (d > 0) point.addScaledVector(side, Math.sin(d) * u / d).addScaledVector(up, Math.sin(d) * v / d);
        point.multiplyScalar(SHIELD.radius + rise);
        positions.push(point.x, point.y, point.z);
        uvs.push(.5 + r * x * .16 + away, .5 + r * y * .16 + turn);
      }
    }
    for (let ring = 0; ring < RINGS.length - 1; ring++) {
      if (ring === EDGE) continue; // a hard edge: its normals are not shared
      for (let k = 0; k < AROUND; k++) {
        const a = first + ring * AROUND + k, b = first + ring * AROUND + (k + 1) % AROUND, c = a + AROUND, d = b + AROUND;
        index.push(a, b, c, b, d, c);
      }
    }
  };
  // One reaches out to either side on the level, where the player goes round it.
  for (let i = 0; i < SHIELD.scutes; i++) scute(SHIELD.ring, i / SHIELD.scutes * Math.PI * 2, .345, .32, i % 2 ? .012 : 0, .55);
  scute(0, Math.PI / 2, .4, .4, .075, 0);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const plates = new THREE.Mesh(geometry, addPathogenRim(new THREE.MeshPhysicalMaterial({
    ...membraneMaps(57183, [218, 214, 190]), color: 0xb4d6c8, roughness: .56, clearcoat: .35, clearcoatRoughness: .4,
    sheen: .2, sheenColor: 0x8fe0d6, normalScale: new THREE.Vector2(.5, .5), side: THREE.DoubleSide,
  })));
  const shield = new THREE.Group();
  shield.name = 'guard-carapace';
  shield.add(plates);
  return shield;
}

// Human soldiers wear red and yellow in arenas of red tissue, so they carry their own edge light
// in place of the pathogen rim. Up close it all but vanishes and the suit's baked materials and the
// arena's lights do the work; with distance it strengthens so a soldier can still be picked out.
// near/far: strength at those ends of `range` (metres). lift: the suit's own colour raised out of
// shadow at the far end, where a soldier is only a few pixels tall.
export const HOSTILE_RIM = Object.freeze({ color: 0xffe2b0, near: .1, far: 1.6, range: [7, 22], lift: 1.1 });
const HOSTILE = { hostileRim: { value: new THREE.Color(HOSTILE_RIM.color) } };
export function addHostileRim(material) {
  if (!material || material.userData.hostileRim || !('emissive' in material)) return material;
  material.userData.hostileRim = true;
  const { near, far, range, lift } = HOSTILE_RIM;
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, HOSTILE);
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 hostileRim;\nvoid main() {')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // The unmapped normal: the body's outline, not every stitch and buckle of the normal map.
        vec3 hostileNormal = normalize(nonPerturbedNormal);
        float hostileFar = smoothstep(${range[0].toFixed(1)}, ${range[1].toFixed(1)}, length(vViewPosition));
        // A thin edge up close, broader at range.
        float hostileEdge = pow(1. - saturate(dot(hostileNormal, normalize(vViewPosition))), mix(3., 1.7, hostileFar));
        // Lit from above, like the arena, so it falls on shoulders and helmet more than on legs.
        float hostileSky = .6 + .4 * dot(hostileNormal, normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz));
        totalEmissiveRadiance += hostileRim * mix(diffuseColor.rgb, vec3(1.), .25 + .35 * hostileFar)
          * hostileEdge * hostileSky * mix(${near.toFixed(2)}, ${far.toFixed(2)}, hostileFar);
        totalEmissiveRadiance += diffuseColor.rgb * mix(.04, ${lift.toFixed(2)}, hostileFar);`);
  };
  const key = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (key ? key() : '') + '|hostile-rim';
  return material;
}

// The medical drones have been inside the host a while: biofilm and dried fluid build up from
// their undersides and run down in streaks, worn wet and glossy, in a colour taken from the arena
// (setMachineGrime). Bounds map the model's own coordinates (often quantized) to a 0..1 box.
const GRIME = { grimeColor: { value: new THREE.Color(0x4a1012) } };
export function setMachineGrime(color) { GRIME.grimeColor.value.setHex(color); }
export function reapplyMachineGrime(clone) {
  const args = clone?.userData.grimeArgs;
  if (!args) return clone;
  clone.userData.machineGrime = false;
  return addMachineGrime(clone, new THREE.Box3(new THREE.Vector3(...args[0]), new THREE.Vector3(...args[1])), args[2]);
}
export function addMachineGrime(material, bounds, amount = 1) {
  if (!material || material.userData.machineGrime) return material;
  material.userData.machineGrime = true;
  // Plain numbers survive Material.clone(), which drops onBeforeCompile (see reapplyMachineGrime).
  material.userData.grimeArgs = [bounds.min.toArray(), bounds.max.toArray(), amount];
  const uniforms = { grimeMin: { value: bounds.min.clone() }, grimeSize: { value: bounds.getSize(new THREE.Vector3()).max(new THREE.Vector3(1e-4, 1e-4, 1e-4)) }, grimeAmount: { value: amount } };
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, GRIME, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vGrimePos;\nvoid main() {')
      .replace('#include <project_vertex>', 'vGrimePos = transformed;\n#include <project_vertex>');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `varying vec3 vGrimePos;
uniform vec3 grimeColor, grimeMin, grimeSize;
uniform float grimeAmount;
float grimeHash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float grimeNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(grimeHash(i), grimeHash(i + vec3(1, 0, 0)), f.x), mix(grimeHash(i + vec3(0, 1, 0)), grimeHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(grimeHash(i + vec3(0, 0, 1)), grimeHash(i + vec3(1, 0, 1)), f.x), mix(grimeHash(i + vec3(0, 1, 1)), grimeHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float grimeFbm(vec3 p) { return grimeNoise(p) * .55 + grimeNoise(p * 2.13) * .3 + grimeNoise(p * 4.37) * .15; }
void main() {`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 grimeBox = (vGrimePos - grimeMin) / grimeSize;
  float grimeSpread = grimeFbm(grimeBox * 6.);
  float grimeLow = 1. - smoothstep(.0, .42, grimeBox.y + (grimeSpread - .5) * .3);
  float grimeRun = smoothstep(.58, .74, grimeFbm(vec3(grimeBox.x * 14., grimeBox.y * 1.6, grimeBox.z * 14.))) * (1. - smoothstep(.45, .8, grimeBox.y));
  float grimeSpots = smoothstep(.7, .8, grimeFbm(grimeBox * 11. + 3.1)) * .55;
  float grime = clamp(grimeLow * .9 + grimeRun * .7 + grimeSpots, 0., 1.) * grimeAmount;
  diffuseColor.rgb = mix(diffuseColor.rgb, grimeColor * (.5 + .8 * grimeSpread), grime * .85);
  diffuseColor.rgb *= 1. - grimeSpots * .25 * grimeAmount;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, .28, grime * .7);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = mix(metalnessFactor, 0., grime * .8);');
  };
  const key = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (key ? key() : '') + '|machine-grime';
  return material;
}

// glTF clips keyed by the shared morph geometry, so every clone of a template finds its clip.
const clips = new WeakMap();
const loads = new Map();

// The Nanonaut's model: a skinned mesh and its clips. Its suit material keeps its baked PBR maps;
// it gets the soldiers' edge light (addHostileRim) so it reads against the tissue behind it at range.
function prepareHumanoid(type, gltf) {
  const root = new THREE.Group();
  root.name = type;
  gltf.scene.traverse(part => {
    if (!part.isMesh) return;
    part.castShadow = true;
    part.frustumCulled = false; // skinned: its bounds move with the pose
    [part.material].flat().forEach(material => {
      material.emissiveIntensity = 1.8;
      material.envMapIntensity = 1.1;
      addHostileRim(material);
    });
  });
  root.add(gltf.scene);
  root.userData.humanoid = true;
  root.userData.clips = gltf.animations;
  return root;
}

// A placed copy of a template: skinned models need their own skeleton.
export function cloneEnemyModel(template) {
  return template?.userData.humanoid ? cloneSkinned(template) : template.clone();
}

function prepare(type, gltf) {
  if (ENEMY_MODELS[type].humanoid) return prepareHumanoid(type, gltf);
  const { size, glow, brighten = 1, tint, lift = 0, flare = 1, closed } = ENEMY_MODELS[type];
  // gltfpack keeps the named node as a dequantisation wrapper around the mesh,
  // so the name and the clip's track targets move onto the mesh itself.
  const node = gltf.scene.getObjectByName('attack-membrane');
  let mesh = node?.isMesh ? node : null;
  node?.traverse(part => { mesh ??= part.isMesh ? part : null; });
  if (!mesh) throw new Error('The ' + type + ' model has no attack-membrane mesh');
  const meshName = mesh.name;
  if (node !== mesh) node.name = 'attack-membrane-dequantize';
  mesh.name = 'attack-membrane';
  mesh.material.emissive.setHex(glow);
  mesh.material.emissiveIntensity = .7;
  if (closed) mesh.material.side = THREE.FrontSide;
  if (brighten !== 1) mesh.material.color.multiplyScalar(brighten);
  if (tint != null) {
    mesh.material = mesh.material.clone();
    mesh.material.color.multiply(new THREE.Color(tint));
  }
  // The Mega Nano Bot's baked optics, thruster rings and seams glow at full strength too.
  if (type === 'boss-nanobot') mesh.material.emissiveIntensity = 1.3;
  if (type === 'rogue-bot' || type === 'crawler') {
    // HDR optics and telemetry so the red eyes bloom, and grime on body and legs.
    mesh.material.emissiveIntensity = 1.3;
    gltf.scene.traverse(part => {
      if (!part.isMesh) return;
      part.geometry.computeBoundingBox();
      // Legs share the body's box would put them all "low"; they get their own lighter coat.
      [part.material].flat().forEach(material => addMachineGrime(material, part.geometry.boundingBox, part === mesh ? 1 : .55));
    });
  }
  const clip = gltf.animations.find(animation => animation.name === 'Idle') ?? gltf.animations[0];
  for (const track of clip?.tracks ?? []) {
    if (track.name.startsWith(meshName + '.')) track.name = 'attack-membrane' + track.name.slice(meshName.length);
  }
  if (clip && mesh.morphTargetDictionary) clips.set(mesh.geometry, clip);
  const boss = type.startsWith('boss-');
  // Flesh is no metal: a boss's metalness channel holds its heat mask instead (addPathogenRim).
  if (boss && type !== 'boss-nanobot') mesh.material.metalness = 0;
  gltf.scene.traverse(part => { if (part.isMesh) [part.material].flat().forEach(material => addPathogenRim(material, boss)); });
  const root = new THREE.Group();
  root.name = type + ' pathogen';
  root.userData.flare = flare;
  gltf.scene.scale.setScalar(size);
  gltf.scene.position.y += lift;
  root.add(gltf.scene);
  return root;
}

// A rebuilt model's version makes it a new file to the offline cache (asset-versions.mjs).
export const enemyModelFile = type =>
  new URL('./assets/enemies/' + (ENEMY_MODELS[type].file ?? type) + '.glb' + versionQuery(type), import.meta.url).href;

// Resolves to a species' template Group. Throws when its file cannot be fetched, and tries afresh
// the next time it is asked.
export function needEnemyModel(type) {
  if (!loads.has(type)) {
    loads.set(type, loadModel(enemyModelFile(type)).then(async gltf => {
      await lodsReady;
      const parts = [];
      gltf.scene.traverse(part => { if (part.isMesh) parts.push(part); });
      for (const part of parts) await buildLodsGently(part.geometry, rest);
      return prepare(type, gltf);
    }).catch(error => { loads.delete(type); throw error; }));
  }
  return loads.get(type);
}

// The same, or null when the file is unavailable.
export function loadEnemyModel(type) {
  if (!Object.hasOwn(ENEMY_MODELS, type)) return Promise.resolve(null);
  return needEnemyModel(type).catch(error => {
    console.warn('Could not load the ' + type + ' model', error);
    return null;
  });
}

// Starts the looping idle animation on one placed copy of a template, at a random
// point in the loop. Returns null for models without morph animation.
export function pathogenMotion(model) {
  if (model.userData.humanoid) return createNanonautDisplay(model);
  const mesh = model.getObjectByName('attack-membrane');
  const clip = mesh?.geometry && clips.get(mesh.geometry);
  if (!clip) return null;
  const mixer = new THREE.AnimationMixer(model);
  const action = mixer.clipAction(clip).play();
  action.time = Math.random() * clip.duration;
  return { mixer, influences: mesh.morphTargetInfluences, clench: mesh.morphTargetDictionary.Clench, flare: model.userData.flare ?? 1 };
}

// Advances the idle loop and applies the attack clench (-1 flared to 1 coiled).
export function animatePathogen(motion, dt, clench = 0) {
  if (!motion) return;
  if (motion.humanoid) { motion.update(dt); return; }
  motion.mixer.update(dt * (1 + Math.abs(clench) * 1.6));
  setClench(motion, clench);
}

export function setClench(motion, clench) {
  if (motion?.clench !== undefined) motion.influences[motion.clench] = Math.max(-motion.flare, Math.min(1, clench));
}
